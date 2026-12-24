# verify-flujos-sistema-2

Verificación contra Postgres **real** de `packages/domain-restaurantes/migrations/017_restaurantes_sistema_whatsapp_channel_config.sql`: el
webhook de WhatsApp entrante resuelve la organización por `phone_number_id` bajo sesión de sistema (antes, RLS negaba la lectura a todos).

Controles: el staff sigue viendo la config de su organización, el de otra organización no la ve, `anon` sigue sin acceso y nadie escribe
directo en la tabla (la migración es solo SELECT).

`FLUJOS_SISTEMA_2_SKIP_FIX=1 scripts/verify-flujos-sistema-2/run.sh` aplica todo menos esa migración y reproduce el estado anterior.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-flujos-sistema-2/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-flujos-sistema-2
```
