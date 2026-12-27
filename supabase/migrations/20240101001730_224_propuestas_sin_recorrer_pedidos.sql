-- 224 -- Propuestas automáticas: el detector deja de recorrer todos los pedidos y todos los estados cada 5 minutos.
--
-- POR QUÉ: `agente_propuestas_detectar` (215) corre cada 5 minutos y era la llamada más costosa de la base (290 ms de promedio y 5 s de máximo en 3,696
-- llamadas, 27-dic-2026). Medido con tres organizaciones y 20 mil pedidos: (1) sin un índice por hora estimada ni por hora de cancelación recorría completas
-- `orders` y `order_status_events`; (2) `cfo_renglones` lleva `set search_path`, y PostgreSQL no puede fundir en la consulta una función con SET: la ejecutaba
-- aparte por cada pedido; (3) la zona horaria se resolvía dos veces por producto agotado.
--
-- QUÉ HACE:
--   1. Dos índices parciales chicos: pedidos ABIERTOS por hora estimada, y cancelaciones por hora.
--   2. `agente_propuestas_detectar`: el cuerpo de la 215 con las reglas de `cfo_renglones` (086) escritas dentro de la consulta y con la fecha local calculada una vez por
--      sucursal. Mismas propuestas, claves, textos y topes. `cfo_renglones` no cambia; si un día cambia, cambian también estas copias (aquí y en la 225):
--      scripts/verify-restaurantes-velocidad/ comprueba que sigan idénticas. No es una función aparte porque sin `search_path` fijo rompería la regla de la casa.
--
-- Justificación de seguridad:
--  * `agente_propuestas_detectar` conserva SECURITY DEFINER, search_path fijo, el rechazo a toda sesión de usuario y los mismos permisos.
--
-- ORDEN DE DESPLIEGUE: indistinto respecto del código. En producción conviene crear antes los índices con scripts/indices-concurrentes/224_propuestas_sin_recorrer_pedidos.sql
-- (no bloquea la captura de pedidos); aquí van con `if not exists`.
--
-- REVERSA: volver a crear `agente_propuestas_detectar` con el cuerpo de la 215 y borrar los dos índices.

set lock_timeout = '5s';

do $$
declare
  v_invalido text;
begin
  select string_agg(n.nspname || '.' || c.relname, ', ') into v_invalido
  from pg_index x
  join pg_class c on c.oid = x.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  where not x.indisvalid
    and (n.nspname, c.relname) in (('restaurantes', 'orders_abiertos_estimada_idx'), ('restaurantes', 'order_status_events_cancelado_at_idx'));
  if v_invalido is not null then
    raise exception 'indice invalido (build concurrente interrumpido): %. Borralo con drop index concurrently y repite scripts/indices-concurrentes/224_propuestas_sin_recorrer_pedidos.sql', v_invalido;
  end if;
end $$;

-- Pedidos abiertos con hora estimada (avisos de retraso). Solo contiene los que siguen en curso: se queda chico.
create index if not exists orders_abiertos_estimada_idx on restaurantes.orders (estimated_delivery_at)
  where estimated_delivery_at is not null and status in ('pending', 'preparando', 'en_camino', 'listo_para_recoger', 'problema');
-- Cancelaciones recientes (producto agotado).
create index if not exists order_status_events_cancelado_at_idx on restaurantes.order_status_events (at) where to_status = 'cancelado';

reset lock_timeout;

create or replace function restaurantes.agente_propuestas_detectar(p_ahora timestamptz)
returns table (propuesta_id uuid, organization_id uuid, property_id uuid, tipo text, nivel text)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_ahora timestamptz := coalesce(p_ahora, now());
  v_pesados boolean := extract(minute from (coalesce(p_ahora, now()) at time zone 'UTC')) < 5;
