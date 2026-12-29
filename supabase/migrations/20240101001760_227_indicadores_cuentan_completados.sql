-- 227 -- Indicadores de operación: contar también las entregas ya cerradas («completado»).
--
-- POR QUÉ: a las horas de entregado, el pedido pasa solo de «entregado» a «completado» (automatización, 6 h por omisión). `ops_indicadores` (116, 200) solo miraba «entregado»,
-- así que «Entregas con queja» y «Entregas tarde» se quedaban con las últimas horas y perdían el resto del periodo.
--
-- QUÉ HACE: misma firma y mismas llaves. Los cuatro conteos de entregas consideran los dos estados. Cancelaciones, preparación y disponibilidad no cambian. No toca datos.
--
-- Justificación de seguridad: conserva SECURITY DEFINER, search_path fijo, la validación de alcance (`ops_alcance`, dueño y administrador) y sus permisos. No lee nada nuevo.
--
-- ORDEN DE DESPLIEGUE: indistinto. Prueba: scripts/verify-reportes-ops/ (B6).
--
-- REVERSA: volver a crear `ops_indicadores` con el cuerpo de la 200.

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
    'entregados', (select count(*) from periodo where status in ('entregado', 'completado')),
    'entregados_con_queja', (
      select count(distinct s.order_id) from restaurantes.solicitud_aprobacion s
      join periodo p on p.id = s.order_id and p.status in ('entregado', 'completado')
      where s.organization_id = p_organization_id and s.tipo = 'compensacion'),
    'entregados_con_promesa', (
      select count(*) from periodo where status in ('entregado', 'completado') and estimated_delivery_at is not null and delivered_at is not null),
    'entregados_tarde', (
      select count(*) from periodo
      where status in ('entregado', 'completado') and estimated_delivery_at is not null and delivered_at is not null and delivered_at > estimated_delivery_at),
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
