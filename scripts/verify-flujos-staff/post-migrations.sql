-- Aplica DESPUÉS de las migraciones reales (los schemas no existen todavía cuando corre bootstrap.sql): en Supabase real esto lo
-- hace la plataforma al exponer un schema vía PostgREST, no una migración de este repo.
grant usage on schema restaurantes, core to authenticated, anon;