begin
  if auth.uid() is not null then
    raise exception 'agente_propuestas_detectar: solo la sesion de sistema' using errcode = '42501';
  end if;

  -- Vencer lo que nadie decidio a tiempo (no se ejecuta nada).
  update restaurantes.agente_propuesta ap set estado = 'vencida'
   where ap.estado = 'pendiente' and ap.vence_at <= v_ahora;

  -- a) Agotado sugerido: el mismo producto en 2 o mas pedidos cancelados por falta de producto en las ultimas 24 h, y aun disponible.
  return query
  with ids as (
    select e.order_id from restaurantes.order_status_events e
     where e.to_status = 'cancelado' and e.motivo like '%sin_producto%' and e.at >= v_ahora - interval '24 hours' and e.at <= v_ahora
    union
    select s.order_id from restaurantes.solicitud_aprobacion s
     where s.tipo = 'cancelacion' and s.motivo_resolucion = 'sin_producto' and s.order_id is not null
       and s.resuelta_at >= v_ahora - interval '24 hours' and s.resuelta_at <= v_ahora
  ), canc as (
    select o.id as order_id, o.organization_id, o.property_id, o.items
      from ids join restaurantes.orders o on o.id = ids.order_id
     where o.status = 'cancelado'
  ), prod as (
    select c.organization_id, c.property_id, r.producto_ref::uuid as product_id, count(distinct c.order_id) as pedidos
      from canc c
      cross join lateral (
        select nullif(pg_catalog.btrim(e.value ->> 'id'), '') as producto_ref,
               case when (e.value ->> 'listPrice') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$' then (e.value ->> 'listPrice')::numeric else (e.value ->> 'price')::numeric end as precio,
               (e.value ->> 'quantity')::numeric as cantidad
          from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(c.items) = 'array' then c.items else '[]'::jsonb end) as e(value)
         where pg_catalog.jsonb_typeof(e.value) = 'object'
           and (e.value ->> 'price') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$'
           and (e.value ->> 'quantity') ~ '^[0-9]{1,6}$'
      ) r
     where r.producto_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     group by 1, 2, 3
    having count(distinct c.order_id) >= 2
  ), dia as materialized (
    -- La fecha local se calcula una vez por sucursal, no dos veces por producto.
    select s.property_id, (v_ahora at time zone restaurantes.voz_zona_horaria(s.property_id))::date as hoy
      from (select distinct p.property_id from prod p) s
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select p.organization_id, p.property_id, 'agotado', 'A',
           'agotado:' || p.property_id || ':' || p.product_id || ':' || dia.hoy,
           left('Marcar agotado por hoy: ' || pr.name, 200),
           jsonb_build_object('product_id', p.product_id, 'producto', left(pr.name, 120)),
           jsonb_build_object('pedidos_cancelados_sin_producto', p.pedidos, 'ventana_horas', 24),
           v_ahora, v_ahora + interval '12 hours'
      from prod p
      join dia on dia.property_id = p.property_id
      join restaurantes.products pr on pr.id = p.product_id and pr.organization_id = p.organization_id
      join restaurantes.branch_products bp on bp.property_id = p.property_id and bp.product_id = p.product_id and bp.is_available
     where not exists (select 1 from restaurantes.agente_propuesta ya where ya.organization_id = p.organization_id and ya.tipo = 'agotado'
                          and ya.clave = 'agotado:' || p.property_id || ':' || p.product_id || ':' || dia.hoy)
     limit 200
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- b) Aviso de retraso en BORRADOR: pedidos abiertos 10+ minutos despues de su hora estimada (sin datos del cliente en el texto).
  return query
  with tarde as (
    select o.id, o.organization_id, o.property_id, o.order_number,
           row_number() over (partition by o.organization_id order by o.estimated_delivery_at desc, o.id) as rn,
           floor(extract(epoch from (v_ahora - o.estimated_delivery_at)) / 60)::integer as minutos
      from restaurantes.orders o
     where o.estimated_delivery_at is not null
       and o.estimated_delivery_at < v_ahora - interval '10 minutes'
       and o.estimated_delivery_at > v_ahora - interval '3 hours'
       and o.status in ('pending', 'preparando', 'en_camino', 'listo_para_recoger', 'problema')
       and not exists (select 1 from restaurantes.agente_propuesta ya where ya.organization_id = o.organization_id and ya.tipo = 'aviso_retraso' and ya.clave = 'retraso:' || o.id)
     order by rn, o.estimated_delivery_at
     limit 500
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select t.organization_id, t.property_id, 'aviso_retraso', 'A', 'retraso:' || t.id,
           left('Avisar retraso del pedido #' || t.order_number, 200),
           jsonb_build_object('order_id', t.id, 'order_number', t.order_number, 'minutos_tarde', t.minutos,
                              'borrador', 'Hola, tu pedido #' || t.order_number || ' viene con unos ' || t.minutos
                                          || ' minutos de retraso. Te avisamos en cuanto salga. Gracias por tu paciencia.'),
           jsonb_build_object('minutos_tarde', t.minutos),
           v_ahora, v_ahora + interval '1 hour'
      from tarde t
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  if not v_pesados then
    return;
  end if;

  -- c) Promocion en BORRADOR: producto disponible sin ventas en 14 dias que si se vendio 3+ veces en los 46 dias previos (tope 3 por sucursal y semana).
  return query
  with vendidos as (
    select o.organization_id, o.property_id, r.producto_ref::uuid as product_id,
           count(*) filter (where o.created_at >= v_ahora - interval '14 days') as recientes,
           count(*) filter (where o.created_at < v_ahora - interval '14 days') as previos
      from restaurantes.orders o
      cross join lateral (
        select nullif(pg_catalog.btrim(e.value ->> 'id'), '') as producto_ref,
               case when (e.value ->> 'listPrice') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$' then (e.value ->> 'listPrice')::numeric else (e.value ->> 'price')::numeric end as precio,
               (e.value ->> 'quantity')::numeric as cantidad
          from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end) as e(value)
         where pg_catalog.jsonb_typeof(e.value) = 'object'
           and (e.value ->> 'price') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$'
           and (e.value ->> 'quantity') ~ '^[0-9]{1,6}$'
      ) r
     where o.created_at >= v_ahora - interval '60 days' and o.created_at < v_ahora
       and o.status not in ('cancelado', 'no_recogido', 'por_aprobar', 'programado')
       and r.producto_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     group by 1, 2, 3
  ), candidatos as (
    select v.*, pr.name, row_number() over (partition by v.property_id order by v.previos desc, v.product_id) as rn
      from vendidos v
      join restaurantes.products pr on pr.id = v.product_id and pr.organization_id = v.organization_id
      join restaurantes.branch_products bp on bp.property_id = v.property_id and bp.product_id = v.product_id and bp.is_available
     where v.recientes = 0 and v.previos >= 3
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select c.organization_id, c.property_id, 'promocion_borrador', 'B',
           'promo:' || c.property_id || ':' || c.product_id || ':' || to_char(v_ahora at time zone 'UTC', 'IYYY-IW'),
           left('Borrador de promoción: ' || c.name, 200),
           jsonb_build_object('product_id', c.product_id, 'producto', left(c.name, 120), 'descuento_sugerido_pct', 10),
           jsonb_build_object('ventas_ultimos_14_dias', 0, 'ventas_dias_15_a_60', c.previos),
           v_ahora, v_ahora + interval '7 days'
      from candidatos c
     where c.rn <= 3
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- d) Fechas especiales de Mexico en los proximos 2 a 10 dias de la sucursal sin horario especial (puente) cargado ese dia.
  return query
  with fechas(mes, dia, nombre) as (
    values (1, 6, 'Día de Reyes'), (2, 14, 'San Valentín'), (4, 30, 'Día del Niño'), (5, 10, 'Día de las Madres'), (9, 15, 'Noche Mexicana'),
           (11, 2, 'Día de Muertos'), (12, 12, 'Día de la Virgen de Guadalupe'), (12, 24, 'Nochebuena'), (12, 31, 'Fin de año')
  ), suc as (
    select bd.organization_id, bd.property_id, (v_ahora at time zone restaurantes.voz_zona_horaria(bd.property_id))::date as hoy
      from restaurantes.branch_detail bd
     where not exists (select 1 from core.organization z where z.id = bd.organization_id and z.archived_at is not null)
  ), proximas as (
    select s.organization_id, s.property_id, d::date as fecha, f.nombre
      from suc s
      cross join lateral generate_series(s.hoy + 2, s.hoy + 10, interval '1 day') d
      join fechas f on f.mes = extract(month from d)::integer and f.dia = extract(day from d)::integer
     where not exists (select 1 from restaurantes.branch_hours_exception x
                        where x.property_id = s.property_id and d::date between x.fecha_desde and x.fecha_hasta)
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select p.organization_id, p.property_id, 'fecha_especial', 'A', 'fecha:' || p.property_id || ':' || p.fecha,
           left(p.nombre || ' (' || to_char(p.fecha, 'DD/MM') || '): revisar horario y promociones', 200),
           jsonb_build_object('fecha', p.fecha, 'nombre', p.nombre),
           jsonb_build_object('horario_especial_cargado', false),
           v_ahora, greatest(p.fecha::timestamp at time zone 'UTC', v_ahora + interval '1 hour')
      from proximas p
     where not exists (select 1 from restaurantes.agente_propuesta ya where ya.organization_id = p.organization_id and ya.tipo = 'fecha_especial'
                          and ya.clave = 'fecha:' || p.property_id || ':' || p.fecha)
     limit 500
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- e) Diferencia de conciliacion: liquidaciones de plataformas (bruto) contra la forma de pago «plataforma» de SoftRestaurant, por sucursal y dia,
  --    en los ultimos 30 dias, cuando ambas existen y la diferencia pasa el umbral verde del CFO (cfo_config 083; 50 MXN y 1 % por omision).
  return query
  with liq as (
    select r.organization_id, r.property_id, r.fecha as dia, sum(r.bruto_centavos) as liq
      from restaurantes.plataforma_liquidacion_renglon r
     where r.estado = 'vigente' and r.fecha >= (v_ahora at time zone 'UTC')::date - 30
     group by 1, 2, 3
  ), sr as (
    select s.organization_id, s.property_id, s.dia_negocio as dia, sum(s.neta_centavos) as sr
      from restaurantes.sr_resumen_dia s
     where s.estado = 'vigente' and s.forma_pago = 'plataforma' and s.dia_negocio >= (v_ahora at time zone 'UTC')::date - 30
     group by 1, 2, 3
  ), dif as (
    select l.organization_id, l.property_id, l.dia, l.liq, s.sr, abs(l.liq - s.sr) as diferencia,
           greatest(coalesce(cc.sr_cuadre_verde_centavos, 5000), round(abs(s.sr) * coalesce(cc.sr_cuadre_verde_pct, 1) / 100.0)) as umbral
      from liq l
      join sr s on s.organization_id = l.organization_id and s.property_id = l.property_id and s.dia = l.dia
      left join restaurantes.cfo_config cc on cc.organization_id = l.organization_id
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select d.organization_id, d.property_id, 'diferencia_conciliacion', 'B', 'conc:' || d.property_id || ':' || d.dia,
           left('Revisar diferencia de plataformas del ' || to_char(d.dia, 'DD/MM'), 200),
           jsonb_build_object('dia', d.dia, 'liquidaciones_centavos', d.liq, 'softrestaurant_centavos', d.sr, 'diferencia_centavos', d.liq - d.sr),
           jsonb_build_object('umbral_centavos', d.umbral),
           v_ahora, v_ahora + interval '14 days'
      from dif d
     where d.diferencia > d.umbral
       and not exists (select 1 from restaurantes.agente_propuesta ya where ya.organization_id = d.organization_id and ya.tipo = 'diferencia_conciliacion'
                          and ya.clave = 'conc:' || d.property_id || ':' || d.dia)
     limit 500
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;
end;
$$;
revoke all on function restaurantes.agente_propuestas_detectar(timestamptz) from public, anon;
grant execute on function restaurantes.agente_propuestas_detectar(timestamptz) to authenticated;
