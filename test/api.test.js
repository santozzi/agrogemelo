import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearServidor } from '../src/app.js';
import { crearNotificador } from '../src/notificar.js';

const raiz = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let dir;
let srv;
let base;
const avisos = [];

async function levantar(opciones = {}, carpeta = dir) {
  const s = await crearServidor({
    dirDatos: carpeta,
    dirPublico: path.join(raiz, 'public'),
    dirThree: path.join(raiz, 'node_modules', 'three'),
    dirScripts: path.join(raiz, 'scripts'),
    pingIntervalo: 0,
    ...opciones
  });
  await new Promise((r) => s.servidor.listen(0, '127.0.0.1', r));
  return { s, url: `http://127.0.0.1:${s.servidor.address().port}` };
}

async function pedir(metodo, ruta, cuerpo, cabeceras = {}, url = base) {
  const r = await fetch(url + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...cabeceras },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
  });
  const texto = await r.text();
  let datos = null;
  try {
    datos = JSON.parse(texto);
  } catch {
    datos = texto;
  }
  return { status: r.status, datos, r };
}

// Un notificador falso que solo anota los avisos.
const notificadorFalso = { destinos: 1, avisar: (evento, inc, enlace) => avisos.push({ evento, inc, enlace }), enviar: async () => 1 };

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'gemelo-'));
  const l = await levantar({ notificador: notificadorFalso, urlPublica: 'http://gemelo.test/' });
  srv = l.s;
  base = l.url;
});

after(async () => {
  await srv.cerrar();
  await rm(dir, { recursive: true, force: true });
});

test('arranca con el edificio de OpenStreetMap y oficinas provisorias', async () => {
  const { status, datos } = await pedir('GET', '/api/estado');
  assert.equal(status, 200);
  assert.equal(datos.version, 1);
  const mono = datos.modelo.bloques.find((b) => b.id === 'monoblock');
  assert.equal(mono.pisos.length, 7);
  assert.ok(datos.modelo.provisorio);
  assert.ok(datos.modelo.ambientes.filter((a) => a.bloque === 'monoblock' && a.piso === 'p2' && a.tipo === 'oficina').length >= 20);
  assert.deepEqual(datos.modelo.pcs, []);
  assert.deepEqual(datos.incidencias, []);
});

test('guardar con una versión vieja da conflicto y uno válido sube la versión', async () => {
  const { datos } = await pedir('GET', '/api/estado');
  const modelo = datos.modelo;
  const oficina = modelo.ambientes.find((a) => a.nombre === 'Oficina 2.05');
  modelo.pcs.push({ id: 'pc-1', hostname: 'AGRO-PC-23', ip: '192.168.6.23', inventario: 'UNS-555', ambiente: oficina.id, pos: null, notas: null });
  const viejo = await pedir('PUT', '/api/modelo', { version: 0, modelo });
  assert.equal(viejo.status, 409);
  const ok = await pedir('PUT', '/api/modelo', { version: datos.version, modelo });
  assert.equal(ok.status, 200);
  assert.equal(ok.datos.version, datos.version + 1);
  const guardado = JSON.parse(await readFile(path.join(dir, 'modelo.json'), 'utf8'));
  assert.equal(guardado.modelo.pcs[0].hostname, 'AGRO-PC-23');
});

test('rechaza un modelo inválido', async () => {
  const { datos } = await pedir('GET', '/api/estado');
  const modelo = structuredClone(datos.modelo);
  modelo.ambientes[0].rect = [5, 0, 2, 3];
  const r = await pedir('PUT', '/api/modelo', { version: datos.version, modelo });
  assert.equal(r.status, 400);
  const otro = structuredClone(datos.modelo);
  otro.pcs[0].ambiente = 'no-existe';
  assert.equal((await pedir('PUT', '/api/modelo', { version: datos.version, modelo: otro })).status, 400);
});

test('ubica un equipo por hostname, IP o inventario', async () => {
  for (const q of ['agro-pc-23', '192.168.6.23', 'UNS-555']) {
    const { datos } = await pedir('GET', `/api/v1/ubicar?q=${encodeURIComponent(q)}`);
    assert.equal(datos.length, 1, q);
    assert.equal(datos[0].ambiente, 'Oficina 2.05');
    assert.equal(datos[0].piso, '2º piso');
    assert.equal(datos[0].texto, 'Oficina 2.05 · 2º piso · Monoblock');
    assert.equal(datos[0].enlace, 'http://gemelo.test/#equipo=AGRO-PC-23');
  }
});

