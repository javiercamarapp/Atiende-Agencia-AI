-- Gemelo concurrente de packages/domain-restaurantes/migrations/112_mapas_rastreo_busqueda.sql (mapas, rastreo y buscador global).
--
-- restaurantes.orders y restaurantes.customers no estan en TABLAS_GRANDES, pero son las tablas mas escritas del vertical: en produccion se
-- construyen sin bloquear escrituras ANTES de `supabase db push`, con autocommit y sin -1/--single-transaction:
--   psql "$URL_DE_LA_BASE" -v ON_ERROR_STOP=1 -f scripts/indices-concurrentes/112_mapas_rastreo_busqueda.sql
-- Idempotente (`if not exists`). Si una sentencia se interrumpe, el indice queda INVALID: `drop index concurrently if exists
-- restaurantes.<nombre>;` y vuelve a correr este archivo (la migracion 112 se niega a avanzar mientras quede uno INVALID).

set lock_timeout = '60s';

create index concurrently if not exists orders_org_entregado_idx
  on restaurantes.orders (organization_id, delivered_at) where delivered_at is not null;

create index concurrently if not exists orders_org_numero_idx
  on restaurantes.orders (organization_id, order_number);

create index concurrently if not exists customers_org_tel_ultimos4_idx
  on restaurantes.customers (organization_id, right(regexp_replace(phone, '[^0-9]', '', 'g'), 4));
