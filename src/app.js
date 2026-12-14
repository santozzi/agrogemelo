import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { crearAlmacen } from './almacen.js';
import { crearApi } from './api.js';
import { crearClaves } from './claves.js';
import { json, leerCuerpo } from './http.js';
import { crearIncidencias } from './incidencias.js';
import { crearMonitor } from './monitor.js';
import { crearNotificador } from './notificar.js';
import { crearRed } from './red.js';
import { ErrorHttp } from './validar.js';

const TIPOS_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8'
};

export async function crearServidor({
  dirDatos,
  dirPublico,
  dirThree,
  dirScripts = null,
  claveEdicion = '',
  claves: textoClaves = '',
  clavePc = '',
  pingIntervalo = 60,
  hacerPing,
  latidoVigencia = 600,
  notificador = crearNotificador(),
  urlPublica = '',
  autoregistro = true,
  version = ''
} = {}) {
  const claves = crearClaves({ claveEdicion, claves: textoClaves, clavePc });
  const almacen = await crearAlmacen(dirDatos);
  const incidencias = await crearIncidencias(dirDatos, { obtenerModelo: () => almacen.modelo });
  const clientes = new Set();
  const emitir = (evento, datos) => {
    const texto = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`;
    for (const c of clientes) c.write(texto);
  };
  let red;
  const monitor = crearMonitor({
    obtenerPcs: () => almacen.modelo.pcs,
    intervaloSeg: pingIntervalo,
    hacerPing,
    alCambiar: () => red?.revisar()
  });
  red = await crearRed(dirDatos, { monitor, vigenciaSeg: latidoVigencia, alCambiar: (vivos) => emitir('vivos', { vivos }) });

  // Cada vez que cambia el modelo (desde la web o desde la API).
  almacen.alCambiar(({ version: v, modelo, cliente }) => {
    emitir('modelo', { version: v, cliente });
    red.olvidar(new Set(modelo.pcs.map((p) => p.id)));
    monitor.refrescar();
    incidencias
      .alCambiarModelo(modelo)
      .then((cambio) => cambio && emitir('incidencias', { incidencias: incidencias.paraLaWeb() }))
      .catch((e) => console.error('Error al revisar las incidencias:', e));
  });

  const inicio = new Date().toISOString();
  const atenderApi = crearApi({ almacen, incidencias, red, monitor, notificador, claves, emitir, urlPublica, autoregistro, version, inicio });

  // El import map va en línea en index.html: se autoriza por su hash.
  const indice = await readFile(path.join(dirPublico, 'index.html'), 'utf8');
  const importMap = indice.match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1] ?? '';
  const hashImportMap = createHash('sha256').update(importMap).digest('base64');
  const politica = [
    "default-src 'self'",
    `script-src 'self' 'sha256-${hashImportMap}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'"
  ].join('; ');

  async function servirArchivo(req, res, raiz, relativo, { cacheLargo = false, descargar = false } = {}) {
    let rel;
    try {
      rel = decodeURIComponent(relativo);
    } catch {
      throw new ErrorHttp(400, 'Ruta inválida.');
    }
    if (rel.includes('\0')) throw new ErrorHttp(400, 'Ruta inválida.');
    const base = path.resolve(raiz);
    const absoluto = path.resolve(base, '.' + path.posix.normalize('/' + rel));
    if (!absoluto.startsWith(base + path.sep)) throw new ErrorHttp(404, 'No existe.');
    const info = await stat(absoluto).catch(() => null);
    if (!info?.isFile()) throw new ErrorHttp(404, 'No existe.');
    const cabeceras = {
      'content-type': TIPOS_MIME[path.extname(absoluto).toLowerCase()] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': cacheLargo ? 'public, max-age=604800' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin'
    };
    if (absoluto.endsWith('.html')) cabeceras['content-security-policy'] = politica;
    if (descargar) cabeceras['content-disposition'] = `attachment; filename="${path.basename(absoluto)}"`;
    res.writeHead(200, cabeceras);
    if (req.method === 'HEAD') return res.end();
    createReadStream(absoluto).pipe(res);
  }

  function eventos(req, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    clientes.add(res);
    req.on('close', () => clientes.delete(res));
  }

  // Rutas internas de la web.
  async function api(req, res, url) {
    const metodo = req.method;
    const ruta = url.pathname;

    if (ruta === '/api/v1' || ruta.startsWith('/api/v1/')) return atenderApi(req, res, url);

    if (metodo === 'GET' && ruta === '/api/estado') {
      return json(res, 200, {
        ...almacen.obtener(),
        incidencias: incidencias.paraLaWeb(),
        vivos: red.estado(),
        config: {
          edicionProtegida: claves.protegido,
          ping: monitor.activo,
          intervaloPing: pingIntervalo,
          avisos: notificador.destinos,
          version
        }
      });
    }
    if (metodo === 'GET' && ruta === '/api/eventos') return eventos(req, res);
    if (metodo === 'PUT' && ruta === '/api/modelo') {
      claves.exigir(req);
      const cuerpo = await leerCuerpo(req);
      const cliente = typeof req.headers['x-cliente'] === 'string' ? req.headers['x-cliente'].slice(0, 64) : null;
      const r = await almacen.guardarModelo(cuerpo.version, cuerpo.modelo, cliente);
      return json(res, 200, { version: r.version, guardado: r.guardado });
    }
    // Compatibilidad con la primera versión: /api/fallas = abrir incidencia.
    if (metodo === 'POST' && ruta === '/api/fallas') {
      url.pathname = '/api/v1/incidencias';
      return atenderApi(req, res, url);
    }
    throw new ErrorHttp(404, 'No existe esa ruta. La API está en /api/v1.');
  }

  async function atender(req, res) {
    const url = new URL(req.url, 'http://local');
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') return api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new ErrorHttp(405, 'Método no permitido.');
    if (url.pathname.startsWith('/vendor/three/')) {
      const rel = url.pathname.slice('/vendor/three/'.length);
      if (!rel.startsWith('build/') && !rel.startsWith('examples/jsm/')) throw new ErrorHttp(404, 'No existe.');
      return servirArchivo(req, res, dirThree, rel, { cacheLargo: true });
    }
    // Los scripts para instalar en las PCs se bajan desde el propio servidor.
    if (url.pathname.startsWith('/scripts/') && dirScripts) {
      return servirArchivo(req, res, dirScripts, url.pathname.slice('/scripts/'.length), { descargar: true });
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    return servirArchivo(req, res, dirPublico, rel);
  }

  const servidor = http.createServer((req, res) => {
    atender(req, res).catch((e) => {
      const status = e instanceof ErrorHttp ? e.status : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Error interno del servidor.' : e.message });
    });
  });

  const latido = setInterval(() => {
    for (const c of clientes) c.write(': latido\n\n');
  }, 25000);
  latido.unref();

  monitor.iniciar();

  return {
    servidor,
    almacen,
    incidencias,
    monitor,
    red,
    claves,
    async cerrar() {
      monitor.detener();
      clearInterval(latido);
      for (const c of clientes) c.end();
      clientes.clear();
      const cerrado = new Promise((r) => servidor.close(r));
      servidor.closeAllConnections?.();
      await cerrado;
      await Promise.all([almacen.esperar(), incidencias.esperar(), red.cerrar()]);
    }
  };
}
