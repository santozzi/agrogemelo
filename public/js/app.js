import { crearEscena } from './escena3d.js';
import { crearPlano } from './plano.js';
import { COLORES_TIPO, NOMBRES_ESTADO } from './colores.js';
import {
  TIPOS,
  IPV4,
  buscarAmbientePorNombre,
  buscarPc,
  copiarPlanta,
  cortoPiso,
  dentro,
  describirAmbiente,
  describirUbicacion,
  filtrarPcs,
  indexar,
  limites,
  nombrePiso,
  nuevoId,
  plantillaPasillo,
  posicionesPcs,
  prefijoPiso,
  quitarAmbientesDePiso,
  reubicarPcs
} from './modelo.js';

// ---------------------------------------------------------------- utilidades

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const fmt = (x) => (Math.round(x * 100) / 100).toLocaleString('es-AR');
const CLIENTE = Math.random().toString(36).slice(2) + Date.now().toString(36);
const relativo = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
const fechaHora = (iso) => new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function haceCuanto(iso) {
  if (!iso) return '';
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(s);
  if (abs < 45) return 'recién';
  if (abs < 3600) return relativo.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return relativo.format(Math.round(s / 3600), 'hour');
  return relativo.format(Math.round(s / 86400), 'day');
}

function aviso(texto, tipo = 'info', { accion, alAccion, duracion = 5000 } = {}) {
  const div = document.createElement('div');
  div.className = `aviso aviso-${tipo}`;
  div.innerHTML = `<span>${esc(texto)}</span>${accion ? `<button type="button">${esc(accion)}</button>` : ''}`;
  if (accion) {
    div.querySelector('button').addEventListener('click', () => {
      alAccion();
      div.remove();
    });
  }
  $('#avisos').appendChild(div);
  setTimeout(() => div.classList.add('saliendo'), duracion);
  setTimeout(() => div.remove(), duracion + 400);
}

// Cada diálogo es un <dialog> nuevo, así se pueden apilar (por ejemplo, pedir
// la clave mientras está abierto el de abrir una incidencia).
function abrirDialogo({ titulo, html, aceptar = 'Aceptar', peligro = false, ancho = false, alAceptar, alAbrir }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = `dialogo${ancho ? ' ancho' : ''}`;
    d.innerHTML = `<form method="dialog" novalidate>
      <h3>${esc(titulo)}</h3>
      <div class="cuerpo">${html}</div>
      <p class="error-dialogo" hidden></p>
      <menu><button type="button" data-cerrar>Cancelar</button><button type="submit" class="${peligro ? 'peligro' : 'primario'}">${esc(aceptar)}</button></menu>
    </form>`;
    document.body.appendChild(d);
    const f = d.querySelector('form');
    let resultado;
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const error = f.querySelector('.error-dialogo');
      const boton = f.querySelector('[type=submit]');
      error.hidden = true;
      const invalido = [...f.elements].find((x) => x.willValidate && !x.checkValidity());
      if (invalido) {
        error.textContent = invalido.validationMessage;
        error.hidden = false;
        invalido.focus();
        return;
      }
      boton.disabled = true;
      try {
        const r = alAceptar ? await alAceptar(f) : true;
        if (r !== false) {
          resultado = r ?? true;
          d.close();
        }
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
      } finally {
        boton.disabled = false;
      }
    });
    f.querySelector('[data-cerrar]').addEventListener('click', () => d.close());
    d.addEventListener('close', () => {
      d.remove();
      resolve(resultado);
    });
    d.showModal();
    if (alAbrir) alAbrir(f);
    else f.querySelector('.cuerpo input:not([type=checkbox]), .cuerpo textarea, .cuerpo select')?.focus();
  });
}

const confirmar = (titulo, texto, aceptar = 'Sí', peligro = true) =>
  abrirDialogo({ titulo, html: `<p>${esc(texto)}</p>`, aceptar, peligro }).then(Boolean);

// ---------------------------------------------------------------- estado

const E = {
  modelo: null,
  version: 0,
  incidencias: [],
  vivos: {},
  config: {},
  idx: null,
  activas: new Map(), // pcId → incidencias activas
  oficinasFalla: new Map(), // ambienteId → nombre, incidencias de oficina sin equipo
  estados: new Map(),
  vista: '3d',
  piso: null, // { bloque, piso } o null = todo el edificio
  sel: null, // { tipo: 'ambiente' | 'pc', id }
  deshacer: [],
  sinGuardar: false,
  guardando: null,
  otraVez: false,
  temporizador: null,
  sucio3d: false,
  vistas: new Set(),
  clave: localStorage.getItem('gemelo.clave') ?? '',
  seguir: localStorage.getItem('gemelo.seguir') !== 'no',
  nombre: localStorage.getItem('gemelo.nombre') ?? '',
  pendientes: new Set(),
  desconectado: false
};

function estadoPc(pc) {
  if (E.activas.has(pc.id)) return 'falla';
  const v = E.vivos[pc.id];
  if (!v) return 'desconocido';
  return v.vivo ? 'ok' : 'sin_respuesta';
}

const ACTIVA = (inc) => inc.estado === 'abierta' || inc.estado === 'en_curso';
const PRIORIDADES = { critica: 'Crítica', alta: 'Alta', media: 'Media', baja: 'Baja' };
const CATEGORIAS = { hardware: 'Hardware', red: 'Red', software: 'Software', impresora: 'Impresora', otro: 'Otro' };
const ESTADOS_INC = { abierta: 'Abierta', en_curso: 'En curso', resuelta: 'Resuelta', cancelada: 'Cancelada' };
const RANGO_PRIO = { critica: 0, alta: 1, media: 2, baja: 3 };

// Dónde está ahora lo afectado por una incidencia (el equipo puede haberse mudado).
function lugarDe(inc) {
  if (inc.equipo) return E.idx.ambientes.get(E.idx.pcs.get(inc.equipo)?.ambiente) ?? null;
  return E.idx.ambientes.get(inc.ambiente) ?? null;
}

const ambientesDe = (bloque, piso) => E.modelo.ambientes.filter((a) => a.bloque === bloque && a.piso === piso);

function pisoActual() {
  const b = E.piso && E.idx.bloques.get(E.piso.bloque);
  const p = b?.pisos.find((x) => x.id === E.piso.piso);
  return p ? { b, p } : {};
}

// ---------------------------------------------------------------- vistas

const escena = crearEscena($('#vista3d'), {
  alElegir: (s) => seleccionar(s),
  alPasar: mostrarTooltip
});

const plano = crearPlano($('#vistaPlano'), {
  obtener: () => ({ modelo: E.modelo, bloqueId: E.piso?.bloque, pisoId: E.piso?.piso, seleccion: E.sel }),
  editar,
  elegir: (s) => seleccionar(s),
  estadoPc,
  oficinasConFalla: () => E.oficinasFalla.keys(),
  avisar: (t) => aviso(t, 'error'),
  alDobleClic: (s) => {
    seleccionar(s);
    requestAnimationFrame(() => {
      const i = $('#ficha [name=nombre]');
      i?.focus();
      i?.select();
    });
  }
});

function aplicarResaltado() {
  const s = E.sel;
  if (!s) return escena.resaltar(null, null);
  if (s.tipo === 'ambiente') return escena.resaltar(s.id, null);
  escena.resaltar(E.idx.pcs.get(s.id)?.ambiente ?? null, s.id);
}

function reconstruir3d() {
  escena.construir(E.modelo);
  E.sucio3d = false;
  escena.verPiso(E.piso);
  escena.actualizarEstados(E.estados, E.oficinasFalla);
  aplicarResaltado();
}

function modeloCambiado() {
  E.idx = indexar(E.modelo);
  if (E.piso && E.idx.nivel(E.piso.bloque, E.piso.piso) < 0) E.piso = null;
  if (E.sel && !(E.sel.tipo === 'pc' ? E.idx.pcs.has(E.sel.id) : E.idx.ambientes.has(E.sel.id))) E.sel = null;
  calcularEstados();
  if (E.vista === '3d') reconstruir3d();
  else E.sucio3d = true;
  if (E.vista === 'plano' && !E.piso) E.piso = pisoInicialPlano();
  $('#creditos').textContent = `Contornos © colaboradores de OpenStreetMap${E.modelo.provisorio ? ' · Interior provisorio' : ''}`;
  renderTodo();
}

function calcularEstados() {
  E.activas = new Map();
  E.oficinasFalla = new Map();
  for (const inc of E.incidencias) {
    if (!ACTIVA(inc)) continue;
    if (inc.equipo) {
      if (!E.activas.has(inc.equipo)) E.activas.set(inc.equipo, []);
      E.activas.get(inc.equipo).push(inc);
    } else if (E.idx.ambientes.has(inc.ambiente)) {
      E.oficinasFalla.set(inc.ambiente, E.idx.ambientes.get(inc.ambiente).nombre);
    }
  }
  E.estados = new Map(E.modelo.pcs.map((pc) => [pc.id, estadoPc(pc)]));
}

function estadosCambiados() {
  calcularEstados();
  if (!E.sucio3d) escena.actualizarEstados(E.estados, E.oficinasFalla);
  renderIncidencias();
  renderEquipos();
  renderAscensor();
  renderFicha();
  if (E.vista === 'plano') plano.dibujar();
}

function renderTodo() {
  renderIncidencias();
  renderEquipos();
  renderEdificio();
  renderAscensor();
  renderFicha();
  if (E.vista === 'plano') plano.dibujar();
}

function pisoInicialPlano() {
  const s = E.sel;
  const a = s && (s.tipo === 'ambiente' ? E.idx.ambientes.get(s.id) : E.idx.ambientes.get(E.idx.pcs.get(s.id)?.ambiente));
  if (a) return { bloque: a.bloque, piso: a.piso };
  const b = E.modelo.bloques[0];
  return { bloque: b.id, piso: b.pisos[0].id };
}

