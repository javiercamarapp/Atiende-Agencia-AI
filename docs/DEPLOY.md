# Deploy: Supabase + Vercel

Atiende corre en **un proyecto de Supabase** (Postgres) y **un proyecto de Vercel** (la SPA de `apps/web` como estático y la API Hono
de `apps/api` como una función). El worker de voz (`apps/voice-worker`) es un proceso aparte, fuera de Vercel
(`apps/voice-worker/README.md`).

## Dos pasos independientes

- **Mergear a `main` despliega el código a Producción en Vercel**, incluidos los crons de `vercel.json`.
- **Mergear NO aplica migraciones.** La base real solo cambia cuando alguien con autorización corre `supabase db push` (o aplica un
  archivo a mano). Por eso la base suele ir **por detrás** del código, y todo TypeScript nuevo debe funcionar contra la base sin migrar
  (ver «Compatibilidad con la base sin migrar»).

## Primera puesta en marcha

1. **Supabase**: crea el proyecto (dashboard → New project) y guarda la contraseña de la base; la necesitas para `DATABASE_URL`.
2. **CLI**: `npx supabase login` y `npx supabase link --project-ref <ref>`; pon el mismo ref en `project_id` de `supabase/config.toml`.
3. **Migraciones**: `npx supabase db push` aplica `supabase/migrations/` en orden de nombre. Para el conteo vigente usa
   `ls supabase/migrations/*.sql | wc -l` (no lo copies a un documento: se desactualiza). Convenciones en `supabase/migrations/README.md`.
4. **Entorno local**: `cp .env.example .env` y llena las variables (`.env` está en `.gitignore`). Inventario completo, de dónde sale cada
   valor y qué pasa si falta: `docs/CREDENCIALES.md`. La API no arranca sin `JWT_SECRET`, `VOICE_TOOL_SECRET`, `WHATSAPP_VERIFY_TOKEN`,
   `WHATSAPP_APP_SECRET`, `INTERNAL_SECRET` y `DATABASE_URL` (pooler de **transacción**, puerto 6543). `npm run verify:env` revisa el
   entorno sin imprimir valores.
5. **Vercel**: `npx vercel link`; carga las mismas variables en Project → Settings → Environment Variables (Vercel nunca lee tu `.env`)
   y agrega **`CRON_SECRET` con el mismo valor que `INTERNAL_SECRET`**.
6. **Build**: lo define `vercel.json` (`npm run build --workspace apps/web && node scripts/build-vercel-function.mjs`, salida
   `apps/web/dist`, función `api/index.js` con `maxDuration` 60: el camino síncrono del webhook de WhatsApp se sigue dimensionando a
   ~30 s por POST, mensajes por lote x latencia del LLM, y solo el turno asíncrono del cerebro v2 usa los 60). Las rutas `/health`, `/auth/*`, `/v1/*`, `/internal/*` y
   `/superadmin/*` se reescriben a la función; el resto es la SPA.

## Crons

`vercel.json` declara 13 crons (tabla, cadencias y reglas en `docs/CRONS.md`). Vercel los llama con `Authorization: Bearer $CRON_SECRET`;
sin esa variable cada cron responde 401 (falla cerrada, nunca despacha sin autenticarse) y no deja latido.

- [ ] El proyecto de Vercel es **Pro**: los crons de cada 5, 15 y 30 minutos no caben en Hobby.
- [ ] `CRON_SECRET` = `INTERNAL_SECRET` en Production.
- [ ] Vercel → Settings → Cron Jobs lista los crons de `vercel.json`.
- [ ] Tras desplegar, `GET /health` trae `"crons"`: cada uno pasa de `sin_latido` a `ok` en cuanto corre una vez.

## Observabilidad y alertas (se configuran fuera del repo)

