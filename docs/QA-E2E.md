# QA E2E de navegador (Playwright + API simulada)

## Qué es y qué NO es

- Pruebas de **navegador real (Chromium)** sobre `apps/web`: panel de restaurantes, superadmin y páginas públicas.
- Corren contra el **build estático** (`vite build` + `vite preview`) y una **API simulada** (`apps/web/e2e/mock-api`) que vive en
  loopback. **Nunca** contra la base real, Supabase, Vercel ni producción; no usan secretos ni credenciales.
- No prueban SQL/RLS ni la lógica del servidor (eso es el gate de Postgres real y las pruebas del API). Un E2E verde demuestra que
  **la SPA** hace lo correcto con respuestas bien formadas, no que el backend real responda igual.

## Correr en local

```bash
npm ci
npm run e2e:browsers -w @atiende/web     # una vez: descarga solo chromium
npm run test:e2e                         # todo (build + API simulada + pruebas), 2 workers
npm run test:e2e -- humo-restaurantes    # un archivo
npm run test:e2e -- --project=movil-claro -g "cancelar"
npm run test:e2e:ui                      # modo UI de Playwright (depurar paso a paso)
```

Variables (opcionales): `E2E_SKIP_BUILD=1` reutiliza `apps/web/dist-e2e`, `E2E_WORKERS` (2 por defecto), `E2E_WEB_PORT` (4173),
`E2E_API_PORT` (8788), `E2E_API_LATENCY_MS` (latencia base de la API simulada), `E2E_LISTAR_SIN_FIXTURE=1` (imprime las rutas que la
página pidió y ninguna fixture atendió).

Con memoria justa, construye antes y corre con `E2E_SKIP_BUILD=1`:
`VITE_API_BASE_URL=http://127.0.0.1:8788 npx vite build --outDir dist-e2e --emptyOutDir` (en `apps/web`).

Reporte y trazas: `apps/web/playwright-report/` y `apps/web/test-results/` (ignorados por git). Trace y captura solo se guardan cuando
una prueba falla: `npx playwright show-trace apps/web/test-results/<prueba>/trace.zip`.

## Proyectos (viewport y tema)

| Proyecto | Viewport | `colorScheme` | Qué corre |
|---|---|---|---|
| `escritorio-claro` | 1280x800 | light | todo |
| `movil-claro` | 375x812 | light | todo |
| `escritorio-oscuro` | 1280x800 | dark | solo pruebas con `@oscuro` en el título |
| `movil-oscuro` | 375x812 | dark | solo pruebas con `@oscuro` en el título |

En los proyectos oscuros el helper `page` fija `localStorage["atiende-tema"]="sistema"`, de modo que el shell aplica `html.dark`
siguiendo `prefers-color-scheme`. Marca con `@oscuro` solo lo que cambia de verdad con el tema.

## La API simulada (`apps/web/e2e/mock-api`)

Servidor Node sin dependencias (`node --experimental-strip-types e2e/mock-api/main.ts`), solo `127.0.0.1`.

- **Login como la SPA**: `iniciarSesion("restaurantes", rol)` abre el callback de Google con `code=<escenario>~<persona>`; la SPA canjea
  el código (`POST /auth/exchange-code`), lee `GET /auth/me` y guarda su sesión, igual que en producción. `iniciarSesion("superadmin")`
  entra al back office.
- **Personas** (`personas.ts`): `restaurantes-<rol>` y `plataforma-superadmin`. Correos `@example.test`, organizaciones y UUID sintéticos.
- **Aislamiento por escenario**: cada prueba recibe un escenario propio (fixture `mock`); los tokens lo llevan, así que el estado mutable
  (un POST se refleja en el siguiente GET), las fallas inyectadas y el registro de peticiones no se mezclan entre pruebas en paralelo.
  Las peticiones sin sesión caen en el escenario `anon`: fíltralas por un dato único.
- **Fixtures** (`fixtures/*.ts`): restaurantes (panel, alta, agregados), operación del repartidor y del encargado, superadmin y comunes.
  La forma de cada respuesta copia los tipos de los clientes de `apps/web/src`. Una ruta puede exigir `roles` (los demás reciben 403).
