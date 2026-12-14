-- 114 -- Carga de cocina (rediseño estilo Skipper, 14-dic-2026): medidor del riel con dato real, nunca una capacidad inventada.
--
-- Capacidad = percentil 90 de los pedidos que la cocina tuvo ABIERTOS A LA VEZ en esta sucursal, en la misma hora local del dia, durante las
-- ultimas 8 semanas. Se muestrea cada 15 min: un pedido cuenta en el instante t si se creo antes de t y salio de cocina despues de t
-- (listo_at, o salio_at, o delivered_at: lo primero que exista; 090). Pedidos cancelados o cerrados sin ninguna de esas marcas no cuentan
-- (no se sabe cuando salieron de cocina), ni los programados (034: se crean horas antes de cocinarse). Solo cuentan los instantes con al menos un pedido (la sucursal operando); con menos de 12 instantes
-- asi, la capacidad es null y la interfaz no dibuja el medidor.
-- Abiertos ahora = pedidos en pending / por_aprobar / preparando.
--
-- QUE HACE (aditivo e idempotente): restaurantes.mapas_carga_cocina(org, sucursal) -> jsonb
--   { abiertos, capacidad_p90 (numeric | null), muestras, hora_local, generado_at }.
-- Depende de la 112 (restaurantes.mapas_sucursales_visibles).
--
-- Justificacion de seguridad:
--  * SECURITY DEFINER con search_path fijo (pg_temp al final): lee restaurantes.orders de toda la sucursal para un agregado. Autorizacion dentro,
--    igual que las lecturas de la 112: solo owner/admin/staff de ESA organizacion con alcance a ESA sucursal (mapas_sucursales_visibles); otra
--    organizacion, sucursal fuera de alcance, repartidor, sesion de sistema sin usuario y anon => 42501.
--  * Devuelve solo conteos (sin nombres, telefonos ni importes).
--  * revoke de public y anon; grant execute solo a authenticated (el API siempre conecta como authenticated). Verificado en
--    scripts/verify-mapas (escenario J: positivo, sin historial, cross-tenant, repartidor y anon).

create or replace function restaurantes.mapas_carga_cocina(p_organization_id uuid, p_property_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[] := restaurantes.mapas_sucursales_visibles(p_organization_id);
  v_tz text;
  v_hora int;
  v_abiertos int;
  v_p90 numeric;
  v_muestras int;
begin
  if v_visibles is null or not (p_property_id = any (v_visibles)) then
    raise exception 'mapas_carga_cocina: sin acceso a la sucursal' using errcode = '42501';
  end if;

  select coalesce(o.timezone, 'America/Mexico_City') into v_tz from core.organization o where o.id = p_organization_id;
  v_hora := extract(hour from now() at time zone v_tz)::int;

  select count(*)::int into v_abiertos
  from restaurantes.orders o
  where o.organization_id = p_organization_id and o.property_id = p_property_id
    and o.status in ('pending', 'por_aprobar', 'preparando');

  with historial as (
    select o.created_at, coalesce(o.listo_at, o.salio_at, o.delivered_at) as salio_cocina
    from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = p_property_id
      and o.created_at > now() - interval '56 days 4 hours'
      and o.status <> 'cancelado'
      and o.programado_para is null
      and coalesce(o.listo_at, o.salio_at, o.delivered_at) is not null
  ),
  instantes as (
    select t from generate_series(date_trunc('hour', now()) - interval '56 days', now() - interval '15 minutes', interval '15 minutes') as t
    where extract(hour from t at time zone v_tz)::int = v_hora
  ),
  conteos as (
    select i.t, count(h.created_at)::int as n
    from instantes i
    join historial h on h.created_at <= i.t and h.salio_cocina > i.t and h.created_at > i.t - interval '4 hours'
    group by i.t
  )
  select count(*)::int, percentile_cont(0.9) within group (order by n) into v_muestras, v_p90 from conteos;

  return jsonb_build_object(
    'abiertos', v_abiertos,
    'capacidad_p90', case when v_muestras >= 12 then round(v_p90::numeric, 1) else null end,
    'muestras', v_muestras,
    'hora_local', v_hora,
    'generado_at', now()
  );
end
$$;
revoke all on function restaurantes.mapas_carga_cocina(uuid, uuid) from public, anon;
grant execute on function restaurantes.mapas_carga_cocina(uuid, uuid) to authenticated;
