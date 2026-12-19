-- Aplica DESPUÉS de las migraciones reales (incluidas la 0103 y la 0104 del retiro de rentas). En Supabase real el USAGE de
-- schema lo da la plataforma al exponerlo vía PostgREST, no una migración. Sin `rentas`: el esquema ya no existe.
grant usage on schema core, citas, hoteles, restaurantes, despachos, licitaciones to authenticated, anon;
