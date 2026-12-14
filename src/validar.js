import { TIPOS } from '../public/js/modelo.js';

export class ErrorHttp extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

const mal = (mensaje) => new ErrorHttp(400, mensaje);

function texto(v, max, campo, opcional = false) {
  if (v === undefined || v === null || v === '') {
    if (opcional) return;
    throw mal(`Falta ${campo}.`);
  }
  if (typeof v !== 'string' || v.length > max) throw mal(`${campo} no es válido (texto de hasta ${max} caracteres).`);
}

function numero(v, campo, min = -100000, max = 100000) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw mal(`${campo} tiene que ser un número entre ${min} y ${max}.`);
}

function lista(v, max, campo, min = 0) {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw mal(`${campo} tiene que ser una lista de ${min} a ${max} elementos.`);
}

function punto(v, campo) {
  if (!Array.isArray(v) || v.length !== 2) throw mal(`${campo} tiene que ser un par [x, y].`);
  numero(v[0], campo);
  numero(v[1], campo);
}

function unicos(items, campo) {
  const vistos = new Set();
  for (const it of items) {
    texto(it?.id, 80, `el id de ${campo}`);
    if (vistos.has(it.id)) throw mal(`Hay dos ${campo} con el id ${it.id}.`);
    vistos.add(it.id);
  }
}

export function validarModelo(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw mal('Falta el modelo.');
  texto(m.nombre, 200, 'el nombre del modelo', true);
  if (m.provisorio !== undefined && typeof m.provisorio !== 'boolean') throw mal('provisorio tiene que ser verdadero o falso.');

  lista(m.bloques, 30, 'bloques', 1);
  unicos(m.bloques, 'bloques');
  const pisos = new Map();
  for (const b of m.bloques) {
    texto(b.nombre, 120, 'el nombre del bloque');
    punto(b.origen, 'el origen del bloque');
    numero(b.angulo, 'el ángulo del bloque', -360, 360);
    numero(b.alturaPiso, 'la altura de piso', 2, 10);
    lista(b.contorno, 500, 'el contorno del bloque', 3);
    b.contorno.forEach((p) => punto(p, 'un vértice del contorno'));
    lista(b.pisos, 60, 'los pisos del bloque', 1);
    unicos(b.pisos, `pisos del bloque ${b.id}`);
    for (const p of b.pisos) {
      texto(p.nombre, 60, 'el nombre del piso');
      texto(p.corto, 10, 'la abreviatura del piso', true);
    }
    pisos.set(b.id, new Set(b.pisos.map((p) => p.id)));
  }

  if (m.contexto !== undefined) {
    lista(m.contexto, 200, 'contexto');
    for (const c of m.contexto) {
      texto(c.nombre, 120, 'el nombre del edificio vecino', true);
      numero(c.altura, 'la altura del edificio vecino', 0, 200);
      lista(c.contorno, 500, 'el contorno del edificio vecino', 3);
      c.contorno.forEach((p) => punto(p, 'un vértice del contorno'));
    }
  }

  lista(m.ambientes, 20000, 'ambientes');
  unicos(m.ambientes, 'ambientes');
  for (const a of m.ambientes) {
    if (!pisos.get(a.bloque)?.has(a.piso)) throw mal(`El ambiente ${a.id} está en un piso que no existe.`);
    texto(a.nombre, 120, 'el nombre del ambiente');
    if (!Object.hasOwn(TIPOS, a.tipo)) throw mal(`Tipo de ambiente desconocido: ${a.tipo}.`);
    if (!Array.isArray(a.rect) || a.rect.length !== 4) throw mal(`El ambiente ${a.id} no tiene un rectángulo válido.`);
    a.rect.forEach((x) => numero(x, 'una coordenada del ambiente'));
    if (!(a.rect[0] < a.rect[2] && a.rect[1] < a.rect[3])) throw mal(`El ambiente ${a.nombre} tiene medidas inválidas.`);
  }

  const ambientes = new Set(m.ambientes.map((a) => a.id));
  lista(m.pcs, 20000, 'equipos');
  unicos(m.pcs, 'equipos');
  for (const pc of m.pcs) {
    texto(pc.hostname, 80, 'el hostname');
    texto(pc.ip, 45, 'la IP', true);
    texto(pc.inventario, 40, 'el nº de inventario', true);
    texto(pc.notas, 2000, 'las notas', true);
    if (pc.ambiente !== null && pc.ambiente !== undefined && !ambientes.has(pc.ambiente)) throw mal(`El equipo ${pc.hostname} apunta a un ambiente que no existe.`);
    if (pc.pos !== null && pc.pos !== undefined) punto(pc.pos, 'la posición del equipo');
  }
}
