-- 200 -- Venta directa sin pedidos de plataformas, y pedidos históricos sin detalle fuera de los platillos.
--
-- QUÉ HACE: vuelve a definir nueve funciones de LECTURA con la misma firma y el mismo cuerpo, salvo dos filtros:
--   1. `orders.source` de plataforma (rappi, uber; también uber_eats y didi si algún día se admiten) no cuenta como venta directa: esa venta ya entra
--      por las liquidaciones importadas (117) y se sumaría dos veces. Aplica a Estadísticas, cierre del día, Inicio e indicadores.
--      Cobros (117) lee de la misma base y también queda cubierto; sin esta migración, el código excluye esas filas por `source`.
--   2. El renglón de relleno «Pedido histórico (WhatsApp)» de los pedidos importados sin detalle no es un platillo: no sale en los más vendidos, en los
--      pares ni en el ticket por número de productos. Su venta SÍ sigue contando en los totales.
--
-- No escribe datos, no cambia permisos (`create or replace` los conserva) ni agrega datos personales.
-- Depende de 077, 081, 084, 095, 116 y 199. Compatible en los dos sentidos: el código funciona sin ella (filtra lo que puede) y ella con el código anterior.
-- NO amplía el CHECK de `orders.source` (118): hoy admite 'rappi' y 'uber'. Uber Eats se guarda como 'uber'; un pedido de DiDi no se puede guardar todavía.
--
-- REVERSA: volver a ejecutar cada `create or replace function` de la migración indicada en su comentario.
-- Verificación: scripts/verify-restaurantes-venta-directa/run.sh

-- cfo_pedidos_base (199): base común de Estadísticas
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
    cross join lateral (select coalesce(sum(round(x.precio * x.cantidad * 100)), 0)::bigint as bruta from restaurantes.cfo_renglones(d.items) x) b
    cross join lateral (select round(d.total * 100)::bigint as neta) n
    cross join lateral (
      select (d.status not in ('cancelado', 'no_recogido', 'por_aprobar') and d.pedido_falso_at is null and r.order_id is null) as es_venta
    ) v
   where d.dia between p_desde and p_hasta;
$$;
revoke all on function restaurantes.cfo_pedidos_base(uuid, uuid[], date, date) from public, anon, authenticated;

