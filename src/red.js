// Conectividad de cada equipo, combinando dos fuentes:
// - el ping que hace el servidor (no siempre cruza las VLAN);
// - los "latidos" que manda la propia PC con scripts/latido.ps1.
// Un latido reciente cuenta como "responde" aunque el ping no llegue.

import path from 'node:path';
import { crearFila, escribirJson, leerJson } from './archivos.js';

export async function crearRed(dir, { monitor, vigenciaSeg = 600, alCambiar = () => {} }) {
  const archivo = path.join(dir, 'latidos.json');
  const latidos = (await leerJson(archivo)) ?? {};
  const enFila = crearFila();
  let pendiente = null;
  let ultimo = '';

  const guardarLuego = () => {
    if (pendiente) return;
    pendiente = setTimeout(() => {
      pendiente = null;
      const copia = { ...latidos };
      enFila(() => escribirJson(archivo, copia)).catch((e) => console.error('No pude guardar los latidos:', e.message));
    }, 15000);
    pendiente.unref?.();
  };

  function estado() {
    const ahora = Date.now();
    const ping = monitor.obtener();
    const res = {};
    for (const id of new Set([...Object.keys(ping), ...Object.keys(latidos)])) {
      const l = latidos[id];
      const p = ping[id];
      const latidoVigente = l && ahora - new Date(l.visto).getTime() < vigenciaSeg * 1000;
      const vivo = latidoVigente || p?.vivo === true ? true : p || l ? false : null;
      const vistos = [l?.visto, p?.visto].filter(Boolean).sort();
      res[id] = {
        vivo,
        visto: vistos.at(-1) ?? null,
        via: latidoVigente ? 'latido' : p ? 'ping' : 'latido',
        ip: l?.ip ?? p?.ip ?? null,
        usuario: l?.usuario ?? null
      };
    }
    return res;
  }

  // Avisa solo si cambió quién responde y quién no.
  function revisar() {
    const e = estado();
    const firma = JSON.stringify(Object.entries(e).map(([id, v]) => [id, v.vivo]).sort());
    if (firma !== ultimo) {
      ultimo = firma;
      alCambiar(e);
    }
  }

  const reloj = setInterval(revisar, 30000);
  reloj.unref?.();

  return {
    estado,
    revisar,
    registrarLatido(id, { ip = null, usuario = null, so = null } = {}) {
      latidos[id] = { visto: new Date().toISOString(), ip, usuario, so };
      guardarLuego();
      revisar();
    },
    olvidar(idsVigentes) {
      let cambio = false;
      for (const id of Object.keys(latidos)) {
        if (!idsVigentes.has(id)) {
          delete latidos[id];
          cambio = true;
        }
      }
      if (cambio) guardarLuego();
    },
    async cerrar() {
      clearInterval(reloj);
      if (pendiente) {
        clearTimeout(pendiente);
        pendiente = null;
        await enFila(() => escribirJson(archivo, { ...latidos }));
      }
      await enFila.esperar();
    }
  };
}