- **Ruta sin fixture = 404 honesto** (`{ code: "mock_sin_fixture" }`), registrado como `sinFixture`. No es un fallo del producto: es el
  backlog de cobertura de la API simulada. Agrega la fixture cuando el recorrido la necesite.
- **Control desde la prueba** (`ClienteMock`, fixture `mock`):

  ```ts
  await mock.inyectarFalla({ metodo: "GET", ruta: "/admin/branches", status: 503, veces: 1 }); // 4xx/5xx; `ruta` subcadena o /regex/
  await mock.configurar({ latenciaMs: 700 });                                                  // latencia por petición
  const escrituras = await mock.escrituras();    // todo lo que no es GET (sin /auth/*)
  await mock.buscar({ metodo: "DELETE", ruta: "/staff/miembros/" });
  ```

  `POST /__mock/escenarios/:id/estado` (`mock.agregarAEstado`) siembra un dato nuevo (p. ej. un pedido que llega mientras se mira el panel).

## Helpers (`apps/web/e2e/helpers`)

| Archivo | Para qué |
|---|---|
| `fixtures.ts` | `test` extendido: `mock`, `vigilante`, `iniciarSesion`, tema por proyecto |
| `vigilante.ts` | consola y red: `pageerror`, `console.error` y respuestas 5xx fallan; 4xx sin fixture se anotan |
| `navegacion.ts` | sidebar de escritorio y barra móvil: `seccionesDelPanel`, `irASeccion` |
| `dialogos.ts` | `afirmarCancelarNoEscribe`: Cancelar y Escape cierran y **no** disparan ninguna escritura |
| `ds.ts` | un solo `<main>`, skip link, claro/oscuro, sin scroll horizontal |
| `esperas.ts` | `esperarAnimaciones`, `esperarCuadros`, `esperarQuieto` |
| `humo.ts`, `recorrido.ts` | plantillas del recorrido humo y de los recorridos de restaurantes |

## Agregar un recorrido

1. Crea `apps/web/e2e/tests/<recorrido>.spec.ts` (o en `tests/restaurantes/`); importa `test`/`expect` de `helpers/fixtures.ts`, nunca
   de `@playwright/test` directo (perderías el aislamiento y el vigilante).
2. Entra con `await iniciarSesion("restaurantes", "<rol>")`. Un recorrido = un estado propio: no dependas del orden.
3. Si la pantalla pide datos que no hay, agrega la fixture copiando la forma del cliente; datos plausibles y fijos (o relativos a
   "ahora" si la pantalla filtra por fecha).
4. Para acciones, afirma sobre el **registro de peticiones**, no solo sobre la UI:
   `await expect.poll(async () => (await mock.buscar({ metodo: "POST", ruta: "/cancel" })).length).toBe(1)`.
5. Cierra con `vigilante.verificar()` (cero errores de consola y cero 5xx). Un 5xx esperado se declara con
   `vigilante.permitirRespuesta5xx(/ruta/)`.
6. Corre `npm run test:e2e -- <archivo>` en escritorio y móvil antes de empujar.

Plantillas: `tests/humo-restaurantes.spec.ts` (menú por rol + confirmación destructiva), `tests/humo-superadmin.spec.ts` (diálogo con
motivo), `tests/errores-y-latencia.spec.ts` (fallas e inyección) y los recorridos de `tests/restaurantes/` (roles, controles,
diálogos, errores, viaje de un pedido con dos sesiones, alta autoservicio y matriz visual de claro/oscuro/escritorio/móvil).

## Convenciones

- Localizadores por rol y nombre accesible (`getByRole`, `getByLabel`, `getByText`); si falta un nombre accesible, se arregla la UI, no
  se usa CSS frágil.
