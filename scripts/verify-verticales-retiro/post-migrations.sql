-- Aplica DESPUÉS de las migraciones reales (incluidas la 0105, 0106 y 0107 del retiro de hoteles, despachos, licitaciones y
-- citas). En Supabase real el USAGE de schema lo da la plataforma al exponerlo vía PostgREST, no una migración. Solo quedan
-- `core` y `restaurantes`: los esquemas de las verticales retiradas ya no existen.
grant usage on schema core, restaurantes to authenticated, anon;
