# verify-plataforma-supresion-organizacion

Verificación contra Postgres real de `packages/db/migrations/0112_supresion_por_organizacion.sql`
(lista de supresión por organización `core.supresion_contacto_organizacion`). Ver `docs/SUPRESION.md`.

- `run.sh` -- manual, con `initdb`/`pg_ctl`/`psql` locales.
- El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`) la descubre sola (tiene `bootstrap.sql`,
  `post-migrations.sql` y `assertions.sql`).

Cubre: registro idempotente solo-sistema, consulta booleana solo-sistema, reactivación solo-sistema, aislamiento
entre organizaciones (la baja de una no responde por otra, ni toca la lista global, ni la global se borra desde
aquí), rechazo de sesión de staff y de anon, rechazo de parámetros inválidos (organización nula, hash que no es
SHA-256 en hex), lectura y escritura directas de la tabla denegadas a todos los roles de la aplicación, borrado
en cascada con la organización y funciones definer con `search_path` fijo.
