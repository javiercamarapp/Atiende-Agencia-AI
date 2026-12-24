# verify-whatsapp-inline-sesion-staff

Verificación contra Postgres **real** del hallazgo crítico «drenado inline dentro de la transacción de una ruta de staff». El disparo inline
de WhatsApp (`apps/api/src/routes/verticals/whatsapp-dispatch.ts`) puede recibir `42501` si la sesión es la de un staff; sin SAVEPOINT ese
error aborta la transacción entera y el `commit` final devuelve `ROLLBACK` sin lanzar: el cambio de estado del pedido se pierde en silencio.

## Qué demuestra (8 escenarios)

Para el flujo real de restaurantes (cambiar el estado de un pedido desde el panel o desde el repartidor) y para la variante «Blocker A» (SELECT
sin GRANT en la base sin migrar):

- **ANTES** (sin SAVEPOINT): el pedido queda como estaba (`deberia_ser_0`).
- **DESPUÉS** (`SAVEPOINT` / `ROLLBACK TO SAVEPOINT` / `RELEASE`): el cambio de estado persiste (`deberia_ser_1`).

Los bloques hacen un `commit;` real; el `rollback;` final solo calza con el formato del gate.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-whatsapp-inline-sesion-staff/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-whatsapp-inline-sesion-staff
```
