-- 199 -- Estadísticas: los pedidos capturados por el personal se separan por cómo entraron (teléfono, mostrador, WhatsApp a mano).
--
-- QUE HACE: vuelve a definir `cfo_pedidos_base` (081, la base común de Estadísticas) con la MISMA firma y el mismo cuerpo salvo una columna: `source` vale
-- `llamada`, `mostrador` o `whatsapp_manual` cuando el pedido es `source = 'admin'` y tiene `canal_captura` (090). Un pedido `admin` sin ese dato (los
-- anteriores) sigue saliendo como `admin`. Ninguna suma cambia: solo la etiqueta con que se agrupa. El filtro `source` del detalle usa los mismos valores.
--
-- Justificación de seguridad: igual que la 081: SECURITY DEFINER con search_path fijo, SIN permiso de ejecución para nadie (solo la llaman las funciones
-- `cfo_*`, que autorizan al usuario y resuelven sus sucursales). No agrega datos personales.
--
-- Depende de 081 y 090. La 200 parte de esta: su espejo va ANTES del de la 200 (al revés se perdería el filtro de plataformas). Orden de despliegue: DESPUÉS del código (la pantalla anterior mostraría el valor sin traducir). El código nuevo funciona igual con
-- la base sin esta migración: esos pedidos se ven como «Equipo».
--
-- REVERSA: volver a ejecutar el `create or replace function restaurantes.cfo_pedidos_base` de la 081.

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
