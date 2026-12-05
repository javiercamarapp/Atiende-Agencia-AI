# verify-restaurantes-config-alcance-general

Verificación contra Postgres real de
`packages/domain-restaurantes/migrations/110_config_organizacion_exige_alcance_general.sql`: las dos escrituras de
configuración que son UNA fila por organización (`restaurantes.update_privacy_config` y
`restaurantes.cliente_politica_guardar`) exigen owner/admin con acceso a todas las sucursales
(`core.membership.property_ids` nulo).

- `run.sh` -- manual, con `initdb`/`pg_ctl`/`psql` locales.
- El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`) la descubre sola (tiene `bootstrap.sql`,
  `post-migrations.sql` y `assertions.sql`).

Cubre: positivo (dueño y admin general guardan y el valor queda), negativo (admin acotado a una sucursal: 42501 y
el valor no cambia; `staff`; sesión de sistema sin actor), cross-tenant (dueño de otra organización), anon sin
EXECUTE, validación de rango intacta y funciones definer con `search_path` fijo.
