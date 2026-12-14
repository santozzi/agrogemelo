// Avisos de incidencias hacia afuera: webhooks genéricos (n8n, Home Assistant,
// un bot propio…) y Telegram. Se configuran por variables de entorno.

const ICONO = { critica: '🟥', alta: '🔴', media: '🟠', baja: '🟡' };
const TITULO = {
  'incidencia.creada': 'Nueva incidencia',
  'incidencia.estado': 'Cambió el estado',
  'incidencia.asignada': 'Incidencia asignada',
  'incidencia.prioridad': 'Subió la prioridad',
  prueba: 'Prueba de avisos'
};

async function postJson(url, cuerpo, intentos = 2) {
  for (let i = 1; i <= intentos; i++) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(6000)
      });
      if (r.ok) return true;
      if (i === intentos) console.error(`Aviso a ${new URL(url).host} respondió ${r.status}`);
    } catch (e) {
      if (i === intentos) console.error(`No pude avisar a ${new URL(url).host}: ${e.message}`);
    }
  }
  return false;
}

export function textoAviso(evento, inc, enlace) {
  const lineas = [`${ICONO[inc.prioridad] ?? '⚠'} ${TITULO[evento] ?? evento} #${inc.id} (${inc.prioridad}): ${inc.titulo}`];
  lineas.push([inc.hostname, inc.ubicacionActual ?? inc.ubicacion].filter(Boolean).join(' · ') || 'Sin ubicación');
  if (evento === 'incidencia.estado') lineas.push(`Estado: ${inc.estado.replace('_', ' ')}${inc.solucion ? ` — ${inc.solucion}` : ''}`);
  if (evento === 'incidencia.asignada') lineas.push(inc.asignadoA ? `Asignada a ${inc.asignadoA}` : 'Quedó sin asignar');
  if (evento === 'incidencia.creada' && inc.detalle && inc.detalle !== inc.titulo) lineas.push(inc.detalle.slice(0, 300));
  if (evento === 'incidencia.creada' && (inc.reportadoPor || inc.origen)) lineas.push(`Reportó: ${[inc.reportadoPor, inc.origen && `(${inc.origen})`].filter(Boolean).join(' ')}`);
  if (enlace) lineas.push(enlace);
  return lineas.join('\n');
}

export function crearNotificador({ webhooks = [], telegram = null } = {}) {
  const destinos = webhooks.length + (telegram ? 1 : 0);

  async function enviar(evento, incidencia, enlace) {
    if (!destinos) return 0;
    const texto = textoAviso(evento, incidencia, enlace);
    const envios = webhooks.map((url) => postJson(url, { evento, texto, enlace, incidencia }));
    if (telegram) {
      envios.push(
        postJson(`https://api.telegram.org/bot${telegram.token}/sendMessage`, {
          chat_id: telegram.chat,
          text: texto,
          disable_web_page_preview: true
        })
      );
    }
    const resultados = await Promise.all(envios);
    return resultados.filter(Boolean).length;
  }

  return {
    destinos,
    // No bloquea la respuesta de la API: el aviso sale en segundo plano.
    avisar(evento, incidencia, enlace) {
      enviar(evento, incidencia, enlace).catch((e) => console.error('Error al avisar:', e));
    },
    enviar
  };
}

// WEBHOOK_URL=https://a,https://b  ·  TELEGRAM_TOKEN y TELEGRAM_CHAT_ID
export function notificadorDesdeEntorno(env = process.env) {
  const webhooks = String(env.WEBHOOK_URL ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
  const telegram = env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID ? { token: env.TELEGRAM_TOKEN.trim(), chat: env.TELEGRAM_CHAT_ID.trim() } : null;
  return crearNotificador({ webhooks, telegram });
}
