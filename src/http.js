import { ErrorHttp } from './validar.js';

const MAX_CUERPO = 5 * 1024 * 1024;

export async function leerCuerpo(req) {
  const partes = [];
  let total = 0;
  for await (const parte of req) {
    total += parte.length;
    if (total > MAX_CUERPO) throw new ErrorHttp(413, 'El cuerpo es demasiado grande.');
    partes.push(parte);
  }
  if (!total) return {};
  let datos;
  try {
    datos = JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw new ErrorHttp(400, 'El cuerpo no es JSON válido.');
  }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new ErrorHttp(400, 'El cuerpo tiene que ser un objeto JSON.');
  return datos;
}

export function json(res, status, datos) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(datos));
}

export function texto(res, status, tipo, cuerpo, cabeceras = {}) {
  res.writeHead(status, { 'content-type': tipo, 'cache-control': 'no-store', ...cabeceras });
  res.end(cuerpo);
}
