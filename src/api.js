// API pública /api/v1: incidencias, equipos, oficinas, ubicación y resumen.
// Lee sin clave; para escribir hace falta una clave si hay alguna configurada.

import { IPV4, buscarPc, describirAmbiente, indexar, nuevoId, ubicar } from '../public/js/modelo.js';
import { limpiar } from './archivos.js';
import { json, leerCuerpo, texto } from './http.js';
import { ACTIVOS, CATEGORIAS, ESTADOS, PRIORIDADES, buscarAmbiente } from './incidencias.js';
import { ErrorHttp } from './validar.js';

const HOSTNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const INDICE = [
  ['GET', '/api/v1/salud', 'Estado del servicio (para monitoreo).'],
  ['GET', '/api/v1/resumen', 'Totales: incidencias activas por estado, prioridad, categoría y piso; tiempos de resolución.'],
  ['GET', '/api/v1/ubicar?q=', 'Dónde está un equipo (hostname, IP o nº de inventario).'],
  ['GET', '/api/v1/equipos', 'Equipos con ubicación y estado. Filtros: q, estado, oficina, bloque, piso, sinUbicar=1.'],
  ['GET', '/api/v1/equipos/{equipo}', 'Un equipo, con sus incidencias.'],
  ['PUT', '/api/v1/equipos/{hostname}', 'Da de alta o modifica un equipo: ip, inventario, oficina, notas.'],
  ['POST', '/api/v1/equipos/{hostname}/latido', 'La PC avisa que está prendida (ip, usuario, so).'],
  ['GET', '/api/v1/oficinas', 'Oficinas y otros ambientes. Filtros: q, bloque, piso.'],
  ['GET', '/api/v1/incidencias', 'Incidencias. Filtros: estado (activas, abierta, en_curso, resuelta, cancelada, todas), equipo, oficina, bloque, piso, prioridad, categoria, q, desde, hasta, limite, desplazamiento.'],
  ['GET', '/api/v1/incidencias.csv', 'Lo mismo en CSV para Excel.'],
  ['GET', '/api/v1/incidencias/{id}', 'Una incidencia con su historial.'],
  ['POST', '/api/v1/incidencias', 'Abre una incidencia: equipo u oficina, titulo, detalle, categoria, prioridad, reportadoPor, nueva.'],
  ['PATCH', '/api/v1/incidencias/{id}', 'Cambia estado, prioridad, categoria, asignadoA, titulo, detalle, solucion; admite comentario.'],
  ['POST', '/api/v1/incidencias/{id}/comentarios', 'Agrega un comentario: texto, autor.'],
  ['POST', '/api/v1/incidencias/{id}/resolver', 'Atajo para resolver: solucion, autor.'],
  ['POST', '/api/v1/avisos/prueba', 'Manda un aviso de prueba a los webhooks y a Telegram.']
];