test('la API se describe sola y responde salud', async () => {
  const indice = await pedir('GET', '/api/v1');
  assert.equal(indice.status, 200);
  assert.ok(indice.datos.rutas.some((r) => r.ruta === '/api/v1/incidencias' && r.metodo === 'POST'));
  const salud = await pedir('GET', '/api/v1/salud');
  assert.equal(salud.datos.ok, true);
  assert.equal(salud.datos.equipos, 1);
  assert.equal((await pedir('GET', '/api/v1/no-existe')).status, 404);
});

test('abre una incidencia, la ubica, no la duplica y sube la prioridad', async () => {
  avisos.length = 0;
  const r = await pedir('POST', '/api/v1/incidencias', { equipo: 'AGRO-PC-23', titulo: 'No prende', detalle: 'Ni luces', categoria: 'hardware', reportadoPor: 'Mesa de ayuda' });
  assert.equal(r.status, 201);
  const inc = r.datos.incidencia;
  assert.equal(inc.id, 1);
  assert.equal(inc.estado, 'abierta');
  assert.equal(inc.prioridad, 'media');
  assert.equal(inc.equipo.hostname, 'AGRO-PC-23');
  assert.equal(inc.oficina.nombre, 'Oficina 2.05');
  assert.equal(inc.ubicacionActual, 'Oficina 2.05 · 2º piso · Monoblock');
  assert.equal(inc.enlace, 'http://gemelo.test/#incidencia=1');
  assert.equal(avisos.at(-1).evento, 'incidencia.creada');
  assert.equal(avisos.at(-1).inc.ubicacionActual, 'Oficina 2.05 · 2º piso · Monoblock');

  const otra = await pedir('POST', '/api/v1/incidencias', { equipo: '192.168.6.23', detalle: 'Sigue igual', prioridad: 'Alta' });
  assert.equal(otra.status, 200);
  assert.equal(otra.datos.nueva, false);
  assert.equal(otra.datos.incidencia.id, 1);
  assert.equal(otra.datos.incidencia.prioridad, 'alta');
  assert.equal(otra.datos.incidencia.repeticiones, 1);
  assert.equal(avisos.at(-1).evento, 'incidencia.prioridad');

  const forzada = await pedir('POST', '/api/v1/incidencias', { equipo: 'UNS-555', titulo: 'Además, el monitor', nueva: true });
  assert.equal(forzada.status, 201);
  assert.equal(forzada.datos.incidencia.id, 2);

  assert.equal((await pedir('POST', '/api/v1/incidencias', { equipo: 'NO-EXISTE' })).status, 404);
  assert.equal((await pedir('POST', '/api/v1/incidencias', { titulo: 'sin lugar' })).status, 400);
  assert.equal((await pedir('POST', '/api/v1/incidencias', { equipo: 'AGRO-PC-23', prioridad: 'urgentísima' })).status, 400);
});

test('una incidencia de oficina, sin equipo', async () => {
  const r = await pedir('POST', '/api/v1/incidencias', { oficina: '3.10', titulo: 'No anda la red en la oficina', categoria: 'red' });
  assert.equal(r.status, 201);
  assert.equal(r.datos.incidencia.equipo, null);
  assert.equal(r.datos.incidencia.oficina.nombre, 'Oficina 3.10');
  assert.equal((await pedir('POST', '/api/v1/incidencias', { oficina: 'Oficina 99.99' })).status, 404);
});

test('cambia estado, asigna, comenta y resuelve, con historial', async () => {
  avisos.length = 0;
  const asignada = await pedir('PATCH', '/api/v1/incidencias/1', { estado: 'en curso', asignadoA: 'Sergio', comentario: 'Voy para allá', autor: 'Sergio' });
  assert.equal(asignada.status, 200);
  assert.deepEqual(asignada.datos.cambios.sort(), ['asignada', 'comentario', 'estado']);
  assert.equal(asignada.datos.incidencia.estado, 'en_curso');
  assert.equal(avisos.at(-1).evento, 'incidencia.estado');

  const com = await pedir('POST', '/api/v1/incidencias/1/comentarios', { texto: 'Era la fuente', autor: 'Sergio' });
  assert.equal(com.status, 201);
  assert.equal(com.datos.comentarios, 2);

  const res = await pedir('POST', '/api/v1/incidencias/1/resolver', { solucion: 'Fuente nueva' });
  assert.equal(res.status, 200);
  assert.equal(res.datos.estado, 'resuelta');
  assert.equal(res.datos.solucion, 'Fuente nueva');
  assert.ok(res.datos.resuelta);
  const tipos = res.datos.eventos.map((e) => e.tipo);
  assert.deepEqual(tipos.slice(0, 3), ['creada', 'repetida', 'prioridad']);
  assert.ok(tipos.includes('asignada') && tipos.includes('comentario'));
  assert.equal(tipos.at(-1), 'estado');

  assert.equal((await pedir('PATCH', '/api/v1/incidencias/1', {})).status, 400);
  assert.equal((await pedir('PATCH', '/api/v1/incidencias/999', { estado: 'resuelta' })).status, 404);
  assert.equal((await pedir('PATCH', '/api/v1/incidencias/1', { estado: 'perdida' })).status, 400);
});

