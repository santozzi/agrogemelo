// Plano 2D editable de un piso (SVG en metros). Sirve para cargar la
// distribución real: crear, mover y redimensionar ambientes y ubicar equipos.

import { COLORES_ESTADO, COLORES_TIPO } from './colores.js';
import { dentro, limites, nuevoId, posicionesPcs } from './modelo.js';

const NS = 'http://www.w3.org/2000/svg';
const PASO = 0.25;
const MINIMO = 0.75;
const snap = (x) => Math.round(x / PASO) * PASO;
const r2 = (x) => Math.round(x * 100) / 100;
const fmt = (x) => r2(x).toLocaleString('es-AR', { maximumFractionDigits: 2 });

function el(tag, attrs, padre) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) e.setAttribute(k, v);
  padre?.appendChild(e);
  return e;
}

export function crearPlano(contenedor, { obtener, editar, elegir, estadoPc, oficinasConFalla = () => [], alDobleClic = () => {}, avisar = () => {} }) {
  const svg = el('svg', { class: 'plano', preserveAspectRatio: 'xMidYMin meet' });
  contenedor.appendChild(svg);
  let escala = 10;
  let arrastre = null;
  let visible = false;
  let actual = null;

  function dibujar() {
    if (!visible) return;
    const { modelo, bloqueId, pisoId, seleccion } = obtener();
    svg.replaceChildren();
    actual = null;
    const bloque = modelo?.bloques.find((b) => b.id === bloqueId);
    const piso = bloque?.pisos.find((p) => p.id === pisoId);
    if (!piso) return;
    const ambientes = modelo.ambientes.filter((a) => a.bloque === bloqueId && a.piso === pisoId);
    const posiciones = posicionesPcs(modelo);
    actual = { modelo, bloque, piso, ambientes, posiciones };

    const { minU, maxU, minV, maxV } = limites(bloque.contorno);
    const m = 2.5;
    const vb = [minU - m, minV - m - 2, maxU - minU + 2 * m, maxV - minV + 2 * m + 3];
    svg.setAttribute('viewBox', vb.map(r2).join(' '));
    const caja = contenedor.getBoundingClientRect();
    escala = Math.min(caja.width / vb[2], caja.height / vb[3]) || 10;
    const fs = 12.5 / escala;

    const defs = el('defs', {}, svg);
    const patron = el('pattern', { id: 'grilla', width: 1, height: 1, patternUnits: 'userSpaceOnUse' }, defs);
    el('path', { d: 'M 1 0 L 0 0 0 1', class: 'linea-grilla' }, patron);
    el('rect', { x: vb[0], y: vb[1], width: vb[2], height: vb[3], fill: 'url(#grilla)', class: 'fondo' }, svg);
    el('polygon', { points: bloque.contorno.map((p) => p.join(',')).join(' '), class: 'contorno' }, svg);

    const titulo = el('text', { x: minU, y: minV - 1.1, class: 'titulo-plano', 'font-size': fs * 1.15 }, svg);
    titulo.textContent = `${bloque.nombre} · ${piso.nombre}`;

    const fallas = new Set();
    for (const pc of modelo.pcs) if (estadoPc(pc) === 'falla') fallas.add(pc.ambiente);
    for (const id of oficinasConFalla()) fallas.add(id);

    const capaAmb = el('g', {}, svg);
    for (const a of ambientes) {
      const [u0, v0, u1, v1] = a.rect;
      const elegido = seleccion?.tipo === 'ambiente' && seleccion.id === a.id;
      const g = el('g', { class: `ambiente tipo-${a.tipo}${elegido ? ' elegido' : ''}${fallas.has(a.id) ? ' falla' : ''}`, 'data-id': a.id }, capaAmb);
      el('rect', { x: u0, y: v0, width: u1 - u0, height: v1 - v0, fill: COLORES_TIPO[a.tipo] ?? COLORES_TIPO.otro, class: 'caja' }, g);
      el('title', {}, g).textContent = `${a.nombre} — ${fmt(u1 - u0)} × ${fmt(v1 - v0)} m`;
      const ancho = u1 - u0;
      const tam = Math.max(7 / escala, Math.min(fs, (ancho * 0.9) / Math.max(4, a.nombre.length * 0.56)));
      if (tam * escala >= 7 && (v1 - v0) > tam * 1.2) {
        const t = el('text', { x: (u0 + u1) / 2, y: v0 + Math.min((v1 - v0) / 2, tam * 1.6), 'font-size': tam, class: 'nombre' }, g);
        t.textContent = a.nombre;
        if (a.tipo !== 'circulacion' && (v1 - v0) > tam * 3.2 && ancho * escala > 46) {
          const s = el('text', { x: (u0 + u1) / 2, y: v0 + Math.min((v1 - v0) / 2, tam * 1.6) + tam * 1.15, 'font-size': tam * 0.78, class: 'medidas' }, g);
          s.textContent = `${fmt(u1 - u0)} × ${fmt(v1 - v0)} m`;
        }
      }
    }

    const capaPcs = el('g', {}, svg);
    const lado = Math.max(0.45, 11 / escala);
    for (const pc of modelo.pcs) {
      const p = posiciones.get(pc.id);
      if (!p || !ambientes.some((a) => a.id === pc.ambiente)) continue;
      const estado = estadoPc(pc);
      const elegido = seleccion?.tipo === 'pc' && seleccion.id === pc.id;
      const g = el('g', { class: `pc estado-${estado}${elegido ? ' elegido' : ''}`, 'data-pc': pc.id }, capaPcs);
      el('rect', { x: p[0] - lado / 2, y: p[1] - lado / 2, width: lado, height: lado, rx: lado * 0.2, fill: COLORES_ESTADO[estado] }, g);
      el('title', {}, g).textContent = pc.hostname;
      const t = el('text', { x: p[0], y: p[1] + lado / 2 + fs * 0.85, 'font-size': fs * 0.72, class: 'nombre-pc' }, g);
      t.textContent = pc.hostname;
    }

    const elegido = seleccion?.tipo === 'ambiente' ? ambientes.find((a) => a.id === seleccion.id) : null;
    if (elegido) dibujarManijas(elegido.rect);

    // Norte y escala.
    const angulo = (bloque.angulo * Math.PI) / 180;
    const nu = -Math.sin(angulo);
    const nv = -Math.cos(angulo);
    const cx = maxU + m - 1.2;
    const cy = minV - m + 0.2;
    const brujula = el('g', { class: 'brujula' }, svg);
    el('line', { x1: cx - nu * 0.2, y1: cy + 2.2, x2: cx + nu * 1.6, y2: cy + 2.2 + nv * 1.6 }, brujula);
    const n = el('text', { x: cx + nu * 2.4, y: cy + 2.2 + nv * 2.4 + fs * 0.35, 'font-size': fs }, brujula);
    n.textContent = 'N';
    const ex = minU;
    const ey = maxV + 1.6;
    const escalaG = el('g', { class: 'barra-escala' }, svg);
    el('line', { x1: ex, y1: ey, x2: ex + 5, y2: ey }, escalaG);
    el('line', { x1: ex, y1: ey - 0.25, x2: ex, y2: ey + 0.25 }, escalaG);
    el('line', { x1: ex + 5, y1: ey - 0.25, x2: ex + 5, y2: ey + 0.25 }, escalaG);
    const te = el('text', { x: ex + 5.5, y: ey + fs * 0.35, 'font-size': fs * 0.85 }, escalaG);
    te.textContent = '5 m';
  }

  function dibujarManijas([u0, v0, u1, v1]) {
    const g = el('g', { class: 'manijas' }, svg);
    const grosor = 10 / escala;
    const bordes = { l: [u0, v0, u0, v1], r: [u1, v0, u1, v1], t: [u0, v0, u1, v0], b: [u0, v1, u1, v1] };
    for (const [k, [x1, y1, x2, y2]] of Object.entries(bordes)) {
      el('line', { x1, y1, x2, y2, 'stroke-width': grosor, class: `borde borde-${k}`, 'data-manija': k }, g);
    }
    const s = 9 / escala;
    const esquinas = { tl: [u0, v0], tr: [u1, v0], bl: [u0, v1], br: [u1, v1] };
    for (const [k, [x, y]] of Object.entries(esquinas)) {
      el('rect', { x: x - s / 2, y: y - s / 2, width: s, height: s, class: `esquina esquina-${k}`, 'data-manija': k }, g);
    }
  }

  function aMetros(e) {
    const p = svg.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const r = p.matrixTransform(svg.getScreenCTM().inverse());
    return [r.x, r.y];
  }

  function candidatos(excluir) {
    const us = new Set();
    const vs = new Set();
    for (const a of actual.ambientes) {
      if (a.id === excluir) continue;
      us.add(a.rect[0]).add(a.rect[2]);
      vs.add(a.rect[1]).add(a.rect[3]);
    }
    for (const [u, v] of actual.bloque.contorno) {
      us.add(u);
      vs.add(v);
    }
    return { us: [...us], vs: [...vs] };
  }

  // Imán: se pega a bordes cercanos de otros ambientes; si no, a la grilla.
  function iman(x, lista) {
    const tol = 8 / escala;
    let mejor = null;
    for (const c of lista) if (Math.abs(c - x) <= tol && (mejor === null || Math.abs(c - x) < Math.abs(mejor - x))) mejor = c;
    return mejor ?? snap(x);
  }

  function imanMover(a0, a1, delta, lista) {
    const tol = 8 / escala;
    let mejor = null;
    for (const borde of [a0 + delta, a1 + delta]) {
      for (const c of lista) {
        const d = c - borde;
        if (Math.abs(d) <= tol && (mejor === null || Math.abs(d) < Math.abs(mejor))) mejor = d;
      }
    }
    return mejor !== null ? delta + mejor : snap(a0 + delta) - a0;
  }

  function previa(rect) {
    let p = svg.querySelector('.previa');
    if (!p) p = el('rect', { class: 'previa' }, svg);
    const [u0, v0, u1, v1] = rect;
    p.setAttribute('x', u0);
    p.setAttribute('y', v0);
    p.setAttribute('width', Math.max(0, u1 - u0));
    p.setAttribute('height', Math.max(0, v1 - v0));
    let t = svg.querySelector('.previa-medidas');
    if (!t) t = el('text', { class: 'previa-medidas', 'font-size': 11 / escala }, svg);
    t.setAttribute('x', (u0 + u1) / 2);
    t.setAttribute('y', v0 - 4 / escala);
    t.textContent = `${fmt(u1 - u0)} × ${fmt(v1 - v0)} m`;
  }

  function previaPc([u, v]) {
    let p = svg.querySelector('.previa-pc');
    if (!p) p = el('circle', { class: 'previa-pc', r: Math.max(0.35, 8 / escala) }, svg);
    p.setAttribute('cx', u);
    p.setAttribute('cy', v);
  }

  function ambienteEn(punto) {
    const lista = actual.ambientes.filter((a) => a.tipo !== 'circulacion' && dentro(a.rect, punto));
    // Si hay superpuestos, el más chico (el que está "adentro").
    return lista.sort((a, b) => (a.rect[2] - a.rect[0]) * (a.rect[3] - a.rect[1]) - (b.rect[2] - b.rect[0]) * (b.rect[3] - b.rect[1]))[0] ?? null;
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !actual) return;
    const punto = aMetros(e);
    const manija = e.target.closest('[data-manija]');
    const pcEl = e.target.closest('[data-pc]');
    const ambEl = e.target.closest('[data-id]');
    const { seleccion } = obtener();
    if (manija && seleccion?.tipo === 'ambiente') {
      const a = actual.ambientes.find((x) => x.id === seleccion.id);
      arrastre = { tipo: 'redimensionar', bordes: manija.dataset.manija, id: a.id, inicio: punto, rect0: [...a.rect] };
    } else if (pcEl) {
      const id = pcEl.dataset.pc;
      elegir({ tipo: 'pc', id });
      arrastre = { tipo: 'pc', id, inicio: punto };
    } else if (ambEl) {
      const id = ambEl.dataset.id;
      const a = actual.ambientes.find((x) => x.id === id);
      elegir({ tipo: 'ambiente', id });
      arrastre = { tipo: 'mover', id, inicio: punto, rect0: [...a.rect] };
    } else {
      elegir(null);
      arrastre = { tipo: 'dibujar', inicio: [snap(punto[0]), snap(punto[1])] };
    }
    svg.setPointerCapture(e.pointerId);
  });

  svg.addEventListener('pointermove', (e) => {
    if (!arrastre || !actual) return;
    const [u, v] = aMetros(e);
    const du = u - arrastre.inicio[0];
    const dv = v - arrastre.inicio[1];
    if (!arrastre.movido && Math.hypot(du, dv) * escala < 4) return;
    arrastre.movido = true;
    const { us, vs } = candidatos(arrastre.id);
    if (arrastre.tipo === 'mover') {
      const [u0, v0, u1, v1] = arrastre.rect0;
      const su = imanMover(u0, u1, du, us);
      const sv = imanMover(v0, v1, dv, vs);
      arrastre.rect = [u0 + su, v0 + sv, u1 + su, v1 + sv].map(r2);
      previa(arrastre.rect);
    } else if (arrastre.tipo === 'redimensionar') {
      let [u0, v0, u1, v1] = arrastre.rect0;
      const b = arrastre.bordes;
      if (b.includes('l')) u0 = Math.min(iman(u0 + du, us), u1 - MINIMO);
      if (b.includes('r')) u1 = Math.max(iman(u1 + du, us), u0 + MINIMO);
      if (b.includes('t')) v0 = Math.min(iman(v0 + dv, vs), v1 - MINIMO);
      if (b.includes('b')) v1 = Math.max(iman(v1 + dv, vs), v0 + MINIMO);
      arrastre.rect = [u0, v0, u1, v1].map(r2);
      previa(arrastre.rect);
    } else if (arrastre.tipo === 'dibujar') {
      const [a, c] = arrastre.inicio;
      const fu = iman(u, us);
      const fv = iman(v, vs);
      arrastre.rect = [Math.min(a, fu), Math.min(c, fv), Math.max(a, fu), Math.max(c, fv)].map(r2);
      previa(arrastre.rect);
    } else if (arrastre.tipo === 'pc') {
      arrastre.punto = [r2(u), r2(v)];
      previaPc(arrastre.punto);
    }
  });

  function terminar() {
    const a = arrastre;
    arrastre = null;
    if (!a?.movido || !actual) return;
    const { bloque, piso, posiciones } = actual;
    if (a.tipo === 'mover' && a.rect) {
      const du = a.rect[0] - a.rect0[0];
      const dv = a.rect[1] - a.rect0[1];
      if (!du && !dv) return dibujar();
      editar((m) => {
        const amb = m.ambientes.find((x) => x.id === a.id);
        amb.rect = a.rect;
        for (const pc of m.pcs) {
          const p = posiciones.get(pc.id);
          if (pc.ambiente === a.id && p) pc.pos = [r2(p[0] + du), r2(p[1] + dv)];
        }
      }, 'Mover ambiente');
    } else if (a.tipo === 'redimensionar' && a.rect) {
      editar((m) => {
        const amb = m.ambientes.find((x) => x.id === a.id);
        amb.rect = a.rect;
        for (const pc of m.pcs) if (pc.ambiente === a.id && pc.pos && !dentro(a.rect, pc.pos)) pc.pos = null;
      }, 'Cambiar tamaño');
    } else if (a.tipo === 'dibujar' && a.rect) {
      const [u0, v0, u1, v1] = a.rect;
      if (u1 - u0 < MINIMO || v1 - v0 < MINIMO) return dibujar();
      const id = nuevoId('a');
      const n = actual.ambientes.length + 1;
      editar((m) => {
        m.ambientes.push({ id, bloque: bloque.id, piso: piso.id, nombre: `Ambiente ${n}`, tipo: 'oficina', rect: a.rect });
      }, 'Nuevo ambiente');
      elegir({ tipo: 'ambiente', id });
      alDobleClic({ tipo: 'ambiente', id });
    } else if (a.tipo === 'pc' && a.punto) {
      const destino = ambienteEn(a.punto);
      if (!destino) {
        avisar('Soltá el equipo dentro de una oficina, aula o laboratorio.');
        return dibujar();
      }
      editar((m) => {
        const pc = m.pcs.find((x) => x.id === a.id);
        pc.ambiente = destino.id;
        pc.pos = [snap(a.punto[0]), snap(a.punto[1])];
      }, 'Mover equipo');
    }
  }
  svg.addEventListener('pointerup', terminar);
  svg.addEventListener('pointercancel', () => {
    arrastre = null;
    dibujar();
  });
  svg.addEventListener('dblclick', (e) => {
    const ambEl = e.target.closest('[data-id]');
    if (ambEl) alDobleClic({ tipo: 'ambiente', id: ambEl.dataset.id });
  });

  new ResizeObserver(() => dibujar()).observe(contenedor);

  return {
    dibujar,
    mostrar(si) {
      visible = si;
      if (si) dibujar();
    }
  };
}
