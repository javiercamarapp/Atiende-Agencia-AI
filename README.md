<p align="center">
  <img src="apps/web/public/atiende-wordmark.svg" alt="Atiende" width="220" />
</p>

# Atiende

Plataforma para restaurantes: recibe pedidos por **WhatsApp** y por **teléfono** con agentes de IA, y los lleva al panel de la
sucursal hasta la entrega.

## Módulos

- **Pedidos**: tablero en vivo por estado, programados, historial y comandas al POS.
- **Menú**: categorías, productos, precios por sucursal, disponibilidad e importación desde PDF o foto.
- **Sucursales y zonas**: horarios, reglas de pedido, zonas y geocercas de reparto.
- **Clientes**: ficha, historial e importación.
- **Agente de WhatsApp**: toma pedidos con las herramientas del dominio, pasa a una persona cuando hace falta y avisa al cliente.
- **Agente de voz**: atiende llamadas (Gemini Live sobre LiveKit + Twilio) con el mismo registro de herramientas.
- **Repartidores**: acceso por teléfono, entregas asignadas y estados en camino y entregado.
- **Reportes**: resumen, cierres del día, chat de datos e indicadores del agente.
- **Superadmin**: Resumen, Cuentas, Agentes, Consumo y costos, Operación, Seguridad y Privacidad.

## Stack

React + Vite (SPA) · Hono en Vercel (una función) · Supabase / Postgres con RLS · npm workspaces · Vitest y Playwright.
Modelos de lenguaje por OpenRouter (`docs/LLM-GATEWAY.md`).

## Estructura

```
apps/
  web/            SPA: panel de restaurantes, superadmin y páginas públicas
  api/            API Hono (entrada de Vercel en src/vercel.ts; api/index.js en la raíz es el bundle)
  voice-worker/   proceso de telefonía (LiveKit SIP), fuera de Vercel
packages/
  domain-restaurantes/   dominio: pedidos, menú, sucursales, agentes, voz, cierres, privacidad
  db/                    motor Postgres, migraciones de core, notificaciones
  agent-core/            gateway de LLM y chat de datos
  voice-core/            núcleo de la llamada de voz
  whatsapp-gateway/      envío y webhooks de Meta
  core-auth, core-authz, core-tenancy, core-pii, core-ratelimit, core-email, billing, config, ui
supabase/migrations/     espejo de migraciones para la Supabase CLI
scripts/                 verificadores contra Postgres real, smoke, respaldo, semillas de demo
docs/                    operación (ver abajo)
```

## Correr en local

```bash
npm ci
cp .env.example .env                                  # variables: docs/CREDENCIALES.md
node --experimental-strip-types apps/web/e2e/mock-api/main.ts &   # API simulada en 127.0.0.1:8788
VITE_API_BASE_URL=http://127.0.0.1:8788 npm run dev -w @atiende/web
```

La API real solo corre como función de Vercel (`apps/api/src/vercel.ts`); no hay servidor Node independiente. La demo de restaurantes
se carga con `npm run demo:pm` (dry-run por omisión; guion y runbook en `docs/demo-pm/`).

## Probar

```bash
npm run typecheck
npm run lint
npx vitest run <ruta> --maxWorkers=2     # solo lo que tocas; la suite completa la corre el CI
npm run test:e2e                         # navegador contra el build estático y la API simulada (docs/QA-E2E.md)
```

`npm run verify:migration-versions` revisa los espejos de migraciones. Los `scripts/verify-*/` corren contra Postgres real en
`postgres-real-gate.yml`. Workflows: `.github/workflows/README.md`.

## Desplegar

Mergear a `main` despliega a Producción en Vercel (código y crons de `vercel.json`). **Las migraciones van aparte**: nadie las aplica al
fusionar, y el código debe funcionar contra la base sin migrar. Detalle en `docs/DEPLOY.md`.

## Documentos

| Tema | Documento |
|---|---|
| Despliegue y orden de migraciones | `docs/DEPLOY.md` |
| Crons | `docs/CRONS.md` |
| Variables de entorno | `docs/CREDENCIALES.md` |
| Notificaciones in-app | `docs/NOTIFICACIONES.md` |
| Rollback | `docs/ROLLBACK.md` |
| Respaldo y restauración | `docs/RESPALDO-Y-RESTAURACION.md` |
| E2E de navegador | `docs/QA-E2E.md` |
| Incidentes, rotación de llaves, desastre | `docs/runbooks/INCIDENTES.md`, `docs/runbooks/ROTACION-DE-LLAVES.md`, `docs/runbooks/DR.md` |
| Voz | `docs/VOZ-PM.md`, `apps/voice-worker/README.md` |
| Ajustes del agente | `docs/AJUSTES-AGENTE-RESTAURANTES.md` |
| Gateway de LLM | `docs/LLM-GATEWAY.md` |
| Migraciones | `supabase/migrations/README.md` |
| Licencias de marcas | `LICENCIAS-MARCAS.md` |
