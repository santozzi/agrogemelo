import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copiarPlanta, dentro, modeloInicial, plantillaPasillo, posicionesPcs, reubicarPcs, quitarAmbientesDePiso } from '../public/js/modelo.js';
import { crearMonitor } from '../src/monitor.js';
import { validarModelo } from '../src/validar.js';

const area = ([u0, v0, u1, v1]) => (u1 - u0) * (v1 - v0);
const seSuperponen = (a, b) => a[0] < b[2] - 1e-6 && b[0] < a[2] - 1e-6 && a[1] < b[3] - 1e-6 && b[1] < a[3] - 1e-6;

test('la plantilla llena el piso sin superposiciones', () => {
  const ambs = plantillaPasillo({ largo: 67.7, ancho: 13.5, porLado: 12, prefijo: '3.' });
  assert.equal(ambs.filter((a) => a.tipo === 'oficina').length, 24);
  for (let i = 0; i < ambs.length; i++) for (let j = i + 1; j < ambs.length; j++) assert.ok(!seSuperponen(ambs[i].rect, ambs[j].rect), `${ambs[i].nombre} / ${ambs[j].nombre}`);
  const total = ambs.reduce((s, a) => s + area(a.rect), 0);
  assert.ok(Math.abs(total - 67.7 * 13.5) < 0.5, `área ${total}`);
  assert.equal(ambs.find((a) => a.tipo === 'oficina').nombre, 'Oficina 3.01');
});

test('el modelo inicial es válido', () => {
  assert.doesNotThrow(() => validarModelo(modeloInicial()));
});

test('las posiciones automáticas quedan dentro del ambiente', () => {
  const m = modeloInicial();
  const a = m.ambientes.find((x) => x.tipo === 'oficina');
  for (let i = 0; i < 7; i++) m.pcs.push({ id: `pc${i}`, hostname: `PC${i}`, ambiente: a.id, pos: null });
  const pos = posicionesPcs(m);
  assert.equal(pos.size, 7);
  for (const p of pos.values()) assert.ok(dentro(a.rect, p));
});

test('al reemplazar los ambientes, cada equipo pasa al que ocupa su lugar', () => {
  const m = modeloInicial();
  const a = m.ambientes.find((x) => x.nombre === 'Oficina 1.03');
  m.pcs.push({ id: 'pc', hostname: 'PC', ambiente: a.id, pos: null });
  const previas = posicionesPcs(m);
  quitarAmbientesDePiso(m, 'monoblock', 'p1');
  for (const x of plantillaPasillo({ largo: 67.7, ancho: 13.5, porLado: 6, prefijo: '1.' })) m.ambientes.push({ id: `n-${x.nombre}`, bloque: 'monoblock', piso: 'p1', ...x });
  reubicarPcs(m, previas, 'monoblock', 'p1');
  const nuevo = m.ambientes.find((x) => x.id === m.pcs[0].ambiente);
  assert.ok(nuevo, 'quedó ubicado');
  assert.ok(dentro(nuevo.rect, previas.get('pc')));
});

test('copiar planta adapta los números', () => {
  const m = modeloInicial();
  copiarPlanta(m, 'monoblock', 'p2', 'p5');
  const nombres = m.ambientes.filter((a) => a.piso === 'p5' && a.bloque === 'monoblock').map((a) => a.nombre);
  assert.ok(nombres.includes('Oficina 5.07'));
  assert.ok(!nombres.some((n) => n.includes('2.')));
  assert.doesNotThrow(() => validarModelo(m));
});

test('el monitor informa quién responde y quién no', async () => {
  const pcs = [
    { id: 'a', ip: '10.0.0.1' },
    { id: 'b', ip: '10.0.0.2' },
    { id: 'c', ip: null }
  ];
  let avisos = 0;
  const monitor = crearMonitor({ obtenerPcs: () => pcs, intervaloSeg: 60, hacerPing: async (ip) => ip.endsWith('.1'), alCambiar: () => avisos++ });
  await monitor.ronda();
  const v = monitor.obtener();
  assert.equal(v.a.vivo, true);
  assert.equal(v.b.vivo, false);
  assert.equal(v.c, undefined);
  assert.equal(avisos, 1);
  await monitor.ronda();
  assert.equal(avisos, 1, 'sin cambios no avisa de nuevo');
  monitor.detener();
});
