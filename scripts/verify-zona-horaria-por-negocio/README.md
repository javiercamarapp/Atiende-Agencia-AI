# verify-zona-horaria-por-negocio

Verificación contra Postgres **real** (RLS + GRANT, que el repositorio en memoria no aplica) de
`packages/domain-restaurantes/migrations/022_zona_horaria_branch_detail.sql` (`restaurantes.branch_detail.zona_horaria`):

- Positivo: cualquier staff de la organización edita la zona de su sucursal (mismo criterio que teléfono y dirección).
- Cross-tenant: el staff de otra organización actualiza 0 filas.
- `anon` puede LEER la zona (dato público de la sucursal) y nunca escribirla.

El camino con la base a medio migrar lo cubre `packages/domain-restaurantes/tests/zona-horaria-branch-savepoint.spec.ts`.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-zona-horaria-por-negocio/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-zona-horaria-por-negocio
```