const fechaLocal = (iso) => (iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }) : '');
const celda = (v) => {
  const s = String(v ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function crearApi({ almacen, incidencias, red, monitor, notificador, claves, emitir, urlPublica = '', autoregistro = true, version = '', inicio = new Date().toISOString() }) {
  function base(req) {
    if (urlPublica) return urlPublica.replace(/\/?$/, '/');
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https' ? 'https' : 'http';
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost')
      .split(',')[0]
      .trim()
      .replace(/[^\w.:[\]-]/g, '');
    return `${proto}://${host}/`;
  }

  function contexto() {
    const modelo = almacen.modelo;
    const activas = new Map();
    for (const inc of incidencias.paraLaWeb()) {
      if (!ACTIVOS.has(inc.estado) || !inc.equipo) continue;
      if (!activas.has(inc.equipo)) activas.set(inc.equipo, []);
      activas.get(inc.equipo).push(inc.id);
    }
    return { modelo, idx: indexar(modelo), red: red.estado(), activas };
  }

  function oficinaPublica(a, ctx) {
    const u = describirAmbiente(ctx.modelo, a, ctx.idx);
    return { id: a.id, nombre: a.nombre, tipo: a.tipo, bloque: u.bloque, piso: u.piso, bloqueId: a.bloque, pisoId: a.piso, texto: u.texto };
  }

  function estadoEquipo(pc, ctx) {
    if (ctx.activas.has(pc.id)) return 'falla';
    const c = ctx.red[pc.id];
    if (!c || c.vivo === null) return 'desconocido';
    return c.vivo ? 'ok' : 'sin_respuesta';
  }

  function equipoPublico(pc, ctx, b) {
    const amb = ctx.idx.ambientes.get(pc.ambiente);
    return {
      id: pc.id,
      hostname: pc.hostname,
      ip: pc.ip ?? null,
      inventario: pc.inventario ?? null,
      notas: pc.notas ?? null,
      oficina: amb ? oficinaPublica(amb, ctx) : null,
      ubicacion: amb ? describirAmbiente(ctx.modelo, amb, ctx.idx).texto : null,
      estado: estadoEquipo(pc, ctx),
      conexion: ctx.red[pc.id] ?? null,
      incidenciasActivas: ctx.activas.get(pc.id) ?? [],
      enlace: `${b}#equipo=${encodeURIComponent(pc.hostname)}`
    };
  }

  function incidenciaPublica(inc, ctx, b, conEventos = false) {
    const pc = inc.equipo ? ctx.idx.pcs.get(inc.equipo) : null;
    const amb = incidencias.ambienteActual(inc, ctx.modelo, ctx.idx);
    const { eventos, ...resto } = inc;
    return {
      ...resto,
      equipo: inc.equipo ? { id: inc.equipo, hostname: pc?.hostname ?? inc.hostname, ip: pc?.ip ?? null, inventario: pc?.inventario ?? null, enModelo: Boolean(pc) } : null,
      oficina: amb ? oficinaPublica(amb, ctx) : null,
      ubicacionActual: amb ? describirAmbiente(ctx.modelo, amb, ctx.idx).texto : null,
      comentarios: eventos.filter((e) => e.tipo === 'comentario').length,
      ...(conEventos ? { eventos } : {}),
      enlace: `${b}#incidencia=${inc.id}`
    };
  }

  // Después de cada cambio: la web se entera al instante y salen los avisos.
  function difundir(inc, evento, req, nueva = false) {
    // "cliente" deja que la pestaña que hizo el cambio no se avise a sí misma.
    const cliente = typeof req.headers['x-cliente'] === 'string' ? req.headers['x-cliente'].slice(0, 64) : null;
    emitir('incidencias', { incidencias: incidencias.paraLaWeb(), nueva: nueva ? inc.id : null, cliente });
    if (evento) {
      const b = base(req);
      notificador.avisar(evento, incidenciaPublica(inc, contexto(), b), `${b}#incidencia=${inc.id}`);
    }
  }

  const eventoDeCambios = (cambios) =>
    cambios.includes('estado') ? 'incidencia.estado' : cambios.includes('asignada') ? 'incidencia.asignada' : cambios.includes('prioridad') ? 'incidencia.prioridad' : null;

  function equipoPorHostname(param) {
    let h;
    try {
      h = decodeURIComponent(param);
    } catch {
      throw new ErrorHttp(400, 'Hostname inválido.');
    }
    if (!HOSTNAME.test(h)) throw new ErrorHttp(400, 'Hostname inválido: letras, números, punto, guion o guion bajo, hasta 80.');
    return h;
  }

  function filtrarEquipos(params, ctx) {
    let lista = ctx.modelo.pcs;
    const q = params.get('q');
    if (q) {
      const t = q.toLowerCase();
      lista = lista.filter((p) => [p.hostname, p.ip, p.inventario, p.notas].some((v) => v && v.toLowerCase().includes(t)));
    }
    if (params.get('sinUbicar') === '1') lista = lista.filter((p) => !ctx.idx.ambientes.has(p.ambiente));
    if (params.get('oficina')) {
      const a = buscarAmbiente(ctx.modelo, params.get('oficina'));
      lista = a ? lista.filter((p) => p.ambiente === a.id) : [];
    }
    for (const campo of ['bloque', 'piso']) {
      const v = params.get(campo);
      if (v) lista = lista.filter((p) => ctx.idx.ambientes.get(p.ambiente)?.[campo] === v);
    }
    const estado = params.get('estado');
    if (estado) {
      const elegidos = new Set(estado.split(','));
      lista = lista.filter((p) => elegidos.has(estadoEquipo(p, ctx)));
    }
    return lista;
  }

  async function registrarEquipo(hostname, cuerpo) {
    const { resultado } = await almacen.actualizarModelo((m) => {
      let pc = m.pcs.find((p) => p.hostname.toLowerCase() === hostname.toLowerCase());
      const creado = !pc;
      if (!pc) {
        pc = { id: nuevoId('pc'), hostname, ip: null, inventario: null, ambiente: null, pos: null, notas: null };
        m.pcs.push(pc);
      }
      if (cuerpo.hostname !== undefined && cuerpo.hostname !== pc.hostname) {
        const nuevo = String(cuerpo.hostname);
        if (!HOSTNAME.test(nuevo)) throw new ErrorHttp(400, 'El nuevo hostname no es válido.');
        if (m.pcs.some((p) => p !== pc && p.hostname.toLowerCase() === nuevo.toLowerCase())) throw new ErrorHttp(409, `Ya existe un equipo ${nuevo}.`);
        pc.hostname = nuevo;
      }
      if (cuerpo.ip !== undefined) {
        const ip = cuerpo.ip ? String(cuerpo.ip).trim() : '';
        if (ip && !IPV4.test(ip)) throw new ErrorHttp(400, 'La IP no es válida.');
        pc.ip = ip || null;
      }
      if (cuerpo.inventario !== undefined) pc.inventario = limpiar(cuerpo.inventario ?? '', 40) || null;
      if (cuerpo.notas !== undefined) pc.notas = limpiar(cuerpo.notas ?? '', 2000) || null;
      if (cuerpo.oficina !== undefined) {
        if (!cuerpo.oficina) {
          pc.ambiente = null;
          pc.pos = null;
        } else {
          const a = buscarAmbiente(m, cuerpo.oficina);
          if (!a) throw new ErrorHttp(404, `No encontré la oficina «${String(cuerpo.oficina).slice(0, 80)}».`);
          if (pc.ambiente !== a.id) {
            pc.ambiente = a.id;
            pc.pos = null;
          }
        }
      }
      return { id: pc.id, creado };
    });
    return resultado;
  }

  return async function atenderApi(req, res, url) {
    const metodo = req.method;
    const ruta = url.pathname.replace(/\/+$/, '') || '/';
    const p = url.searchParams;
    const b = base(req);
    let m;

    if (metodo === 'GET' && ruta === '/api/v1') {
      return json(res, 200, { servicio: 'Gemelo digital de Agronomía (UNS)', version, documentacion: `${b}api.html`, rutas: INDICE.map(([metodo, ruta, descripcion]) => ({ metodo, ruta, descripcion })) });
    }

    if (metodo === 'GET' && ruta === '/api/v1/salud') {
      const r = incidencias.resumen();
      return json(res, 200, { ok: true, version, inicio, equipos: almacen.modelo.pcs.length, incidenciasActivas: r.activas, escrituraProtegida: claves.protegido, avisos: notificador.destinos, ping: monitor.activo });
    }

    if (metodo === 'GET' && ruta === '/api/v1/resumen') {
      const ctx = contexto();
      const porEstado = { falla: 0, ok: 0, sin_respuesta: 0, desconocido: 0 };
      for (const pc of ctx.modelo.pcs) porEstado[estadoEquipo(pc, ctx)]++;
      return json(res, 200, {
        equipos: { total: ctx.modelo.pcs.length, porEstado, sinUbicar: ctx.modelo.pcs.filter((pc) => !ctx.idx.ambientes.has(pc.ambiente)).length },
        incidencias: incidencias.resumen()
      });
    }

    if (metodo === 'GET' && ruta === '/api/v1/ubicar') {
      const q = String(p.get('q') ?? '').slice(0, 120);
      const ctx = contexto();
      return json(
        res,
        200,
        ubicar(ctx.modelo, q).map((u) => ({ ...u, estado: estadoEquipo(ctx.idx.pcs.get(u.id), ctx), enlace: `${b}#equipo=${encodeURIComponent(u.hostname)}` }))
      );
    }

    if (metodo === 'GET' && ruta === '/api/v1/oficinas') {
      const ctx = contexto();
      const activasPorOficina = new Map();
      for (const inc of incidencias.paraLaWeb()) {
        if (!ACTIVOS.has(inc.estado)) continue;
        const a = incidencias.ambienteActual(inc, ctx.modelo, ctx.idx);
        if (a) activasPorOficina.set(a.id, (activasPorOficina.get(a.id) ?? 0) + 1);
      }
      let lista = ctx.modelo.ambientes.filter((a) => a.tipo !== 'circulacion');
      if (p.get('bloque')) lista = lista.filter((a) => a.bloque === p.get('bloque'));
      if (p.get('piso')) lista = lista.filter((a) => a.piso === p.get('piso'));
      if (p.get('q')) lista = lista.filter((a) => a.nombre.toLowerCase().includes(p.get('q').toLowerCase()));
      return json(
        res,
        200,
        lista.map((a) => ({
          ...oficinaPublica(a, ctx),
          equipos: ctx.idx.pcsPorAmbiente.get(a.id)?.map((pc) => pc.hostname) ?? [],
          incidenciasActivas: activasPorOficina.get(a.id) ?? 0,
          enlace: `${b}#oficina=${encodeURIComponent(a.id)}`
        }))
      );
    }

    if (metodo === 'GET' && ruta === '/api/v1/equipos') {
      const ctx = contexto();
      const lista = filtrarEquipos(p, ctx);
      return json(res, 200, { total: lista.length, equipos: lista.map((pc) => equipoPublico(pc, ctx, b)) });
    }

    if ((m = ruta.match(/^\/api\/v1\/equipos\/([^/]+)\/latido$/)) && metodo === 'POST') {
      const origen = claves.exigir(req, 'pc');
      const hostname = equipoPorHostname(m[1]);
      const cuerpo = await leerCuerpo(req);
      const ip = typeof cuerpo.ip === 'string' && IPV4.test(cuerpo.ip.trim()) ? cuerpo.ip.trim() : null;
      let pc = buscarPc(almacen.modelo, hostname);
      let creado = false;
      if (!pc || pc.hostname.toLowerCase() !== hostname.toLowerCase()) {
        if (!autoregistro) throw new ErrorHttp(404, `${hostname} no está en el modelo y el autorregistro está apagado.`);
        await almacen.actualizarModelo((mod) => {
          if (mod.pcs.some((x) => x.hostname.toLowerCase() === hostname.toLowerCase())) return;
          mod.pcs.push({
            id: nuevoId('pc'),
            hostname,
            ip,
            inventario: limpiar(cuerpo.inventario, 40) || null,
            ambiente: null,
            pos: null,
            notas: `Se registró solo con un latido${origen ? ` (${origen})` : ''}. Falta ubicarlo.`
          });
        });
        pc = almacen.modelo.pcs.find((x) => x.hostname.toLowerCase() === hostname.toLowerCase());
        creado = true;
      } else if ((ip && pc.ip !== ip) || (cuerpo.inventario && !pc.inventario)) {
        await almacen.actualizarModelo((mod) => {
          const x = mod.pcs.find((y) => y.id === pc.id);
          if (ip) x.ip = ip;
          if (cuerpo.inventario && !x.inventario) x.inventario = limpiar(cuerpo.inventario, 40) || null;
        });
      }
      red.registrarLatido(pc.id, { ip, usuario: limpiar(cuerpo.usuario, 80) || null, so: limpiar(cuerpo.so, 120) || null });
      const ctx = contexto();
      return json(res, creado ? 201 : 200, { registrado: creado, equipo: equipoPublico(ctx.idx.pcs.get(pc.id), ctx, b) });
    }

    if ((m = ruta.match(/^\/api\/v1\/equipos\/([^/]+)$/))) {
      if (metodo === 'GET') {
        let ref;
        try {
          ref = decodeURIComponent(m[1]);
        } catch {
          throw new ErrorHttp(400, 'Referencia inválida.');
        }
        const ctx = contexto();
        const pc = buscarPc(ctx.modelo, ref.slice(0, 120));
        if (!pc) throw new ErrorHttp(404, `No encontré el equipo «${ref.slice(0, 80)}».`);
        const hist = incidencias.listar({ equipo: pc.id, estado: 'todas', limite: 20 });
        return json(res, 200, { ...equipoPublico(pc, ctx, b), incidencias: hist.incidencias.map((i) => incidenciaPublica(i, ctx, b)) });
      }
      if (metodo === 'PUT') {
        claves.exigir(req);
        const hostname = equipoPorHostname(m[1]);
        const cuerpo = await leerCuerpo(req);
        const r = await registrarEquipo(hostname, cuerpo);
        const ctx = contexto();
        return json(res, r.creado ? 201 : 200, { creado: r.creado, equipo: equipoPublico(ctx.idx.pcs.get(r.id), ctx, b) });
      }
    }

    if (metodo === 'GET' && (ruta === '/api/v1/incidencias' || ruta === '/api/v1/incidencias.csv')) {
      const filtros = Object.fromEntries(p);
      const ctx = contexto();
      if (ruta.endsWith('.csv')) {
        const { incidencias: lista } = incidencias.listar({ estado: 'todas', ...filtros, limite: Number(filtros.limite) || 10000 });
        const filas = [['id', 'estado', 'prioridad', 'categoria', 'titulo', 'detalle', 'equipo', 'ubicacion', 'reportadoPor', 'asignadoA', 'origen', 'creada', 'resuelta', 'horasHastaCerrar', 'solucion', 'repeticiones']];
        for (const inc of lista) {
          const pub = incidenciaPublica(inc, ctx, b);
          const horas = inc.resuelta ? Math.round(((new Date(inc.resuelta) - new Date(inc.creada)) / 3600000) * 10) / 10 : '';
          filas.push([inc.id, inc.estado, inc.prioridad, inc.categoria, inc.titulo, inc.detalle, pub.equipo?.hostname ?? '', pub.ubicacionActual ?? inc.ubicacion ?? '', inc.reportadoPor, inc.asignadoA, inc.origen, fechaLocal(inc.creada), fechaLocal(inc.resuelta), String(horas).replace('.', ','), inc.solucion, inc.repeticiones ?? 0]);
        }
        const csv = '﻿' + filas.map((f) => f.map(celda).join(';')).join('\r\n') + '\r\n';
        return texto(res, 200, 'text/csv; charset=utf-8', csv, { 'content-disposition': `attachment; filename="incidencias-${new Date().toISOString().slice(0, 10)}.csv"` });
      }
      const r = incidencias.listar(filtros);
      return json(res, 200, { total: r.total, incidencias: r.incidencias.map((i) => incidenciaPublica(i, ctx, b)) });
    }

    if (metodo === 'POST' && ruta === '/api/v1/incidencias') {
      const origen = claves.exigir(req, 'pc');
      const cuerpo = await leerCuerpo(req);
      // Con la clave de las PCs solo se reporta un problema del propio equipo.
      if (origen === 'pc') {
        if (!cuerpo.equipo) throw new ErrorHttp(403, 'Con la clave de las PCs hay que indicar el equipo.');
        delete cuerpo.oficina;
        delete cuerpo.asignadoA;
        delete cuerpo.nueva;
      }
      const r = await incidencias.crear(cuerpo, { origen });
      difundir(r.incidencia, r.nueva ? 'incidencia.creada' : eventoDeCambios(r.cambios), req, r.nueva);
      return json(res, r.nueva ? 201 : 200, { nueva: r.nueva, incidencia: incidenciaPublica(r.incidencia, contexto(), b, true) });
    }

    if ((m = ruta.match(/^\/api\/v1\/incidencias\/(\d{1,9})$/))) {
      if (metodo === 'GET') return json(res, 200, incidenciaPublica(incidencias.obtener(m[1]), contexto(), b, true));
      if (metodo === 'PATCH') {
        const origen = claves.exigir(req);
        const cuerpo = await leerCuerpo(req);
        const r = await incidencias.actualizar(m[1], cuerpo, { origen });
        difundir(r.incidencia, eventoDeCambios(r.cambios), req);
        return json(res, 200, { cambios: r.cambios, incidencia: incidenciaPublica(r.incidencia, contexto(), b, true) });
      }
    }

    if (metodo === 'POST' && (m = ruta.match(/^\/api\/v1\/incidencias\/(\d{1,9})\/comentarios$/))) {
      const origen = claves.exigir(req);
      const inc = await incidencias.comentar(m[1], await leerCuerpo(req), { origen });
      difundir(inc, null, req);
      return json(res, 201, incidenciaPublica(inc, contexto(), b, true));
    }

    if (metodo === 'POST' && (m = ruta.match(/^\/api\/v1\/incidencias\/(\d{1,9})\/resolver$/))) {
      const origen = claves.exigir(req);
      const cuerpo = await leerCuerpo(req);
      const r = await incidencias.actualizar(m[1], { estado: 'resuelta', solucion: cuerpo.solucion, autor: cuerpo.autor, comentario: cuerpo.comentario }, { origen });
      difundir(r.incidencia, eventoDeCambios(r.cambios), req);
      return json(res, 200, incidenciaPublica(r.incidencia, contexto(), b, true));
    }

    if (metodo === 'POST' && ruta === '/api/v1/avisos/prueba') {
      claves.exigir(req);
      if (!notificador.destinos) throw new ErrorHttp(400, 'No hay avisos configurados (WEBHOOK_URL o TELEGRAM_TOKEN + TELEGRAM_CHAT_ID).');
      const enviados = await notificador.enviar('prueba', { id: 0, prioridad: 'baja', titulo: 'Si ves esto, los avisos funcionan', hostname: null, ubicacion: 'Gemelo digital de Agronomía' }, b);
      return json(res, 200, { destinos: notificador.destinos, enviados });
    }

    throw new ErrorHttp(404, 'No existe esa ruta de la API. La lista está en /api/v1.');
  };
}

export { ESTADOS, PRIORIDADES, CATEGORIAS };
