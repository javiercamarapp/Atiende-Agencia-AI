-- Aplica DESPUÉS de las migraciones reales. En Supabase real el USAGE de schema lo da la plataforma al exponerlo vía PostgREST, no una
-- migración. Los esquemas de producto son solo `core` y `restaurantes`.
grant usage on schema core, restaurantes to authenticated, anon;
