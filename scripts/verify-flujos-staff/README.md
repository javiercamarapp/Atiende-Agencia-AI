# verify-flujos-staff

Verificación contra Postgres **real** de los recorridos del **staff autenticado** de restaurantes (`auth.uid()` real + membership real): alta de
categoría, producto y promoción; avance del pedido `pending -> preparando -> en_camino -> entregado`; asignación de repartidor.

Controles negativos: una cuenta sin membership no escribe, el staff de otra organización no ve ni actualiza el pedido, `anon` no lee pedidos y
`restaurantes.increment_promotion_uses` sigue siendo exclusiva de la sesión de sistema.

Los escenarios que no llevan alias de columna (un INSERT sin RETURNING) se marcan con el comentario `-- as should_fail`.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-flujos-staff/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-flujos-staff
```
