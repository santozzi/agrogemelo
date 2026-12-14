// Lectura y escritura de los JSON de la carpeta de datos.

import { readFile, writeFile, rename } from 'node:fs/promises';

export async function leerJson(archivo) {
  try {
    return JSON.parse(await readFile(archivo, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`No pude leer ${archivo}: ${e.message}`);
  }
}

// Escribe en un temporal y lo renombra, para no dejar archivos a medias.
export async function escribirJson(archivo, datos) {
  const tmp = `${archivo}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(datos, null, 1), 'utf8');
  await rename(tmp, archivo);
}

// Ejecuta las tareas de a una, en orden, aunque alguna falle.
export function crearFila() {
  let fila = Promise.resolve();
  const enFila = (tarea) => {
    const p = fila.then(tarea);
    fila = p.catch(() => {});
    return p;
  };
  enFila.esperar = () => fila;
  return enFila;
}

export const limpiar = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
