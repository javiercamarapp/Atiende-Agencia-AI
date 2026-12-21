-- seed-sintetico.sql — datos 100% FICTICIOS para el drill sintético (CI y pruebas).
-- Se aplica sobre una base efímera con TODAS las migraciones ya corridas. No contiene
-- nada derivado de producción. Basta con que cada esquema respaldado con tablas de
-- datos tenga filas para que "conteos por tabla" sea una comprobación con sentido
-- (Atiende es solo restaurantes desde el 21-dic-2026: core + restaurantes).
insert into core.organization (vertical, name, slug)
values ('restaurantes', 'Org sintética restaurantes', 'sintetica-restaurantes');

insert into restaurantes.categories (organization_id, name, slug)
select o.id, 'Categoría sintética ' || g, 'categoria-sintetica-' || g
from core.organization o, generate_series(1, 5) g
where o.slug = 'sintetica-restaurantes';