function cambiarVista(v) {
  if (E.vista === v) return;
  E.vista = v;
  const es3d = v === '3d';
  $$('[data-vista]').forEach((b) => b.classList.toggle('activo', b.dataset.vista === v));
  $('#vista3d').hidden = !es3d;
  $('#vistaPlano').hidden = es3d;
  $('#ayudaPlano').hidden = es3d;
  $('#separar').closest('label').hidden = !es3d;
  $('#tooltip').hidden = true;
  document.body.classList.toggle('en-plano', !es3d);
  escena.activar(es3d);
  if (es3d) {
    if (E.sucio3d) reconstruir3d();
    else {
      escena.verPiso(E.piso);
      aplicarResaltado();
    }
  } else if (!E.piso) {
    E.piso = pisoInicialPlano();
  }
  plano.mostrar(!es3d);
  renderAscensor();
  renderFicha();
  renderEdificio();
}

function irAPiso(sel, { volar = false } = {}) {
  E.piso = sel;
  if (E.vista === '3d') {
    escena.verPiso(sel);
    if (volar && sel) escena.enfocarPiso(sel.bloque, sel.piso);
  } else {
    plano.dibujar();
  }
  renderAscensor();
  renderEdificio();
}

function seleccionar(s) {
  E.sel = s ?? null;
  aplicarResaltado();
  if (E.vista === 'plano') plano.dibujar();
  renderFicha();
  $$('#listaPcs [data-pc]').forEach((b) => b.classList.toggle('elegido', E.sel?.tipo === 'pc' && b.dataset.pc === E.sel.id));
}

function ubicarPc(id) {
  const pc = E.idx.pcs.get(id);
  if (!pc) return;
  const a = E.idx.ambientes.get(pc.ambiente);
  seleccionar({ tipo: 'pc', id });
  if (!a) {
    aviso(`${pc.hostname} no tiene oficina asignada. Asignásela con «Editar».`, 'error');
    return;
  }
  irAPiso({ bloque: a.bloque, piso: a.piso });
  if (E.vista === '3d') escena.enfocarPc(id);
}

function ubicarAmbiente(id) {
  const a = E.idx.ambientes.get(id);
  if (!a) return;
  seleccionar({ tipo: 'ambiente', id });
  irAPiso({ bloque: a.bloque, piso: a.piso });
  if (E.vista === '3d') escena.enfocarAmbiente(id);
}

function mostrarTooltip(obj, x, y) {
  const t = $('#tooltip');
  const pc = obj?.tipo === 'pc' && E.idx.pcs.get(obj.id);
  const a = obj?.tipo === 'ambiente' && E.idx.ambientes.get(obj.id);
  $('#vista3d').style.cursor = pc || a ? 'pointer' : '';
  if (!pc && !a) {
    t.hidden = true;
    return;
  }
  if (pc) {
    const est = E.estados.get(pc.id) ?? 'desconocido';
    t.innerHTML = `<strong>${esc(pc.hostname)}</strong><small><i class="punto est-${est}"></i>${esc(NOMBRES_ESTADO[est])}</small>`;
  } else {
    const n = E.idx.pcsPorAmbiente.get(a.id)?.length ?? 0;
    const u = describirAmbiente(E.modelo, a, E.idx);
    t.innerHTML = `<strong>${esc(a.nombre)}</strong><small>${esc(u.piso)} · ${esc(plural(n, 'equipo', 'equipos'))}</small>`;
  }
  t.hidden = false;
  t.style.left = `${x + 14}px`;
  t.style.top = `${y + 14}px`;
}

// ---------------------------------------------------------------- paneles

function ocupado(contenedor, clave) {
  const activo = document.activeElement;
  if (contenedor.contains(activo) && activo.matches('input, select, textarea')) {
    E.pendientes.add(clave);
    return true;
  }
  return false;
}

function renderAscensor() {
  let html = '';
  for (const b of E.modelo.bloques) {
    html += `<div class="grupo-pisos"><span class="nombre-bloque">${esc(b.nombre)}</span>`;
    for (let i = b.pisos.length - 1; i >= 0; i--) {
      const p = b.pisos[i];
      const activo = E.piso?.bloque === b.id && E.piso.piso === p.id;
      let fallas = 0;
      for (const inc of E.incidencias) {
        if (!ACTIVA(inc)) continue;
        const a = lugarDe(inc);
        if (a?.bloque === b.id && a.piso === p.id) fallas++;
      }
      html += `<button type="button" class="${activo ? 'activo' : ''}" data-acc="ir-piso" data-volar="1" data-bloque="${esc(b.id)}" data-piso="${esc(p.id)}" title="${esc(p.nombre)} · ${esc(b.nombre)}">${esc(p.corto ?? p.nombre)}${fallas ? `<i class="marca-falla">${fallas}</i>` : ''}</button>`;
    }
    html += '</div>';
  }
  if (E.vista === '3d') html += `<button type="button" class="todo ${E.piso ? '' : 'activo'}" data-acc="todo" title="Ver todo el edificio">Todo</button>`;
  $('#ascensor').innerHTML = html;
}

function chipPrioridad(p) {
  return `<span class="chip prio-${esc(p)}">${esc(PRIORIDADES[p] ?? p)}</span>`;
}

function textoLugar(inc) {
  const a = lugarDe(inc);
  return a ? describirAmbiente(E.modelo, a, E.idx) : null;
}

function tarjetaIncidencia(inc) {
  const u = textoLugar(inc);
  const pc = inc.equipo && E.idx.pcs.get(inc.equipo);
  const quien = pc?.hostname ?? inc.hostname;
  return `<article class="tarjeta-falla prio-${esc(inc.prioridad)}" data-acc="ver-incidencia" data-inc="${inc.id}">
      <header><span class="cab-inc"><b class="num">#${inc.id}</b>${chipPrioridad(inc.prioridad)}${inc.estado === 'en_curso' ? '<span class="chip en-curso">En curso</span>' : ''}</span><time title="${esc(fechaHora(inc.creada))}">${esc(haceCuanto(inc.creada))}</time></header>
      <strong class="titulo-inc">${esc(inc.titulo)}</strong>
      <div class="donde">${u ? `<b>${esc(u.ambiente)}</b><span>${quien ? `<span class="mono">${esc(quien)}</span> · ` : ''}${esc(u.piso)} · ${esc(u.bloque)}</span>` : `<em>${quien ? `${esc(quien)} · ` : ''}sin oficina asignada</em>`}</div>
      <small class="meta-inc">${esc(CATEGORIAS[inc.categoria] ?? inc.categoria)}${inc.asignadoA ? ` · a cargo de ${esc(inc.asignadoA)}` : ''}${inc.repeticiones ? ` · reportada ${inc.repeticiones + 1} veces` : ''}</small>
      <footer><button type="button" class="primario" data-acc="ver-incidencia" data-inc="${inc.id}">Ver dónde está</button><button type="button" data-acc="abrir-incidencia" data-inc="${inc.id}">Detalle</button><button type="button" data-acc="resolver" data-inc="${inc.id}">Resuelta</button></footer>
    </article>`;
}

