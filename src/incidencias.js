// Incidencias: un problema reportado en un equipo o en una oficina, con
// prioridad, estado, responsable e historial. Se guardan en
// datos/incidencias.json con numeración correlativa (#1, #2, …).

import { rename } from 'node:fs/promises';
import path from 'node:path';
import { buscarAmbientePorNombre, buscarPc, describirAmbiente, indexar } from '../public/js/modelo.js';
import { crearFila, escribirJson, leerJson, limpiar } from './archivos.js';
import { ErrorHttp } from './validar.js';

export const ESTADOS = ['abierta', 'en_curso', 'resuelta', 'cancelada'];
export const ACTIVOS = new Set(['abierta', 'en_curso']);
export const PRIORIDADES = ['baja', 'media', 'alta', 'critica'];
export const CATEGORIAS = ['hardware', 'red', 'software', 'impresora', 'otro'];
const MAXIMO_GUARDADAS = 20000;
const RECIENTES = 30;

const mal = (m) => new ErrorHttp(400, m);

function opcion(valor, lista, campo, defecto) {
  if (valor === undefined || valor === null || valor === '') return defecto;
  const v = String(valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '_');
  if (!lista.includes(v)) throw mal(`${campo} tiene que ser uno de: ${lista.join(', ')}.`);
  return v;
}

const primeraLinea = (texto, max) => texto.split(/\r?\n/)[0].trim().slice(0, max);

export function buscarAmbiente(modelo, ref) {
  const t = String(ref ?? '').trim();
  if (!t) return null;
  return modelo.ambientes.find((a) => a.id === t) ?? buscarAmbientePorNombre(modelo, t);
}

// Migra el formato viejo (datos/fallas.json) la primera vez.
function migrarFallas(fallas) {
  const lista = (fallas ?? []).map((f, i) => ({
    id: i + 1,
    equipo: f.pc,
    hostname: f.hostname,
    ambiente: null,
    ubicacion: null,
    titulo: primeraLinea(f.detalle || 'Falla reportada', 140) || 'Falla reportada',
    detalle: f.detalle || '',
    categoria: 'otro',
    prioridad: 'media',
    estado: f.resuelta ? 'resuelta' : 'abierta',
    origen: f.origen || 'api',
    reportadoPor: null,
    asignadoA: null,
    creada: f.creada,
    actualizada: f.resuelta || f.actualizada || f.creada,
    resuelta: f.resuelta || null,
    solucion: f.nota || null,
    repeticiones: 0,
    eventos: [{ fecha: f.creada, tipo: 'creada', texto: f.detalle || 'Falla reportada', autor: null, origen: f.origen || 'api' }]
  }));
  return { siguiente: lista.length + 1, lista };
}

