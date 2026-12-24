# verify-crons-transaccion-por-unidad

Demuestra, contra Postgres **real**, el mecanismo por el que un barrido de cron necesita **una transacción por unidad** (organización o
sucursal). Con una sola transacción para todo el barrido y `try`/`catch` por unidad **sin SAVEPOINT**, un error SQL en una unidad deja la
transacción abortada (`25P02`), las siguientes fallan en cascada y el `COMMIT` final devuelve `ROLLBACK` **sin lanzar**: se pierde el trabajo
de todas y el cron responde `200`.

No depende de ninguna migración de negocio: usa el schema propio `demo` (`bootstrap.sql`), tabla `demo.unit_result`.

- **1-2** («antes»): una transacción para A/B/C, B falla; persisten 0 filas.
- **3-4** («después»): una transacción por unidad; A y C persisten.
- **5**: control, B nunca persiste.

La cabecera de `assertions.sql` explica por qué desactiva `ON_ERROR_STOP` un momento y por qué el `ROLLBACK` interno va en MAYÚSCULAS.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-crons-transaccion-por-unidad/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-crons-transaccion-por-unidad
```
