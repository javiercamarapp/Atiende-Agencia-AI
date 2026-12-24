# verify-superadmin-salud

Verificación, contra un Postgres **real**, de las funciones de `/superadmin/salud`
(`packages/db/migrations/0014_superadmin_salud_operativa.sql`, redefinidas en la 0105):

| Función | Qué expone |
|---|---|
| `core.record_cron_heartbeat` | De SISTEMA (`auth.uid() is null`): registra el latido de un cron. Única llamadora: `apps/api/src/salud/with-heartbeat.ts`. |
| `core.list_cron_heartbeats_for_superadmin` | Un latido por cron: estado, último error, duración, fallos consecutivos. |
| `core.get_outbox_health_for_superadmin` | La cola de mensajería de restaurantes, aunque esté vacía: conteo por estado, pendiente más viejo, muertos, último enviado. |

Las lecturas atan `p_caller_id` a `auth.uid()` y a `core.is_platform_superadmin`. Se prueba que el superadmin real ve los datos sembrados, que
un staff normal o una sesión de sistema con el UUID del superadmin reciben **cero filas**, que la escritura rechaza una sesión real (42501) y
que `anon` no ejecuta nada. Las tablas no tienen GRANT directo: sin esa atadura, cualquier staff podría leerlas por RPC.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-superadmin-salud/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-superadmin-salud
```
