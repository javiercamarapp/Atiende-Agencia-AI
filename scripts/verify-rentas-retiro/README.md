# verify-rentas-retiro

Verificación contra Postgres **real** del retiro de la vertical rentas: migraciones `packages/db/migrations/0103_core_sin_lecturas_rentas.sql`
(12 funciones de core dejan de leer `rentas.*`) y `0104_retiro_esquema_rentas.sql` (`drop schema rentas cascade`, autorizado por Javier el
14-dic-2026). La descubre sola el gate (`scripts/verify-real-postgres-ci/run-gate.mjs`), que aplica **todas** las migraciones.

Qué comprueba (`assertions.sql`):

- **A**: el esquema `rentas` no existe; ninguna función, policy, vista ni `search_path` fuera de él lo menciona; la policy del portal de
  propietario sobre `core.organization` ya no está.
- **B**: las 12 funciones existen con su misma firma; las 11 `security definer` lo siguen siendo con `search_path` fijo; las internas
  siguen sin EXECUTE para `authenticated`.
- **C**: cada función corre sin error en la sesión que le toca (sistema, superadmin o interna) y ya no devuelve filas ni colas `rentas`;
  `_reencolar_mensaje_muerto` con la cola `rentas` responde «cola desconocida» (22023), `org_conteo_vertical` da razones honestas.
- **D**: permisos sin cambios: `anon` rebota, un usuario normal no ve nada ni se hace pasar por superadmin, las de sistema rechazan una
  sesión real (42501) y las internas no son ejecutables por `authenticated`.
- **E**: `core.system_run_retention_purge` (purga diaria) corre completa para todas las clases de `core.retention_class`, deja una fila
  por corrida en `core.purge_run_log`, y las clases `rentas_*` quedan en `sin_ejecutor` sin tocar nada.

Correrla sola (con un Postgres local ya arrancado):

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-rentas-retiro
```
