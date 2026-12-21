-- Demuestra, a nivel SQL puro contra Postgres real, el mecanismo COMPLETO que
-- motiva runWithSavepointFallback (packages/db/src/savepoint-fallback.ts) — ver el
-- comentario de cabecera de ese archivo para el diseño. Corre vía ./run.sh (UNA
-- sola conexión psql por escenario, para que BEGIN/COMMIT del propio escenario se
-- vean de verdad — a diferencia del resto de scripts/verify-*/assertions.sql de
-- este repo, que run-gate.mjs envuelve SIEMPRE en `begin;...rollback;`: esa
-- envoltura genérica no puede probar "qué tag de comando devuelve un COMMIT real",
-- así que este archivo NO sigue esa convención y run.sh lo parsea con su propia
-- lógica, no con scripts/verify-real-postgres-ci/run-gate.mjs).
--
-- Cada escenario imprime su propio marcador \echo ANTES y DESPUÉS -- run.sh graba
-- la salida completa de psql (que incluye el tag de cada comando: BEGIN/INSERT/
-- ERROR/COMMIT/ROLLBACK) y hace el pass/fail por grep entre esos marcadores.
\set ON_ERROR_STOP off
\pset pager off

-- =============================================================================
-- ESCENARIO 1 — SIN SAVEPOINT: un error deja la transacción abortada, la consulta
-- de "camino de respaldo" falla con 25P02, y el COMMIT final NO lanza error --
-- devuelve el tag ROLLBACK. Tabla temporal (vive solo en esta sesión) para poder
-- verificar DESPUÉS, en la misma sesión, que la transacción completa se revirtió.
-- =============================================================================
\echo 'MARCA-ESCENARIO-1-INICIO'
begin;
create temp table t_sin_savepoint(x int);
insert into t_sin_savepoint values (1);
select 1/0; -- SQLSTATE 22012 -- deja la transacción ABORTADA (cualquier error sirve; el mecanismo no depende del código específico)
select 1 as intento_de_respaldo_sin_savepoint; -- debe fallar con 25P02 -- la "consulta de respaldo" de un catch simple, sin SAVEPOINT
commit; -- Postgres NO lanza error -- imprime el tag ROLLBACK, no COMMIT
\echo 'MARCA-ESCENARIO-1-FIN'
-- La tabla temporal NUNCA debió persistir -- toda la transacción (CREATE TABLE
-- incluido) se revirtió. Esta consulta debe fallar ("relation ... does not
-- exist"), prueba independiente de que el COMMIT de arriba fue en realidad un
-- ROLLBACK.
\echo 'MARCA-ESCENARIO-1-VERIFICACION-INICIO'
select count(*) from t_sin_savepoint;
\echo 'MARCA-ESCENARIO-1-VERIFICACION-FIN'

-- =============================================================================
-- ESCENARIO 2 — CON SAVEPOINT: el mismo error, pero protegido -- ROLLBACK TO
-- SAVEPOINT recupera la sesión, el camino de respaldo SÍ corre, y el COMMIT final
-- es un COMMIT real.
-- =============================================================================
create table t_con_savepoint(x int); -- tabla PERMANENTE -- para verificar los datos en una sesión NUEVA después de este script.
\echo 'MARCA-ESCENARIO-2-INICIO'
begin;
insert into t_con_savepoint values (1);
savepoint sp_demo;
select 1/0; -- mismo error que el escenario 1
rollback to savepoint sp_demo; -- ESTO es lo que el escenario 1 no tenía -- recupera la sesión
release savepoint sp_demo;
insert into t_con_savepoint values (2); -- "camino de respaldo" -- ahora SÍ corre sin 25P02
commit; -- tag real COMMIT
\echo 'MARCA-ESCENARIO-2-FIN'
\echo 'MARCA-ESCENARIO-2-VERIFICACION-INICIO'
select count(*) as filas from t_con_savepoint; -- debe ser 2 -- la fila de ANTES del error Y la del camino de respaldo, ambas persistieron
\echo 'MARCA-ESCENARIO-2-VERIFICACION-FIN'

-- (El ESCENARIO 3 -- citas.appointments contra el CHECK viejo -- se retiró con la vertical citas: la migración 0107 borra
-- el esquema. Los escenarios 1 y 2 demuestran el mecanismo completo con SQL puro.)
