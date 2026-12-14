// Hace ping a los equipos que tienen IP. No decide que un equipo "falla" (de
// noche están apagados): solo informa si responde o no.

import { execFile } from 'node:child_process';
import { IPV4 } from '../public/js/modelo.js';

export function pingSistema(ip) {
  return new Promise((resolve) => {
    if (!IPV4.test(ip)) return resolve(false);
    const windows = process.platform === 'win32';
    const args = windows ? ['-n', '1', '-w', '1000', ip] : ['-c', '1', '-W', '1', ip];
    execFile('ping', args, { timeout: 5000, windowsHide: true }, (error, salida) => {
      if (error?.code === 'ENOENT') return resolve(null);
      // En Windows "host inaccesible" sale con código 0: se mira el TTL.
      resolve(/ttl[=:]/i.test(String(salida)));
    });
  });
}

export function crearMonitor({ obtenerPcs, intervaloSeg, alCambiar, hacerPing = pingSistema, concurrencia = 16 }) {
  const vivos = {};
  let temporizador = null;
  let demora = null;
  let corriendo = false;
  let activo = intervaloSeg > 0;

  async function ronda() {
    if (!activo || corriendo) return;
    corriendo = true;
    try {
      const pcs = obtenerPcs().filter((p) => typeof p.ip === 'string' && IPV4.test(p.ip));
      const ids = new Set(pcs.map((p) => p.id));
      let cambio = false;
      for (const id of Object.keys(vivos)) {
        if (!ids.has(id)) {
          delete vivos[id];
          cambio = true;
        }
      }
      let siguiente = 0;
      let sinPing = false;
      const trabajador = async () => {
        while (siguiente < pcs.length && !sinPing) {
          const pc = pcs[siguiente++];
          const responde = await hacerPing(pc.ip);
          if (responde === null) {
            sinPing = true;
            return;
          }
          const ahora = new Date().toISOString();
          const antes = vivos[pc.id];
          if (!antes || antes.vivo !== responde || antes.ip !== pc.ip) cambio = true;
          vivos[pc.id] = { vivo: responde, ip: pc.ip, comprobado: ahora, visto: responde ? ahora : (antes?.visto ?? null) };
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrencia, pcs.length) }, trabajador));
      if (sinPing) {
        console.warn('No encontré el comando ping: el monitoreo queda apagado.');
        detener();
      }
      if (cambio) alCambiar({ ...vivos });
    } catch (e) {
      console.error('Error en la ronda de ping:', e);
    } finally {
      corriendo = false;
    }
  }

  function detener() {
    activo = false;
    clearInterval(temporizador);
    clearTimeout(demora);
  }

  return {
    iniciar() {
      if (!activo) return;
      ronda();
      temporizador = setInterval(ronda, intervaloSeg * 1000);
      temporizador.unref?.();
    },
    detener,
    // Tras guardar el modelo: revisa pronto las IPs nuevas.
    refrescar() {
      if (!activo) return;
      clearTimeout(demora);
      demora = setTimeout(ronda, 2000);
      demora.unref?.();
    },
    ronda,
    obtener: () => ({ ...vivos }),
    get activo() {
      return activo;
    }
  };
}
