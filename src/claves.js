// Claves para escribir. Hay dos alcances:
//   total → editar el modelo, abrir y cambiar incidencias, dar de alta equipos.
//           CLAVE_EDICION (la de la web, origen "web") y
//           CLAVES=meshcentral:…,panel:… (una por sistema; su nombre queda como origen).
//   pc    → lo que hacen los scripts instalados en cada PC: mandar latidos y
//           reportar un problema de esa PC. CLAVE_PC (origen "pc").
// La clave de las PCs queda en cada máquina, por eso no sirve para nada más.
// Si no hay claves de alcance total, la escritura queda abierta (solo para probar).

import { createHash, timingSafeEqual } from 'node:crypto';
import { ErrorHttp } from './validar.js';

const huella = (s) => createHash('sha256').update(String(s)).digest();

export function crearClaves({ claveEdicion = '', claves = '', clavePc = '' } = {}) {
  const lista = [];
  if (claveEdicion) lista.push({ nombre: 'web', alcance: 'total', huella: huella(claveEdicion) });
  for (const par of String(claves).split(',')) {
    const i = par.indexOf(':');
    if (i < 1) continue;
    const nombre = par
      .slice(0, i)
      .trim()
      .replace(/[^\w.-]/g, '')
      .slice(0, 40);
    const clave = par.slice(i + 1).trim();
    if (nombre && clave.length >= 8) lista.push({ nombre, alcance: 'total', huella: huella(clave) });
    else if (nombre) console.warn(`La clave de «${nombre}» es demasiado corta (mínimo 8 caracteres): no se usa.`);
  }
  if (clavePc) lista.push({ nombre: 'pc', alcance: 'pc', huella: huella(clavePc) });
  const hayTotal = lista.some((c) => c.alcance === 'total');

  function leer(req) {
    const auth = String(req.headers.authorization ?? '');
    if (/^bearer /i.test(auth)) return auth.slice(7).trim();
    const x = req.headers['x-clave'];
    return typeof x === 'string' && x ? x : null;
  }

  function cual(req) {
    const dada = leer(req);
    if (!dada) return null;
    const h = huella(dada);
    // Se comparan todas para que el tiempo no dependa de cuál coincide.
    let encontrada = null;
    for (const c of lista) if (timingSafeEqual(h, c.huella) && !encontrada) encontrada = c;
    return encontrada;
  }

  return {
    protegido: hayTotal,
    nombres: lista.map((c) => c.nombre),
    // Devuelve el nombre de la clave usada (o null si no hace falta clave).
    exigir(req, alcance = 'total') {
      if (alcance === 'total' && !hayTotal) return null;
      if (alcance === 'pc' && !lista.length) return null;
      const c = cual(req);
      if (!c) throw new ErrorHttp(401, 'Falta la clave o no es correcta (cabecera x-clave o Authorization: Bearer).');
      if (alcance === 'total' && c.alcance !== 'total') throw new ErrorHttp(403, 'Esa clave solo sirve para los scripts de las PCs (latido y reportar).');
      return c.nombre;
    }
  };
}
