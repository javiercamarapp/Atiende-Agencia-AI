-- 225 -- Estadísticas de ventas: abrir los renglones del pedido dentro de la consulta y no leer pedidos que la pantalla no usa.
--
-- POR QUÉ: `cfo_pedidos_base` (200) llama a `cfo_renglones` una vez por pedido del rango, y esa función no se puede fundir en la consulta porque lleva
-- `set search_path` (ver la 224). Lo pagan ventas por día, descuento, canasta, productos y detalle de pedidos. Además, las reposiciones leían todos los pedidos del
-- rango para quedarse con unos cuantos, y las ventas por hora calculaban una venta bruta que no devuelven.
--
-- QUÉ HACE (mismas firmas, mismas filas y mismo orden):
--   1. cfo_pedidos_base (200): escribe las reglas de `cfo_renglones` (086) dentro de la consulta. Es su único cambio.
--   2. cfo_cortesias (081): parte de los pedidos de reposición, por llave, con las mismas reglas de la base.
--   3. cfo_ventas_hora (081): sale de `cfo_venta_lean` (082/200), que aplica las mismas reglas de venta sin abrir los renglones.
--
-- Justificación de seguridad: las tres conservan SECURITY DEFINER, search_path fijo, la validación de alcance (`cfo_resolver_sucursales`; la base la hacen quienes la llaman) y
-- sus permisos. No leen tablas nuevas ni devuelven filas que antes no devolvieran.
--
-- ORDEN DE DESPLIEGUE: indistinto respecto del código. Prueba: scripts/verify-restaurantes-velocidad/.
--
-- REVERSA: volver a crear las tres funciones con su cuerpo anterior (200 para cfo_pedidos_base, 081 para las otras dos).

create or replace function restaurantes.cfo_pedidos_base(p_org uuid, p_props uuid[], p_desde date, p_hasta date)
returns table (
  order_id uuid,
  order_number bigint,
  property_id uuid,
  customer_id uuid,
  items jsonb,
  dia_negocio date,
  hora_local integer,
  dow_negocio integer,
  source text,
  canal_efectivo text,
  status text,
  payment_method text,
  es_venta boolean,
  es_reposicion boolean,
  es_falso boolean,
  bruta_centavos bigint,
  neta_centavos bigint,
  desc_centavos bigint,
  es_compensacion boolean,
  propina_centavos bigint,
  entregado_min numeric
)
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  with par as materialized (
    select x.pid as property_id, restaurantes.voz_zona_horaria(x.pid) as tz, restaurantes.dia_negocio_corte(x.pid) as corte
      from unnest(p_props) as x(pid)
  ),
  repos as materialized (
    select distinct s.reposicion_order_id as order_id
      from restaurantes.solicitud_aprobacion s
     where s.organization_id = p_org and s.reposicion_order_id is not null
  ),
  src as (
    select o.id, o.order_number, o.property_id, o.customer_id, o.items,
           -- Captura del personal (090/198): teléfono, mostrador o WhatsApp a mano en vez de un solo «equipo». Sin el dato sigue siendo 'admin'.
           case when o.source = 'admin' and o.canal_captura is not null then o.canal_captura else o.source end as source,
           o.status, o.payment_method,
           o.total, o.propina, o.canal, o.customer_address, o.notes, o.delivered_at, o.pedido_falso_at,
           par.tz, par.corte, coalesce(o.promovido_at, o.created_at) as inicio
      from restaurantes.orders o
      join par on par.property_id = o.property_id
     where o.organization_id = p_org
       and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
       and o.status <> 'programado'
       and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
       -- Ventana ampliada (zona horaria y corte) y recortada despues por dia de negocio. promovido_at cubre programados creados antes.
       and ((o.created_at >= ((p_desde - 3)::timestamp at time zone 'UTC') and o.created_at < ((p_hasta + 4)::timestamp at time zone 'UTC'))
         or (o.promovido_at >= ((p_desde - 3)::timestamp at time zone 'UTC') and o.promovido_at < ((p_hasta + 4)::timestamp at time zone 'UTC')))
  ),
  dn as (
    select s.*, ((s.inicio at time zone s.tz) - s.corte)::date as dia
      from src s
  )
  select d.id, d.order_number, d.property_id, d.customer_id, d.items,
         d.dia,
         extract(hour from (d.inicio at time zone d.tz))::integer,
         extract(isodow from d.dia)::integer,
         d.source,
         coalesce(d.canal, case when d.customer_address is not null then 'domicilio' else 'recoger' end),
         d.status,
         d.payment_method,
         v.es_venta,
         (r.order_id is not null),
         (d.pedido_falso_at is not null),
         b.bruta,
         n.neta,
         case when v.es_venta then greatest(b.bruta - n.neta, 0) else 0 end::bigint,
         (coalesce(d.notes, '') like '%Promoción aplicada: GRACIAS-%'),
         coalesce(round(d.propina * 100), 0)::bigint,
         case when d.status in ('entregado', 'completado') and d.delivered_at is not null and d.delivered_at >= d.inicio
              then round(extract(epoch from (d.delivered_at - d.inicio))::numeric / 60.0, 2) end
    from dn d
    left join repos r on r.order_id = d.id
    cross join lateral (select coalesce(sum(round(x.precio * x.cantidad * 100)), 0)::bigint as bruta from (
      select nullif(pg_catalog.btrim(e.value ->> 'id'), '') as producto_ref,
             case when (e.value ->> 'listPrice') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$' then (e.value ->> 'listPrice')::numeric else (e.value ->> 'price')::numeric end as precio,
             (e.value ->> 'quantity')::numeric as cantidad
        from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(d.items) = 'array' then d.items else '[]'::jsonb end) as e(value)
       where pg_catalog.jsonb_typeof(e.value) = 'object'
         and (e.value ->> 'price') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$'
         and (e.value ->> 'quantity') ~ '^[0-9]{1,6}$'
    ) x) b
    cross join lateral (select round(d.total * 100)::bigint as neta) n
    cross join lateral (
      select (d.status not in ('cancelado', 'no_recogido', 'por_aprobar') and d.pedido_falso_at is null and r.order_id is null) as es_venta
    ) v
   where d.dia between p_desde and p_hasta;
