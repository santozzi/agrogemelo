# Gemelo digital — Departamento de Agronomía (UNS)

Modelo 3D simple del edificio de Agronomía (campus Altos de Palihue) para saber **en qué oficina está una PC** y, sobre todo, **dónde está la que tiene un problema**: su oficina se pinta de rojo, se levanta una baliza por encima del techo y la cámara vuela hasta ahí. Los problemas son **incidencias** que pueden llegar desde la web, desde otros sistemas por **API** o desde la propia PC.

- **Forma y altura reales**: los contornos vienen de OpenStreetMap (© colaboradores de OpenStreetMap, ODbL): *Agronomía - Monoblock* (7 niveles, 67,7 × 13,5 m) y *Agronomía - Anexo* (aulas 1, 2, 8 y 9), más los edificios vecinos como referencia.
- **Interior provisorio**: cada piso del Monoblock arranca con una plantilla (pasillo central, 12 oficinas por lado, núcleo de baños y escalera). Se corrige desde la vista **Plano**.

## Levantarlo con Docker

```powershell
Copy-Item .env.example .env   # y completá las claves
docker compose up -d --build
```

Queda en http://localhost:8098 (el puerto sale de `PUERTO` en `.env`; el 8097 lo usa `canal-monitor` en esta PC). Los datos quedan en `datos/` del proyecto, montado como volumen:

| Archivo | Qué guarda |
|---|---|
| `datos/modelo.json` | Edificio, oficinas y equipos (con número de versión). |
| `datos/incidencias.json` | Incidencias con su historial. |
| `datos/latidos.json` | Último latido de cada PC. |
| `datos/historial/` | Respaldos del modelo (uno cada 10 minutos de cambios, se guardan 50). |

Sin Docker (Node 20 o más nuevo): `npm install` y `npm start` (usa las mismas variables de entorno).

### Variables (`.env`)

| Variable | Para qué |
|---|---|
| `PUERTO` | Puerto en la PC (8098). |
| `CLAVE_EDICION` | Clave de la web: editar el modelo y manejar incidencias. La web la pide una vez. |
| `CLAVES` | Una clave por sistema que usa la API: `meshcentral:xxxx,panel:yyyy` (mínimo 8 caracteres). El nombre queda como origen de lo que hace. |
| `CLAVE_PC` | Clave de los scripts de las PCs. Solo sirve para mandar latidos y reportar un problema de un equipo. |
| `WEBHOOK_URL` | Una o varias URLs (separadas por coma) que reciben un POST JSON con cada novedad. |
| `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID` | Avisos por Telegram (bot de @BotFather y el chat o grupo). |
| `URL_PUBLICA` | Dirección con la que se arman los enlaces de los avisos (si está detrás de un proxy). |
| `PING_INTERVALO` | Segundos entre rondas de ping a los equipos con IP (60; `0` lo apaga). |
| `LATIDO_VIGENCIA` | Cuántos segundos vale un latido como «la PC responde» (600). |
| `AUTORREGISTRO` | `0` para que un latido de una PC desconocida no la dé de alta. |

Sin `CLAVE_EDICION` ni `CLAVES`, cualquiera en la red puede escribir: sirve para probar, no para dejarlo andando. El `.env` de esta carpeta ya tiene claves generadas al azar.

## Uso

1. **Cargar el edificio real** — pestaña *Edificio* → elegí el piso → *Editar plano*:
   - arrastrá en un lugar vacío para crear un ambiente;
   - arrastrá un ambiente para moverlo y sus bordes o esquinas para cambiarle el tamaño (se pega a los bordes vecinos);
   - doble clic para renombrarlo; en la ficha se cambia el tipo y se lo puede *Dividir* en dos;
   - *Plantilla…* regenera el piso con N oficinas por lado y *Copiar a otros pisos…* repite la distribución adaptando los números («Oficina 2.05» → «Oficina 3.05»);
   - Supr borra, Ctrl+Z deshace. Todo se guarda solo.
2. **Cargar los equipos** — pestaña *Equipos*: de a uno (*+ Equipo*), *Importar* un CSV `hostname;ip;inventario;oficina` o el JSON del Panel de PCs, por API (`PUT /api/v1/equipos/{hostname}`), o dejando que cada PC se registre sola con el script de latido. La oficina se reconoce por nombre: «Oficina 2.05» o «2.05».
3. **Encontrar un equipo** — el buscador de arriba (o la tecla `/`): hostname, IP, nº de inventario u oficina.
4. **Incidencias** — pestaña *Incidencias*. Cada una tiene número, prioridad (baja, media, alta, crítica), categoría, estado (abierta, en curso, resuelta, cancelada), responsable, solución e historial con comentarios. Puede ser de un **equipo** o de una **oficina** entera (la red, la impresora compartida). *Ver dónde está* vuela a la oficina; *Detalle* permite cambiar el estado, asignar y comentar. Si un equipo ya tiene una abierta, los avisos nuevos se suman a esa en vez de duplicarla. *Exportar a Excel* baja todas en CSV.