- Sin `waitForTimeout`: aserciones web-first (`toBeVisible`, `toHaveText`, `toHaveCount`), `expect.poll`, `page.waitForResponse`,
  `page.waitForFunction` y los helpers de `esperas.ts`. Guard: `apps/web/tests/e2e-sin-waitfortimeout.spec.ts` (cero en `e2e/`; en
  `e2e-ds3/` quedan casos heredados con trinquete que solo baja).
- Títulos en español, con etiqueta de grupo (`@humo`, `@ds`, `@errores`) y `@oscuro` solo donde aplique.
- Datos ficticios: dominio `example.test`, teléfonos `+52999555xxxx`, ningún literal con forma de credencial.
- Las pruebas no corrigen código del producto: un defecto real se reporta con el formato de abajo y, mientras no se corrija, se
  documenta con `test.fail(true, "<ID>: ...")` (falla si "pasa", avisando que ya se puede quitar) en vez de debilitar la aserción.

## Formato de informe de fallas

Un hallazgo por entrada (issue o PR); clave de deduplicación = ruta + síntoma.

```
ID: BUG-E2E-NNN
Severidad: critica | alta | media | baja            (critica = flujo principal roto o perdida de datos)
Pantalla: Pedidos  (/restaurantes/:org/pedidos)
Proyecto: movil-claro | escritorio-claro | ...      Rol: owner
Pasos: 1) iniciarSesion  2) ...  3) ...
Esperado: ...
Observado: ...   (mensaje exacto de la consola / respuesta HTTP si aplica)
Evidencia: archivo de la prueba:linea, traza (`trace.zip`), captura
Causa probable: archivo:linea del producto (solo si se verifico)
Estado: abierto | test.fail documentado | corregido en PR #N
```

## CI

`.github/workflows/e2e.yml`: `pull_request` (con `paths`) y manual; instala solo chromium con caché; sin secretos y sin
`pull_request_target`. Reintentos: 0 en local, 1 en CI. **No es un check requerido**: es informativo hasta medir la tasa de flake.

Para hacerlo requerido en `main`, el nombre del check es `e2e (chromium, escritorio y movil)`. Como el workflow tiene `paths`, un PR que
no toca sus rutas nunca reporta el check: antes de exigirlo hay que quitar el filtro (o agregar un job hermano con el mismo nombre que pase
cuando no aplique). La protección de rama la cambia solo el dueño del repositorio.

## Accesibilidad con axe (`e2e-ds3/axe.spec.ts`)

`@axe-core/playwright` audita con `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` y `wcag22aa` las pantallas de login y el Resumen con su
owner de `personas.ts`, en cada proyecto de `playwright.ds3.config.ts`. Corre con `npm run e2e:ds3`, contra la API simulada.

**Trinquete** contra `apps/web/e2e-ds3/axe-baseline.json` (`[{ "ruta": "<ruta> @<proyecto>", "regla": "color-contrast", "nodos": 3 }]`):
una violación nueva o con más nodos **falla**; una entrada que bajó o desapareció **también falla** y pide bajar la baseline (el piso solo
desciende). Lógica en `e2e-ds3/axe-trinquete.ts`, prueba en `apps/web/tests/axe-trinquete.spec.ts` (vitest, sin navegador).

Para medir la baseline (en `apps/web`, con chromium instalado):

```bash
rm -rf test-results-ds3/axe-medicion
VITE_API_BASE_URL=http://127.0.0.1:8788 npx vite build --outDir dist-e2e --emptyOutDir
E2E_SKIP_BUILD=1 AXE_MEDIR=1 npx playwright test -c playwright.ds3.config.ts axe.spec.ts
node --experimental-strip-types e2e-ds3/axe-unir-baseline.ts
git diff e2e-ds3/axe-baseline.json
```

`AXE_MEDIR=1` no afirma nada: escribe un JSON por pantalla y proyecto, y `axe-unir-baseline.ts` los junta en `axe-baseline.json`. La
baseline es deuda declarada, no permiso: cada entrada debería tener su arreglo pendiente.

Un E2E contra Postgres real y la API real no existe: las pruebas del servidor viven en `apps/api/tests` y en el gate de Postgres real.