| Dónde | Nombre | Valor | Sin ella |
|---|---|---|---|
| GitHub → Actions → Variables | `PROD_BASE_URL` | URL del alias de producción | `prod-health.yml` en rojo («producción no se está vigilando») |
| GitHub → Actions → Variables | `PROD_HEALTH_OPEN_ISSUE` | `true` (opcional) | Solo el rojo del job y el correo de GitHub |
| Vercel → Production | `SENTRY_DSN` | Sentry → Project Settings → Client Keys | Sin rastreo de errores |
| Vercel → Production | `ALERTAS_EMAIL_DESTINATARIOS` | correos separados por comas (usa `RESEND_API_KEY`) | Canal de correo apagado |
| Vercel → Production | `ALERTAS_WEBHOOK_URL` + `ALERTAS_WEBHOOK_SECRETO` | receptor `https` + `openssl rand -hex 32` | Canal de webhook apagado |
| Vercel → Production | `ALERTAS_LIMITE_POR_HORA` | 1–60 (opcional) | 2 por tipo y destino |

El smoke post-deploy (`smoke-post-deploy.yml`, `npm run smoke:post-deploy -- https://<dominio>`) comprueba el **alias de producción**, no
la URL única del despliegue: la protección de despliegues de Vercel redirige esa URL a su inicio de sesión. Revisa `/health`, cabeceras,
login 401, la guarda de Origin y la SPA.

## Compatibilidad con la base sin migrar

- El código nuevo captura SQLSTATE `42883`, `42P01` y `42703` (y `23514` cuando un CHECK todavía no admite un valor nuevo) y cae al camino
  anterior o a un estado honesto («no disponible aún»), nunca a un 500.
- **Ese fallback exige `SAVEPOINT`.** Cada request corre en una sola transacción (`ManagedPostgresEngine.withAppSession`). En Postgres,
  cualquier error deja la transacción abortada: la consulta de respaldo falla con `25P02`, y un `COMMIT` sobre una transacción abortada
  **no lanza error**, se convierte en `ROLLBACK`, así que el request respondería 200 con todo lo escrito revertido en silencio. Usa
  `runWithSavepointFallback` (`packages/db/src/savepoint-fallback.ts`): envuelve el camino primario en un savepoint y hace
  `ROLLBACK TO SAVEPOINT` antes del respaldo. En lotes, un savepoint por fila; en barridos de cron, una transacción por unidad.
  Demostración SQL en `scripts/verify-fallback-savepoint/`.
- **Defensa de último recurso**: `withAppSession` detecta que el `COMMIT` devolvió `ROLLBACK` y lanza un error explícito, para que un
  fallback sin savepoint sea un 500 visible y no un éxito falso. Si un flujo necesita tragarse un error, se le agrega su savepoint; nunca se
  relaja esta defensa.

## Orden de despliegue cuando cambia el enlace con `auth.uid()`

Una migración que ata una función `security definer` a `auth.uid() = p_caller_id` (o `auth.uid() is null` para las de sistema) exige que la
API abra la sesión con el id real. **Despliega primero el código y aplica la migración después**: el código nuevo contra la función vieja
sigue funcionando (la función sin la guarda no revisa `auth.uid()`), mientras que el código viejo contra la función endurecida rompe cada
llamada (`auth.uid()` nulo nunca iguala `p_caller_id`).

## Gates de CI

- `.github/workflows/ci-checks.yml`, en cada PR y push a `main` que toque código: `npm run typecheck`, `npm run lint`, `npm run test:unit`
  y el build de `apps/web`. Sus `paths` re-incluyen `docs/DEPLOY.md` y `supabase/migrations/README.md` porque pruebas de `test:unit` los leen.
- `npm run verify:migration-versions`: falla si dos archivos de `supabase/migrations/` comparten prefijo o si un espejo diverge de su
  fuente en `packages/*/migrations/`. Corre como paso propio de `postgres-real-gate.yml`, antes de levantar Postgres.
- **Gate de Postgres real** (`scripts/verify-real-postgres-ci/run-gate.mjs`): levanta un Postgres efímero, aplica todas las migraciones
  desde cero y corre cada `scripts/verify-*/` que tenga el contrato `bootstrap.sql` / `post-migrations.sql` / `assertions.sql`, cada escenario
  como aserción pass/fail. Nunca toca el proyecto de producción.

## Pasos por migración (restaurantes y plataforma)