-- cfo_venta_lean (095): clientes y patrones
CREATE OR REPLACE FUNCTION restaurantes.cfo_venta_lean(p_org uuid, p_props uuid[], p_desde date, p_hasta date)
 RETURNS TABLE(order_id uuid, property_id uuid, customer_id uuid, inicio timestamp with time zone, dia_negocio date, hora_local integer, dow_negocio integer, canal_efectivo text, neta_centavos bigint, entregado_min numeric, repartidor_id uuid, con_incidencia boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_pids uuid[];
  v_tzs text[];
  v_cortes interval[];
begin
  select array_agg(z.property_id order by z.property_id), array_agg(z.tz order by z.property_id), array_agg(z.corte order by z.property_id)
    into v_pids, v_tzs, v_cortes
    from restaurantes.cfo_zonas(p_props) z;
  return query
    with src as (
      select o.id, o.property_id, o.customer_id, o.status, o.total, o.canal, o.customer_address, o.delivered_at,
             o.assigned_repartidor_id, o.incident_note, par.tz, par.corte, coalesce(o.promovido_at, o.created_at) as inicio
        from restaurantes.orders o
        join unnest(v_pids, v_tzs, v_cortes) as par(property_id, tz, corte) on par.property_id = o.property_id
       where o.organization_id = p_org
         and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
         and o.status not in ('programado', 'cancelado', 'no_recogido', 'por_aprobar')
         and o.pedido_falso_at is null
         and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
         and ((o.created_at >= ((p_desde - 3)::timestamp at time zone 'UTC') and o.created_at < ((p_hasta + 4)::timestamp at time zone 'UTC'))
           or (o.promovido_at >= ((p_desde - 3)::timestamp at time zone 'UTC') and o.promovido_at < ((p_hasta + 4)::timestamp at time zone 'UTC')))
    ),
    dn as (
      select s.*, ((s.inicio at time zone s.tz) - s.corte)::date as dia
        from src s
       where not exists (
         select 1 from restaurantes.solicitud_aprobacion r where r.organization_id = p_org and r.reposicion_order_id = s.id
       )
    )
    select d.id, d.property_id, d.customer_id, d.inicio, d.dia,
           extract(hour from (d.inicio at time zone d.tz))::integer,
           extract(isodow from d.dia)::integer,
           coalesce(d.canal, case when d.customer_address is not null then 'domicilio' else 'recoger' end),
           round(d.total * 100)::bigint,
           case when d.status in ('entregado', 'completado') and d.delivered_at is not null and d.delivered_at >= d.inicio
                then round(extract(epoch from (d.delivered_at - d.inicio))::numeric / 60.0, 2) end,
           d.assigned_repartidor_id,
           (d.incident_note is not null)
      from dn d
     where d.dia between p_desde and p_hasta;
end;
$function$
;

-- cfo_productos (081): platillos
CREATE OR REPLACE FUNCTION restaurantes.cfo_productos(p_org uuid, p_props uuid[], p_desde date, p_hasta date)
 RETURNS TABLE(property_id uuid, producto_ref text, nombre_actual text, categoria text, dia_negocio date, dow_negocio integer, unidades bigint, ingreso_centavos bigint, pedidos bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_props uuid[];
begin
  v_props := restaurantes.cfo_resolver_sucursales(p_org, p_props);
  perform restaurantes.cfo_validar_rango(p_desde, p_hasta);
  return query
    with b as (
      select * from restaurantes.cfo_pedidos_base(p_org, v_props, p_desde, p_hasta) where es_venta
    ),
    r as (
      select b.order_id, b.property_id, b.dia_negocio, b.dow_negocio, x.producto_ref, x.nombre, x.precio, x.cantidad
        from b
        cross join lateral restaurantes.cfo_renglones(b.items) x
       where x.producto_ref is not null
         and coalesce(x.nombre, '') !~* '^\s*pedido hist[oó]rico'
    )
    select r.property_id, r.producto_ref,
           coalesce(max(pr.name), max(r.nombre)),
           coalesce(max(c.name), '(sin categoría)'),
           r.dia_negocio, r.dow_negocio,
           sum(r.cantidad)::bigint,
           sum(round(r.precio * r.cantidad * 100))::bigint,
           count(distinct r.order_id)::bigint
      from r
      left join restaurantes.products pr on pr.organization_id = p_org and lower(pr.id::text) = lower(r.producto_ref)
      left join restaurantes.categories c on c.id = pr.category_id
     group by r.property_id, r.producto_ref, r.dia_negocio, r.dow_negocio
     order by r.property_id, r.producto_ref, r.dia_negocio;
end;
$function$
;

-- cfo_canasta_pares (084): pares y ticket por número de productos
CREATE OR REPLACE FUNCTION restaurantes.cfo_canasta_pares(p_org uuid, p_props uuid[], p_desde date, p_hasta date, p_limite integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_props uuid[];
  v_lim integer;
  v_out jsonb;
begin
  v_props := restaurantes.cfo_resolver_sucursales(p_org, p_props);
  perform restaurantes.cfo_validar_rango(p_desde, p_hasta);
  if p_limite is null or p_limite < 1 then
    raise exception 'cfo_canasta_pares: limite invalido' using errcode = '22023';
  end if;
  v_lim := least(p_limite, 500);

  with b as (
    select * from restaurantes.cfo_pedidos_base(p_org, v_props, p_desde, p_hasta) where es_venta
  ),
  ped as (
    select b.order_id, b.property_id, b.neta_centavos,
           coalesce(array_agg(distinct x.producto_ref order by x.producto_ref) filter (where x.producto_ref is not null), '{}'::text[]) as refs
      from b
      left join lateral restaurantes.cfo_renglones(b.items) x on coalesce(x.nombre, '') !~* '^\s*pedido hist[oó]rico'
     group by b.order_id, b.property_id, b.neta_centavos
  ),
  pares_all as (
    select p.property_id, a.ref as producto_a, c.ref as producto_b, count(*) as juntos
      from ped p
      cross join lateral unnest(p.refs) with ordinality as a(ref, ia)
      cross join lateral unnest(p.refs) with ordinality as c(ref, ic)
     where a.ia < c.ic
     group by p.property_id, a.ref, c.ref
  ),
  pares_top as (
    select * from (
      select pa.*, row_number() over (partition by pa.property_id order by pa.juntos desc, pa.producto_a, pa.producto_b) as rn
        from pares_all pa
    ) t where t.rn <= v_lim
  ),
  refs_top as (
    select distinct pt.property_id, u.ref
      from pares_top pt
      cross join lateral (values (pt.producto_a), (pt.producto_b)) as u(ref)
  )
  select jsonb_build_object(
    'pares', coalesce((select jsonb_agg(jsonb_build_object('property_id', pt.property_id, 'producto_a', pt.producto_a,
                                                          'producto_b', pt.producto_b, 'pedidos_juntos', pt.juntos)
                                         order by pt.property_id, pt.juntos desc, pt.producto_a, pt.producto_b) from pares_top pt), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('property_id', rt.property_id, 'producto_ref', rt.ref,
                                                              'pedidos_con_producto', (select count(*) from ped p where p.property_id = rt.property_id and rt.ref = any (p.refs)))
                                             order by rt.property_id, rt.ref) from refs_top rt), '[]'::jsonb),
    'totales', coalesce((select jsonb_agg(jsonb_build_object('property_id', t.property_id, 'pedidos_totales', t.n) order by t.property_id)
                           from (select p.property_id, count(*) as n from ped p group by p.property_id) t), '[]'::jsonb),
    'tickets', coalesce((select jsonb_agg(jsonb_build_object('property_id', t.property_id, 'n_productos', t.n_productos,
                                                            'pedidos', t.pedidos, 'neta_centavos', t.neta)
                                           order by t.property_id, t.n_productos)
                           from (select p.property_id, least(cardinality(p.refs), 5) as n_productos, count(*) as pedidos,
                                        coalesce(sum(p.neta_centavos), 0)::bigint as neta
                                   from ped p where cardinality(p.refs) >= 1
                                  group by p.property_id, least(cardinality(p.refs), 5)) t), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$function$
;

-- cierre_agregados (077): cierre del día
CREATE OR REPLACE FUNCTION restaurantes.cierre_agregados(p_organization_id uuid, p_property_id uuid, p_ini timestamp with time zone, p_fin timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
  with base as (
    select o.status, o.source, o.total,
           coalesce(o.promovido_at, o.created_at) as inicio,
           o.delivered_at
    from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = p_property_id
      and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
      and o.status <> 'programado'
      and coalesce(o.promovido_at, o.created_at) >= p_ini and coalesce(o.promovido_at, o.created_at) < p_fin
      and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
  ),
  ventas as (
    -- por_aprobar (QA R2 viaje-04): retenido sin aprobar, todavia no es venta.
    select * from base where status not in ('cancelado', 'no_recogido', 'por_aprobar')
  ),
  canales as (
    select c.canal,
           (select count(*) from ventas v where v.source = c.canal) as pedidos,
           (select coalesce(round(sum(v.total) * 100), 0) from ventas v where v.source = c.canal) as ventas_centavos,
           (select count(*) from base b where b.source = c.canal and b.status = 'cancelado') as cancelados
    from (values ('web'), ('whatsapp'), ('voice'), ('admin')) as c(canal)
  ),
  tiempos as (
    -- QA R2 viaje-02: el autopiloto pasa entregado -> completado a las N horas; el tiempo de entrega sigue siendo delivered_at - inicio.
    select count(*) as n,
           avg(extract(epoch from (delivered_at - inicio)) / 60.0) as prom,
           percentile_cont(0.5) within group (order by extract(epoch from (delivered_at - inicio)) / 60.0) as med,
           percentile_cont(0.9) within group (order by extract(epoch from (delivered_at - inicio)) / 60.0) as p90
    from base
    where status in ('entregado', 'completado') and delivered_at is not null and delivered_at >= inicio
  )
  select jsonb_build_object(
    'pedidos', (select count(*) from ventas),
    'ventas_centavos', (select coalesce(round(sum(total) * 100), 0)::bigint from ventas),
    'ticket_promedio_centavos', (select case when count(*) = 0 then null else round(sum(total) * 100 / count(*))::bigint end from ventas),
    'con_problema', (select count(*) from ventas where status = 'problema'),
    'cancelados', (select count(*) from base where status = 'cancelado'),
    'cancelados_centavos', (select coalesce(round(sum(total) * 100), 0)::bigint from base where status = 'cancelado'),
    'no_recogidos', (select count(*) from base where status = 'no_recogido'),
    'cancelacion_pct', (select case when (select count(*) from ventas) + count(*) = 0 then null
                                    else round(count(*) * 100.0 / ((select count(*) from ventas) + count(*)), 1) end
                        from base where status = 'cancelado'),
    'por_canal', (select jsonb_agg(jsonb_build_object('canal', canal, 'pedidos', pedidos, 'ventas_centavos', ventas_centavos, 'cancelados', cancelados) order by canal) from canales),
    'tiempos', (select jsonb_build_object(
                  'entregados', n,
                  'promedio_min', case when n = 0 then null else round(prom::numeric, 1) end,
                  'mediana_min', case when n = 0 then null else round(med::numeric, 1) end,
                  'p90_min', case when n = 0 then null else round(p90::numeric, 1) end) from tiempos),
    'pedidos_totales_incl_cancelados', (select count(*) from base)
  );
$function$
;

-- orders_channel_stats: Inicio
CREATE OR REPLACE FUNCTION restaurantes.orders_channel_stats(p_organization_id uuid, p_property_ids uuid[])
 RETURNS TABLE(total_orders bigint, total_revenue numeric, voice_orders bigint, voice_completed bigint, voice_cancelled bigint, voice_revenue numeric, whatsapp_orders bigint, whatsapp_completed bigint, whatsapp_cancelled bigint, whatsapp_revenue numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'restaurantes'
AS $function$
  select
    count(*),
    coalesce(sum(total) filter (where status <> 'cancelado'), 0),
    count(*) filter (where source = 'voice'),
    count(*) filter (where source = 'voice' and status in ('completado', 'entregado')),
    count(*) filter (where source = 'voice' and status = 'cancelado'),
    coalesce(sum(total) filter (where source = 'voice' and status <> 'cancelado'), 0),
    count(*) filter (where source = 'whatsapp'),
    count(*) filter (where source = 'whatsapp' and status in ('completado', 'entregado')),
    count(*) filter (where source = 'whatsapp' and status = 'cancelado'),
    coalesce(sum(total) filter (where source = 'whatsapp' and status <> 'cancelado'), 0)
  from restaurantes.orders
  where organization_id = p_organization_id
    and source not in ('rappi', 'uber', 'uber_eats', 'didi')
    and (p_property_ids is null or property_id = any(p_property_ids));
$function$
;

-- orders_channel_stats_periodo: Inicio
CREATE OR REPLACE FUNCTION restaurantes.orders_channel_stats_periodo(p_organization_id uuid, p_property_ids uuid[], p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(total_orders bigint, total_revenue numeric, voice_orders bigint, voice_completed bigint, voice_cancelled bigint, voice_revenue numeric, whatsapp_orders bigint, whatsapp_completed bigint, whatsapp_cancelled bigint, whatsapp_revenue numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'restaurantes'
AS $function$
  select
    count(*),
    coalesce(sum(total) filter (where status <> 'cancelado'), 0),
    count(*) filter (where source = 'voice'),
    count(*) filter (where source = 'voice' and status in ('completado', 'entregado')),
    count(*) filter (where source = 'voice' and status = 'cancelado'),
    coalesce(sum(total) filter (where source = 'voice' and status <> 'cancelado'), 0),
    count(*) filter (where source = 'whatsapp'),
    count(*) filter (where source = 'whatsapp' and status in ('completado', 'entregado')),
    count(*) filter (where source = 'whatsapp' and status = 'cancelado'),
    coalesce(sum(total) filter (where source = 'whatsapp' and status <> 'cancelado'), 0)
  from restaurantes.orders
  where organization_id = p_organization_id
    and source not in ('rappi', 'uber', 'uber_eats', 'didi')
    and (p_property_ids is null or property_id = any(p_property_ids))
    and created_at >= p_start
    and created_at < p_end;
$function$
;

-- get_customer_overview_kpis: ticket promedio
CREATE OR REPLACE FUNCTION restaurantes.get_customer_overview_kpis(p_organization_id uuid)
 RETURNS TABLE(total_customers bigint, average_order_value numeric, customers_with_orders bigint, recurring_customers bigint, top_customer_id uuid, top_customer_name text, top_customer_phone text, top_customer_order_count integer, avg_days_since_last_order numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'restaurantes'
AS $function$
  with clientes as (
    select * from restaurantes.customers where organization_id = p_organization_id
  ),
  -- avg_days_since_last_order se calcula desde MAX(orders.created_at) por cliente, no
  -- desde `customers.last_order_at` — esa columna existe en el schema (migrations/001)
  -- pero ningún caso de negocio la escribe todavía (gap real preexistente, fuera de
  -- alcance de Fase 3 arreglar la escritura); calcularlo desde orders da el mismo
  -- resultado sin depender de una columna que nadie mantiene.
  ultimo_pedido as (
    select customer_id, max(created_at) as last_order_at
    from restaurantes.orders
    where organization_id = p_organization_id and customer_id is not null
    group by customer_id
  ),
  -- Empate en pedidos: gana el cliente creado más recientemente (mismo criterio que
  -- ClientesSection.tsx, que itera su lista `created_at desc` con comparación
  -- estricta ">").
  top as (
    select id, name, phone, order_count
    from clientes
    where order_count > 0
    order by order_count desc, created_at desc
    limit 1
  )
  select
    (select count(*) from clientes),
    (select avg(total) from restaurantes.orders where organization_id = p_organization_id and status <> 'cancelado'
        and source not in ('rappi', 'uber', 'uber_eats', 'didi')),
    (select count(*) from clientes where order_count > 0),
    (select count(*) from clientes where order_count > 1),
    (select id from top),
    (select name from top),
    (select phone from top),
    (select order_count from top),
    (select avg(extract(epoch from (now() - last_order_at)) / 86400) from ultimo_pedido);
$function$
;

-- ops_indicadores (116)
CREATE OR REPLACE FUNCTION restaurantes.ops_indicadores(p_organization_id uuid, p_props uuid[], p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_visibles uuid[];
  v_props uuid[];
  v_tz text;
  v_ini timestamptz;
  v_fin timestamptz;
  v_hoy date;
  v_res jsonb;
begin
  select a.props into v_visibles from restaurantes.ops_alcance(p_organization_id, array['owner', 'admin']) a;
  if v_visibles is null then
    raise exception 'ops_indicadores: sin acceso a la organizacion' using errcode = '42501';
  end if;
  if p_props is null then
    v_props := v_visibles;
  elsif cardinality(p_props) = 0 or not (p_props <@ v_visibles) then
    raise exception 'ops_indicadores: sin acceso a esas sucursales' using errcode = '42501';
  else
    v_props := p_props;
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception 'ops_indicadores: periodo invalido (maximo 367 dias)' using errcode = '22023';
  end if;

  select coalesce(o.timezone, 'America/Mexico_City') into v_tz from core.organization o where o.id = p_organization_id;
  v_ini := p_desde::timestamp at time zone v_tz;
  v_fin := (p_hasta + 1)::timestamp at time zone v_tz;
  v_hoy := (now() at time zone v_tz)::date;

  with periodo as (
    select o.id, o.status, o.created_at, o.listo_at, o.delivered_at, o.estimated_delivery_at, o.programado_para
    from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = any (v_props)
      and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
      and o.created_at >= v_ini and o.created_at < v_fin
  )
  select jsonb_build_object(
    'pedidos', (select count(*) from periodo),
    'cancelados', (select count(*) from periodo where status = 'cancelado'),
    'cancelados_sin_producto', (
      select count(distinct e.order_id) from restaurantes.order_status_events e
      join periodo p on p.id = e.order_id and p.status = 'cancelado'
      where e.organization_id = p_organization_id and e.to_status = 'cancelado' and e.motivo = 'sin_producto'),
    'entregados', (select count(*) from periodo where status = 'entregado'),
    'entregados_con_queja', (
      select count(distinct s.order_id) from restaurantes.solicitud_aprobacion s
      join periodo p on p.id = s.order_id and p.status = 'entregado'
      where s.organization_id = p_organization_id and s.tipo = 'compensacion'),
    'entregados_con_promesa', (
      select count(*) from periodo where status = 'entregado' and estimated_delivery_at is not null and delivered_at is not null),
    'entregados_tarde', (
      select count(*) from periodo
      where status = 'entregado' and estimated_delivery_at is not null and delivered_at is not null and delivered_at > estimated_delivery_at),
    'preparacion_muestras', (
      select count(*) from periodo where listo_at is not null and listo_at > created_at and programado_para is null),
    'preparacion_min_promedio', (
      select round((avg(extract(epoch from (listo_at - created_at))) / 60)::numeric, 1) from periodo
      where listo_at is not null and listo_at > created_at and programado_para is null),
    'productos_disponibles', (
      select count(*) from restaurantes.branch_products bp join restaurantes.products pr on pr.id = bp.product_id
      where pr.organization_id = p_organization_id and bp.property_id = any (v_props) and bp.is_available),
    'productos_agotados', (
      select count(*) from restaurantes.branch_products bp join restaurantes.products pr on pr.id = bp.product_id
      where pr.organization_id = p_organization_id and bp.property_id = any (v_props) and not bp.is_available),
    'productos_agotados_hoy', (
      select count(*) from restaurantes.branch_products bp join restaurantes.products pr on pr.id = bp.product_id
      where pr.organization_id = p_organization_id and bp.property_id = any (v_props) and not bp.is_available
        and bp.agotado_hasta is not null and bp.agotado_hasta > v_hoy),
    'zona_horaria', v_tz
  ) into v_res;
  return v_res;
end
$function$
;
