# Reglas de la casa (Atiende-Agencia-AI)

Monorepo npm workspaces de una plataforma de **restaurantes** (pedidos por WhatsApp y voz) con superadmin: `apps/web`, `apps/api`, `apps/voice-worker` + `packages/*`. Repo **público**. Reglas cortas y verificables; el detalle vive en los
documentos enlazados. Si una regla choca con una petición explícita de Javier, gana Javier.

## Dato duro

- **Mergear a `main` despliega al instante a Producción (Vercel)**, incluido `vercel.json` (crons). La base Supabase real va **por detrás** del código:
  nadie aplica migraciones al fusionar. No fusiones, no apliques SQL a la base real ni toques la configuración de Vercel sin OK explícito de Javier.
- Nunca escribas valores de secretos (código, docs, PRs, commits, chats). Repo público: los hallazgos de seguridad se describen como
  disponibilidad o defensa en profundidad, sin receta de explotación. Rotación: `docs/runbooks/ROTACION-DE-LLAVES.md`.

## Base de datos y migraciones

- Migración en `packages/<paquete>/migrations/NNN_nombre.sql` con el siguiente número **interno** libre de ese paquete, más su **espejo byte-idéntico** en
  `supabase/migrations/<prefijo>_NNN_nombre.sql` (prefijo único y creciente; ver `supabase/migrations/README.md`). Verifica: `npm run verify:migration-versions`.
- SQL: nunca `using (true)`; nunca `GRANT` a `anon`; `GRANT` a nivel columna cuando solo se escriben algunas; toda función `security definer` con `set search_path` fijo y
  `revoke` de `public`; funciones de superadmin exigen `auth.uid() = p_caller_id`; las de solo sistema, `auth.uid() is null`. Cada GRANT, policy o función lleva su justificación
  de seguridad en el comentario, y un `scripts/verify-<tema>/` contra Postgres real (positivo, negativo, cross-tenant, anon) en el gate de CI.
- **Compatibilidad con la base sin migrar**: todo TypeScript nuevo debe seguir funcionando contra la base vieja. Captura SQLSTATE `42883`, `42P01` y `42703` y cae al camino
  anterior o a un vacío honesto ("no disponible aún"), nunca a un 500. Dentro de una transacción compartida (`dbSession` / `engine.withAppSession`) el fallback exige
  `SAVEPOINT`: usa `runWithSavepointFallback` de `@atiende/db` (`packages/db/src/savepoint-fallback.ts`; por fila en un lote, un savepoint por fila). Pruébalo con `AbortAwareFakeSession` (`packages/db/tests/support/`).
  Barridos de cron: una transacción por unidad.

## Git y PRs

- Commits **atómicos y significativos** por causa raíz (tests separados del fix; migración, backend y frontend por separado). **Sin squash** (merge o rebase que preserve autoría), sin commits vacíos ni de relleno,
  sin force-push. Usa solo la identidad git ya configurada.
- Rama desde `origin/main`; si `main` avanza, trae `origin/main` con **merge**. Abre el PR con el primer push útil; el cuerpo lleva resumen, evidencia antes/después, justificación de seguridad
  y **orden de despliegue**, y cada afirmación debe coincidir exactamente con el diff.
- El CI corre typecheck + lint + `test:unit` + build de `apps/web` en cada push; un PR no está terminado hasta que su CI esté en verde. Verifica el CI de `main` tras cada merge.
- Un cambio que toca `vercel.json` o crons lo dice en el PR (el merge lo despliega): `docs/CRONS.md`, tope de 40 crons del plan Pro (`apps/api/tests/vercel-crons-contrato.spec.ts`).

## Producto

- **Notificaciones**: todo evento importante del ciclo (algo nuevo que atender, un fallo, algo por vencer, una aprobación pendiente, un umbral de costo, un cierre) emite una notificación in-app con
  `emitirNotificacion` (`@atiende/db`): tipo, severidad, categoría, enlace a la pantalla origen, **clave de dedupe**, sin PII en el texto. Se agrega al catálogo `CATALOGO_NOTIFICACIONES`
  (`packages/db/src/notificaciones/catalogo.ts`). Ver `docs/NOTIFICACIONES.md`.