**Voz: secreto por sucursal y token por llamada (migración 026).** Sin ella el código usa el secreto global `VOICE_TOOL_SECRET`, sin estado
de pedido en servidor ni bitácora de voz. Orden: (1) desplegar el código; (2) aplicar la 026 (aditiva); (3) crear el secreto de cada sucursal
con `POST /v1/restaurantes/:propertyId/admin/config/sucursales/:branchId/voz/secreto` (owner/admin; se muestra una vez); (4) que el worker pida
el token por llamada (`POST /v1/restaurantes/:org/voice/call-token`) y lo mande en `x-atiende-call-token`; (5) solo entonces
`VOICE_REQUIRE_CALL_TOKEN=true`. Diseño en `docs/VOZ-PM.md`.

**Chat de datos (migración 0029).** Sin ella las consultas se registran como una línea de log estructurada (sin resultados ni PII) en vez
de `core.data_chat_query_log`. Orden: (1) desplegar; (2) aplicar la 0029 (tabla y función nuevas); (3) configurar `OPENROUTER_API_KEY`
(`docs/LLM-GATEWAY.md`). El gasto cuenta contra `core.llm_org_budget` con el rol `restaurantes:data_chat`; se apaga sin desplegar con el
interruptor `agente:restaurantes:data_chat`.

**Segundo factor TOTP (migración 0026).** Cualquier orden es seguro: sin ella `/auth/2fa/*` responde 503. Después de aplicarla, el secreto
TOTP del staff se guarda cifrado con una clave derivada de `JWT_SECRET` (`packages/core-auth/src/staff-totp.ts`): rotar `JWT_SECRET`
deja ilegibles los secretos ya dados de alta y cada usuario debe volver a activar su 2FA (`docs/runbooks/ROTACION-DE-LLAVES.md`). El inicio de sesión lo pide solo con la migración `0116`; sin ella no se puede
activar (`/auth/2fa/status` responde `available: false`) y todos entran como siempre. Con ella, quien lo tiene activo recibe un reto de 5 minutos en vez de
sesión (`sesionOReto`, `apps/api/src/routes/auth.ts`). Si una persona pierde el teléfono y sus códigos de recuperación, un superadmin se lo quita en la ficha de la cuenta,
sección Equipo (migración `0117`): pide motivo y verificación reciente, avisa a la persona por correo y queda en la bitácora de seguridad. No sirve para uno mismo ni para otro superadmin.

**Invitaciones del equipo (migración 0119).** Cualquier orden es seguro: la API ya exige la sesión de la cuenta cuando el correo invitado tiene una, no
cambia el acceso de quien ya es miembro y revoca las invitaciones al dar de baja o degradar. La 0119 repite esas reglas junto al dato y además rechaza
las invitaciones cuyo creador perdió su rango por cualquier otra vía o antes de desplegar ese código. El enlace viaja solo en el correo: sin
`RESEND_API_KEY` la invitación se guarda y la pantalla avisa que el correo no pudo salir.

**Sesiones, topes y alcance por sucursal (migraciones 0120, 0121, 0122 y 205).** Cualquier orden respecto al código es seguro; entre ellas, la 205 va después de la 0121.
La API ya aplica las reglas sin ellas. La 0120 gasta cada refresh token en un solo paso y corta los enlaces pendientes; la 0121 y la 205 repiten el alcance por sucursal
junto al dato, completan el borrado de un cliente y hacen que la purga respete los bloqueos legales; la 0122 comparte los topes de entrada entre instancias cuando no
hay Redis (sin ella cada instancia cuenta por su cuenta). Verificación: `scripts/verify-sesiones-y-alcance`. Tras desplegar, vincular Google y activar la verificación en
dos pasos piden la contraseña actual, y quien tenga una pestaña abierta con la versión anterior solo tiene que recargarla para esas dos acciones.

**Registro, acceso del repartidor, contratos, demo y tope de pruebas (migraciones 0123 a 0126).** Cualquier orden entre ellas; con la 0124, **código primero** (con el
código anterior, acortar un contrato respondería 409). Sin la 0123 el reto del registro lo exige la API y los códigos del repartidor se comportan como antes; sin la 0124
acortar un contrato responde 503 y lo demás sigue igual; sin la 0125 la demo calcula el teléfono de la sesión y aceptar un agregado avisa en pantalla de la diferencia por
cobrar, pero el pago sigue como verificado; sin la 0126 rige el tope general. **Antes de aplicar la 0126**, revisa qué cuentas reales siguen en estado `trial` con fecha
de fin: su tope baja a 10 USD al mes salvo que tengan contrato vigente o un tope propio en `core.llm_org_budget`. Verificación: `scripts/verify-acceso-y-plataforma`.

