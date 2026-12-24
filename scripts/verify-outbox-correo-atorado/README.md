# verify-outbox-correo-atorado

Contra Postgres **real**: `packages/domain-restaurantes/migrations/202_correo_atorado_en_processing.sql` y
`packages/db/migrations/0115_mensajes_sin_entregar_recientes_primero.sql`. A mano con `run.sh`; en CI lo descubre
`scripts/verify-real-postgres-ci/run-gate.mjs`.

1. Sin doble envío: reclamado hace 29 min o ya `sent` no se vuelve a reclamar; `claimed_at` se escribe y se limpia al cerrar.
2. Rescate: a los 31 min se reclama una sola vez más; en su intento 5 pasa a `dead` sin reenvío; WhatsApp no se toca.
3. Mantenimiento diario: `core.desatascar_outbox_colgados_for_system` ya ve un correo atorado.
4. Espera creciente (0031) intacta: 60, 120, 240, 480 s y el quinto fallo no se reclama.
5. Lista: 100 más recientes con 120 vencidos delante; staff, anon y un superadmin con otro id no ven nada.
6. Permisos: 42501 a staff y anon; EXECUTE igual que antes.

Dos corridas a la vez: `scripts/verify-outbox-backoff-equidad/concurrencia.sh` (aplica todas las migraciones, incluida la 202).
