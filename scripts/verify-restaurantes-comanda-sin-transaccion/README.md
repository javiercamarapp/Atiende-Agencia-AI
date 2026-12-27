# verify-restaurantes-comanda-sin-transaccion

La comanda se manda al punto de venta sin conexion ni transaccion tomada, y un envio del que no se sabe el resultado lo revisa una persona: nunca se repite solo.

- `assertions.sql`: `packages/domain-restaurantes/migrations/218_comanda_pos_sin_transaccion.sql` con RLS, GRANT y `auth.uid()` reales. Lo corre el gate de CI
  (`scripts/verify-real-postgres-ci/run-gate.mjs` descubre esta carpeta).
- `run.sh`: lo anterior y, ademas, `apps/api/tests/restaurantes-comanda-sin-transaccion-pg-real.spec.ts`: la ruta de pedidos por voz, el turno de WhatsApp y el despachador
  reales contra un Postgres efimero, con un punto de venta simulado. Corre dos veces: con la 218 y sin ella (la base real va por detras del codigo).

Requiere `initdb`, `pg_ctl` y `psql` en PATH.