**Barridos con reparto justo (migración 215).** Cualquier orden es seguro: mismas firmas y columnas. Reparte entre organizaciones el tope de los barridos de avisos, tomas y
propuestas, conserva los últimos 2,000 mensajes por conversación y corta la calle de la colonia que va al grupo de repartidores. Verificación: `scripts/verify-barridos-reparto-justo`.

**Secreto de voz ligado a quien lo generó (migración 216).** Cualquier orden es seguro: mismas firmas. Al dar de baja, degradar o quitar la sucursal a quien generó el
secreto de voz, ese secreto deja de servir sin ventana de gracia y se avisa a owner/admin; al aplicarla revoca los que ya estén en ese caso. Se restablece generando otro
(`POST …/voz/secreto`) y poniéndolo en el host del worker. Verificación: `scripts/verify-secreto-voz-autor`.

**Turno de WhatsApp por tramos (migración 217).** Cualquier orden es seguro; de preferencia, la migración primero. Sin ella el código comprueba el arrendamiento de la conversación por
tiempo transcurrido en vez de preguntarle a la base. Con el código nuevo ninguna conexión queda tomada mientras el modelo, Meta, el correo o Google contestan, y el barredor de turnos
huérfanos cubre a todas las organizaciones: necesita la 192. Durante el despliegue pueden convivir funciones viejas y nuevas: comparten el mismo arrendamiento.

**Comanda al punto de venta sin transacción (migración 218).** Cualquier orden es seguro. Sin ella las comandas se encolan y no se manda ninguna (quedan `pendiente`, visibles en el
panel): aplícala antes de encender un adaptador real. Un envío del que no se sabe el resultado pasa a captura manual «por confirmar» con aviso al staff; nunca se repite solo.
Verificación: `scripts/verify-restaurantes-comanda-sin-transaccion`.

**Índices en tablas grandes (migración 0100).** Solo índices; ningún código depende de ellos. En producción, **antes** de `supabase db push`:
`psql "$URL" -v ON_ERROR_STOP=1 -f scripts/indices-concurrentes/0100_indices_tablas_grandes.sql` (autocommit, nunca `-1`: `create index
concurrently` no bloquea escrituras). Con los índices ya creados la 0100 es un no-op; si encuentra uno INVALID aborta y dice cuál borrar.
Rollback: `drop index concurrently if exists <esquema>.<nombre>;` por índice.

**Velocidad de propuestas y Estadísticas (migraciones 224, 225 y 226).** Mismas firmas y mismos resultados; el código funciona con y sin ellas. En producción, **antes** de
`supabase db push`: `psql "$URL" -v ON_ERROR_STOP=1 -f scripts/indices-concurrentes/224_propuestas_sin_recorrer_pedidos.sql` (dos índices parciales chicos). La 225 depende de
la 224. Verificación: `scripts/verify-restaurantes-velocidad`. Rollback: en la cabecera de cada archivo.

**¿La base va por detrás? (migración 0101).** `core.migraciones_aplicadas()` devuelve, solo a sesión de sistema, las versiones que registró
la CLI. El detalle de `GET /health` (con el secreto interno) las trae; el `/health` público no. A mano:
`SMOKE_INTERNAL_SECRET=<secreto interno> npm run smoke:post-deploy -- https://<dominio> --detalle` (`--estricto` hace fallar el smoke si
faltan). El workflow del smoke no recibe el secreto (sus logs son públicos): ahí sale «sin medir». Sin la 0101 el detalle responde
`migraciones: { estado: "sin_medir" }`, nunca 500. Rollback: `drop function if exists core.migraciones_aplicadas();`.

Reversas manuales conocidas de otras migraciones: `docs/ROLLBACK.md`.
