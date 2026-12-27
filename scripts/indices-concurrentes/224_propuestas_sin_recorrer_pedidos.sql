-- Gemelo concurrente de packages/domain-restaurantes/migrations/224_propuestas_sin_recorrer_pedidos.sql (detector de propuestas).
--
-- restaurantes.orders y restaurantes.order_status_events no estan en TABLAS_GRANDES, pero son las tablas mas escritas del vertical: en produccion los indices se
-- construyen sin bloquear escrituras ANTES de `supabase db push`, con autocommit y sin -1/--single-transaction:
--   psql "$URL_DE_LA_BASE" -v ON_ERROR_STOP=1 -f scripts/indices-concurrentes/224_propuestas_sin_recorrer_pedidos.sql
-- Idempotente (`if not exists`). Si una sentencia se interrumpe, el indice queda INVALID: `drop index concurrently if exists
-- restaurantes.<nombre>;` y vuelve a correr este archivo (la migracion 224 se niega a avanzar mientras quede uno INVALID).

set lock_timeout = '60s';

create index concurrently if not exists orders_abiertos_estimada_idx
  on restaurantes.orders (estimated_delivery_at)
  where estimated_delivery_at is not null and status in ('pending', 'preparando', 'en_camino', 'listo_para_recoger', 'problema');

create index concurrently if not exists order_status_events_cancelado_at_idx
  on restaurantes.order_status_events (at) where to_status = 'cancelado';
