// Vista 3D del edificio: pisos apilados con fachada translúcida, ambientes como
// cajas y equipos como cubitos. Un equipo con falla pinta su ambiente de rojo y
// levanta una baliza que se ve desde afuera del edificio.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { COLORES_ESTADO, COLORES_TIPO } from './colores.js';
import { posicionesPcs } from './modelo.js';

const GRADOS = Math.PI / 180;
const SEPARACION = 7; // metros extra entre pisos con "Separar pisos"
const LOSA = 0.22;
const ROJO = new THREE.Color(COLORES_ESTADO.falla);
const BLANCO = new THREE.Color('#ffffff');
const ACENTO = new THREE.Color('#7fb2ff');

function etiqueta(texto, clase) {
  const div = document.createElement('div');
  div.className = clase;
  div.textContent = texto;
  return new CSS2DObject(div);
}

function extruir(forma, alto, base) {
  const g = new THREE.ExtrudeGeometry(forma, { depth: alto, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, base + alto, 0);
  return g;
}

function lineas(geo, color, opacidad) {
  return new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 25),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: opacidad, depthWrite: false })
  );
}

function visibleDeVerdad(o) {
  for (let x = o; x; x = x.parent) if (!x.visible) return false;
  return true;
}

export function crearEscena(contenedor, { alElegir = () => {}, alPasar = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  contenedor.appendChild(renderer.domElement);
  const capa = new CSS2DRenderer();
  capa.domElement.className = 'capa-etiquetas';
  contenedor.appendChild(capa.domElement);

  const escena = new THREE.Scene();
  escena.background = new THREE.Color('#0d1117');
  escena.fog = new THREE.Fog('#0d1117', 240, 560);

  const camara = new THREE.PerspectiveCamera(40, 1, 0.5, 1500);
  const controles = new OrbitControls(camara, renderer.domElement);
  controles.enableDamping = true;
  controles.maxPolarAngle = Math.PI * 0.48;
  controles.minDistance = 6;
  controles.maxDistance = 380;

  escena.add(new THREE.HemisphereLight('#d6e6ff', '#1a2230', 1.2));
  const sol = new THREE.DirectionalLight('#ffffff', 1.3);
  sol.position.set(-60, 120, 40);
  escena.add(sol);

  const suelo = new THREE.Mesh(new THREE.CircleGeometry(420, 72), new THREE.MeshStandardMaterial({ color: '#111821', roughness: 1 }));
  suelo.rotation.x = -Math.PI / 2;
  escena.add(suelo);
  const grilla = new THREE.GridHelper(420, 84, '#22303f', '#18212c');
  grilla.position.y = 0.02;
  escena.add(grilla);
  const brujula = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-52, 0.15, 40), 14, '#4f8cff', 3.5, 2.2);
  escena.add(brujula);
  const norte = etiqueta('N', 'etiqueta-norte');
  norte.position.set(-52, 0.6, 22);
  escena.add(norte);

  const raiz = new THREE.Group();
  escena.add(raiz);

  const geoPc = new THREE.BoxGeometry(0.8, 0.6, 0.8);
  const geoBaliza = new THREE.CylinderGeometry(0.22, 0.22, 1, 12, 1, true);
  geoBaliza.translate(0, 0.5, 0);

  let bloques = new Map(); // id → { grupo, alturaPiso, pisos: [...], datos }
  let ambientes = new Map(); // id → { mesh, borde, etiqueta, nivel, bloque, piso, tipo, color, opacidad, falla }
  let pcs = new Map(); // id → { mesh, ambiente, nivel, bloque, estado, local: [u, v] }
  let balizas = new Map(); // pcId → { cilindro, etiqueta, bloque, nivel, local }
  let elegibles = [];
  let seleccionPiso = null;
  let separado = 0;
  let separadoObjetivo = 0;
  let resaltado = { ambiente: null, pc: null };
  let vuelo = null;
  let activa = true;

  function vistaGeneral(animar = true) {
    const extra = separadoObjetivo * 14;
    const objetivo = new THREE.Vector3(2, 7 + extra, -12);
    const posicion = new THREE.Vector3(70 + extra, 58 + extra * 1.6, 76 + extra);
    if (!animar) {
      camara.position.copy(posicion);
      controles.target.copy(objetivo);
      return;
    }
    vuelo = { t0: performance.now(), dur: 900, desdePos: camara.position.clone(), desdeObj: controles.target.clone(), hastaPos: posicion, hastaObj: objetivo };
  }
  vistaGeneral(false);

  function limpiar() {
    raiz.traverse((o) => {
      if (o.isCSS2DObject) o.element.remove();
      if (o.geometry && o.geometry !== geoPc && o.geometry !== geoBaliza) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
    raiz.clear();
    bloques = new Map();
    ambientes = new Map();
    pcs = new Map();
    balizas = new Map();
    elegibles = [];
  }

  function construir(modelo) {
    limpiar();
    for (const c of modelo.contexto ?? []) {
      const forma = new THREE.Shape(c.contorno.map(([x, z]) => new THREE.Vector2(x, z)));
      const geo = extruir(forma, c.altura ?? 4, 0);
      const invernadero = c.tipo === 'invernadero';
      const mat = new THREE.MeshStandardMaterial({
        color: invernadero ? '#5fae7a' : '#262f3b',
        transparent: true,
        opacity: invernadero ? 0.16 : 0.85,
        depthWrite: !invernadero
      });
      raiz.add(new THREE.Mesh(geo, mat), lineas(geo, invernadero ? '#6fbf8a' : '#3a4656', 0.6));
    }

    for (const b of modelo.bloques) {
      const grupo = new THREE.Group();
      grupo.position.set(b.origen[0], 0, b.origen[1]);
      grupo.rotation.y = -b.angulo * GRADOS;
      raiz.add(grupo);
      const forma = new THREE.Shape(b.contorno.map(([u, v]) => new THREE.Vector2(u, v)));
      const h = b.alturaPiso;
      const minU = Math.min(...b.contorno.map((p) => p[0]));
      const vs = b.contorno.map((p) => p[1]);
      const medioV = (Math.min(...vs) + Math.max(...vs)) / 2;
      const info = { grupo, alturaPiso: h, pisos: [], datos: b };
      b.pisos.forEach((p, nivel) => {
        const gp = new THREE.Group();
        gp.userData = { bloque: b.id, piso: p.id, nivel };
        const losa = new THREE.Mesh(extruir(forma, LOSA, 0), new THREE.MeshStandardMaterial({ color: '#253141', transparent: true, opacity: 0.92 }));
        const geoFachada = extruir(forma, h - LOSA, LOSA);
        const fachada = new THREE.Mesh(
          geoFachada,
          new THREE.MeshStandardMaterial({ color: '#8fb3e0', transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide })
        );
        const borde = lineas(geoFachada, '#6d8db5', 0.45);
        const rotulo = etiqueta(p.corto ?? p.nombre, 'etiqueta-piso');
        rotulo.position.set(minU - 2.2, h / 2, medioV);
        gp.add(losa, fachada, borde, rotulo);
        grupo.add(gp);
        info.pisos.push({ grupo: gp, nivel, piso: p, losa, fachada, borde, rotulo });
      });
      bloques.set(b.id, info);
    }

    for (const a of modelo.ambientes) {
      const info = bloques.get(a.bloque);
      const nivel = info?.datos.pisos.findIndex((p) => p.id === a.piso) ?? -1;
      if (nivel < 0) continue;
      const h = info.alturaPiso;
      const [u0, v0, u1, v1] = a.rect;
      const alto = h - 0.6;
      const geo = new THREE.BoxGeometry(Math.max(0.2, u1 - u0 - 0.16), alto, Math.max(0.2, v1 - v0 - 0.16));
      const color = new THREE.Color(COLORES_TIPO[a.tipo] ?? COLORES_TIPO.otro);
      const opacidad = a.tipo === 'circulacion' ? 0.05 : 0.16;
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ color: color.clone(), transparent: true, opacity: opacidad, depthWrite: false, emissive: new THREE.Color(0) })
      );
      mesh.position.set((u0 + u1) / 2, LOSA + alto / 2, (v0 + v1) / 2);
      mesh.userData = { tipo: 'ambiente', id: a.id };
      const borde = lineas(geo, color, a.tipo === 'circulacion' ? 0.12 : 0.5);
      borde.position.copy(mesh.position);
      const rotulo = etiqueta(a.nombre, 'etiqueta-ambiente');
      rotulo.position.set(mesh.position.x, LOSA + alto + 0.1, mesh.position.z);
      rotulo.visible = false;
      info.pisos[nivel].grupo.add(mesh, borde, rotulo);
      elegibles.push(mesh);
      ambientes.set(a.id, { mesh, borde, etiqueta: rotulo, nivel, bloque: a.bloque, piso: a.piso, tipo: a.tipo, color, opacidad, falla: false });
    }

    const posiciones = posicionesPcs(modelo);
    for (const pc of modelo.pcs) {
      const a = ambientes.get(pc.ambiente);
      const p = posiciones.get(pc.id);
      if (!a || !p) continue;
      const mesh = new THREE.Mesh(geoPc, new THREE.MeshStandardMaterial({ color: COLORES_ESTADO.desconocido, emissive: COLORES_ESTADO.desconocido, emissiveIntensity: 0.45 }));
      mesh.position.set(p[0], LOSA + 1.0, p[1]);
      mesh.userData = { tipo: 'pc', id: pc.id };
      bloques.get(a.bloque).pisos[a.nivel].grupo.add(mesh);
      elegibles.push(mesh);
      pcs.set(pc.id, { mesh, ambiente: pc.ambiente, nivel: a.nivel, bloque: a.bloque, estado: 'desconocido', local: p, hostname: pc.hostname });
    }
    ubicarPisos();
    aplicarVista();
  }

  function alturaNivel(info, nivel, sep = separado) {
    return nivel * (info.alturaPiso + SEPARACION * sep);
  }

  function ubicarPisos() {
    for (const info of bloques.values()) {
      for (const p of info.pisos) p.grupo.position.y = alturaNivel(info, p.nivel);
    }
    for (const b of balizas.values()) {
      const info = bloques.get(b.bloque);
      const base = alturaNivel(info, b.nivel) + LOSA + 1.3;
      // Las etiquetas se escalonan para que dos balizas cercanas no se pisen.
      const techo = alturaNivel(info, info.pisos.length - 1) + info.alturaPiso + 9 + b.escalon * 3;
      b.cilindro.position.set(b.local[0], base, b.local[1]);
      b.cilindro.scale.y = Math.max(1, techo - base);
      b.etiqueta.position.set(b.local[0], techo + 1, b.local[1]);
    }
  }

  function modoPiso(bloqueId, nivel) {
    if (!seleccionPiso) return 'normal';
    if (bloqueId !== seleccionPiso.bloque) return 'fantasma';
    if (nivel > seleccionPiso.nivel) return 'oculto';
    return nivel === seleccionPiso.nivel ? 'foco' : 'fantasma';
  }

  // Aplica visibilidad, transparencias, colores de falla y resaltado.
  function aplicarVista() {
    if (seleccionPiso) {
      const info = bloques.get(seleccionPiso.bloque);
      seleccionPiso.nivel = info?.datos.pisos.findIndex((p) => p.id === seleccionPiso.piso) ?? -1;
      if (seleccionPiso.nivel < 0) seleccionPiso = null;
    }
    for (const [bloqueId, info] of bloques) {
      for (const p of info.pisos) {
        const modo = modoPiso(bloqueId, p.nivel);
        p.modo = modo;
        p.grupo.visible = modo !== 'oculto';
        p.fachada.material.opacity = modo === 'foco' ? 0.02 : modo === 'fantasma' ? 0.025 : 0.05;
        p.borde.material.opacity = modo === 'fantasma' ? 0.12 : 0.45;
        p.losa.material.opacity = modo === 'fantasma' ? 0.35 : 0.92;
        p.rotulo.visible = modo === 'normal' || modo === 'foco';
        p.rotulo.element.classList.toggle('activo', modo === 'foco');
      }
    }
    for (const [id, a] of ambientes) {
      const modo = bloques.get(a.bloque).pisos[a.nivel].modo;
      const elegido = resaltado.ambiente === id;
      const mat = a.mesh.material;
      let opacidad = a.opacidad * (modo === 'foco' ? 1.7 : modo === 'fantasma' ? 0.3 : 1);
      if (!a.falla) mat.emissive.setRGB(0, 0, 0);
      if (a.falla) {
        mat.color.copy(ROJO);
        opacidad = modo === 'fantasma' ? 0.3 : 0.5;
      } else if (elegido) {
        mat.color.copy(a.color).lerp(BLANCO, 0.35);
        opacidad = Math.max(opacidad, 0.42);
      } else {
        mat.color.copy(a.color);
      }
      mat.opacity = opacidad;
      a.borde.material.color.copy(a.falla ? ROJO : elegido ? ACENTO : a.color);
      a.borde.material.opacity = (a.tipo === 'circulacion' ? 0.12 : 0.5) * (modo === 'fantasma' ? 0.25 : 1) + (elegido || a.falla ? 0.4 : 0);
      a.etiqueta.visible = (modo === 'foco' && a.tipo !== 'circulacion') || ((elegido || a.falla) && modo !== 'oculto');
      a.etiqueta.element.classList.toggle('falla', a.falla);
      a.etiqueta.element.classList.toggle('elegido', elegido);
    }
    for (const [id, p] of pcs) {
      const modo = bloques.get(p.bloque).pisos[p.nivel].modo;
      p.mesh.visible = modo !== 'fantasma' || p.estado === 'falla';
      p.mesh.scale.setScalar(resaltado.pc === id ? 1.6 : 1);
    }
    for (const b of balizas.values()) b.cilindro.visible = b.etiqueta.visible = modoPiso(b.bloque, b.nivel) !== 'oculto';
  }

  // estados: pcId → estado. oficinas: ambienteId → texto, para las incidencias
  // de una oficina sin equipo (se pinta igual y lleva su propia baliza).
  function actualizarEstados(estados, oficinas = new Map()) {
    for (const b of balizas.values()) {
      b.cilindro.material.dispose();
      b.cilindro.removeFromParent();
      b.etiqueta.element.remove();
      b.etiqueta.removeFromParent();
    }
    balizas = new Map();
    const conFalla = new Set();
    const baliza = (clave, texto, bloque, nivel, local, alClic) => {
      const cilindro = new THREE.Mesh(
        geoBaliza,
        new THREE.MeshBasicMaterial({ color: ROJO, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      const rotulo = etiqueta(`⚠ ${texto}`, 'etiqueta-baliza');
      rotulo.element.addEventListener('click', alClic);
      bloques.get(bloque).grupo.add(cilindro, rotulo);
      balizas.set(clave, { cilindro, etiqueta: rotulo, bloque, nivel, local, escalon: balizas.size % 3 });
    };
    for (const [id, p] of pcs) {
      const estado = estados.get(id) ?? 'desconocido';
      p.estado = estado;
      p.mesh.material.color.set(COLORES_ESTADO[estado]);
      p.mesh.material.emissive.set(COLORES_ESTADO[estado]);
      if (estado !== 'falla') continue;
      conFalla.add(p.ambiente);
      baliza(`pc:${id}`, p.hostname, p.bloque, p.nivel, p.local, () => alElegir({ tipo: 'pc', id }));
    }
    for (const [id, texto] of oficinas) {
      const a = ambientes.get(id);
      if (!a) continue;
      conFalla.add(id);
      const centro = [a.mesh.position.x, a.mesh.position.z];
      baliza(`amb:${id}`, texto, a.bloque, a.nivel, centro, () => alElegir({ tipo: 'ambiente', id }));
    }
    for (const [id, a] of ambientes) a.falla = conFalla.has(id);
    ubicarPisos();
    aplicarVista();
  }

  function puntoMundo(bloqueId, nivel, u, v, y) {
    const info = bloques.get(bloqueId);
    const punto = new THREE.Vector3(u, alturaNivel(info, nivel, separadoObjetivo) + y, v);
    info.grupo.updateMatrixWorld();
    return info.grupo.localToWorld(punto);
  }

  function volarA(objetivo, distancia) {
    const dir = camara.position.clone().sub(controles.target);
    const largo = dir.length() || 1;
    dir.normalize();
    if (dir.y < 0.72) {
      dir.y = 0.72;
      dir.normalize();
    }
    vuelo = {
      t0: performance.now(),
      dur: Math.min(1400, 600 + largo * 4),
      desdePos: camara.position.clone(),
      desdeObj: controles.target.clone(),
      hastaObj: objetivo.clone(),
      hastaPos: objetivo.clone().add(dir.multiplyScalar(distancia))
    };
  }

  function enfocarAmbiente(id) {
    const a = ambientes.get(id);
    if (!a) return false;
    const { x, z } = a.mesh.position;
    const geo = a.mesh.geometry.parameters;
    volarA(puntoMundo(a.bloque, a.nivel, x, z, 1), Math.max(40, Math.max(geo.width, geo.depth) * 3));
    return true;
  }

  function enfocarPiso(bloqueId, pisoId) {
    const info = bloques.get(bloqueId);
    const nivel = info?.datos.pisos.findIndex((p) => p.id === pisoId) ?? -1;
    if (nivel < 0) return;
    const us = info.datos.contorno.map((p) => p[0]);
    const vs = info.datos.contorno.map((p) => p[1]);
    const ancho = Math.max(...us) - Math.min(...us);
    const fondo = Math.max(...vs) - Math.min(...vs);
    const centro = puntoMundo(bloqueId, nivel, (Math.max(...us) + Math.min(...us)) / 2, (Math.max(...vs) + Math.min(...vs)) / 2, 1);
    volarA(centro, Math.max(ancho, fondo) * 1.15 + 10);
  }

  function enfocarPc(id) {
    const p = pcs.get(id);
    if (!p) return false;
    volarA(puntoMundo(p.bloque, p.nivel, p.local[0], p.local[1], 1), 42);
    return true;
  }

  // Selección con el mouse.
  const rayo = new THREE.Raycaster();
  const puntero = new THREE.Vector2();
  function buscarEn(x, y) {
    const r = renderer.domElement.getBoundingClientRect();
    puntero.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    rayo.setFromCamera(puntero, camara);
    const impactos = rayo.intersectObjects(elegibles, false).filter((i) => {
      if (!visibleDeVerdad(i.object)) return false;
      const d = i.object.userData;
      const info = d.tipo === 'pc' ? pcs.get(d.id) : ambientes.get(d.id);
      const modo = bloques.get(info.bloque).pisos[info.nivel].modo;
      return modo === 'normal' || modo === 'foco' || (d.tipo === 'pc' && info.estado === 'falla');
    });
    if (!impactos.length) return null;
    const primero = impactos[0].object.userData;
    const pc = impactos.find((i) => i.object.userData.tipo === 'pc');
    if (pc && (primero.tipo === 'pc' || pcs.get(pc.object.userData.id).ambiente === primero.id)) return { tipo: 'pc', id: pc.object.userData.id };
    return { tipo: primero.tipo, id: primero.id };
  }

  let abajo = null;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    abajo = { x: e.clientX, y: e.clientY };
  });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!abajo || Math.hypot(e.clientX - abajo.x, e.clientY - abajo.y) > 5) return;
    abajo = null;
    alElegir(buscarEn(e.clientX, e.clientY));
  });
  let pendiente = null;
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (e.buttons) return;
    if (pendiente) cancelAnimationFrame(pendiente);
    pendiente = requestAnimationFrame(() => {
      const r = contenedor.getBoundingClientRect();
      alPasar(buscarEn(e.clientX, e.clientY), e.clientX - r.left, e.clientY - r.top);
    });
  });
  renderer.domElement.addEventListener('pointerleave', () => alPasar(null));
  controles.addEventListener('start', () => {
    vuelo = null;
  });

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = contenedor;
    if (!w || !h) return;
    renderer.setSize(w, h);
    capa.setSize(w, h);
    camara.aspect = w / h;
    camara.updateProjectionMatrix();
  }).observe(contenedor);

  const suave = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const reloj = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    if (!activa) return;
    const t = reloj.getElapsedTime();
    if (Math.abs(separado - separadoObjetivo) > 0.002) {
      separado += (separadoObjetivo - separado) * 0.14;
      ubicarPisos();
    }
    if (vuelo) {
      const k = Math.min(1, (performance.now() - vuelo.t0) / vuelo.dur);
      const s = suave(k);
      camara.position.lerpVectors(vuelo.desdePos, vuelo.hastaPos, s);
      controles.target.lerpVectors(vuelo.desdeObj, vuelo.hastaObj, s);
      if (k >= 1) vuelo = null;
    }
    const pulso = 0.5 + 0.5 * Math.sin(t * 4.5);
    for (const a of ambientes.values()) if (a.falla) a.mesh.material.emissive.setRGB(0.55 * pulso, 0.04, 0.04);
    for (const b of balizas.values()) b.cilindro.material.opacity = 0.2 + 0.45 * pulso;
    controles.update();
    renderer.render(escena, camara);
    capa.render(escena, camara);
  });

  return {
    construir,
    actualizarEstados,
    verPiso(sel) {
      seleccionPiso = sel ? { ...sel } : null;
      aplicarVista();
    },
    separar(si) {
      separadoObjetivo = si ? 1 : 0;
      if (!seleccionPiso) vistaGeneral();
    },
    resaltar(ambiente, pc = null) {
      resaltado = { ambiente, pc };
      aplicarVista();
    },
    enfocarAmbiente,
    enfocarPiso,
    enfocarPc,
    vistaGeneral,
    activar(si) {
      activa = si;
      capa.domElement.style.display = si ? '' : 'none';
    }
  };
}