function renderIncidencias() {
  const activas = E.incidencias
    .filter(ACTIVA)
    .sort((a, b) => RANGO_PRIO[a.prioridad] - RANGO_PRIO[b.prioridad] || b.creada.localeCompare(a.creada));
  const cerradas = E.incidencias.filter((i) => !ACTIVA(i)).slice(0, 15);
  const insignia = $('#nIncidencias');
  insignia.hidden = !activas.length;
  insignia.textContent = activas.length;
  insignia.classList.toggle('critica', activas.some((i) => i.prioridad === 'critica'));
  const abiertos = new Set($$('#listaIncidencias details[open]').map((d) => d.dataset.clave));
  let html = '';
  if (!activas.length) {
    html += `<div class="vacio ok"><span class="tilde" aria-hidden="true">✓</span><strong>Sin incidencias abiertas</strong><p>Cuando se reporte un problema, su oficina se pinta de rojo en el edificio y aparece acá.</p></div>`;
  } else {
    const n = (p) => activas.filter((i) => i.prioridad === p).length;
    html += `<div class="resumen">${[
      `<span>${plural(activas.length, 'activa', 'activas')}</span>`,
      n('critica') && `<span class="chip prio-critica">${n('critica')} crítica${n('critica') > 1 ? 's' : ''}</span>`,
      n('alta') && `<span class="chip prio-alta">${n('alta')} alta${n('alta') > 1 ? 's' : ''}</span>`,
      activas.filter((i) => i.estado === 'en_curso').length && `<span class="chip en-curso">${activas.filter((i) => i.estado === 'en_curso').length} en curso</span>`
    ]
      .filter(Boolean)
      .join('')}</div>`;
  }
  for (const inc of activas) html += tarjetaIncidencia(inc);
  if (cerradas.length) {
    html += `<details class="resueltas" data-clave="resueltas" ${abiertos.has('resueltas') ? 'open' : ''}><summary>Cerradas hace poco (${cerradas.length})</summary><ul>${cerradas
      .map(
        (i) =>
          `<li><button type="button" class="enlace-fila" data-acc="abrir-incidencia" data-inc="${i.id}"><span><b>#${i.id}</b> ${esc(i.titulo)}</span><small>${esc(i.hostname ?? textoLugar(i)?.ambiente ?? '')} · ${esc(ESTADOS_INC[i.estado].toLowerCase())} ${esc(haceCuanto(i.resuelta ?? i.actualizada))}${i.solucion ? ` · ${esc(i.solucion)}` : ''}</small></button></li>`
      )
      .join('')}</ul></details>`;
  }
  html += `<div class="pie-incidencias"><button type="button" class="enlace" data-acc="exportar-csv">Exportar a Excel (CSV)</button><a class="enlace" href="api.html" target="_blank" rel="noopener">API para otros sistemas</a></div>`;
  const base = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`;
  html += `<details class="ayuda-api" data-clave="api" ${abiertos.has('api') ? 'open' : ''}><summary>Abrir una incidencia desde otro sistema</summary>
    <p>MeshCentral, el Panel de PCs o cualquier script pueden abrir incidencias. El equipo se busca por hostname, IP o nº de inventario; si ya tiene una abierta, se suma a esa.</p>
    <pre class="mono">Invoke-RestMethod -Method Post -Uri ${esc(base)}api/v1/incidencias \`
  -ContentType 'application/json' \`
  -Body '{"equipo":"AGRO-PC-23","titulo":"No prende","prioridad":"alta"}'${E.config.edicionProtegida ? ' `\n  -Headers @{ "x-clave" = "…" }' : ''}</pre>
    <p>Todas las rutas y ejemplos están en <a href="api.html" target="_blank" rel="noopener">la documentación de la API</a>.</p></details>`;
  $('#listaIncidencias').innerHTML = html;
}

function renderEquipos() {
  const filtro = $('#filtroPcs').value;
  const pcs = E.modelo.pcs;
  if (!pcs.length) {
    $('#resumenPcs').innerHTML = '';
    $('#listaPcs').innerHTML = `<div class="vacio"><strong>Todavía no hay equipos</strong><p>Agregalos de a uno, importalos de un CSV o del Panel de PCs, o probá con equipos de ejemplo.</p><button type="button" data-acc="ejemplos">Cargar equipos de ejemplo</button></div>`;
    return;
  }
  const cuenta = { falla: 0, sin_respuesta: 0, ok: 0, desconocido: 0 };
  let sinUbicar = 0;
  for (const pc of pcs) {
    cuenta[E.estados.get(pc.id) ?? 'desconocido']++;
    if (!E.idx.ambientes.has(pc.ambiente)) sinUbicar++;
  }
  $('#resumenPcs').innerHTML = [
    `<span>${plural(pcs.length, 'equipo', 'equipos')}</span>`,
    cuenta.falla && `<span class="chip est-falla">${cuenta.falla} con falla</span>`,
    cuenta.sin_respuesta && `<span class="chip est-sin_respuesta">${cuenta.sin_respuesta} no responden</span>`,
    cuenta.ok && `<span class="chip est-ok">${cuenta.ok} responden</span>`,
    sinUbicar && `<span class="chip">${sinUbicar} sin ubicar</span>`
  ]
    .filter(Boolean)
    .join('');
  const rango = { falla: 0, sin_respuesta: 1, ok: 2, desconocido: 2 };
  const filas = filtrarPcs(E.modelo, filtro).map((pc) => ({ pc, estado: E.estados.get(pc.id) ?? 'desconocido', u: describirUbicacion(E.modelo, pc, E.idx) }));
  filas.sort(
    (a, b) =>
      rango[a.estado] - rango[b.estado] ||
      (a.u ? 0 : 1) - (b.u ? 0 : 1) ||
      (a.u?.texto ?? '').localeCompare(b.u?.texto ?? '', 'es', { numeric: true }) ||
      a.pc.hostname.localeCompare(b.pc.hostname, 'es', { numeric: true })
  );
  let html = filas.length ? '' : '<p class="tenue relleno">Ningún equipo coincide con el filtro.</p>';
  for (const { pc, estado, u } of filas) {
    const elegido = E.sel?.tipo === 'pc' && E.sel.id === pc.id;
    html += `<button type="button" class="fila-pc${elegido ? ' elegido' : ''}" data-acc="elegir-pc" data-pc="${esc(pc.id)}">
      <i class="punto est-${estado}" title="${esc(NOMBRES_ESTADO[estado])}"></i>
      <span class="nombre mono">${esc(pc.hostname)}</span>
      <small>${u ? `${esc(u.ambiente)} · ${esc(u.piso)}` : '<em>Sin ubicar</em>'}</small>
    </button>`;
  }
  if (pcs.some((p) => p.hostname.startsWith('EJEMPLO-'))) html += `<button type="button" class="enlace" data-acc="quitar-ejemplos">Quitar los equipos de ejemplo</button>`;
  $('#listaPcs').innerHTML = html;
}

function renderEdificio() {
  const cont = $('#pEdificio');
  if (ocupado(cont, 'edificio')) return;
  const m = E.modelo;
  let html = '';
  if (m.provisorio) {
    html += `<div class="nota"><strong>Interior provisorio.</strong> La forma, la ubicación y los niveles salen de OpenStreetMap, pero las oficinas son una plantilla. Corregilas en <em>Plano</em> o con las herramientas de abajo. <button type="button" class="enlace" data-acc="relevado">Ya está relevado</button></div>`;
  }
  for (const b of m.bloques) {
    html += `<section class="bloque">
      <div class="bloque-cab">
        <input name="bloque-nombre" data-bloque="${esc(b.id)}" value="${esc(b.nombre)}" maxlength="120" aria-label="Nombre del bloque">
        <span class="pisos-ctrl"><button type="button" data-acc="menos-piso" data-bloque="${esc(b.id)}" title="Quitar el piso de más arriba">−</button><b>${plural(b.pisos.length, 'piso', 'pisos')}</b><button type="button" data-acc="mas-piso" data-bloque="${esc(b.id)}" title="Agregar un piso arriba">+</button></span>
      </div>
      <label class="campo-chico">Altura de cada piso <input type="number" name="altura" data-bloque="${esc(b.id)}" min="2.4" max="8" step="0.1" value="${b.alturaPiso}"> m</label>
      <ul class="pisos">`;
    for (let i = b.pisos.length - 1; i >= 0; i--) {
      const p = b.pisos[i];
      const ambs = ambientesDe(b.id, p.id);
      const nPcs = ambs.reduce((s, a) => s + (E.idx.pcsPorAmbiente.get(a.id)?.length ?? 0), 0);
      const activo = E.piso?.bloque === b.id && E.piso.piso === p.id;
      html += `<li><button type="button" class="${activo ? 'activo' : ''}" data-acc="ir-piso" data-volar="1" data-bloque="${esc(b.id)}" data-piso="${esc(p.id)}"><span>${esc(p.nombre)}</span><small>${plural(ambs.filter((a) => a.tipo !== 'circulacion').length, 'ambiente', 'ambientes')} · ${plural(nPcs, 'equipo', 'equipos')}</small></button></li>`;
    }
    html += '</ul></section>';
  }
  const { b, p } = pisoActual();
  if (b) {
    html += `<section class="herr-piso"><h4>${esc(p.nombre)} · ${esc(b.nombre)}</h4><div class="botones">
      ${E.vista === '3d' ? '<button type="button" class="primario" data-acc="editar-plano">Editar plano</button>' : ''}
      <button type="button" data-acc="plantilla">Plantilla…</button>
      <button type="button" data-acc="copiar">Copiar a otros pisos…</button>
      <button type="button" class="peligro" data-acc="vaciar">Vaciar piso</button></div></section>`;
  } else {
    html += '<p class="tenue relleno">Elegí un piso (acá o en la botonera de la derecha) para editar su plano.</p>';
  }
  html += `<section class="herr-modelo"><button type="button" data-acc="exportar">Exportar modelo</button><button type="button" data-acc="importar-modelo">Importar modelo…</button></section>`;
  cont.innerHTML = html;
}

function renderFicha() {
  const ficha = $('#ficha');
  if (ocupado(ficha, 'ficha')) return;
  const s = E.sel;
  const pc = s?.tipo === 'pc' && E.idx.pcs.get(s.id);
  const a = s?.tipo === 'ambiente' && E.idx.ambientes.get(s.id);
  ficha.hidden = !pc && !a;
  if (pc) ficha.innerHTML = fichaPc(pc);
  else if (a) ficha.innerHTML = fichaAmbiente(a);
  ficha.classList.toggle('con-falla', Boolean((pc && E.activas.has(pc.id)) || (a && incidenciasDeAmbiente(a.id).length)));
}

function incidenciasDeAmbiente(id) {
  return E.incidencias.filter((i) => ACTIVA(i) && lugarDe(i)?.id === id);
}

function fichaPc(pc) {
  const estado = E.estados.get(pc.id) ?? 'desconocido';
  const u = describirUbicacion(E.modelo, pc, E.idx);
  const incs = E.activas.get(pc.id) ?? [];
  const vivo = E.vivos[pc.id];
  const datos = [
    pc.ip && `<dt>IP</dt><dd class="mono">${esc(pc.ip)}</dd>`,
    pc.inventario && `<dt>Inventario</dt><dd>${esc(pc.inventario)}</dd>`,
    vivo &&
      vivo.vivo !== null &&
      `<dt>Conexión</dt><dd>${vivo.vivo ? 'responde' : 'no responde'}${vivo.via ? ` (${vivo.via === 'latido' ? 'por latido' : 'por ping'})` : ''}${vivo.visto ? ` · visto ${esc(haceCuanto(vivo.visto))}` : ''}</dd>`,
    vivo?.usuario && `<dt>Usuario</dt><dd>${esc(vivo.usuario)}</dd>`,
    pc.notas && `<dt>Notas</dt><dd>${esc(pc.notas)}</dd>`
  ].filter(Boolean);
  return `<div class="ficha-cab"><span class="chip est-${estado}">${esc(NOMBRES_ESTADO[estado])}</span><button type="button" class="cerrar" data-acc="cerrar" aria-label="Cerrar">×</button></div>
    <h2 class="mono">${esc(pc.hostname)}</h2>
    <div class="donde-grande">${
      u
        ? `<span class="pin" aria-hidden="true"></span><div><strong>${esc(u.ambiente)}</strong><small>${esc(u.piso)} · ${esc(u.bloque)}</small></div>`
        : '<div><strong>Sin oficina asignada</strong><small>Editalo para ubicarlo en el edificio.</small></div>'
    }</div>
    ${cajasIncidencias(incs)}
    ${datos.length ? `<dl>${datos.join('')}</dl>` : ''}
    <div class="acciones">
      ${u ? `<button type="button" data-acc="ubicar-pc">${E.vista === '3d' ? 'Acercar' : 'Ver en 3D'}</button>` : ''}
      <button type="button" class="alerta" data-acc="reportar-pc">${incs.length ? 'Otra incidencia' : 'Reportar problema'}</button>
      <button type="button" data-acc="editar-pc">Editar</button>
      <button type="button" class="peligro" data-acc="eliminar-pc">Eliminar</button>
    </div>`;
}

function fichaAmbiente(a) {
  const u = describirAmbiente(E.modelo, a, E.idx);
  const pcs = E.idx.pcsPorAmbiente.get(a.id) ?? [];
  const [u0, v0, u1, v1] = a.rect;
  const edicion = E.vista === 'plano';
  const incs = incidenciasDeAmbiente(a.id);
  return `<div class="ficha-cab"><span class="tipo" style="--c:${COLORES_TIPO[a.tipo]}">${esc(TIPOS[a.tipo])}</span><button type="button" class="cerrar" data-acc="cerrar" aria-label="Cerrar">×</button></div>
    ${edicion ? `<input class="titulo-editable" name="nombre" value="${esc(a.nombre)}" maxlength="120" aria-label="Nombre del ambiente">` : `<h2>${esc(a.nombre)}</h2>`}
    <p class="sub">${esc(u.piso)} · ${esc(u.bloque)} · ${fmt(u1 - u0)} × ${fmt(v1 - v0)} m</p>
    ${cajasIncidencias(incs)}
    ${edicion ? `<label class="campo">Tipo <select name="tipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${k === a.tipo ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>` : ''}
    <h4>Equipos (${pcs.length})</h4>
    ${
      pcs.length
        ? `<ul class="mini-pcs">${pcs
            .map((pc) => `<li><button type="button" data-acc="elegir-pc" data-pc="${esc(pc.id)}"><i class="punto est-${E.estados.get(pc.id)}"></i><span class="mono">${esc(pc.hostname)}</span></button></li>`)
            .join('')}</ul>`
        : '<p class="tenue">Sin equipos.</p>'
    }
    <div class="acciones">
      <button type="button" data-acc="nuevo-pc-aca">+ Equipo acá</button>
      ${edicion ? '' : '<button type="button" class="alerta" data-acc="reportar-amb">Reportar problema</button>'}
      ${
        edicion
          ? `<button type="button" data-acc="dividir-u" title="Partir en dos: izquierda y derecha">Dividir ↔</button><button type="button" data-acc="dividir-v" title="Partir en dos: arriba y abajo">Dividir ↕</button><button type="button" class="peligro" data-acc="eliminar-amb">Eliminar</button>`
          : '<button type="button" data-acc="ver-plano">Ver en plano</button>'
      }
    </div>`;
}

// ---------------------------------------------------------------- edición y guardado

function editar(fn) {
  E.deshacer.push(JSON.stringify(E.modelo));
  if (E.deshacer.length > 60) E.deshacer.shift();
  const r = fn(E.modelo);
  if (r && typeof r === 'object') E.modelo = r;
  modeloCambiado();
  programarGuardado();
}

function deshacer({ silencioso = false } = {}) {
  const previo = E.deshacer.pop();
  if (!previo) return silencioso || aviso('No hay nada para deshacer.');
  E.modelo = JSON.parse(previo);
  modeloCambiado();
  programarGuardado();
  if (!silencioso) aviso('Deshecho.');
}

function marcarGuardado(texto, clase = '') {
  const g = $('#guardado');
  g.textContent = texto;
  g.className = `guardado ${clase}`;
}

function programarGuardado() {
  E.sinGuardar = true;
  marcarGuardado('Sin guardar…', 'pendiente');
  clearTimeout(E.temporizador);
  E.temporizador = setTimeout(guardar, 700);
}

async function pedir(metodo, url, cuerpo) {
  const cabeceras = { 'x-cliente': CLIENTE };
  if (cuerpo !== undefined) cabeceras['content-type'] = 'application/json';
  if (E.clave) cabeceras['x-clave'] = E.clave;
  const r = await fetch(url, { method: metodo, headers: cabeceras, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(datos.error || `Error ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return datos;
}

