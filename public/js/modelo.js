// Funciones puras sobre el modelo del edificio. Las usan el navegador y el
// servidor (por eso no tocan el DOM ni Three.js).
//
// Coordenadas:
// - "mundo": metros en el plano del suelo, x hacia el este y z hacia el sur,
//   con origen en el centro del Monoblock.
// - "locales" de cada bloque: u a lo largo del edificio y v a lo ancho,
//   v = 0 es la fachada norte. Cada bloque tiene su origen y su ángulo.
//   Los ambientes son rectángulos [u0, v0, u1, v1] en estas coordenadas.

export const TIPOS = {
  oficina: 'Oficina',
  aula: 'Aula',
  laboratorio: 'Laboratorio',
  servicio: 'Baños / servicio',
  circulacion: 'Pasillo / escalera',
  otro: 'Otro'
};

export const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

let contador = 0;
export function nuevoId(prefijo = 'x') {
  contador = (contador + 1) % 1296;
  return `${prefijo}-${Date.now().toString(36)}${contador.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export const nombrePiso = (i) => (i === 0 ? 'Planta baja' : `${i}º piso`);
export const cortoPiso = (i) => (i === 0 ? 'PB' : String(i));
export const crearPisos = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: i === 0 ? 'pb' : `p${i}`, nombre: nombrePiso(i), corto: cortoPiso(i) }));

const r2 = (x) => Math.round(x * 100) / 100;
const rect = (u0, v0, u1, v1) => [r2(u0), r2(v0), r2(u1), r2(v1)];

export const dentro = ([u0, v0, u1, v1], [u, v]) => u >= u0 && u <= u1 && v >= v0 && v <= v1;

export function limites(contorno) {
  const us = contorno.map((p) => p[0]);
  const vs = contorno.map((p) => p[1]);
  return { minU: Math.min(...us), maxU: Math.max(...us), minV: Math.min(...vs), maxV: Math.max(...vs) };
}

// Planta típica de un monoblock: pasillo central, oficinas a los dos lados y
// un núcleo con baños y escalera en el medio.
export function plantillaPasillo({ u0 = 0, v0 = 0, largo, ancho, pasillo = 2.4, porLado = 12, nucleo = true, prefijo = '' }) {
  const prof = (ancho - pasillo) / 2;
  const filas = [
    { a: v0, b: v0 + prof },
    { a: v0 + prof + pasillo, b: v0 + ancho }
  ];
  const salida = [{ nombre: 'Pasillo', tipo: 'circulacion', rect: rect(u0, v0 + prof, u0 + largo, v0 + prof + pasillo) }];
  let tramos = [[u0, u0 + largo]];
  if (nucleo && largo > 20) {
    const c = u0 + largo / 2;
    const medio = 2.5;
    tramos = [
      [u0, c - medio],
      [c + medio, u0 + largo]
    ];
    salida.push({ nombre: 'Baños', tipo: 'servicio', rect: rect(c - medio, filas[0].a, c + medio, filas[0].b) });
    salida.push({ nombre: 'Escalera y ascensor', tipo: 'circulacion', rect: rect(c - medio, filas[1].a, c + medio, filas[1].b) });
  }
  const total = tramos.reduce((s, [a, b]) => s + (b - a), 0);
  let n = 1;
  for (const fila of filas) {
    let restantes = Math.max(tramos.length, porLado);
    tramos.forEach(([a, b], k) => {
      const cant = k === tramos.length - 1 ? restantes : Math.max(1, Math.round((porLado * (b - a)) / total));
      restantes -= cant;
      const paso = (b - a) / cant;
      for (let j = 0; j < cant; j++) {
        salida.push({
          nombre: `Oficina ${prefijo}${String(n++).padStart(2, '0')}`,
          tipo: 'oficina',
          rect: rect(a + j * paso, fila.a, a + (j + 1) * paso, fila.b)
        });
      }
    });
  }
  return salida;
}

export const prefijoPiso = (piso) => `${piso.corto ?? piso.id}.`;

// Edificio de partida. Los contornos salen de OpenStreetMap (© colaboradores
// de OpenStreetMap, ODbL): "Agronomía - Monoblock" (way 109899155, 7 niveles)
// y "Agronomía - Anexo" (way 109899152, "Aulas 1, 2, 8, y 9"). La distribución
// interior es provisoria: se corrige desde el plano.
export function modeloInicial() {
  const monoblock = {
    id: 'monoblock',
    nombre: 'Monoblock',
    origen: [-32.79, -10.74],
    angulo: 6.87,
    alturaPiso: 3.3,
    contorno: [
      [0, 0],
      [67.7, 0],
      [67.7, 13.5],
      [0, 13.5]
    ],
    pisos: crearPisos(7)
  };
  const anexo = {
    id: 'anexo',
    nombre: 'Anexo',
    origen: [6.23, -55.1],
    angulo: 6.87,
    alturaPiso: 3.6,
    contorno: [
      [-9, 14.8],
      [0, 14.8],
      [0, 0],
      [34.7, 0],
      [34.7, 43.2],
      [3.7, 43.2],
      [3.7, 22.6],
      [-9, 22.6]
    ],
    pisos: [{ id: 'pb', nombre: 'Planta baja', corto: 'PB' }]
  };
  const ambientes = [];
  let n = 0;
  const agregar = (bloque, piso, a) => ambientes.push({ id: `a-${++n}`, bloque, piso, ...a });
  monoblock.pisos.forEach((p) => {
    for (const a of plantillaPasillo({ largo: 67.7, ancho: 13.5, porLado: 12, prefijo: prefijoPiso(p) })) agregar('monoblock', p.id, a);
  });
  agregar('anexo', 'pb', { nombre: 'Aula 1', tipo: 'aula', rect: [0, 0, 17, 12.4] });
  agregar('anexo', 'pb', { nombre: 'Aula 2', tipo: 'aula', rect: [17.6, 0, 34.7, 12.4] });
  agregar('anexo', 'pb', { nombre: 'Pasillo', tipo: 'circulacion', rect: [0, 12.4, 34.7, 15.2] });
  agregar('anexo', 'pb', { nombre: 'Acceso', tipo: 'circulacion', rect: [-9, 15.2, 3.7, 22.6] });
  agregar('anexo', 'pb', { nombre: 'Aula 8', tipo: 'aula', rect: [3.7, 30.4, 19, 43.2] });
  agregar('anexo', 'pb', { nombre: 'Aula 9', tipo: 'aula', rect: [19.6, 30.4, 34.7, 43.2] });

  return {
    nombre: 'Departamento de Agronomía — UNS',
    provisorio: true,
    bloques: [monoblock, anexo],
    contexto: [
      { nombre: 'Edificio vecino', tipo: 'edificio', altura: 4, contorno: [[-35.12, -37.11], [-23.94, -35.94], [-24.63, -29.46], [-35.81, -30.63]] },
      { nombre: 'Edificio vecino', tipo: 'edificio', altura: 4, contorno: [[54, 13.78], [69.06, 15.9], [70.77, 3.89], [55.71, 1.78]] },
      { nombre: 'Invernadero', tipo: 'invernadero', altura: 3.5, contorno: [[56.57, -2.74], [72.93, -0.66], [76.19, -25.91], [59.83, -28]] }
    ],
    ambientes,
    pcs: []
  };
}

export function indexar(modelo) {
  const bloques = new Map(modelo.bloques.map((b) => [b.id, b]));
  const ambientes = new Map(modelo.ambientes.map((a) => [a.id, a]));
  const pcs = new Map(modelo.pcs.map((p) => [p.id, p]));
  const pcsPorAmbiente = new Map();
  for (const pc of modelo.pcs) {
    if (!ambientes.has(pc.ambiente)) continue;
    if (!pcsPorAmbiente.has(pc.ambiente)) pcsPorAmbiente.set(pc.ambiente, []);
    pcsPorAmbiente.get(pc.ambiente).push(pc);
  }
  const nivel = (bloqueId, pisoId) => bloques.get(bloqueId)?.pisos.findIndex((p) => p.id === pisoId) ?? -1;
  return { bloques, ambientes, pcs, pcsPorAmbiente, nivel };
}

export function describirAmbiente(modelo, ambiente, idx = indexar(modelo)) {
  if (!ambiente) return null;
  const b = idx.bloques.get(ambiente.bloque);
  const piso = b?.pisos.find((p) => p.id === ambiente.piso);
  return {
    ambiente: ambiente.nombre,
    ambienteId: ambiente.id,
    bloque: b?.nombre ?? null,
    bloqueId: ambiente.bloque,
    piso: piso?.nombre ?? null,
    pisoId: ambiente.piso,
    texto: [ambiente.nombre, piso?.nombre, b?.nombre].filter(Boolean).join(' · ')
  };
}

export function describirUbicacion(modelo, pc, idx = indexar(modelo)) {
  return describirAmbiente(modelo, idx.ambientes.get(pc.ambiente), idx);
}

const normal = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

// Coincidencia exacta por id, hostname, IP o nº de inventario.
export function buscarPc(modelo, texto) {
  const t = normal(texto);
  if (!t) return null;
  return modelo.pcs.find((p) => p.id === texto || normal(p.hostname) === t || p.ip === texto.trim() || (p.inventario && normal(p.inventario) === t)) ?? null;
}

export function filtrarPcs(modelo, texto) {
  const t = normal(texto);
  if (!t) return modelo.pcs.slice();
  return modelo.pcs.filter((p) => [p.hostname, p.ip, p.inventario, p.notas].some((v) => normal(v).includes(t)));
}

// Para "¿dónde está?": primero las coincidencias exactas, después las parciales.
export function ubicar(modelo, texto, limite = 10) {
  const idx = indexar(modelo);
  const exacta = buscarPc(modelo, texto);
  const lista = exacta ? [exacta] : filtrarPcs(modelo, texto).slice(0, limite);
  if (!normal(texto)) return [];
  return lista.map((pc) => ({
    id: pc.id,
    hostname: pc.hostname,
    ip: pc.ip || null,
    inventario: pc.inventario || null,
    ...(describirUbicacion(modelo, pc, idx) ?? { texto: 'Sin oficina asignada' })
  }));
}

export function buscarAmbientePorNombre(modelo, nombre) {
  const t = normal(nombre).replace(/^oficina /, '');
  if (!t) return null;
  return modelo.ambientes.find((a) => normal(a.nombre) === t || normal(a.nombre).replace(/^oficina /, '') === t) ?? null;
}

// Puntos donde dibujar n equipos dentro de un ambiente, en grilla.
export function posicionesEnAmbiente([u0, v0, u1, v1], n) {
  const margen = Math.min(0.7, (u1 - u0) / 4, (v1 - v0) / 4);
  const w = Math.max(0.1, u1 - u0 - 2 * margen);
  const d = Math.max(0.1, v1 - v0 - 2 * margen);
  const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt((n * w) / d)) || 1));
  const filas = Math.ceil(n / cols);
  return Array.from({ length: n }, (_, k) => {
    const c = k % cols;
    const f = Math.floor(k / cols);
    return [r2(u0 + margen + (w * (c + 0.5)) / cols), r2(v0 + margen + (d * (f + 0.5)) / filas)];
  });
}

// Posición de cada equipo ubicado: la que se fijó a mano si sigue dentro de su
// ambiente, o una automática.
export function posicionesPcs(modelo) {
  const ambientes = new Map(modelo.ambientes.map((a) => [a.id, a]));
  const grupos = new Map();
  for (const pc of modelo.pcs) {
    if (!ambientes.has(pc.ambiente)) continue;
    if (!grupos.has(pc.ambiente)) grupos.set(pc.ambiente, []);
    grupos.get(pc.ambiente).push(pc);
  }
  const res = new Map();
  for (const [id, pcs] of grupos) {
    const r = ambientes.get(id).rect;
    // Grilla para todos; cada equipo ubicado a mano "ocupa" el lugar libre más
    // cercano, y los automáticos van a los que quedan.
    const libres = posicionesEnAmbiente(r, pcs.length);
    const auto = [];
    for (const pc of pcs) {
      if (!(Array.isArray(pc.pos) && dentro(r, pc.pos))) {
        auto.push(pc);
        continue;
      }
      res.set(pc.id, pc.pos);
      let cerca = 0;
      libres.forEach((p, k) => {
        if (Math.hypot(p[0] - pc.pos[0], p[1] - pc.pos[1]) < Math.hypot(libres[cerca][0] - pc.pos[0], libres[cerca][1] - pc.pos[1])) cerca = k;
      });
      libres.splice(cerca, 1);
    }
    auto.forEach((pc, k) => res.set(pc.id, libres[k]));
  }
  return res;
}

// Después de reemplazar los ambientes de un piso, cada equipo que quedó sin
// ambiente pasa al que ocupa el lugar donde estaba.
export function reubicarPcs(modelo, previas, bloque, piso) {
  const ids = new Set(modelo.ambientes.map((a) => a.id));
  const candidatos = modelo.ambientes.filter((a) => a.bloque === bloque && a.piso === piso && a.tipo !== 'circulacion');
  for (const pc of modelo.pcs) {
    if (ids.has(pc.ambiente)) continue;
    const p = previas.get(pc.id);
    if (!p) continue;
    const destino = candidatos.find((a) => dentro(a.rect, p));
    pc.ambiente = destino ? destino.id : null;
    pc.pos = destino ? p : null;
  }
}

export function quitarAmbientesDePiso(modelo, bloque, piso) {
  const quitados = new Set(modelo.ambientes.filter((a) => a.bloque === bloque && a.piso === piso).map((a) => a.id));
  modelo.ambientes = modelo.ambientes.filter((a) => !quitados.has(a.id));
  return quitados;
}

// Copia la distribución de un piso a otro y adapta los números ("Oficina 2.05"
// pasa a "Oficina 3.05").
export function copiarPlanta(modelo, bloqueId, desdeId, hastaId) {
  const b = modelo.bloques.find((x) => x.id === bloqueId);
  const desde = b.pisos.find((p) => p.id === desdeId);
  const hasta = b.pisos.find((p) => p.id === hastaId);
  const previas = posicionesPcs(modelo);
  const origen = modelo.ambientes.filter((a) => a.bloque === bloqueId && a.piso === desdeId);
  quitarAmbientesDePiso(modelo, bloqueId, hastaId);
  const viejo = new RegExp(`(^|\\s)${prefijoPiso(desde).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  for (const a of origen) {
    modelo.ambientes.push({
      ...a,
      id: nuevoId('a'),
      piso: hastaId,
      rect: [...a.rect],
      nombre: a.nombre.replace(viejo, `$1${prefijoPiso(hasta)}`)
    });
  }
  reubicarPcs(modelo, previas, bloqueId, hastaId);
}
