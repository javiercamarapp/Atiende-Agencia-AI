# apps/api

API Hono de Atiende. En producción corre como **una función de Vercel**: `scripts/build-vercel-function.mjs` empaqueta
`src/vercel.ts` en `api/index.js` (raíz del repo) y `vercel.json` reescribe `/health`, `/auth/*`, `/v1/*`, `/internal/*` y
`/superadmin/*` hacia ella. No hay servidor Node independiente: `src/index.ts` es un marcador inerte a propósito.

## Estructura

- `src/app.ts`: `buildApp(deps)` arma la app (correlación por `requestId`, errores tipados de `@atiende/core-auth` a JSON con
  `code`/`message`, registro de rutas).
- `src/env.ts`: `loadApiEnv()` valida la configuración de `process.env`. Inventario y efectos: `docs/CREDENCIALES.md`; fuente de
  verdad del inventario: `src/integrations-status.ts`.
- `src/deps.ts`: contrato `AppDeps` (puertos que consumen las rutas; nunca Postgres directo).
- `src/production/deps.ts`: `buildProductionDeps()`, la implementación real contra Postgres gestionado; también arma el gateway de
  LLM (`src/production/llm-gateway.ts`, tabla de modelos en `llm-models.ts`; ver `docs/LLM-GATEWAY.md`).
- `src/routes/auth*.ts`: login, refresh, Google, enlace por correo, 2FA y acceso del repartidor por teléfono.
- `src/routes/verticals/restaurantes/`: panel de restaurantes, webhooks de WhatsApp, herramientas de voz, despachadores y crons
  `/internal/restaurantes/*` (ver su `README.md`).
- `src/routes/superadmin*.ts`: back office de plataforma (cuentas, agentes, consumo y costos, operación, seguridad, privacidad).
- `src/routes/internal/`: crons de plataforma (despachador de WhatsApp, resumen diario, mantenimiento, alertas, retención, avisos de
  prueba). Autenticados con `INTERNAL_SECRET` / `CRON_SECRET`; tabla en `docs/CRONS.md`.
- `src/routes/notifications.ts`: campana y página de notificaciones (`docs/NOTIFICACIONES.md`).
- `src/routes/billing.ts`: checkout y webhook de Stripe de la suscripción propia de Atiende.
- `src/salud/`: latidos de crons (`withHeartbeat`) y `GET /health`.
- `tests/`: pruebas de integración que ejercitan `buildApp()` de punta a punta contra un `AppDeps` en memoria.

El middleware de auth y tenancy vive en `@atiende/core-auth` y `@atiende/core-tenancy`.