function pedirClave() {
  return abrirDialogo({
    titulo: 'Clave de edición',
    html: '<p class="tenue">Este gemelo pide una clave para hacer cambios. Queda guardada en este navegador.</p><label>Clave<input type="password" name="clave" required autocomplete="current-password"></label>',
    aceptar: 'Usar clave',
    alAceptar: (f) => {
      E.clave = f.clave.value;
      localStorage.setItem('gemelo.clave', E.clave);
    }
  }).then(Boolean);
}

async function conClave(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.status !== 401) throw e;
    if (!(await pedirClave())) throw e;
    return fn();
  }
}

function guardar() {
  clearTimeout(E.temporizador);
  if (E.guardando) {
    E.otraVez = true;
    return E.guardando;
  }
  if (!E.sinGuardar) return Promise.resolve();
  E.sinGuardar = false;
  marcarGuardado('Guardando…', 'pendiente');
  E.guardando = (async () => {
    try {
      const r = await conClave(() => pedir('PUT', 'api/modelo', { version: E.version, modelo: E.modelo }));
      E.version = r.version;
      marcarGuardado('Guardado ✓', 'ok');
    } catch (e) {
      if (e.status === 409) {
        aviso('Otra persona cambió el modelo al mismo tiempo. Cargué su versión: repetí tu último cambio.', 'error', { duracion: 10000 });
        await cargar();
      } else if (e.status === 400) {
        aviso(`El servidor rechazó el cambio y lo deshice: ${e.message}`, 'error', { duracion: 10000 });
        E.guardando = null;
        deshacer({ silencioso: true });
        return;
      } else {
        E.sinGuardar = true;
        marcarGuardado('Sin guardar', 'error');
        aviso(`No se pudo guardar: ${e.message}`, 'error', { accion: 'Reintentar', alAccion: guardar, duracion: 12000 });
      }
    } finally {
      if (E.guardando) E.guardando = null;
    }
    if (E.otraVez) {
      E.otraVez = false;
      await guardar();
    }
  })();
  return E.guardando;
}

async function cargar() {
  const d = await pedir('GET', 'api/estado');
  E.modelo = d.modelo;
  E.version = d.version;
  E.incidencias = d.incidencias ?? [];
  E.vivos = d.vivos ?? {};
  E.config = d.config ?? {};
  for (const i of E.incidencias) E.vistas.add(i.id);
  E.deshacer = [];
  E.sinGuardar = false;
  marcarGuardado('');
  modeloCambiado();
}

function recibirIncidencias(lista, propia = false) {
  const nuevas = propia ? [] : lista.filter((i) => ACTIVA(i) && !E.vistas.has(i.id));
  for (const i of lista) E.vistas.add(i.id);
  E.incidencias = lista;
  estadosCambiados();
  for (const inc of nuevas) {
    const u = textoLugar(inc);
    aviso(`Incidencia #${inc.id}: ${inc.titulo}${u ? ` — ${u.texto}` : ''}`, 'falla', { accion: 'Ver', alAccion: () => verIncidencia(inc.id), duracion: 10000 });
  }
  if (nuevas.length && E.seguir && !document.querySelector('dialog[open]')) verIncidencia(nuevas[0].id);
}

function conectar() {
  const fuente = new EventSource('api/eventos');
  fuente.addEventListener('open', async () => {
    $('body').classList.remove('desconectado');
    if (E.desconectado && !E.sinGuardar && !E.guardando) await cargar().catch(() => {});
    E.desconectado = false;
  });
  fuente.addEventListener('error', () => {
    E.desconectado = true;
    $('body').classList.add('desconectado');
  });
  fuente.addEventListener('modelo', async (ev) => {
    const d = JSON.parse(ev.data);
    if (d.cliente === CLIENTE || d.version <= E.version) return;
    if (E.sinGuardar || E.guardando) return; // al guardar va a dar conflicto y recargar
    await cargar();
    aviso('El modelo se actualizó con cambios de otra persona.');
  });
  fuente.addEventListener('incidencias', (ev) => {
    const d = JSON.parse(ev.data);
    recibirIncidencias(d.incidencias, d.cliente === CLIENTE);
  });
  fuente.addEventListener('vivos', (ev) => {
    E.vivos = JSON.parse(ev.data).vivos;
    estadosCambiados();
  });
}

// ---------------------------------------------------------------- diálogos

function opcionesAmbientes(seleccionado) {
  let html = '';
  for (const b of E.modelo.bloques) {
    for (const p of b.pisos) {
      const ambs = ambientesDe(b.id, p.id)
        .filter((a) => a.tipo !== 'circulacion')
        .sort((x, y) => x.nombre.localeCompare(y.nombre, 'es', { numeric: true }));
      if (!ambs.length) continue;
      html += `<optgroup label="${esc(b.nombre)} · ${esc(p.nombre)}">${ambs.map((a) => `<option value="${esc(a.id)}" ${a.id === seleccionado ? 'selected' : ''}>${esc(a.nombre)}</option>`).join('')}</optgroup>`;
    }
  }
  return html;
}

function dialogoPc(pc = null, ambienteId = null) {
  return abrirDialogo({
    titulo: pc ? `Editar ${pc.hostname}` : 'Nuevo equipo',
    html: `<label>Hostname<input name="hostname" required maxlength="80" value="${esc(pc?.hostname)}" placeholder="AGRO-PC-01" spellcheck="false" autocomplete="off"></label>
      <div class="fila2">
        <label>IP (para el ping)<input name="ip" maxlength="45" value="${esc(pc?.ip)}" placeholder="192.168.6.20" spellcheck="false" autocomplete="off"></label>
        <label>Nº de inventario<input name="inventario" maxlength="40" value="${esc(pc?.inventario)}" autocomplete="off"></label>
      </div>
      <label>Oficina<select name="ambiente"><option value="">— Sin ubicar —</option>${opcionesAmbientes(pc?.ambiente ?? ambienteId)}</select></label>
      <label>Notas<textarea name="notas" rows="3" maxlength="2000">${esc(pc?.notas)}</textarea></label>`,
    aceptar: pc ? 'Guardar' : 'Agregar',
    alAceptar: (f) => {
      const d = Object.fromEntries(new FormData(f));
      const hostname = d.hostname.trim();
      const ip = d.ip.trim();
      if (!hostname) throw new Error('Falta el hostname.');
      if (ip && !IPV4.test(ip)) throw new Error('La IP no es válida (por ejemplo: 192.168.6.20).');
      const repetido = E.modelo.pcs.find((x) => x.id !== pc?.id && x.hostname.toLowerCase() === hostname.toLowerCase());
      if (repetido) throw new Error(`Ya hay un equipo llamado ${repetido.hostname}.`);
      const datos = { hostname, ip: ip || null, inventario: d.inventario.trim() || null, ambiente: d.ambiente || null, notas: d.notas.trim() || null };
      const id = pc?.id ?? nuevoId('pc');
      editar((m) => {
        const x = m.pcs.find((p) => p.id === id);
        if (!x) return void m.pcs.push({ id, pos: null, ...datos });
        if (x.ambiente !== datos.ambiente) x.pos = null;
        Object.assign(x, datos);
      });
      seleccionar({ tipo: 'pc', id });
    }
  });
}