Estados de un equipo: **rojo** con incidencia activa · **verde** responde (ping o latido) · **ámbar** no responde · **gris** sin monitorear. Que no responda no abre una incidencia: de noche están apagadas.

Enlaces directos: `/#incidencia=12`, `/#equipo=AGRO-PC-23`, `/#oficina=2.05`. Los usan los avisos.

## API

Documentación completa, con ejemplos, en **`/api.html`** (también enlazada desde la pestaña Incidencias). Resumen:

| Método y ruta | Qué hace |
|---|---|
| `GET /api/v1` | Lista de rutas. |
| `POST /api/v1/incidencias` | Abre una incidencia (`equipo` u `oficina`, `titulo`, `detalle`, `categoria`, `prioridad`, `reportadoPor`). |
| `GET /api/v1/incidencias` | Lista con filtros (`estado`, `equipo`, `oficina`, `piso`, `prioridad`, `categoria`, `q`, `desde`, `hasta`…). |
| `GET /api/v1/incidencias.csv` | Lo mismo en CSV para Excel. |
| `GET` / `PATCH /api/v1/incidencias/{id}` | Ver o cambiar (estado, prioridad, asignado, solución, comentario). |
| `POST /api/v1/incidencias/{id}/comentarios` · `/resolver` | Comentar o resolver. |
| `GET /api/v1/equipos` · `/equipos/{equipo}` | Equipos con ubicación, estado e incidencias. |
| `PUT /api/v1/equipos/{hostname}` | Alta o cambio de un equipo. |
| `POST /api/v1/equipos/{hostname}/latido` | La PC avisa que está prendida. |
| `GET /api/v1/oficinas` | Oficinas con sus equipos e incidencias activas. |
| `GET /api/v1/ubicar?q=` | ¿Dónde está este equipo? |
| `GET /api/v1/resumen` | Totales para un tablero. |
| `GET /api/v1/salud` | Para el monitoreo (lo usa el healthcheck de Docker). |
| `POST /api/v1/avisos/prueba` | Prueba los webhooks y Telegram. |

```powershell
Invoke-RestMethod -Method Post -Uri http://SERVIDOR:8098/api/v1/incidencias -Headers @{ 'x-clave' = 'LA_CLAVE' } `
  -ContentType 'application/json; charset=utf-8' -Body '{"equipo":"AGRO-PC-23","titulo":"No prende","prioridad":"alta"}'
```

La ruta de la primera versión, `POST /api/fallas`, sigue andando y abre una incidencia. Las fallas viejas (`datos/fallas.json`) se migran solas al arrancar.

## Scripts para las PCs

Se bajan del propio servidor (`/scripts/latido.ps1` y `/scripts/reportar.ps1`), andan con el PowerShell que trae Windows y usan `CLAVE_PC`. Se instalan como administrador, a mano, desde MeshCentral o por GPO:

```powershell
powershell -ExecutionPolicy Bypass -File latido.ps1 -Servidor http://SERVIDOR:8098 -Clave LA_CLAVE_PC -Instalar
powershell -ExecutionPolicy Bypass -File reportar.ps1 -Servidor http://SERVIDOR:8098 -Clave LA_CLAVE_PC -Instalar
```

- **latido.ps1**: tarea programada que cada 5 minutos avisa que la PC está prendida, con su IP y el usuario conectado. Sirve donde el ping no cruza de VLAN, y las PCs nuevas aparecen solas en *Equipos* para ubicarlas.
- **reportar.ps1**: acceso directo «Reportar un problema» en el escritorio. Quien usa la PC escribe qué pasa y la incidencia llega marcada en su oficina.

Los dos aceptan `-Desinstalar`.

## Estructura

```
server.js              arranque (variables de entorno)
src/app.js             servidor HTTP sin dependencias: estáticos, rutas de la web, SSE, CSP
src/api.js             API pública /api/v1
src/incidencias.js     incidencias: alta sin duplicados, cambios, historial, filtros, resumen
src/almacen.js         modelo en JSON, versiones y respaldos
src/red.js             conectividad: ping + latidos
src/monitor.js         ping a los equipos con IP
src/notificar.js       avisos por webhook y Telegram
src/claves.js          claves por sistema y alcance
src/validar.js         validación del modelo
public/js/modelo.js    funciones puras compartidas (edificio inicial, plantillas, ubicación)
public/js/escena3d.js  vista 3D (Three.js)
public/js/plano.js     editor 2D del piso (SVG)
public/js/app.js       paneles, incidencias, búsqueda, diálogos y guardado
public/api.html        documentación de la API
scripts/               latido.ps1 y reportar.ps1 para las PCs
test/                  node --test (npm test)
```

## Pendiente / ideas

- Relevar el interior real y marcar *Ya está relevado* en la pestaña Edificio.
- Conectar MeshCentral o el Panel de PCs para que abran incidencias solos (la API ya está; falta el disparador de cada lado).
- Zoom y desplazamiento en el plano para pisos muy grandes.