$$;
revoke all on function restaurantes.cfo_pedidos_base(uuid, uuid[], date, date) from public, anon, authenticated;

create or replace function restaurantes.cfo_cortesias(p_org uuid, p_props uuid[], p_desde date, p_hasta date)
returns table (
  property_id uuid,
  dia_negocio date,
  reposiciones bigint,
  valor_lista_centavos bigint,
  renglones_sin_precio bigint
)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_props uuid[];
begin
  v_props := restaurantes.cfo_resolver_sucursales(p_org, p_props);
  perform restaurantes.cfo_validar_rango(p_desde, p_hasta);
  return query
    with repos as materialized (
      select distinct s.reposicion_order_id as order_id
        from restaurantes.solicitud_aprobacion s
       where s.organization_id = p_org and s.reposicion_order_id is not null
    ),
    -- Solo los pedidos de reposicion (unos cuantos), por su llave: mismas reglas de cfo_pedidos_base (200) sin leer el resto del rango.
    b as (
      select o.id as order_id, o.property_id, o.items,
             ((coalesce(o.promovido_at, o.created_at) at time zone par.tz) - par.corte)::date as dia_negocio
        from repos r
        join restaurantes.orders o on o.id = r.order_id
        join restaurantes.cfo_zonas(v_props) par on par.property_id = o.property_id
       where o.organization_id = p_org
         and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
         and o.status not in ('programado', 'cancelado', 'por_aprobar')
         and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
         and ((coalesce(o.promovido_at, o.created_at) at time zone par.tz) - par.corte)::date between p_desde and p_hasta
    ),
    reng as (
      select b.order_id, b.property_id, b.dia_negocio,
             case when pr.id is null then null
                  else round(coalesce(bp.price, pr.price) * x.cantidad * 100)::bigint end as valor,
             (pr.id is null) as sin_precio
        from b
        cross join lateral (
          select nullif(pg_catalog.btrim(e.value ->> 'id'), '') as producto_ref,
                 case when (e.value ->> 'listPrice') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$' then (e.value ->> 'listPrice')::numeric else (e.value ->> 'price')::numeric end as precio,
                 (e.value ->> 'quantity')::numeric as cantidad
            from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(b.items) = 'array' then b.items else '[]'::jsonb end) as e(value)
           where pg_catalog.jsonb_typeof(e.value) = 'object'
             and (e.value ->> 'price') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$'
             and (e.value ->> 'quantity') ~ '^[0-9]{1,6}$'
        ) x
        left join restaurantes.products pr on pr.organization_id = p_org and lower(pr.id::text) = lower(x.producto_ref)
        left join restaurantes.branch_products bp on bp.property_id = b.property_id and bp.product_id = pr.id
    ),
    por_pedido as (
      select b.order_id, b.property_id, b.dia_negocio,
             coalesce(sum(r.valor), 0)::bigint as valor,
             (count(*) filter (where r.sin_precio))::bigint as sin_precio
        from b
        left join reng r on r.order_id = b.order_id
       group by b.order_id, b.property_id, b.dia_negocio
    )
    select pp.property_id, pp.dia_negocio, count(*)::bigint, sum(pp.valor)::bigint, sum(pp.sin_precio)::bigint
      from por_pedido pp
     group by pp.property_id, pp.dia_negocio
     order by pp.property_id, pp.dia_negocio;
end;
$$;
revoke all on function restaurantes.cfo_cortesias(uuid, uuid[], date, date) from public, anon;
grant execute on function restaurantes.cfo_cortesias(uuid, uuid[], date, date) to authenticated;

create or replace function restaurantes.cfo_ventas_hora(p_org uuid, p_props uuid[], p_desde date, p_hasta date)
returns table (
  property_id uuid,
  dow_negocio integer,
  hora_local integer,
  source text,
  pedidos bigint,
  neta_centavos bigint
)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_props uuid[];
begin
  v_props := restaurantes.cfo_resolver_sucursales(p_org, p_props);
  perform restaurantes.cfo_validar_rango(p_desde, p_hasta);
  return query
    -- cfo_venta_lean (082/200) aplica las mismas reglas de venta sin abrir los renglones: esta lectura no usa la bruta.
    select l.property_id, l.dow_negocio, l.hora_local,
           case when o.source = 'admin' and o.canal_captura is not null then o.canal_captura else o.source end as origen,
           count(*)::bigint,
           coalesce(sum(l.neta_centavos), 0)::bigint
      from restaurantes.cfo_venta_lean(p_org, v_props, p_desde, p_hasta) l
      join restaurantes.orders o on o.id = l.order_id
     group by l.property_id, l.dow_negocio, l.hora_local, origen
     order by l.property_id, l.dow_negocio, l.hora_local, origen;
end;
$$;
revoke all on function restaurantes.cfo_ventas_hora(uuid, uuid[], date, date) from public, anon;
grant execute on function restaurantes.cfo_ventas_hora(uuid, uuid[], date, date) to authenticated;