function opcionesDe(mapa, actual) {
  return Object.entries(mapa)
    .map(([k, v]) => `<option value="${k}" ${k === actual ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
}

function recordarNombre(nombre) {
  const n = String(nombre ?? '').trim().slice(0, 80);
  if (n && n !== E.nombre) {
    E.nombre = n;
    localStorage.setItem('gemelo.nombre', n);
  }
  return n || null;
}

// La API devuelve el equipo como objeto; la lista de la web guarda solo su id.
function normalizarIncidencia(d) {
  const { oficina, ubicacionActual, comentarios, enlace, ...resto } = d;
  return { ...resto, equipo: d.equipo && typeof d.equipo === 'object' ? d.equipo.id : d.equipo, eventos: d.eventos ?? [] };
}

function aplicarIncidencia(d) {
  const inc = normalizarIncidencia(d);
  E.vistas.add(inc.id);
  const i = E.incidencias.findIndex((x) => x.id === inc.id);
  if (i >= 0) E.incidencias[i] = inc;
  else E.incidencias.unshift(inc);
  estadosCambiados();
  return inc;
}

async function obtenerIncidencia(id) {
  const local = E.incidencias.find((i) => i.id === Number(id));
  if (local) return local;
  try {
    return normalizarIncidencia(await pedir('GET', `api/v1/incidencias/${Number(id)}`));
  } catch (e) {
    aviso(e.status === 404 ? `No existe la incidencia #${id}.` : e.message, 'error');
    return null;
  }
}

function cerrarDialogos() {
  $$('dialog[open]').forEach((d) => d.close());
}

async function verIncidencia(id) {
  const inc = await obtenerIncidencia(id);
  if (!inc) return;
  cerrarDialogos();
  if (inc.equipo && E.idx.pcs.has(inc.equipo)) return ubicarPc(inc.equipo);
  const a = lugarDe(inc);
  if (a) return ubicarAmbiente(a.id);
  aviso(`La incidencia #${inc.id} no tiene una ubicación en el edificio.`, 'error');
}

function cajasIncidencias(incs) {
  return incs
    .map(
      (inc) => `<div class="caja-falla">
        <div class="caja-cab"><span><b>#${inc.id}</b> ${chipPrioridad(inc.prioridad)}${inc.estado === 'en_curso' ? ' <span class="chip en-curso">En curso</span>' : ''}</span><small title="${esc(fechaHora(inc.creada))}">${esc(haceCuanto(inc.creada))}</small></div>
        <strong>${esc(inc.titulo)}</strong>
        ${inc.detalle && inc.detalle !== inc.titulo ? `<p>${esc(inc.detalle)}</p>` : ''}
        <small>${esc([inc.reportadoPor && `Reportó ${inc.reportadoPor}`, inc.origen && `vía ${inc.origen}`, inc.asignadoA && `a cargo de ${inc.asignadoA}`].filter(Boolean).join(' · '))}</small>
        <div class="botones-caja"><button type="button" data-acc="abrir-incidencia" data-inc="${inc.id}">Detalle</button><button type="button" data-acc="resolver" data-inc="${inc.id}">Resuelta</button></div>
      </div>`
    )
    .join('');
}

function dialogoIncidencia({ pcId = null, ambienteId = null } = {}) {
  const pc = pcId && E.idx.pcs.get(pcId);
  const amb = !pc && ambienteId && E.idx.ambientes.get(ambienteId);
  const previa = pc && E.activas.get(pc.id)?.[0];
  const hayPcs = E.modelo.pcs.length > 0;
  const elegir = !pc && !amb;
  let titulo = 'Nueva incidencia';
  if (pc) titulo = `Nueva incidencia en ${pc.hostname}`;
  else if (amb) titulo = `Nueva incidencia en ${amb.nombre}`;
  return abrirDialogo({
    titulo,
    html: `${
      elegir
        ? `<div class="segmentado-form" role="radiogroup" aria-label="¿Qué tiene el problema?">
          <label><input type="radio" name="sobre" value="equipo" ${hayPcs ? 'checked' : 'disabled'}> Un equipo</label>
          <label><input type="radio" name="sobre" value="oficina" ${hayPcs ? '' : 'checked'}> Una oficina (la red, la impresora…)</label>
        </div>
        <label data-para="equipo" ${hayPcs ? '' : 'hidden'}>Equipo<input name="equipo" ${hayPcs ? 'required' : ''} list="listaEquipos" placeholder="Hostname, IP o nº de inventario" spellcheck="false" autocomplete="off"></label>
        <datalist id="listaEquipos">${E.modelo.pcs.map((p) => `<option value="${esc(p.hostname)}">${esc(describirUbicacion(E.modelo, p, E.idx)?.texto ?? 'Sin ubicar')}</option>`).join('')}</datalist>
        <label data-para="oficina" ${hayPcs ? 'hidden' : ''}>Oficina<select name="oficina">${opcionesAmbientes(E.sel?.tipo === 'ambiente' ? E.sel.id : null)}</select></label>`
        : ''
    }
      <label>¿Qué pasa?<input name="titulo" required maxlength="140" placeholder="No prende, no tiene red, no imprime…" autocomplete="off"></label>
      <label>Más detalle <small>(opcional)</small><textarea name="detalle" rows="3" maxlength="2000" placeholder="Desde cuándo, qué mensaje sale, quién avisó…"></textarea></label>
      <div class="fila3">
        <label>Categoría<select name="categoria">${opcionesDe(CATEGORIAS, 'otro')}</select></label>
        <label>Prioridad<select name="prioridad">${opcionesDe(PRIORIDADES, 'media')}</select></label>
        <label>Tu nombre<input name="autor" maxlength="80" value="${esc(E.nombre)}" autocomplete="name"></label>
      </div>
      ${previa ? `<label class="check"><input type="checkbox" name="nueva"> Es otro problema: no sumarlo a la incidencia #${previa.id} («${esc(previa.titulo)}»)</label>` : ''}`,
    aceptar: 'Abrir incidencia',
    peligro: true,
    alAbrir: (f) => {
      if (elegir) {
        f.addEventListener('change', (ev) => {
          if (ev.target.name !== 'sobre') return;
          const modo = ev.target.value;
          f.querySelector('[data-para=equipo]').hidden = modo !== 'equipo';
          f.querySelector('[data-para=oficina]').hidden = modo !== 'oficina';
          f.equipo.required = modo === 'equipo';
        });
      }
      (elegir && hayPcs ? f.equipo : f.titulo).focus();
    },
    alAceptar: async (f) => {
      const d = Object.fromEntries(new FormData(f));
      if (E.sinGuardar || E.guardando) await guardar();
      const cuerpo = {
        titulo: d.titulo.trim(),
        detalle: d.detalle,
        categoria: d.categoria,
        prioridad: d.prioridad,
        reportadoPor: recordarNombre(d.autor),
        nueva: d.nueva === 'on',
        origen: 'web'
      };
      if (pc) cuerpo.equipo = pc.id;
      else if (amb) cuerpo.oficina = amb.id;
      else if (d.sobre === 'oficina') cuerpo.oficina = d.oficina;
      else cuerpo.equipo = d.equipo.trim();
      const r = await conClave(() => pedir('POST', 'api/v1/incidencias', cuerpo));
      const inc = aplicarIncidencia(r.incidencia);
      if (!r.nueva) aviso(`Se sumó a la incidencia #${inc.id}, que ya estaba abierta.`);
      setTimeout(() => verIncidencia(inc.id));
    }
  });
}

function historial(inc) {
  const TIPO = { creada: 'Abierta', repetida: 'Reportada otra vez', estado: 'Estado', prioridad: 'Prioridad', categoria: 'Categoría', asignada: 'Asignación', comentario: 'Comentario', titulo: 'Título', detalle: 'Detalle' };
  return [...inc.eventos]
    .reverse()
    .map(
      (e) => `<li class="ev-${esc(e.tipo)}"><div><b>${esc(TIPO[e.tipo] ?? e.tipo)}</b> <small>${esc(fechaHora(e.fecha))}${e.autor ? ` · ${esc(e.autor)}` : ''}${e.origen ? ` · ${esc(e.origen)}` : ''}</small></div>${e.texto ? `<p>${esc(e.texto)}</p>` : ''}</li>`
    )
    .join('');
}

