-- 195_crons_sin_organizaciones_archivadas.sql — Las tareas programadas que recorren organizaciones o sucursales dejan de trabajar para una
-- organizacion archivada (core.organization.archived_at, migracion 0109 de packages/db).
--
-- Hasta ahora ninguna de estas cinco funciones miraba el estado de la organizacion: una demostracion suspendida seguia generando cierres del
-- dia, avisos y propuestas. Cada una es copia exacta de su ultima definicion mas el filtro. Solo excluye ARCHIVADAS: el trato a una
-- organizacion suspendida sin archivar no cambia.
--
-- Justificacion de seguridad: solo RESTRINGE; siguen siendo exclusivas de la sesion de sistema (auth.uid() is null), con el mismo
-- search_path, revokes y grants. Requiere la 0109. Solo SQL: se aplica antes o despues del codigo.
-- Como revertir: basta con desarchivar (ver 0109).
-- Verificacion: scripts/verify-organizaciones-archivadas/ (Postgres real, en el gate de CI).

-- Cierre del dia. (cuerpo de la 041)
create or replace function restaurantes.cierre_sucursales_sistema()
returns table (organization_id uuid, property_id uuid, zona_horaria text)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'cierre_sucursales_sistema: solo la sesion de sistema' using errcode = '42501';
  end if;
  return query
    select b.organization_id, b.property_id, restaurantes.voz_zona_horaria(b.property_id)
    from restaurantes.branch_detail b
    where not exists (select 1 from restaurantes.demo_organization d where d.organization_id = b.organization_id)
      and not exists (select 1 from core.organization z where z.id = b.organization_id and z.archived_at is not null)
    order by b.organization_id, b.property_id;
end;
$$;

revoke all on function restaurantes.cierre_sucursales_sistema() from public, anon;
grant execute on function restaurantes.cierre_sucursales_sistema() to authenticated;

-- Avisos de licencia por vencer. (cuerpo de la 044)
create or replace function restaurantes.licencias_por_vencer_sistema(p_dias integer default 30)
returns table (organization_id uuid, user_id uuid, dias_restantes integer)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'licencias_por_vencer_sistema es solo para la sesion de sistema' using errcode = '42501';
  end if;
  return query
    select p.organization_id, p.user_id, (p.licencia_vigencia - current_date)::integer
      from restaurantes.repartidor_perfil_privado p
     where p.licencia_vigencia is not null
       and not exists (select 1 from core.organization z where z.id = p.organization_id and z.archived_at is not null)
       and p.licencia_vigencia <= current_date + least(greatest(coalesce(p_dias, 30), 1), 90)
     order by p.licencia_vigencia, p.organization_id, p.user_id
     limit 1000;
end;
$$;

revoke all on function restaurantes.licencias_por_vencer_sistema(integer) from public, anon;
grant execute on function restaurantes.licencias_por_vencer_sistema(integer) to authenticated;

-- Alerta de silencio de WhatsApp. (cuerpo de la 052)
create or replace function restaurantes.whatsapp_silencio_candidatos(p_now timestamptz default now())
returns table (organization_id uuid, mensajes_historico numeric, ventana_min integer)
language plpgsql security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
declare
  v_org record;
  v_vent integer;
  v_min numeric;
  v_actual integer;
  v_total integer;
  v_semanas integer;
  v_k integer;
  v_c integer;
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_silencio_candidatos: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  for v_org in
    select w.organization_id as org, coalesce(c.silencio_activo, true) as activo, coalesce(c.silencio_ventana_min, 60) as ventana, coalesce(c.silencio_historico_min, 3) as historico
      from restaurantes.whatsapp_channel_config w
      left join restaurantes.alertas_duenio_config c on c.organization_id = w.organization_id
     where not exists (select 1 from restaurantes.demo_organization d where d.organization_id = w.organization_id)
       and not exists (select 1 from core.organization z where z.id = w.organization_id and z.archived_at is not null)
     order by w.organization_id
     limit 500
  loop
    continue when not v_org.activo;
    v_vent := v_org.ventana;
    v_min := v_org.historico;
    select count(*) into v_actual from restaurantes.whatsapp_inbound_events e
      where e.organization_id = v_org.org and e.claimed_at >= p_now - make_interval(mins => v_vent) and e.claimed_at < p_now;
    continue when v_actual > 0;
    v_total := 0;
    v_semanas := 0;
    for v_k in 1..4 loop
      select count(*) into v_c from restaurantes.whatsapp_inbound_events e
        where e.organization_id = v_org.org
          and e.claimed_at >= p_now - make_interval(mins => v_vent) - make_interval(days => 7 * v_k) and e.claimed_at < p_now - make_interval(days => 7 * v_k);
      v_total := v_total + v_c;
      if v_c > 0 then v_semanas := v_semanas + 1; end if;
    end loop;
    if v_semanas >= 3 and (v_total::numeric / 4) >= v_min then
      organization_id := v_org.org;
      mensajes_historico := round(v_total::numeric / 4, 2);
      ventana_min := v_vent;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function restaurantes.whatsapp_silencio_candidatos(timestamptz) from public, anon;
