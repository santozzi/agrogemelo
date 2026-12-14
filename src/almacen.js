// Guarda el modelo del edificio (bloques, ambientes y equipos) en
// datos/modelo.json, con número de versión y respaldos periódicos.

import { mkdir, readdir, unlink, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { modeloInicial } from '../public/js/modelo.js';
import { crearFila, escribirJson, leerJson } from './archivos.js';
import { ErrorHttp, validarModelo } from './validar.js';

const RESPALDOS = 50;
const CADA_RESPALDO_MS = 10 * 60 * 1000;

export async function crearAlmacen(dir) {
  const dirHistorial = path.join(dir, 'historial');
  await mkdir(dirHistorial, { recursive: true });
  const archivo = path.join(dir, 'modelo.json');
  let doc = await leerJson(archivo);
  if (!doc) {
    doc = { version: 1, guardado: new Date().toISOString(), modelo: modeloInicial() };
    await escribirJson(archivo, doc);
  }
  let ultimoRespaldo = 0;
  const enFila = crearFila();
  const oyentes = [];

  async function respaldar() {
    if (Date.now() - ultimoRespaldo < CADA_RESPALDO_MS) return;
    ultimoRespaldo = Date.now();
    const sello = new Date().toISOString().replace(/[:.]/g, '-');
    await copyFile(archivo, path.join(dirHistorial, `modelo-${sello}-v${doc.version}.json`)).catch(() => {});
    const viejos = (await readdir(dirHistorial)).filter((n) => n.startsWith('modelo-')).sort();
    for (const n of viejos.slice(0, Math.max(0, viejos.length - RESPALDOS))) await unlink(path.join(dirHistorial, n)).catch(() => {});
  }

  async function confirmar(modelo, cliente) {
    const ahora = new Date().toISOString();
    doc = { version: doc.version + 1, guardado: ahora, modelo };
    const copia = doc;
    await enFila(async () => {
      await respaldar();
      await escribirJson(archivo, copia);
    });
    for (const f of oyentes) f({ version: doc.version, modelo, cliente });
    return { version: doc.version, guardado: ahora };
  }

  return {
    obtener: () => ({ version: doc.version, guardado: doc.guardado, modelo: doc.modelo }),
    get modelo() {
      return doc.modelo;
    },

    // Se llama después de cada cambio guardado (desde la web o desde la API).
    alCambiar(f) {
      oyentes.push(f);
    },

    // La web manda el modelo completo junto con la versión que estaba editando.
    async guardarModelo(version, modelo, cliente = null) {
      if (!Number.isInteger(version)) throw new ErrorHttp(400, 'Falta la versión del modelo que estás editando.');
      if (version !== doc.version) throw new ErrorHttp(409, `El modelo cambió mientras lo editabas (ahora va por la versión ${doc.version}).`);
      validarModelo(modelo);
      return confirmar(modelo, cliente);
    },

    // La API cambia el modelo con una función sobre una copia. Si la función no
    // cambió nada, no se guarda.
    async actualizarModelo(cambiar) {
      const copia = structuredClone(doc.modelo);
      const resultado = cambiar(copia);
      if (JSON.stringify(copia) === JSON.stringify(doc.modelo)) return { resultado, version: doc.version, cambio: false };
      validarModelo(copia);
      const r = await confirmar(copia, null);
      return { resultado, version: r.version, cambio: true };
    },

    esperar: () => enFila.esperar()
  };
}