test('lista con filtros, exporta CSV y resume', async () => {
  const activas = await pedir('GET', '/api/v1/incidencias');
  assert.deepEqual(
    activas.datos.incidencias.map((i) => i.id),
    [3, 2]
  );
  const todas = await pedir('GET', '/api/v1/incidencias?estado=todas');
  assert.equal(todas.datos.total, 3);
  assert.equal((await pedir('GET', '/api/v1/incidencias?estado=resuelta')).datos.total, 1);
  assert.equal((await pedir('GET', '/api/v1/incidencias?estado=todas&equipo=AGRO-PC-23')).datos.total, 2);
  assert.equal((await pedir('GET', '/api/v1/incidencias?categoria=red')).datos.incidencias[0].id, 3);
  assert.equal((await pedir('GET', '/api/v1/incidencias?piso=p3&bloque=monoblock')).datos.total, 1);
  assert.equal((await pedir('GET', '/api/v1/incidencias?oficina=2.05')).datos.total, 1);
  assert.equal((await pedir('GET', '/api/v1/incidencias?estado=todas&q=fuente')).datos.total, 0);
  assert.equal((await pedir('GET', '/api/v1/incidencias?estado=todas&q=monitor')).datos.total, 1);

  const csv = await pedir('GET', '/api/v1/incidencias.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.r.headers.get('content-type'), /text\/csv/);
  const lineas = csv.datos.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lineas.length, 4);
  assert.match(lineas[0], /^id;estado;prioridad/);
  assert.ok(lineas.some((l) => l.includes('Fuente nueva')));

  const resumen = await pedir('GET', '/api/v1/resumen');
  assert.equal(resumen.datos.incidencias.activas, 2);
  assert.equal(resumen.datos.incidencias.porCategoria.red, 1);
  assert.equal(resumen.datos.incidencias.resueltasUltimos30Dias, 1);
  assert.equal(resumen.datos.incidencias.equiposConMasIncidencias90Dias[0].equipo, 'AGRO-PC-23');
  assert.equal(resumen.datos.equipos.porEstado.falla, 1);
});

test('equipos: alta por PUT, ficha con incidencias y filtros', async () => {
  const alta = await pedir('PUT', '/api/v1/equipos/AGRO-PC-40', { ip: '10.0.0.40', inventario: 'UNS-40', oficina: 'Oficina 4.02' });
  assert.equal(alta.status, 201);
  assert.equal(alta.datos.equipo.ubicacion, 'Oficina 4.02 · 4º piso · Monoblock');
  const cambio = await pedir('PUT', '/api/v1/equipos/agro-pc-40', { oficina: '4.03', notas: 'Impresora compartida' });
  assert.equal(cambio.status, 200);
  assert.equal(cambio.datos.equipo.oficina.nombre, 'Oficina 4.03');
  assert.equal((await pedir('PUT', '/api/v1/equipos/AGRO-PC-40', { ip: '999.1.1.1' })).status, 400);
  assert.equal((await pedir('PUT', '/api/v1/equipos/AGRO-PC-40', { oficina: 'la luna' })).status, 404);
  assert.equal((await pedir('PUT', '/api/v1/equipos/mal%20nombre', {})).status, 400);

  const ficha = await pedir('GET', '/api/v1/equipos/AGRO-PC-23');
  assert.equal(ficha.datos.estado, 'falla');
  assert.equal(ficha.datos.incidencias.length, 2);
  assert.equal((await pedir('GET', '/api/v1/equipos?estado=falla')).datos.total, 1);
  assert.equal((await pedir('GET', '/api/v1/equipos?piso=p4')).datos.equipos[0].hostname, 'AGRO-PC-40');
  const oficinas = await pedir('GET', '/api/v1/oficinas?piso=p2&bloque=monoblock&q=2.05');
  assert.equal(oficinas.datos[0].equipos[0], 'AGRO-PC-23');
  assert.equal(oficinas.datos[0].incidenciasActivas, 1);
});

