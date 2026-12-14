-- Gemelo concurrente de packages/domain-restaurantes/migrations/118_clientes_procedencia.sql (procedencia de clientes).
--
-- restaurantes.customers no esta en TABLAS_GRANDES, pero es de las tablas mas escritas del vertical: en produccion el indice se construye sin
-- bloquear escrituras ANTES de `supabase db push`, con autocommit y sin -1/--single-transaction:
--   psql "$URL_DE_LA_BASE" -v ON_ERROR_STOP=1 -f scripts/indices-concurrentes/118_clientes_procedencia.sql
-- Requiere la columna `procedencia`: corre primero el `alter table ... add column if not exists procedencia text[]` de la 118 (instantaneo,
-- sin reescribir la tabla) o aplica la migracion completa en un horario de poco movimiento. Idempotente (`if not exists`). Si se interrumpe, el
-- indice queda INVALID: `drop index concurrently if exists restaurantes.customers_procedencia_idx;` y vuelve a correr este archivo.

set lock_timeout = '60s';

create index concurrently if not exists customers_procedencia_idx
  on restaurantes.customers using gin (procedencia) where procedencia is not null;
