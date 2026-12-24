-- Una sucursal por cada zona del catálogo (válidas), más nula, vacía, inexistente, abreviatura, con espacios y con otras mayúsculas.
insert into core.organization (id, vertical, name, slug, status) values ('a0000000-0000-4000-8000-000000000203', 'restaurantes', 'Zonas', 'zonas-203', 'active');
create table public.zonas_203 (id uuid primary key default gen_random_uuid(), zona text, antes_voz text, antes_cfo text, antes_corte interval);
insert into public.zonas_203 (zona)
  select name from pg_timezone_names
  union all values (null), (''), ('America/Atlantida'), ('CDT'), (' America/Merida'), ('america/merida'), ('America/Merida ');
-- El CHECK de formato no deja guardar las mal escritas; se quita solo en esta base desechable para probar la función con ellas.
alter table restaurantes.branch_detail drop constraint if exists branch_detail_zona_horaria_check;
set session_replication_role = replica;
insert into core.property (id, organization_id, vertical, name) select id, 'a0000000-0000-4000-8000-000000000203', 'restaurantes', id::text from public.zonas_203;
insert into restaurantes.branch_detail (property_id, organization_id, slug, zona_horaria) select id, 'a0000000-0000-4000-8000-000000000203', id::text, zona from public.zonas_203;
set session_replication_role = origin;
-- Una con cierre de madrugada: el corte del día de negocio también debe salir igual.
insert into restaurantes.branch_policy (property_id, organization_id, horario)
  select id, 'a0000000-0000-4000-8000-000000000203', '[{"dia":1,"abre":"13:00","cierra":"01:00"}]'::jsonb from public.zonas_203 where zona = 'America/Merida';
update public.zonas_203 t set antes_voz = restaurantes.voz_zona_horaria(t.id) where t.zona is null or t.zona like 'America/M%' or t.zona like 'America/C%' or t.zona not in (select name from pg_timezone_names) or t.zona in
  ('America/Bahia_Banderas', 'America/Tijuana', 'America/Hermosillo', 'America/Ojinaga', 'Europe/Madrid', 'UTC', 'Asia/Tokyo');
update public.zonas_203 t set antes_cfo = z.tz, antes_corte = z.corte from restaurantes.cfo_zonas((select array_agg(id) from public.zonas_203)) z where z.property_id = t.id;
