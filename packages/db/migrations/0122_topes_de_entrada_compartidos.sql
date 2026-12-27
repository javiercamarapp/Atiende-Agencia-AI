-- 0122 -- Topes de entrada compartidos entre instancias del servidor cuando no hay Redis.
--
-- QUE HACE: tabla core.intento_acceso (un contador por huella de llave) y dos funciones de sistema para sumar/leer y para borrar.
--
-- Justificacion de seguridad:
--  * Sin Redis, cada instancia cuenta sola y el tope de intentos de entrada vale «N instancias veces» (packages/core-ratelimit). La tabla guarda solo el
--    sha256 de la llave: ni correos ni direcciones IP.
--  * RLS encendida y sin ninguna policy ni GRANT: nadie la lee ni la escribe directo. Las funciones son SECURITY DEFINER, con search_path fijo y solo de
--    sistema (auth.uid() nulo); EXECUTE para authenticated porque la sesion de sistema corre con ese rol. Nada para public ni anon.
--  * Un solo INSERT ... ON CONFLICT: sumar es atomico aunque lleguen muchas peticiones a la vez. La higiene borra a lo mucho 50 filas viejas por llamada.
--
-- Compatibilidad: sin esta migracion el servidor sigue con la memoria de cada instancia (apps/api/src/production/limites-compartidos.ts). Orden: cualquiera.
--
-- REVERSA: drop function core.intento_acceso_contar(text, bigint, boolean, boolean); drop function core.intento_acceso_borrar(text);
--   drop table core.intento_acceso.

create table core.intento_acceso (
  llave text primary key check (llave ~ '^[0-9a-f]{64}$'),
  n integer not null check (n >= 1),
  desde timestamptz not null default now(),
  ultimo timestamptz not null default now()
);
create index intento_acceso_ultimo_idx on core.intento_acceso (ultimo);
alter table core.intento_acceso enable row level security;
revoke all on core.intento_acceso from public, anon, authenticated;

create function core.intento_acceso_contar(p_llave text, p_ventana_ms bigint, p_sumar boolean, p_renovar boolean)
returns table (n integer, ms_desde_ultimo bigint)
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
declare
  v_ahora timestamptz := clock_timestamp();
  v_limite timestamptz;
begin
  if auth.uid() is not null then
    raise exception 'intento_acceso_contar: solo la sesion de sistema' using errcode = '42501';
  end if;
  if p_ventana_ms is null or p_ventana_ms < 1000 or p_ventana_ms > 86400000 then
    raise exception 'intento_acceso_contar: ventana de 1 segundo a 1 dia' using errcode = '22023';
  end if;
  v_limite := v_ahora - make_interval(secs => p_ventana_ms / 1000.0);
  if not p_sumar then
    return query
      select i.n, (extract(epoch from v_ahora - i.ultimo) * 1000)::bigint from core.intento_acceso i
       where i.llave = p_llave and (case when p_renovar then i.ultimo else i.desde end) > v_limite;
    return;
  end if;
  delete from core.intento_acceso where llave in (select i.llave from core.intento_acceso i where i.ultimo < v_ahora - interval '1 day' and i.llave <> p_llave limit 50 for update skip locked);
  return query
    insert into core.intento_acceso as i (llave, n, desde, ultimo) values (p_llave, 1, v_ahora, v_ahora)
    on conflict (llave) do update set
      n = case when (case when p_renovar then i.ultimo else i.desde end) > v_limite then i.n + 1 else 1 end,
      desde = case when (case when p_renovar then i.ultimo else i.desde end) > v_limite then i.desde else v_ahora end,
      ultimo = v_ahora
    returning i.n, 0::bigint;
end;
$$;
revoke all on function core.intento_acceso_contar(text, bigint, boolean, boolean) from public, anon;
grant execute on function core.intento_acceso_contar(text, bigint, boolean, boolean) to authenticated;

create function core.intento_acceso_borrar(p_llave text)
returns void
language plpgsql
security definer
set search_path = core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'intento_acceso_borrar: solo la sesion de sistema' using errcode = '42501';
  end if;
  delete from core.intento_acceso where llave = p_llave;
end;
$$;
revoke all on function core.intento_acceso_borrar(text) from public, anon;
grant execute on function core.intento_acceso_borrar(text) to authenticated;
