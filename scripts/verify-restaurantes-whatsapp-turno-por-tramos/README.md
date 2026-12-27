# verify-restaurantes-whatsapp-turno-por-tramos

El turno de WhatsApp se contesta por tramos: ninguna conexion ni transaccion queda tomada mientras responde el modelo u otro servicio externo.

- `assertions.sql`: `packages/domain-restaurantes/migrations/217_whatsapp_turno_por_tramos.sql` con RLS, GRANT y `auth.uid()` reales. Lo corre el gate de CI
  (`scripts/verify-real-postgres-ci/run-gate.mjs` descubre esta carpeta).
- `run.sh`: lo anterior y, ademas, `apps/api/tests/restaurantes-whatsapp-turno-por-tramos-pg-real.spec.ts`: el webhook, el motor (5 conexiones), el agente y el barredor reales
  contra un Postgres efimero, con un modelo simulado. Corre dos veces: con la 217 y sin ella (la base real va por detras del codigo). Mide, desde fuera del motor, cuantas
  conexiones quedan abiertas sin consultar mientras el modelo piensa.

Medicion de referencia (30 clientes a la vez, 5 conexiones, modelo de 2 s; Postgres 17 en una Mac cargada):

| | Respuestas 200 | 503 | Total | Conexiones retenidas > 0.5 s | Espera mas larga con la transaccion abierta |
|---|---|---|---|---|---|
| Una transaccion por turno | 10 | 20 | 11.9 s | 4 de 5 | 2,083 ms |
| Por tramos | 30 | 0 | 2.7 a 5.1 s | 0 | 4 a 214 ms |

Requiere `initdb`, `pg_ctl` y `psql` en PATH.
