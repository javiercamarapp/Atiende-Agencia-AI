# @atiende/db

Núcleo de datos compartido: esquema `core`, motor de Postgres gestionado y repositorios de plataforma.

## Migraciones

`migrations/NNNN_nombre.sql` (cuatro dígitos, esquema `core`): organizaciones, sucursales (`property`), staff, membresías,
invitaciones, auditoría, uso de LLM, notificaciones, privacidad de plataforma y funciones de superadmin. Las del dominio viven en
`packages/domain-restaurantes/migrations/` (tres dígitos). Cada archivo tiene su espejo byte-idéntico en `supabase/migrations/`
(ver `supabase/migrations/README.md`); el comentario de cabecera de cada migración explica su justificación de seguridad.
Se aplican con el CLI de Supabase, nunca al fusionar (`docs/DEPLOY.md`).

## Código (`src/`)

- `managed-postgres-engine.ts`: `openManagedPostgres`, implementación de `TenancyEngine`/`TenantDbSession`
  (`@atiende/core-tenancy`) contra Supabase; la usa `apps/api/src/production/deps.ts`.
- `savepoint-fallback.ts`: `runWithSavepointFallback`, el camino obligatorio para tolerar una base sin migrar dentro de una
  transacción compartida (SQLSTATE `42883`/`42P01`/`42703`). Pruebas con `AbortAwareFakeSession` (`tests/support/`).
- `password.ts`: `hashPassword`/`verifyPassword` (scrypt).
- `core-repository.ts`, `postgres-core-repository.ts`, `in-memory-core-repository.ts`: puertos de login, invitación de staff y
  miembros por rol (selector de repartidores).
- `notificaciones/`: `emitirNotificacion` y el catálogo `CATALOGO_NOTIFICACIONES` (`docs/NOTIFICACIONES.md`).
- `superadmin-*-repository.ts`, `salud-repository.ts`, `plataforma-privacidad-repository.ts`, `llm-usage-repository.ts`:
  lecturas y escrituras del back office, salud de crons y colas, privacidad de plataforma y consumo de LLM.

`db:migrate` y `db:seed` del `package.json` raíz apuntan a `src/cli.ts`, que no existe: son scripts sin uso.