async function dialogoDetalle(id) {
  const inc = await obtenerIncidencia(id);
  if (!inc) return;
  const u = textoLugar(inc);
  const pc = inc.equipo && E.idx.pcs.get(inc.equipo);
  const asignados = [...new Set(E.incidencias.map((i) => i.asignadoA).filter(Boolean))];
  return abrirDialogo({
    titulo: `Incidencia #${inc.id}`,
    ancho: true,
    html: `<div class="inc-cab">${chipPrioridad(inc.prioridad)}<span class="chip estado-${esc(inc.estado)}">${esc(ESTADOS_INC[inc.estado])}</span><small>Abierta ${esc(haceCuanto(inc.creada))} (${esc(fechaHora(inc.creada))})${inc.reportadoPor ? ` por ${esc(inc.reportadoPor)}` : ''}${inc.origen ? ` vía ${esc(inc.origen)}` : ''}${inc.repeticiones ? ` · reportada ${inc.repeticiones + 1} veces` : ''}</small></div>
      <div class="donde-inc"><span class="pin" aria-hidden="true"></span><div><strong>${esc(u?.ambiente ?? 'Sin ubicación')}</strong><small>${esc([pc?.hostname ?? inc.hostname, u?.piso, u?.bloque].filter(Boolean).join(' · '))}</small></div>${u ? `<button type="button" data-acc="ver-incidencia" data-inc="${inc.id}">Ver dónde está</button>` : ''}</div>
      <label>Título<input name="titulo" required maxlength="140" value="${esc(inc.titulo)}"></label>
      <label>Detalle<textarea name="detalle" rows="2" maxlength="2000">${esc(inc.detalle)}</textarea></label>
      <div class="fila3">
        <label>Estado<select name="estado">${opcionesDe(ESTADOS_INC, inc.estado)}</select></label>
        <label>Prioridad<select name="prioridad">${opcionesDe(PRIORIDADES, inc.prioridad)}</select></label>
        <label>Categoría<select name="categoria">${opcionesDe(CATEGORIAS, inc.categoria)}</select></label>
      </div>
      <div class="fila2">
        <label>A cargo de<input name="asignadoA" maxlength="80" value="${esc(inc.asignadoA)}" list="listaAsignados" autocomplete="off"></label>
        <label>Tu nombre<input name="autor" maxlength="80" value="${esc(E.nombre)}" autocomplete="name"></label>
      </div>
      <datalist id="listaAsignados">${asignados.map((a) => `<option value="${esc(a)}">`).join('')}</datalist>
      <label>Qué se hizo / solución<textarea name="solucion" rows="2" maxlength="2000" placeholder="Se cambió la fuente, se reinstaló…">${esc(inc.solucion)}</textarea></label>
      <label>Agregar un comentario<textarea name="comentario" rows="2" maxlength="2000" placeholder="Queda en el historial"></textarea></label>
      <h4 class="sub-dialogo">Historial</h4>
      <ol class="historial">${historial(inc)}</ol>`,
    aceptar: 'Guardar',
    alAceptar: async (f) => {
      const d = Object.fromEntries(new FormData(f));
      const cambios = {};
      for (const campo of ['titulo', 'detalle', 'estado', 'prioridad', 'categoria']) if (d[campo].trim() !== (inc[campo] ?? '')) cambios[campo] = d[campo].trim();
      if (d.asignadoA.trim() !== (inc.asignadoA ?? '')) cambios.asignadoA = d.asignadoA.trim();
      if (d.solucion.trim() !== (inc.solucion ?? '')) cambios.solucion = d.solucion.trim();
      if (d.comentario.trim()) cambios.comentario = d.comentario.trim();
      if (!Object.keys(cambios).length) return true;
      cambios.autor = recordarNombre(d.autor);
      const r = await conClave(() => pedir('PATCH', `api/v1/incidencias/${inc.id}`, cambios));
      aplicarIncidencia(r.incidencia);
      aviso(`Incidencia #${inc.id} actualizada.`, 'ok');
    }
  });
}

async function dialogoResolver(id) {
  const inc = await obtenerIncidencia(id);
  if (!inc) return;
  return abrirDialogo({
    titulo: `Resolver #${inc.id}: ${inc.titulo}`,
    html: `<label>¿Qué se hizo? <small>(opcional)</small><textarea name="solucion" rows="2" maxlength="2000" placeholder="Se cambió la fuente, se reinstaló…">${esc(inc.solucion)}</textarea></label>
      <label>Tu nombre<input name="autor" maxlength="80" value="${esc(E.nombre)}" autocomplete="name"></label>`,
    aceptar: 'Marcar resuelta',
    alAceptar: async (form) => {
      const d = Object.fromEntries(new FormData(form));
      const r = await conClave(() => pedir('POST', `api/v1/incidencias/${inc.id}/resolver`, { solucion: d.solucion, autor: recordarNombre(d.autor) }));
      aplicarIncidencia(r);
      aviso(`Incidencia #${inc.id} resuelta.`, 'ok');
    }
  });
}

// Enlaces directos (#incidencia=12, #equipo=AGRO-PC-23, #oficina=…): los usan
// los avisos de Telegram y los webhooks.
function seguirEnlace() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!['incidencia', 'equipo', 'oficina'].some((k) => h.has(k))) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (h.has('incidencia')) {
    // Una activa: se vuela a su oficina. Una cerrada: se abre con su historial.
    const id = Number(h.get('incidencia'));
    const inc = E.incidencias.find((i) => i.id === id);
    if (inc && ACTIVA(inc)) verIncidencia(id);
    else dialogoDetalle(id);
  } else if (h.has('equipo')) {
    const pc = buscarPc(E.modelo, h.get('equipo'));
    if (pc) ubicarPc(pc.id);
    else aviso(`No encontré el equipo ${h.get('equipo')}.`, 'error');
  } else {
    const a = E.idx.ambientes.get(h.get('oficina')) ?? buscarAmbientePorNombre(E.modelo, h.get('oficina'));
    if (a) ubicarAmbiente(a.id);
    else aviso(`No encontré la oficina ${h.get('oficina')}.`, 'error');
  }
}