export async function crearIncidencias(dir, { obtenerModelo }) {
  const archivo = path.join(dir, 'incidencias.json');
  let datos = await leerJson(archivo);
  if (!datos) {
    const viejo = path.join(dir, 'fallas.json');
    const fallas = await leerJson(viejo);
    datos = migrarFallas(fallas);
    await escribirJson(archivo, datos);
    if (fallas) await rename(viejo, `${viejo}.migrado`).catch(() => {});
  }
  const enFila = crearFila();
  const guardar = () => {
    if (datos.lista.length > MAXIMO_GUARDADAS) {
      const cerradas = datos.lista.filter((i) => !ACTIVOS.has(i.estado)).sort((a, b) => a.actualizada.localeCompare(b.actualizada));
      const sobran = new Set(cerradas.slice(0, datos.lista.length - MAXIMO_GUARDADAS));
      datos.lista = datos.lista.filter((i) => !sobran.has(i));
    }
    const copia = structuredClone(datos);
    return enFila(() => escribirJson(archivo, copia));
  };

  const obtener = (id) => {
    const inc = datos.lista.find((i) => i.id === Number(id));
    if (!inc) throw new ErrorHttp(404, `No existe la incidencia #${id}.`);
    return inc;
  };

  // Dónde está ahora lo afectado: el equipo puede haberse mudado.
  function ambienteActual(inc, modelo, idx) {
    if (inc.equipo) return idx.ambientes.get(idx.pcs.get(inc.equipo)?.ambiente) ?? null;
    return idx.ambientes.get(inc.ambiente) ?? null;
  }

  function evento(inc, tipo, texto, ctx, ahora) {
    inc.eventos.push({ fecha: ahora, tipo, texto, autor: ctx.autor ?? null, origen: ctx.origen ?? null });
    inc.actualizada = ahora;
  }

  return {
    ambienteActual,

    // Activas completas + las últimas cerradas: lo que necesita la web.
    paraLaWeb() {
      const activas = datos.lista.filter((i) => ACTIVOS.has(i.estado));
      const cerradas = datos.lista
        .filter((i) => !ACTIVOS.has(i.estado))
        .sort((a, b) => (b.resuelta ?? b.actualizada).localeCompare(a.resuelta ?? a.actualizada))
        .slice(0, RECIENTES);
      return [...activas.sort((a, b) => b.creada.localeCompare(a.creada)), ...cerradas];
    },

    obtener,

    listar(filtros = {}) {
      const modelo = obtenerModelo();
      const idx = indexar(modelo);
      let lista = datos.lista;
      const estados = String(filtros.estado || 'activas')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!estados.includes('todas')) {
        const validos = new Set(estados.flatMap((e) => (e === 'activas' || e === 'activa' ? [...ACTIVOS] : [opcion(e, ESTADOS, 'estado')])));
        lista = lista.filter((i) => validos.has(i.estado));
      }
      if (filtros.equipo) {
        const pc = buscarPc(modelo, String(filtros.equipo));
        lista = pc ? lista.filter((i) => i.equipo === pc.id) : [];
      }
      if (filtros.oficina) {
        const amb = buscarAmbiente(modelo, filtros.oficina);
        lista = amb ? lista.filter((i) => ambienteActual(i, modelo, idx)?.id === amb.id) : [];
      }
      if (filtros.bloque || filtros.piso) {
        lista = lista.filter((i) => {
          const a = ambienteActual(i, modelo, idx);
          return a && (!filtros.bloque || a.bloque === filtros.bloque) && (!filtros.piso || a.piso === filtros.piso);
        });
      }
      for (const [campo, valores] of [
        ['prioridad', PRIORIDADES],
        ['categoria', CATEGORIAS]
      ]) {
        if (!filtros[campo]) continue;
        const elegidos = new Set(String(filtros[campo]).split(',').map((v) => opcion(v, valores, campo)));
        lista = lista.filter((i) => elegidos.has(i[campo]));
      }
      if (filtros.desde) lista = lista.filter((i) => i.creada >= String(filtros.desde));
      if (filtros.hasta) lista = lista.filter((i) => i.creada <= String(filtros.hasta));
      if (filtros.q) {
        const q = String(filtros.q).toLowerCase();
        lista = lista.filter((i) => [i.titulo, i.detalle, i.hostname, i.ubicacion, i.asignadoA, i.reportadoPor].some((v) => v && v.toLowerCase().includes(q)));
      }
      lista = lista.slice().sort((a, b) => b.creada.localeCompare(a.creada));
      const limite = Math.min(10000, Math.max(1, Number(filtros.limite) || 100));
      const desde = Math.max(0, Number(filtros.desplazamiento) || 0);
      return { total: lista.length, incidencias: lista.slice(desde, desde + limite) };
    },

    async crear(cuerpo, ctx = {}) {
      if (!cuerpo || typeof cuerpo !== 'object') throw mal('Falta el cuerpo de la incidencia.');
      const modelo = obtenerModelo();
      let pc = null;
      let amb = null;
      if (cuerpo.equipo !== undefined && cuerpo.equipo !== null && cuerpo.equipo !== '') {
        pc = buscarPc(modelo, String(cuerpo.equipo).slice(0, 120));
        if (!pc) throw new ErrorHttp(404, `No encontré el equipo «${String(cuerpo.equipo).slice(0, 80)}» (se busca por hostname, IP, nº de inventario o id).`);
      } else if (cuerpo.oficina) {
        amb = buscarAmbiente(modelo, cuerpo.oficina);
        if (!amb) throw new ErrorHttp(404, `No encontré la oficina «${String(cuerpo.oficina).slice(0, 80)}».`);
      } else {
        throw mal('Indicá el equipo (hostname, IP o inventario) o la oficina.');
      }
      const ahora = new Date().toISOString();
      const detalle = limpiar(cuerpo.detalle, 2000);
      const titulo = limpiar(cuerpo.titulo, 140) || primeraLinea(detalle, 140) || 'Falla reportada';
      const prioridad = opcion(cuerpo.prioridad, PRIORIDADES, 'prioridad', 'media');
      const categoria = opcion(cuerpo.categoria, CATEGORIAS, 'categoria', 'otro');
      const autor = limpiar(cuerpo.reportadoPor ?? cuerpo.autor, 80) || null;
      const origen = ctx.origen || limpiar(cuerpo.origen, 40) || 'api';
      const c = { autor, origen };

      // Un monitor puede avisar muchas veces lo mismo: si ya hay una abierta para
      // ese equipo u oficina, se suma a esa en vez de abrir otra.
      if (cuerpo.nueva !== true) {
        const abierta = datos.lista.find((i) => ACTIVOS.has(i.estado) && (pc ? i.equipo === pc.id : !i.equipo && i.ambiente === amb.id));
        if (abierta) {
          abierta.repeticiones = (abierta.repeticiones ?? 0) + 1;
          evento(abierta, 'repetida', detalle || titulo, c, ahora);
          let subio = false;
          if (PRIORIDADES.indexOf(prioridad) > PRIORIDADES.indexOf(abierta.prioridad)) {
            evento(abierta, 'prioridad', `${abierta.prioridad} → ${prioridad}`, c, ahora);
            abierta.prioridad = prioridad;
            subio = true;
          }
          await guardar();
          return { incidencia: abierta, nueva: false, cambios: subio ? ['prioridad'] : [] };
        }
      }

      const idx = indexar(modelo);
      const lugar = pc ? idx.ambientes.get(pc.ambiente) : amb;
      const inc = {
        id: datos.siguiente++,
        equipo: pc?.id ?? null,
        hostname: pc?.hostname ?? null,
        ambiente: pc ? null : amb.id,
        ubicacion: describirAmbiente(modelo, lugar, idx)?.texto ?? null,
        titulo,
        detalle,
        categoria,
        prioridad,
        estado: 'abierta',
        origen,
        reportadoPor: autor,
        asignadoA: limpiar(cuerpo.asignadoA, 80) || null,
        creada: ahora,
        actualizada: ahora,
        resuelta: null,
        solucion: null,
        repeticiones: 0,
        eventos: [{ fecha: ahora, tipo: 'creada', texto: titulo, autor, origen }]
      };
      datos.lista.push(inc);
      await guardar();
      return { incidencia: inc, nueva: true, cambios: [] };
    },

    async actualizar(id, cambios, ctx = {}) {
      if (!cambios || typeof cambios !== 'object') throw mal('Faltan los cambios.');
      const inc = obtener(id);
      const ahora = new Date().toISOString();
      const c = { autor: limpiar(cambios.autor, 80) || ctx.autor || null, origen: ctx.origen ?? null };
      const hechos = [];
      if (cambios.titulo !== undefined) {
        const t = limpiar(cambios.titulo, 140);
        if (!t) throw mal('El título no puede quedar vacío.');
        if (t !== inc.titulo) {
          evento(inc, 'titulo', t, c, ahora);
          inc.titulo = t;
          hechos.push('titulo');
        }
      }
      if (cambios.detalle !== undefined) {
        const d = limpiar(cambios.detalle, 2000);
        if (d !== inc.detalle) {
          inc.detalle = d;
          evento(inc, 'detalle', 'Se editó el detalle.', c, ahora);
          hechos.push('detalle');
        }
      }
      for (const [campo, lista] of [
        ['prioridad', PRIORIDADES],
        ['categoria', CATEGORIAS]
      ]) {
        if (cambios[campo] === undefined) continue;
        const v = opcion(cambios[campo], lista, campo, inc[campo]);
        if (v !== inc[campo]) {
          evento(inc, campo, `${inc[campo]} → ${v}`, c, ahora);
          inc[campo] = v;
          hechos.push(campo);
        }
      }
      if (cambios.asignadoA !== undefined) {
        const a = limpiar(cambios.asignadoA ?? '', 80) || null;
        if (a !== inc.asignadoA) {
          evento(inc, 'asignada', a ? `Asignada a ${a}` : 'Sin asignar', c, ahora);
          inc.asignadoA = a;
          hechos.push('asignada');
        }
      }
      if (cambios.solucion !== undefined) {
        const s = limpiar(cambios.solucion ?? '', 2000) || null;
        if (s !== inc.solucion) {
          inc.solucion = s;
          hechos.push('solucion');
        }
      }
      if (cambios.estado !== undefined) {
        const e = opcion(cambios.estado, ESTADOS, 'estado', inc.estado);
        if (e !== inc.estado) {
          evento(inc, 'estado', `${inc.estado} → ${e}${!ACTIVOS.has(e) && inc.solucion ? `: ${inc.solucion}` : ''}`, c, ahora);
          inc.resuelta = ACTIVOS.has(e) ? null : ahora;
          inc.estado = e;
          hechos.push('estado');
        }
      }
      const comentario = limpiar(cambios.comentario, 2000);
      if (comentario) {
        evento(inc, 'comentario', comentario, c, ahora);
        hechos.push('comentario');
      }
      if (!hechos.length) throw mal('No hay nada para cambiar.');
      await guardar();
      return { incidencia: inc, cambios: hechos };
    },

    async comentar(id, cuerpo, ctx = {}) {
      const texto = limpiar(cuerpo?.texto, 2000);
      if (!texto) throw mal('Falta el texto del comentario.');
      const inc = obtener(id);
      evento(inc, 'comentario', texto, { autor: limpiar(cuerpo.autor, 80) || ctx.autor || null, origen: ctx.origen ?? null }, new Date().toISOString());
      await guardar();
      return inc;
    },

    // Si se borra del modelo el equipo o la oficina de una incidencia activa, ya
    // no se puede ubicar: se cancela.
    async alCambiarModelo(modelo) {
      const idx = indexar(modelo);
      const ahora = new Date().toISOString();
      let cambio = false;
      for (const inc of datos.lista) {
        if (!ACTIVOS.has(inc.estado)) continue;
        const pc = inc.equipo && idx.pcs.get(inc.equipo);
        if (inc.equipo ? !pc : !idx.ambientes.has(inc.ambiente)) {
          evento(inc, 'estado', `${inc.estado} → cancelada: se quitó ${inc.equipo ? 'el equipo' : 'la oficina'} del modelo`, { origen: 'sistema' }, ahora);
          inc.estado = 'cancelada';
          inc.resuelta = ahora;
          cambio = true;
        } else if (pc && pc.hostname !== inc.hostname) {
          inc.hostname = pc.hostname;
          cambio = true;
        }
      }
      if (cambio) await guardar();
      return cambio;
    },

    resumen() {
      const modelo = obtenerModelo();
      const idx = indexar(modelo);
      const activas = datos.lista.filter((i) => ACTIVOS.has(i.estado));
      const contar = (lista, campo, claves) => Object.fromEntries(claves.map((k) => [k, lista.filter((i) => i[campo] === k).length]));
      const hace30 = new Date(Date.now() - 30 * 86400000).toISOString();
      const hace90 = new Date(Date.now() - 90 * 86400000).toISOString();
      const resueltas30 = datos.lista.filter((i) => i.estado === 'resuelta' && i.resuelta >= hace30);
      const horas = resueltas30.map((i) => (new Date(i.resuelta) - new Date(i.creada)) / 3600000);
      const porPiso = new Map();
      for (const i of activas) {
        const a = ambienteActual(i, modelo, idx);
        if (!a) continue;
        const b = idx.bloques.get(a.bloque);
        const clave = `${a.bloque}:${a.piso}`;
        if (!porPiso.has(clave)) porPiso.set(clave, { bloque: b?.nombre, piso: b?.pisos.find((p) => p.id === a.piso)?.nombre, bloqueId: a.bloque, pisoId: a.piso, activas: 0 });
        porPiso.get(clave).activas++;
      }
      const porEquipo = new Map();
      for (const i of datos.lista) {
        if (!i.equipo || i.creada < hace90) continue;
        porEquipo.set(i.equipo, (porEquipo.get(i.equipo) ?? 0) + 1);
      }
      const masIncidencias = [...porEquipo]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([id, cantidad]) => {
          const pc = idx.pcs.get(id);
          return { equipo: pc?.hostname ?? datos.lista.find((i) => i.equipo === id)?.hostname, cantidad, ubicacion: pc ? (describirAmbiente(modelo, idx.ambientes.get(pc.ambiente), idx)?.texto ?? null) : null };
        });
      return {
        activas: activas.length,
        porEstado: contar(activas, 'estado', [...ACTIVOS]),
        porPrioridad: contar(activas, 'prioridad', PRIORIDADES),
        porCategoria: contar(activas, 'categoria', CATEGORIAS),
        porPiso: [...porPiso.values()].sort((a, b) => b.activas - a.activas),
        resueltasUltimos30Dias: resueltas30.length,
        horasMediasHastaResolver: horas.length ? Math.round((horas.reduce((s, h) => s + h, 0) / horas.length) * 10) / 10 : null,
        equiposConMasIncidencias90Dias: masIncidencias,
        total: datos.lista.length
      };
    },

    esperar: () => enFila.esperar()
  };
}
