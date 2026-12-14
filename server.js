import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearServidor } from './src/app.js';
import { notificadorDesdeEntorno } from './src/notificar.js';

const raiz = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const numero = (v, defecto) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : defecto);
const { version } = JSON.parse(readFileSync(path.join(raiz, 'package.json'), 'utf8'));
const puerto = numero(env.PUERTO, 8097);
const notificador = notificadorDesdeEntorno(env);

const { servidor, cerrar, claves } = await crearServidor({
  dirDatos: path.resolve(env.DATOS ?? path.join(raiz, 'datos')),
  dirPublico: path.join(raiz, 'public'),
  dirThree: path.join(raiz, 'node_modules', 'three'),
  dirScripts: path.join(raiz, 'scripts'),
  claveEdicion: env.CLAVE_EDICION ?? '',
  claves: env.CLAVES ?? '',
  clavePc: env.CLAVE_PC ?? '',
  pingIntervalo: numero(env.PING_INTERVALO, 60),
  latidoVigencia: numero(env.LATIDO_VIGENCIA, 600),
  autoregistro: !/^(0|no|false)$/i.test(env.AUTORREGISTRO ?? ''),
  urlPublica: env.URL_PUBLICA ?? '',
  notificador,
  version
});

servidor.listen(puerto, () => {
  console.log(`Gemelo digital de Agronomía ${version} escuchando en el puerto ${puerto} (API en /api/v1)`);
  if (!claves.protegido) console.log('Aviso: sin CLAVE_EDICION ni CLAVES, cualquiera en la red puede editar y abrir incidencias.');
  else console.log(`Claves cargadas: ${claves.nombres.join(', ')}`);
  console.log(notificador.destinos ? `Avisos: ${notificador.destinos} destino(s).` : 'Avisos: ninguno (WEBHOOK_URL o TELEGRAM_TOKEN + TELEGRAM_CHAT_ID).');
});

for (const senal of ['SIGINT', 'SIGTERM']) {
  process.on(senal, async () => {
    await cerrar();
    process.exit(0);
  });
}
