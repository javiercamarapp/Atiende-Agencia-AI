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
