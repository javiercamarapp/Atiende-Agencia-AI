# verify-seguimiento-cliente

Prueba contra Postgres real de `packages/domain-restaurantes/migrations/220_seguimiento_del_cliente.sql` (enlace de seguimiento para el cliente).

- `assertions.sql`: quién crea, consulta y revoca enlaces; respuesta idéntica para inexistente, vencido, revocado y pedido cerrado; posición y nombre
  del repartidor solo con ese pedido en camino; claves cerradas; anónimo sin acceso.
- `run.sh`: lo mismo contra un Postgres efímero local (`initdb`/`pg_ctl`). En CI lo juzga `scripts/verify-real-postgres-ci/run-gate.mjs`.