test('latidos: marcan la PC como viva y registran las nuevas sin ubicar', async () => {
  const l = await pedir('POST', '/api/v1/equipos/AGRO-PC-40/latido', { ip: '10.0.0.41', usuario: 'jperez' });
  assert.equal(l.status, 200);
  assert.equal(l.datos.equipo.estado, 'ok');
  assert.equal(l.datos.equipo.ip, '10.0.0.41');
  assert.equal(l.datos.equipo.conexion.via, 'latido');
  const nueva = await pedir('POST', '/api/v1/equipos/LAB-PC-07/latido', { ip: '10.0.0.77' });
  assert.equal(nueva.status, 201);
  assert.equal(nueva.datos.registrado, true);
  assert.equal(nueva.datos.equipo.oficina, null);
  assert.equal((await pedir('GET', '/api/v1/equipos?sinUbicar=1')).datos.equipos[0].hostname, 'LAB-PC-07');
  const estado = await pedir('GET', '/api/estado');
  const id = estado.datos.modelo.pcs.find((p) => p.hostname === 'AGRO-PC-40').id;
  assert.equal(estado.datos.vivos[id].vivo, true);
});

test('al quitar un equipo del modelo se cancela su incidencia', async () => {
  const { datos } = await pedir('GET', '/api/estado');
  const modelo = structuredClone(datos.modelo);
  modelo.pcs = modelo.pcs.filter((p) => p.hostname !== 'AGRO-PC-23');
  const r = await pedir('PUT', '/api/modelo', { version: datos.version, modelo });
  assert.equal(r.status, 200);
  await srv.incidencias.esperar();
  await new Promise((res) => setTimeout(res, 50));
  const inc = await pedir('GET', '/api/v1/incidencias/2');
  assert.equal(inc.datos.estado, 'cancelada');
  assert.match(inc.datos.eventos.at(-1).texto, /se quitó el equipo/);
});

test('la ruta vieja /api/fallas sigue abriendo incidencias', async () => {
  const r = await pedir('POST', '/api/fallas', { equipo: 'AGRO-PC-40', detalle: 'No imprime' });
  assert.equal(r.status, 201);
  assert.equal(r.datos.incidencia.titulo, 'No imprime');
});

