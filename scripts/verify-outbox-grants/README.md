# verify-outbox-grants

Verificación contra Postgres **real** de los GRANT del outbox de correo de restaurantes
(`packages/domain-restaurantes/migrations/012_email_outbox_authenticated_grants.sql`), algo que el repositorio en memoria no puede ver porque no
aplica RLS ni GRANT.

`enqueue_messaging_outbox`, `claim_email_outbox_batch` y `complete_email_outbox_job` son `security definer`, pero su EXECUTE solo lo tenía
`service_role`, un rol que este monorepo no usa (`withAppSession` conecta como `authenticated`): toda llamada fallaba. El script demuestra que:

1. `authenticated` SÍ puede llamarlas.
2. La verificación interna de cada función bloquea al staff sin acceso a la organización objetivo (sin fuga cross-tenant).
3. La única cola de mensajería de la base es la de restaurantes.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-outbox-grants/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-outbox-grants
```
