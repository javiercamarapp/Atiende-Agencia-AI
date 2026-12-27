# verify-whatsapp-plantillas-automaticas

Verificación contra Postgres real de `packages/db/migrations/0118_whatsapp_plantillas_automaticas.sql`: registro de la WABA, estados por WABA, activación en
`core.whatsapp_plantilla` solo cuando todas las WABA conectadas aprueban, `reactivacion_promo` sin encender campañas, turno de la tarea programada,
desconexión y rastro del superadmin. Escenarios positivos, negativos, entre organizaciones, staff (42501) y anon. Ver `assertions.sql`.

- Manual: `scripts/verify-whatsapp-plantillas-automaticas/run.sh` (requiere `initdb`/`pg_ctl`/`psql`; usa un cluster efímero).
- CI: `scripts/verify-real-postgres-ci/run-gate.mjs` descubre este directorio solo.