test('sirve la página con CSP, Three.js y los scripts, y no deja salir de las carpetas', async () => {
  const pagina = await fetch(base + '/');
  assert.equal(pagina.status, 200);
  assert.match(pagina.headers.get('content-security-policy'), /script-src 'self' 'sha256-/);
  assert.equal((await fetch(base + '/api.html')).status, 200);
  assert.equal((await fetch(base + '/vendor/three/build/three.module.js')).status, 200);
  assert.equal((await fetch(base + '/vendor/three/package.json')).status, 404);
  const script = await fetch(base + '/scripts/latido.ps1');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-disposition'), /attachment/);
  assert.equal((await fetch(base + '/scripts/..%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/js/..%2f..%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/server.js')).status, 404);
});

test('claves: la web y las integraciones escriben; la de las PCs solo late y reporta', async () => {
  const otroDir = await mkdtemp(path.join(tmpdir(), 'gemelo-clave-'));
  const { s, url } = await levantar({ claveEdicion: 'secreta', claves: 'meshcentral:clave-mesh-123,corta:abc', clavePc: 'clave-de-pcs' }, otroDir);
  const conClave = (k) => ({ 'x-clave': k });
  try {
    const estado = (await pedir('GET', '/api/estado', undefined, {}, url)).datos;
    assert.equal(estado.config.edicionProtegida, true);
    const cuerpo = { version: estado.version, modelo: estado.modelo };
    assert.equal((await pedir('PUT', '/api/modelo', cuerpo, {}, url)).status, 401);
    assert.equal((await pedir('PUT', '/api/modelo', cuerpo, conClave('otra'), url)).status, 401);
    assert.equal((await pedir('PUT', '/api/modelo', cuerpo, conClave('abc'), url)).status, 401);
    assert.equal((await pedir('PUT', '/api/modelo', cuerpo, conClave('clave-de-pcs'), url)).status, 403);
    assert.equal((await pedir('PUT', '/api/modelo', cuerpo, conClave('secreta'), url)).status, 200);

    const alta = await pedir('PUT', '/api/v1/equipos/AGRO-PC-01', { oficina: '1.01' }, { authorization: 'Bearer clave-mesh-123' }, url);
    assert.equal(alta.status, 201);
    const inc = await pedir('POST', '/api/v1/incidencias', { equipo: 'AGRO-PC-01', titulo: 'Agente desconectado' }, conClave('clave-mesh-123'), url);
    assert.equal(inc.status, 201);
    assert.equal(inc.datos.incidencia.origen, 'meshcentral');

    assert.equal((await pedir('POST', '/api/v1/equipos/AGRO-PC-01/latido', {}, {}, url)).status, 401);
    assert.equal((await pedir('POST', '/api/v1/equipos/AGRO-PC-01/latido', {}, conClave('clave-de-pcs'), url)).status, 200);
    const pc = await pedir('POST', '/api/v1/incidencias', { equipo: 'AGRO-PC-01', titulo: 'Se tilda', nueva: true, reportadoPor: 'jperez' }, conClave('clave-de-pcs'), url);
    assert.equal(pc.status, 200, 'con la clave de las PCs no se fuerza una nueva: se suma a la abierta');
    assert.equal(pc.datos.incidencia.repeticiones, 1);
    assert.equal((await pedir('POST', '/api/v1/incidencias', { oficina: '1.02', titulo: 'x' }, conClave('clave-de-pcs'), url)).status, 403);
    assert.equal((await pedir('PATCH', '/api/v1/incidencias/1', { estado: 'resuelta' }, conClave('clave-de-pcs'), url)).status, 403);
    assert.equal((await pedir('GET', '/api/v1/incidencias', undefined, {}, url)).status, 200, 'leer no pide clave');
  } finally {
    await s.cerrar();
    await rm(otroDir, { recursive: true, force: true });
  }
});

test('migra las fallas de la primera versión', async () => {
  const otroDir = await mkdtemp(path.join(tmpdir(), 'gemelo-migra-'));
  await writeFile(
    path.join(otroDir, 'fallas.json'),
    JSON.stringify([
      { id: 'a', pc: 'pc-x', hostname: 'VIEJA', detalle: 'No prende', origen: 'web', creada: '2026-12-01T10:00:00.000Z', resuelta: null },
      { id: 'b', pc: 'pc-y', hostname: 'OTRA', detalle: 'Lenta', origen: 'api', creada: '2026-12-02T10:00:00.000Z', resuelta: '2026-12-03T10:00:00.000Z', nota: 'RAM' }
    ])
  );
  const { s } = await levantar({}, otroDir);
  try {
    const lista = s.incidencias.listar({ estado: 'todas' }).incidencias;
    assert.equal(lista.length, 2);
    assert.equal(lista.find((i) => i.hostname === 'OTRA').solucion, 'RAM');
    // El equipo "pc-x" no está en el modelo nuevo: al primer cambio se cancela.
    assert.equal(lista.find((i) => i.hostname === 'VIEJA').estado, 'abierta');
  } finally {
    await s.cerrar();
    await rm(otroDir, { recursive: true, force: true });
  }
});

test('el notificador arma el texto y lo manda a un webhook', async () => {
  const recibidos = [];
  const receptor = http.createServer(async (req, res) => {
    let cuerpo = '';
    for await (const parte of req) cuerpo += parte;
    recibidos.push(JSON.parse(cuerpo));
    res.end('ok');
  });
  await new Promise((r) => receptor.listen(0, '127.0.0.1', r));
  try {
    const n = crearNotificador({ webhooks: [`http://127.0.0.1:${receptor.address().port}/aviso`] });
    const inc = { id: 7, prioridad: 'alta', titulo: 'No prende', hostname: 'AGRO-PC-23', ubicacionActual: 'Oficina 2.05 · 2º piso · Monoblock', estado: 'abierta', detalle: 'Ni luces', origen: 'web' };
    assert.equal(await n.enviar('incidencia.creada', inc, 'http://gemelo.test/#incidencia=7'), 1);
    assert.equal(recibidos[0].evento, 'incidencia.creada');
    assert.match(recibidos[0].texto, /Nueva incidencia #7 \(alta\): No prende/);
    assert.match(recibidos[0].texto, /AGRO-PC-23 · Oficina 2\.05/);
    assert.equal(recibidos[0].incidencia.id, 7);
  } finally {
    receptor.close();
  }
});
