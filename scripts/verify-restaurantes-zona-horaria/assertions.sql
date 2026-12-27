\set ON_ERROR_STOP on
\pset pager off
\echo '=== 1. La 203 responde lo mismo que las funciones que reemplaza, sin recorrer el catalogo para una zona de Mexico y sin permisos de mas ==='
begin;
-- Las definiciones anteriores (035 y 082), copiadas con otro nombre: son la referencia contra la que se compara.
create or replace function public.voz_zona_horaria_antes(p_property_id uuid)
returns text
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select coalesce(
    (select bd.zona_horaria from restaurantes.branch_detail bd
      where bd.property_id = p_property_id
        and bd.zona_horaria is not null
        and exists (select 1 from pg_catalog.pg_timezone_names z where z.name = bd.zona_horaria)),
    'America/Mexico_City'
  );
$$;
create or replace function public.cfo_zonas_antes(p_props uuid[])
returns table (property_id uuid, tz text, corte interval)
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  with z as materialized (select zn.name from pg_catalog.pg_timezone_names zn)
  select x.pid,
         coalesce((select bd.zona_horaria from restaurantes.branch_detail bd
                    where bd.property_id = x.pid and bd.zona_horaria is not null and exists (select 1 from z where z.name = bd.zona_horaria)),
                  'America/Mexico_City'),
         restaurantes.dia_negocio_corte(x.pid)
    from unnest(p_props) as x(pid);
$$;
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
update public.zonas_203 t set antes_voz = public.voz_zona_horaria_antes(t.id) where t.zona is null or t.zona like 'America/M%' or t.zona like 'America/C%' or t.zona not in (select name from pg_timezone_names) or t.zona in
  ('America/Bahia_Banderas', 'America/Tijuana', 'America/Hermosillo', 'America/Ojinaga', 'Europe/Madrid', 'UTC', 'Asia/Tokyo');
update public.zonas_203 t set antes_cfo = z.tz, antes_corte = z.corte from public.cfo_zonas_antes((select array_agg(id) from public.zonas_203)) z where z.property_id = t.id;
do $$
declare
  n int;
  t0 timestamptz;
  ms numeric;
  v_mx uuid[];
begin
  -- 1) La lista de la migración está completa en el catálogo (si PostgreSQL retirara una, la migración dejaría de ser equivalente).
  select count(*) into n from pg_timezone_names where name in ('America/Mexico_City', 'America/Merida', 'America/Cancun', 'America/Monterrey', 'America/Matamoros', 'America/Chihuahua',
    'America/Ciudad_Juarez', 'America/Ojinaga', 'America/Hermosillo', 'America/Mazatlan', 'America/Bahia_Banderas', 'America/Tijuana');
  if n <> 12 then raise exception 'zonas de Mexico en el catalogo: % de 12', n; end if;

  -- 2) cfo_zonas: TODAS las zonas del catálogo, la nula y las inválidas dan lo mismo que antes, corte incluido.
  select count(*) into n from public.zonas_203 t join restaurantes.cfo_zonas((select array_agg(id) from public.zonas_203)) z on z.property_id = t.id
   where z.tz is distinct from t.antes_cfo or z.corte is distinct from t.antes_corte;
  if n <> 0 then raise exception 'cfo_zonas cambio en % sucursales', n; end if;
  select count(*) into n from public.zonas_203 where antes_corte = interval '1 hour';
  if n <> 1 then raise exception 'el corte de madrugada no entro en la prueba (%)', n; end if;

  -- 3) voz_zona_horaria: México, otras del catálogo, nula e inválidas.
  select count(*) into n from public.zonas_203 t where t.antes_voz is not null and restaurantes.voz_zona_horaria(t.id) is distinct from t.antes_voz;
  if n <> 0 then raise exception 'voz_zona_horaria cambio en % sucursales', n; end if;
  select count(*) into n from public.zonas_203 where antes_voz is not null;
  if n < 45 then raise exception 'voz_zona_horaria se probo con pocas zonas (%)', n; end if;
  select count(*) into n from public.zonas_203 t where (t.zona is null or t.zona not in (select name from pg_timezone_names)) and restaurantes.voz_zona_horaria(t.id) <> 'America/Mexico_City';
  if n <> 0 then raise exception 'una zona nula o invalida no cayo a la de Mexico (%)', n; end if;
  if restaurantes.voz_zona_horaria(gen_random_uuid()) <> 'America/Mexico_City' then raise exception 'sucursal inexistente'; end if;

  -- 4) Una zona de la lista no recorre el catálogo: 200 llamadas caben en menos de lo que cuestan unas pocas del recorrido.
  select array_agg(id) into v_mx from public.zonas_203 where zona = 'America/Merida';
  t0 := clock_timestamp();
  perform restaurantes.voz_zona_horaria(v_mx[1]) from generate_series(1, 200);
  perform tz from generate_series(1, 200), lateral restaurantes.cfo_zonas(v_mx);
  ms := extract(epoch from clock_timestamp() - t0) * 1000;
  if ms > 1500 then raise exception 'sigue recorriendo el catalogo: % ms en 400 llamadas', round(ms); end if;

  -- 5) Permisos: nadie las ejecuta directamente.
  select count(*) into n from unnest(array['anon', 'authenticated']) r, unnest(array['restaurantes.voz_zona_horaria(uuid)', 'restaurantes.cfo_zonas(uuid[])']) f where has_function_privilege(r, f, 'execute');
  if n <> 0 then raise exception 'hay % permisos de ejecucion de mas', n; end if;
end $$;

rollback;