grant execute on function restaurantes.whatsapp_silencio_candidatos(timestamptz) to authenticated;

-- Alertas de voz por sucursal. (cuerpo de la 076)
create or replace function restaurantes.voz_alertas_evaluar_sistema()
returns table (organization_id uuid, property_id uuid, fecha date, tipo text)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  r record;
  a record;
begin
  if auth.uid() is not null then
    raise exception 'voz_alertas_evaluar_sistema: solo la sesion de sistema' using errcode = '42501';
  end if;
  for r in
    select c.organization_id as org, c.property_id as prop
      from restaurantes.voice_alert_config c
     where (c.umbral_costo_dia_centavos_mxn is not null or c.umbral_tasa_error_pct is not null)
       and not exists (select 1 from core.organization z where z.id = c.organization_id and z.archived_at is not null)
     order by c.property_id
     limit 500
  loop
    for a in select * from restaurantes.voz_evaluar_alertas_sistema(r.org, r.prop) e where e.nueva loop
      return query select r.org, r.prop, a.fecha, a.tipo;
    end loop;
  end loop;
end;
$$;

revoke all on function restaurantes.voz_alertas_evaluar_sistema() from public, anon;
grant execute on function restaurantes.voz_alertas_evaluar_sistema() to authenticated;

-- Propuestas del agente: las fechas especiales recorren todas las sucursales aunque no haya pedidos. (cuerpo de la 117)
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
      cross join lateral restaurantes.cfo_renglones(c.items) r
     where r.producto_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     group by 1, 2, 3
    having count(distinct c.order_id) >= 2
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select p.organization_id, p.property_id, 'agotado', 'A',
           'agotado:' || p.property_id || ':' || p.product_id || ':' || (v_ahora at time zone restaurantes.voz_zona_horaria(p.property_id))::date,
           left('Marcar agotado por hoy: ' || pr.name, 200),
           jsonb_build_object('product_id', p.product_id, 'producto', left(pr.name, 120)),
           jsonb_build_object('pedidos_cancelados_sin_producto', p.pedidos, 'ventana_horas', 24),
           v_ahora, v_ahora + interval '12 hours'
      from prod p
      join restaurantes.products pr on pr.id = p.product_id and pr.organization_id = p.organization_id
      join restaurantes.branch_products bp on bp.property_id = p.property_id and bp.product_id = p.product_id and bp.is_available
     limit 200
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- b) Aviso de retraso en BORRADOR: pedidos abiertos 10+ minutos despues de su hora estimada (sin datos del cliente en el texto).
  return query
  with tarde as (
    select o.id, o.organization_id, o.property_id, o.order_number,
           floor(extract(epoch from (v_ahora - o.estimated_delivery_at)) / 60)::integer as minutos
      from restaurantes.orders o
     where o.estimated_delivery_at is not null
       and o.estimated_delivery_at < v_ahora - interval '10 minutes'
       and o.estimated_delivery_at > v_ahora - interval '3 hours'
       and o.status in ('pending', 'preparando', 'en_camino', 'listo_para_recoger', 'problema')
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
      cross join lateral restaurantes.cfo_renglones(o.items) r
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
     limit 500
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;
end;
$$;

revoke all on function restaurantes.agente_propuestas_detectar(timestamptz) from public, anon;
grant execute on function restaurantes.agente_propuestas_detectar(timestamptz) to authenticated;