- **Diseño estilo Skipper + Rappi** (decisión de Javier, 14-dic-2026; sustituye a «idéntico a Likida»): toda pantalla, botón, pop-up y recuadro nuevo o tocado usa los componentes de `packages/ui` con el
  lenguaje de Skipper (`~/skipper-app`, solo referencia): tipografía Urbanist (Archivo Black solo en el logo), composición compacta sin huecos ni encimados a 1440 y 390 px, tarjetas, y en escritorio
  la barra superior de seis grupos + riel marino de acciones rápidas (Buscar Ctrl K, Pregúntale, acciones, medidor de cocina solo con dato real), **conservando el azul de Atiende**. Operación al estilo
  Rappi: En vivo (mapa, barra de cifras, recorrido del pedido, calor) y Horarios. Móvil: `MobileHeader` + `BottomNav` sin cambios. Movimiento solo en `@atiende/ui/ds3-vivo.css` (≤ 400 ms, bajo
  `prefers-reduced-motion: no-preference`). Sin estilos nuevos inventados fuera de las hojas ds3.
  Guards: `apps/web/tests/web-ds-v2-guard.spec.ts` (reglas en `apps/web/tests/test-utils/ds-v2-guard-reglas.ts`; formato único `es-MX` con trinquete).
  **Overlays (UNI-R0)**: pop-ups, listas desplegables, toasts, campana y estados salen de `@atiende/ui` (`Dialog`/`FormDialog`/`FormDialogElegante`/`ConfirmDialog`, `Selector`, `notify`, `CentroNotificaciones`, `Panel`, `EstadoVacio`); nunca Radix/sonner directo, `alert()`, `role="dialog"` ni `fixed inset-0` a mano. Catálogo vivo: `/dev/catalogo` (solo `vite dev`).
  **Ámbito visual de restaurantes (UNI-R0b)**: `RestaurantesShell` llama `useAmbitoVertical("restaurantes")` (pone `data-ambito` en `<html>`) y `index.css` sobrescribe SOLO bajo `html[data-ambito="restaurantes"]` la paleta del repo suelto (claro y azul marino oscuro), radios de diálogo/campo/menú, alto de controles (40/36/48), movimiento (200 ms, `ease-out`), botones en píldora (`ambito-boton*`), campos (`ambito-campo`), menú/lista azul, toast azul sólido y velo negro 80 % sin desenfoque. El `<aside>` del `Sidebar` lleva `data-ambito-base` y conserva la paleta de Likida (tokens y `color`; `rest:` y `ambito-*` lo excluyen y el portal del selector de sucursal también); el superadmin y las páginas públicas NO ponen el atributo y no cambian. Las clases del ámbito en primitivos usan la variante `rest:` (plugin `@atiende/ui/tailwind-ambito`, registrada en `apps/web/tailwind.config.ts`); `Button` marca `ambito-ov-*` para respetar el `className` de quien llama; el rojo sólido es solo de la confirmación destructiva (`danger` en filas = contorno rojo con tinte, como el original); sin `text-[Npx]`, paleta cruda ni colores literales (guard + `packages/ui/tests/tokens-restaurantes.spec.ts`). Inventario token a token: `pm/paridad-visual/tokens-original-vs-monorepo.md` (fuera del repo). Nunca pongas `rest:` ni `data-ambito` en `apps/web/src`: pertenecen a `@atiende/ui`.
- **Nada de maquetas**: ningún control sin backend real detrás (endpoint con RLS/roles/validación/bitácora, estados de carga, error y vacío, y prueba). Lo que dependa de credenciales u otro PR se oculta o
  muestra un estado honesto "no disponible aún: requiere X" y se declara como hueco conocido. Los dobles solo existen en tests y en la API simulada de e2e.

## Verificación (esta Mac tiene poca RAM)

- Solo los tests de lo que tocas, **siempre con tope de workers y sin watch**: `npx vitest run <ruta> --maxWorkers=2`.
- Antes de dar un PR por terminado: `npm run typecheck`, `npm run lint` y tu `scripts/verify-*` si aplica (pesados: de uno en uno). La suite completa `npm run test:unit` la corre el CI, no tu máquina;
  si necesitas correrla: `npm run test:unit -- --maxWorkers=2`.
- e2e de navegador: `npm run test:e2e` corre contra el build estático y una **API simulada** (`apps/web/e2e/mock-api`), nunca contra la base real ni Vercel (`docs/QA-E2E.md`).
- Un test que tarda más de 2 minutos o un worker de vitest que pasa de ~1 GB es un bucle o una fuga: mátalo, arréglalo y corre solo ese archivo.

## Documentos clave

`README.md` · `docs/DEPLOY.md` · `docs/CRONS.md` · `docs/CREDENCIALES.md` · `docs/NOTIFICACIONES.md` · `docs/ROLLBACK.md` ·
`docs/RESPALDO-Y-RESTAURACION.md` · `docs/QA-E2E.md` · `docs/runbooks/INCIDENTES.md` · `docs/runbooks/ROTACION-DE-LLAVES.md` · `docs/runbooks/DR.md` ·
`docs/VOZ-PM.md` · `docs/AJUSTES-AGENTE-RESTAURANTES.md` · `docs/LLM-GATEWAY.md` · `supabase/migrations/README.md`