function leerImportacion(texto) {
  const t = texto.trim();
  if (!t) return [];
  const limpio = (x, max) => String(x ?? '').trim().slice(0, max);
  if (t.startsWith('[') || t.startsWith('{')) {
    let datos;
    try {
      datos = JSON.parse(t);
    } catch {
      throw new Error('El JSON no es válido.');
    }
    const lista = Array.isArray(datos) ? datos : (datos.equipos ?? datos.items ?? []);
    return lista
      .filter((x) => x && (x.hostname || x.nombre))
      .map((x) => ({
        hostname: limpio(x.hostname ?? x.nombre, 80),
        ip: IPV4.test(String(x.ip ?? '')) ? x.ip : '',
        inventario: limpio(x.nro_inventario ?? x.inventario, 40),
        oficina: limpio(x.ubicacion ?? x.oficina ?? x.ambiente, 120),
        notas: limpio(x.notas, 2000)
      }));
  }
  const lineas = t.split(/\r?\n/).filter((l) => l.trim());
  const sep = [';', '\t', ','].find((s) => lineas[0].includes(s)) ?? ';';
  const partir = (l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  let columnas = ['hostname', 'ip', 'inventario', 'oficina', 'notas'];
  const primera = partir(lineas[0]).map((c) => c.toLowerCase());
  if (primera.includes('hostname')) {
    const alias = { nro_inventario: 'inventario', ubicacion: 'oficina', ubicación: 'oficina', ambiente: 'oficina' };
    columnas = primera.map((c) => alias[c] ?? c);
    lineas.shift();
  }
  return lineas
    .map((l) => Object.fromEntries(partir(l).map((v, i) => [columnas[i], v])))
    .filter((o) => o.hostname)
    .map((o) => ({
      hostname: limpio(o.hostname, 80),
      ip: IPV4.test(o.ip ?? '') ? o.ip : '',
      inventario: limpio(o.inventario, 40),
      oficina: limpio(o.oficina, 120),
      notas: limpio(o.notas, 2000)
    }));
}

function dialogoImportar() {
  return abrirDialogo({
    titulo: 'Importar equipos',
    ancho: true,
    html: `<p class="tenue">Pegá un CSV con las columnas <code>hostname;ip;inventario;oficina</code> (con o sin encabezado) o el JSON de equipos del Panel de PCs. La oficina se busca por nombre: «Oficina 2.05» o «2.05».</p>
      <textarea name="texto" rows="9" class="mono" spellcheck="false" placeholder="AGRO-PC-01;192.168.6.21;UNS-12345;Oficina 2.05"></textarea>
      <label class="archivo">…o elegí un archivo <input type="file" name="archivo" accept=".csv,.txt,.json"></label>
      <label class="check"><input type="checkbox" name="actualizar" checked> Actualizar los que ya existen (mismo hostname)</label>`,
    aceptar: 'Importar',
    alAbrir: (f) => {
      f.archivo.addEventListener('change', async () => {
        const a = f.archivo.files[0];
        if (a) f.texto.value = await a.text();
      });
      f.texto.focus();
    },
    alAceptar: (f) => {
      const filas = leerImportacion(f.texto.value);
      if (!filas.length) throw new Error('No encontré equipos en el texto.');
      const actualizar = f.actualizar.checked;
      const cuenta = { nuevos: 0, actualizados: 0, omitidos: 0, sinOficina: 0 };
      editar((m) => {
        for (const fila of filas) {
          const amb = fila.oficina ? buscarAmbientePorNombre(m, fila.oficina) : null;
          if (fila.oficina && !amb) cuenta.sinOficina++;
          const existente = m.pcs.find((p) => p.hostname.toLowerCase() === fila.hostname.toLowerCase());
          if (!existente) {
            m.pcs.push({ id: nuevoId('pc'), hostname: fila.hostname, ip: fila.ip || null, inventario: fila.inventario || null, ambiente: amb?.id ?? null, pos: null, notas: fila.notas || null });
            cuenta.nuevos++;
          } else if (!actualizar) {
            cuenta.omitidos++;
          } else {
            if (fila.ip) existente.ip = fila.ip;
            if (fila.inventario) existente.inventario = fila.inventario;
            if (amb && existente.ambiente !== amb.id) {
              existente.ambiente = amb.id;
              existente.pos = null;
            }
            cuenta.actualizados++;
          }
        }
      });
      aviso(
        `Importación: ${cuenta.nuevos} nuevos, ${cuenta.actualizados} actualizados${cuenta.omitidos ? `, ${cuenta.omitidos} omitidos` : ''}${cuenta.sinOficina ? `, ${cuenta.sinOficina} con oficina no reconocida (quedan sin ubicar)` : ''}.`,
        'ok',
        { duracion: 10000 }
      );
    }
  });
}

function dialogoPlantilla() {
  const { b, p } = pisoActual();
  if (!b) return aviso('Elegí un piso primero.', 'error');
  const lim = limites(b.contorno);
  const largo = lim.maxU - lim.minU;
  const ancho = lim.maxV - lim.minV;
  const n = ambientesDe(b.id, p.id).length;
  const rectangular = b.contorno.length === 4;
  return abrirDialogo({
    titulo: `Plantilla para ${p.nombre} · ${b.nombre}`,
    html: `<p class="tenue">Arma un pasillo a lo largo (${fmt(largo)} m) con oficinas a los dos lados.${rectangular ? '' : ' Este bloque no es rectangular: la plantilla usa el rectángulo que lo envuelve.'}${
      n ? ` <strong>Reemplaza los ${n} ambientes de este piso</strong>; cada equipo pasa a la oficina que quede en su lugar.` : ''
    }</p>
      <div class="fila2"><label>Oficinas por lado<input type="number" name="porLado" min="1" max="60" value="12" required></label>
      <label>Ancho del pasillo (m)<input type="number" name="pasillo" min="1" max="6" step="0.1" value="2.4" required></label></div>
      <label class="check"><input type="checkbox" name="nucleo" ${largo > 20 ? 'checked' : 'disabled'}> Núcleo en el medio con baños y escalera</label>`,
    aceptar: 'Aplicar',
    peligro: n > 0,
    alAceptar: (f) => {
      const porLado = Number(f.porLado.value);
      const pasillo = Number(f.pasillo.value);
      if (!(porLado >= 1 && porLado <= 60)) throw new Error('Oficinas por lado: entre 1 y 60.');
      if (!(pasillo >= 1 && pasillo < ancho - 2)) throw new Error('El pasillo es demasiado ancho para este bloque.');
      editar((m) => {
        const previas = posicionesPcs(m);
        quitarAmbientesDePiso(m, b.id, p.id);
        for (const a of plantillaPasillo({ u0: lim.minU, v0: lim.minV, largo, ancho, pasillo, porLado, nucleo: f.nucleo.checked, prefijo: prefijoPiso(p) })) {
          m.ambientes.push({ id: nuevoId('a'), bloque: b.id, piso: p.id, ...a });
        }
        reubicarPcs(m, previas, b.id, p.id);
      });
    }
  });
}

function dialogoCopiar() {
  const { b, p } = pisoActual();
  if (!b) return aviso('Elegí un piso primero.', 'error');
  const otros = b.pisos.filter((x) => x.id !== p.id);
  if (!otros.length) return aviso('Este bloque tiene un solo piso.', 'error');
  return abrirDialogo({
    titulo: `Copiar la planta de ${p.nombre}`,
    html: `<p class="tenue">Reemplaza los ambientes de los pisos marcados por una copia de este. Los números se adaptan («Oficina ${esc(prefijoPiso(p))}05» pasa a «Oficina 3.05») y cada equipo pasa a la oficina que quede en su lugar.</p>
      <div class="lista-checks">${otros.map((x) => `<label class="check"><input type="checkbox" name="piso" value="${esc(x.id)}" checked> ${esc(x.nombre)} <small>(${plural(ambientesDe(b.id, x.id).length, 'ambiente', 'ambientes')})</small></label>`).join('')}</div>`,
    aceptar: 'Copiar',
    peligro: true,
    alAceptar: (f) => {
      const ids = new FormData(f).getAll('piso');
      if (!ids.length) throw new Error('Marcá al menos un piso.');
      editar((m) => {
        for (const id of ids) copiarPlanta(m, b.id, p.id, id);
      });
      aviso(`Planta copiada a ${plural(ids.length, 'piso', 'pisos')}.`, 'ok');
    }
  });
}

// ---------------------------------------------------------------- acciones

function soltarPcsDe(m, ambientes) {
  for (const pc of m.pcs) {
    if (ambientes.has(pc.ambiente)) {
      pc.ambiente = null;
      pc.pos = null;
    }
  }
}

async function vaciarPiso() {
  const { b, p } = pisoActual();
  if (!b) return;
  const ambs = ambientesDe(b.id, p.id);
  const pcs = ambs.reduce((s, a) => s + (E.idx.pcsPorAmbiente.get(a.id)?.length ?? 0), 0);
  if (!(await confirmar(`Vaciar ${p.nombre}`, `Se borran ${plural(ambs.length, 'ambiente', 'ambientes')}${pcs ? ` y ${plural(pcs, 'equipo queda', 'equipos quedan')} sin ubicar` : ''}. Se puede deshacer con Ctrl+Z.`, 'Vaciar'))) return;
  editar((m) => soltarPcsDe(m, quitarAmbientesDePiso(m, b.id, p.id)));
}

function agregarPiso(bloqueId) {
  editar((m) => {
    const b = m.bloques.find((x) => x.id === bloqueId);
    const i = b.pisos.length;
    let id = i === 0 ? 'pb' : `p${i}`;
    while (b.pisos.some((x) => x.id === id)) id = nuevoId('p');
    b.pisos.push({ id, nombre: nombrePiso(i), corto: cortoPiso(i) });
  });
}

async function quitarPiso(bloqueId) {
  const b = E.idx.bloques.get(bloqueId);
  if (b.pisos.length === 1) return aviso('Un bloque necesita al menos un piso.', 'error');
  const p = b.pisos.at(-1);
  const ambs = ambientesDe(b.id, p.id);
  if (ambs.length) {
    const pcs = ambs.reduce((s, a) => s + (E.idx.pcsPorAmbiente.get(a.id)?.length ?? 0), 0);
    if (!(await confirmar(`Quitar ${p.nombre}`, `Tiene ${plural(ambs.length, 'ambiente', 'ambientes')}${pcs ? ` y ${plural(pcs, 'equipo', 'equipos')}` : ''}. Los ambientes se borran y los equipos quedan sin ubicar.`, 'Quitar piso'))) return;
  }
  editar((m) => {
    const bb = m.bloques.find((x) => x.id === bloqueId);
    const pp = bb.pisos.pop();
    soltarPcsDe(m, quitarAmbientesDePiso(m, bb.id, pp.id));
  });
}

function dividir(eje) {
  const id = E.sel?.id;
  const a = E.idx.ambientes.get(id);
  if (!a) return;
  const [u0, v0, u1, v1] = a.rect;
  if ((eje === 'u' ? u1 - u0 : v1 - v0) < 1.5) return aviso('Es demasiado chico para dividirlo.', 'error');
  const nuevo = nuevoId('a');
  editar((m) => {
    const previas = posicionesPcs(m);
    const x = m.ambientes.find((z) => z.id === id);
    const mitad = Math.round(((eje === 'u' ? u0 + u1 : v0 + v1) / 2) * 4) / 4;
    const otro = { ...x, id: nuevo, nombre: `${x.nombre} (2)` };
    if (eje === 'u') {
      x.rect = [u0, v0, mitad, v1];
      otro.rect = [mitad, v0, u1, v1];
    } else {
      x.rect = [u0, v0, u1, mitad];
      otro.rect = [u0, mitad, u1, v1];
    }
    m.ambientes.push(otro);
    for (const pc of m.pcs) {
      const p = pc.ambiente === id && previas.get(pc.id);
      if (!p) continue;
      pc.pos = p;
      if (!dentro(x.rect, p)) pc.ambiente = nuevo;
    }
  });
}

async function eliminarAmbiente(id) {
  const a = E.idx.ambientes.get(id);
  if (!a) return;
  const n = E.idx.pcsPorAmbiente.get(id)?.length ?? 0;
  if (n && !(await confirmar(`Eliminar ${a.nombre}`, `${plural(n, 'equipo queda', 'equipos quedan')} sin ubicar.`, 'Eliminar'))) return;
  editar((m) => {
    m.ambientes = m.ambientes.filter((x) => x.id !== id);
    soltarPcsDe(m, new Set([id]));
  });
  seleccionar(null);
}

async function eliminarPc(id) {
  const pc = E.idx.pcs.get(id);
  if (!pc) return;
  if (!(await confirmar(`Eliminar ${pc.hostname}`, 'Se quita el equipo del gemelo (si tenía una incidencia abierta, se cancela). Se puede deshacer con Ctrl+Z.', 'Eliminar'))) return;
  editar((m) => {
    m.pcs = m.pcs.filter((x) => x.id !== id);
  });
  seleccionar(null);
}

async function cargarEjemplos() {
  const lugares = E.modelo.ambientes.filter((a) => ['oficina', 'laboratorio', 'aula'].includes(a.tipo));
  if (!lugares.length) return aviso('No hay oficinas donde ubicar los ejemplos.', 'error');
  const n = 14;
  editar((m) => {
    for (let i = 0; i < n; i++) {
      const a = lugares[Math.floor(((i + 0.5) * lugares.length) / n)];
      m.pcs.push({
        id: nuevoId('pc'),
        hostname: `EJEMPLO-${String(i + 1).padStart(2, '0')}`,
        ip: null,
        inventario: null,
        ambiente: a.id,
        pos: null,
        notas: 'Equipo de ejemplo: borralo cuando cargues los reales.'
      });
    }
  });
  await guardar();
  const victima = E.modelo.pcs.find((p) => p.hostname === 'EJEMPLO-09');
  try {
    const r = await conClave(() =>
      pedir('POST', 'api/v1/incidencias', { equipo: victima.id, titulo: 'No prende (ejemplo)', detalle: 'Incidencia de ejemplo.', categoria: 'hardware', prioridad: 'alta', origen: 'ejemplo' })
    );
    const inc = aplicarIncidencia(r.incidencia);
    verIncidencia(inc.id);
  } catch (e) {
    aviso(e.message, 'error');
  }
}

function exportarModelo() {
  const blob = new Blob([JSON.stringify(E.modelo, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `gemelo-agronomia-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function importarModelo() {
  return abrirDialogo({
    titulo: 'Importar modelo',
    html: '<p class="tenue">Reemplaza todo el modelo (edificio, oficinas y equipos) por un archivo exportado antes. Se puede deshacer con Ctrl+Z.</p><label class="archivo">Archivo <input type="file" name="archivo" accept=".json" required></label>',
    aceptar: 'Reemplazar',
    peligro: true,
    alAceptar: async (f) => {
      const archivo = f.archivo.files[0];
      if (!archivo) throw new Error('Elegí un archivo.');
      let nuevo;
      try {
        nuevo = JSON.parse(await archivo.text());
      } catch {
        throw new Error('El archivo no es JSON válido.');
      }
      if (!Array.isArray(nuevo?.bloques) || !Array.isArray(nuevo.ambientes) || !Array.isArray(nuevo.pcs)) throw new Error('El archivo no parece un modelo exportado.');
      editar(() => nuevo);
    }
  });
}

const acciones = {
  reportar: () => dialogoIncidencia(),
  'reportar-pc': () => dialogoIncidencia({ pcId: E.sel?.id }),
  'reportar-amb': () => dialogoIncidencia({ ambienteId: E.sel?.id }),
  'ver-incidencia': (b) => verIncidencia(b.dataset.inc),
  'abrir-incidencia': (b, e) => {
    e.stopPropagation();
    dialogoDetalle(b.dataset.inc);
  },
  resolver: (b) => dialogoResolver(b.dataset.inc),
  'exportar-csv': () => {
    location.href = 'api/v1/incidencias.csv?estado=todas';
  },
  'nuevo-pc': () => dialogoPc(),
  'nuevo-pc-aca': () => dialogoPc(null, E.sel?.id),
  'editar-pc': () => dialogoPc(E.idx.pcs.get(E.sel?.id)),
  'eliminar-pc': () => eliminarPc(E.sel?.id),
  'elegir-pc': (b) => ubicarPc(b.dataset.pc),
  'ubicar-pc': () => {
    cambiarVista('3d');
    ubicarPc(E.sel.id);
  },
  importar: () => dialogoImportar(),
  ejemplos: () => cargarEjemplos(),
  'quitar-ejemplos': () => editar((m) => void (m.pcs = m.pcs.filter((p) => !p.hostname.startsWith('EJEMPLO-')))),
  cerrar: () => seleccionar(null),
  'ver-plano': () => {
    const a = E.idx.ambientes.get(E.sel?.id);
    if (a) E.piso = { bloque: a.bloque, piso: a.piso };
    cambiarVista('plano');
  },
  'dividir-u': () => dividir('u'),
  'dividir-v': () => dividir('v'),
  'eliminar-amb': () => eliminarAmbiente(E.sel?.id),
  'editar-plano': () => cambiarVista('plano'),
  plantilla: () => dialogoPlantilla(),
  copiar: () => dialogoCopiar(),
  vaciar: () => vaciarPiso(),
  'mas-piso': (b) => agregarPiso(b.dataset.bloque),
  'menos-piso': (b) => quitarPiso(b.dataset.bloque),
  'ir-piso': (b) => irAPiso({ bloque: b.dataset.bloque, piso: b.dataset.piso }, { volar: Boolean(b.dataset.volar) }),
  todo: () => {
    irAPiso(null);
    escena.vistaGeneral();
  },
  relevado: () => editar((m) => void (m.provisorio = false)),
  exportar: () => exportarModelo(),
  'importar-modelo': () => importarModelo()
};

// ---------------------------------------------------------------- eventos

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-acc]');
  if (!b || b.disabled) return;
  // Un botón dentro de una tarjeta clickeable gana sobre la tarjeta.
  acciones[b.dataset.acc]?.(b, e);
});

$$('[data-pestana]').forEach((b) =>
  b.addEventListener('click', () => {
    const p = b.dataset.pestana;
    $$('[data-pestana]').forEach((x) => x.classList.toggle('activo', x === b));
    $('#pIncidencias').hidden = p !== 'incidencias';
    $('#pEquipos').hidden = p !== 'equipos';
    $('#pEdificio').hidden = p !== 'edificio';
  })
);
$$('[data-vista]').forEach((b) => b.addEventListener('click', () => cambiarVista(b.dataset.vista)));
$('#separar').addEventListener('change', (e) => escena.separar(e.target.checked));
$('#seguir').checked = E.seguir;
$('#seguir').addEventListener('change', (e) => {
  E.seguir = e.target.checked;
  localStorage.setItem('gemelo.seguir', E.seguir ? 'si' : 'no');
});
$('#filtroPcs').addEventListener('input', renderEquipos);

$('#ficha').addEventListener('change', (e) => {
  const a = E.sel?.tipo === 'ambiente' && E.idx.ambientes.get(E.sel.id);
  if (!a) return;
  if (e.target.name === 'nombre') {
    const v = e.target.value.trim().slice(0, 120);
    if (!v) e.target.value = a.nombre;
    else if (v !== a.nombre) editar((m) => void (m.ambientes.find((x) => x.id === a.id).nombre = v));
  } else if (e.target.name === 'tipo') {
    editar((m) => void (m.ambientes.find((x) => x.id === a.id).tipo = e.target.value));
  }
});
$('#ficha').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input')) e.target.blur();
});
$('#pEdificio').addEventListener('change', (e) => {
  const id = e.target.dataset.bloque;
  if (!id) return;
  if (e.target.name === 'bloque-nombre') {
    const v = e.target.value.trim().slice(0, 120);
    if (v) editar((m) => void (m.bloques.find((b) => b.id === id).nombre = v));
  } else if (e.target.name === 'altura') {
    const v = Number(e.target.value);
    if (v >= 2.4 && v <= 8) editar((m) => void (m.bloques.find((b) => b.id === id).alturaPiso = v));
    else aviso('La altura tiene que estar entre 2,4 y 8 m.', 'error');
  }
});
$('#pEdificio').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input')) e.target.blur();
});
for (const [sel, clave, render] of [
  ['#ficha', 'ficha', () => renderFicha()],
  ['#pEdificio', 'edificio', () => renderEdificio()]
]) {
  $(sel).addEventListener('focusout', () =>
    setTimeout(() => {
      if (E.pendientes.delete(clave)) render();
    })
  );
}

// Buscador "¿dónde está?".
const buscador = $('#buscar');
const sugerencias = $('#sugerencias');
let opciones = [];
let marcada = -1;

function pintarSugerencias() {
  sugerencias.hidden = !opciones.length;
  sugerencias.innerHTML = opciones
    .map(
      (o, i) => `<li role="option" data-i="${i}" class="${i === marcada ? 'marcada' : ''}">
      ${o.tipo === 'pc' ? `<i class="punto est-${o.estado}"></i>` : '<i class="cuadro" aria-hidden="true"></i>'}
      <span class="${o.tipo === 'pc' ? 'mono' : ''}">${esc(o.titulo)}</span><small>${esc(o.sub)}</small></li>`
    )
    .join('');
}

function elegirOpcion(i) {
  const o = opciones[i];
  if (!o) return;
  if (o.tipo === 'pc') ubicarPc(o.id);
  else ubicarAmbiente(o.id);
  buscador.value = '';
  opciones = [];
  pintarSugerencias();
  buscador.blur();
}

buscador.addEventListener('input', () => {
  const q = buscador.value.trim();
  if (!q) {
    opciones = [];
    return pintarSugerencias();
  }
  const pcs = filtrarPcs(E.modelo, q)
    .slice(0, 6)
    .map((pc) => ({ tipo: 'pc', id: pc.id, titulo: pc.hostname, sub: describirUbicacion(E.modelo, pc, E.idx)?.texto ?? 'Sin ubicar', estado: E.estados.get(pc.id) }));
  const nq = q.toLowerCase();
  const ambs = E.modelo.ambientes
    .filter((a) => a.tipo !== 'circulacion' && a.nombre.toLowerCase().includes(nq))
    .slice(0, 5)
    .map((a) => {
      const u = describirAmbiente(E.modelo, a, E.idx);
      return { tipo: 'ambiente', id: a.id, titulo: a.nombre, sub: `${u.piso} · ${u.bloque}` };
    });
  opciones = [...pcs, ...ambs];
  marcada = opciones.length ? 0 : -1;
  pintarSugerencias();
});
buscador.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!opciones.length) return;
    marcada = (marcada + (e.key === 'ArrowDown' ? 1 : -1) + opciones.length) % opciones.length;
    pintarSugerencias();
  } else if (e.key === 'Escape') {
    opciones = [];
    pintarSugerencias();
  }
});
$('#formBuscar').addEventListener('submit', (e) => {
  e.preventDefault();
  elegirOpcion(Math.max(0, marcada));
});
sugerencias.addEventListener('mousedown', (e) => {
  const li = e.target.closest('[data-i]');
  if (!li) return;
  e.preventDefault();
  elegirOpcion(Number(li.dataset.i));
});
buscador.addEventListener('blur', () =>
  setTimeout(() => {
    sugerencias.hidden = true;
  }, 120)
);
buscador.addEventListener('focus', () => {
  if (opciones.length) sugerencias.hidden = false;
});

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target.closest('input, textarea, select, [contenteditable]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    deshacer();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && E.vista === 'plano' && E.sel) {
    e.preventDefault();
    if (E.sel.tipo === 'ambiente') eliminarAmbiente(E.sel.id);
    else eliminarPc(E.sel.id);
  } else if (e.key === 'Escape') {
    seleccionar(null);
  } else if (e.key === '/') {
    e.preventDefault();
    buscador.focus();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (E.sinGuardar || E.guardando) e.preventDefault();
});
setInterval(renderIncidencias, 30000);
window.addEventListener('hashchange', seguirEnlace);

// ---------------------------------------------------------------- arranque

try {
  await cargar();
  conectar();
  seguirEnlace();
} catch (e) {
  document.body.classList.add('desconectado');
  aviso(`No pude conectar con el servidor: ${e.message}`, 'error', { duracion: 60000 });
}
