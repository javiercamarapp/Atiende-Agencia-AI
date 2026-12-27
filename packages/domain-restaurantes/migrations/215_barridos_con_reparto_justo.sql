-- 215 -- Barridos de sistema con reparto justo entre organizaciones, conversacion con tamano acotado y colonia sin domicilio.
--
-- QUE HACE (mismas firmas; solo cambian los cuerpos):
--   1. avisos_operativos_candidatos (076) y reparto_avisos_candidatos (119): el tope de 500 filas se reparte por turnos entre organizaciones, y dentro de cada una
--      va primero lo mas nuevo (lo viejo ya se aviso).
--   2. handoffs_devolver_vencidos (201): el limite cuenta solo tomas vencidas y se reparte entre organizaciones.
--   3. agente_propuestas_detectar (195): lo que ya tiene propuesta no ocupa lugar en los topes, y los retrasos se reparten entre organizaciones.
--   4. whatsapp_append_turn (013): una conversacion conserva sus ultimos 2,000 mensajes.
--   5. reparto_datos_mensaje (119): sin datos completos, la colonia que se deduce de la direccion se corta antes de la calle o el numero (funcion interna
--      colonia_sin_domicilio); ante la duda no sale nada.
--
-- Justificacion de seguridad:
--  * Las seis funciones conservan SECURITY DEFINER, search_path fijo y sus comprobaciones: de la 1 a la 4, solo sesion de sistema (auth.uid() is null) y la 5 solo equipo de la
--    sucursal. EXECUTE como estaba; nada para public ni anon. colonia_sin_domicilio no lee tablas y no se concede a nadie.
--  * Ninguna devuelve filas que antes no devolviera: cambia el orden y cuales entran en el tope.
--
-- Compatibilidad: codigo viejo y nuevo funcionan con y sin ella (mismas columnas).
--
-- REVERSA: volver a crear las seis funciones con su cuerpo anterior (076, 119, 201, 195, 013) y drop function restaurantes.colonia_sin_domicilio(text). Los mensajes
--   recortados de una conversacion de mas de 2,000 no se recuperan.

create or replace function restaurantes.avisos_operativos_candidatos(p_now timestamptz default null)
returns table (tipo text, order_id uuid, organization_id uuid, property_id uuid, order_number bigint)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_now timestamptz := coalesce(p_now, now());
begin
  if auth.uid() is not null then
    raise exception 'avisos_operativos_candidatos es solo para la sesion de sistema' using errcode = '42501';
  end if;

  return query
  select y.tipo, y.order_id, y.organization_id, y.property_id, y.order_number from (
  select x.*, row_number() over (partition by x.organization_id order by x.order_number desc, x.tipo) as rn from (
    select 'restaurantes.pedido.entrega_tardia'::text as tipo, o.id as order_id, o.organization_id, o.property_id, o.order_number
    from restaurantes.orders o
    left join restaurantes.sucursal_avisos_config c on c.property_id = o.property_id
    where o.status in ('preparando', 'en_camino')
      and coalesce(o.estimated_delivery_at, o.hora_recogida, coalesce(o.programado_para, o.created_at) + make_interval(mins => coalesce(c.entrega_tardia_min, 45))) < v_now
      and coalesce(o.estimated_delivery_at, o.hora_recogida, coalesce(o.programado_para, o.created_at) + make_interval(mins => coalesce(c.entrega_tardia_min, 45))) > v_now - interval '24 hours'
    union all
    select 'restaurantes.pedido.programado_por_vencer'::text, o.id, o.organization_id, o.property_id, o.order_number
    from restaurantes.orders o
    where o.programado_para is not null
      and o.programado_para > v_now - interval '24 hours'
      and (
        (o.status = 'programado' and o.programado_para <= v_now + interval '20 minutes')
        or (
          o.status in ('pending', 'preparando')
          and o.assigned_repartidor_id is null
          and coalesce(o.canal, 'domicilio') <> 'recoger'
          and o.programado_para <= v_now + interval '30 minutes'
          and o.programado_para > v_now - interval '60 minutes'
        )
      )
    union all
    select 'restaurantes.pedido.sin_aceptar'::text, o.id, o.organization_id, o.property_id, o.order_number
    from restaurantes.orders o
    where o.status = 'pending'
      and coalesce(o.promovido_at, o.created_at) <= v_now - interval '15 minutes'
      and coalesce(o.promovido_at, o.created_at) > v_now - interval '24 hours'
    union all
    select 'restaurantes.pedido.estancado'::text, o.id, o.organization_id, o.property_id, o.order_number
    from restaurantes.orders o
    where o.status in ('listo_para_recoger', 'en_camino')
      and coalesce((select max(e.at) from restaurantes.order_status_events e where e.order_id = o.id and e.to_status = o.status), o.created_at) <= v_now - interval '6 hours'
      and coalesce((select max(e.at) from restaurantes.order_status_events e where e.order_id = o.id and e.to_status = o.status), o.created_at) > v_now - interval '72 hours'
  ) x
  ) y
  order by y.rn, y.order_number
  limit 500;
end;
$$;
revoke all on function restaurantes.avisos_operativos_candidatos(timestamptz) from public, anon;
grant execute on function restaurantes.avisos_operativos_candidatos(timestamptz) to authenticated;

create or replace function restaurantes.reparto_avisos_candidatos(p_now timestamptz default now())
returns table (tipo text, organization_id uuid, property_id uuid, order_id uuid, order_number bigint, minutos integer)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'reparto_avisos_candidatos: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  return query
  with abiertos as (
    select o.id, o.organization_id, o.property_id, o.order_number, o.listo_at, o.assigned_repartidor_id,
           coalesce(c.sin_repartidor_min, 8) as sin_rep, coalesce(c.no_salio_min, 20) as no_salio
      from restaurantes.orders o
      left join restaurantes.reparto_config c on c.organization_id = o.organization_id
     where o.listo_at is not null and o.salio_at is null
       and o.status in ('pending', 'preparando', 'listo_para_recoger')
       and coalesce(o.canal, case when nullif(btrim(coalesce(o.customer_address, '')), '') is not null then 'domicilio' else 'recoger' end) = 'domicilio'
       and o.listo_at > p_now - interval '12 hours'
       and not exists (select 1 from restaurantes.demo_organization d where d.organization_id = o.organization_id)
  )
  select t.tipo, t.organization_id, t.property_id, t.order_id, t.order_number, t.minutos from (
  select u.*, row_number() over (partition by u.organization_id order by u.listo_at desc, u.order_id, u.tipo) as rn from (
    select 'restaurantes.reparto.sin_repartidor'::text as tipo, a.organization_id, a.property_id, a.id as order_id, a.order_number::bigint as order_number,
           floor(extract(epoch from (p_now - a.listo_at)) / 60)::integer as minutos, a.listo_at
      from abiertos a
     where a.assigned_repartidor_id is null
       and not exists (select 1 from restaurantes.asignacion_reparto r where r.order_id = a.id)
       and a.listo_at <= p_now - make_interval(mins => a.sin_rep)
    union all
    select 'restaurantes.reparto.no_salio'::text, a.organization_id, a.property_id, a.id, a.order_number::bigint,
           floor(extract(epoch from (p_now - a.listo_at)) / 60)::integer, a.listo_at
      from abiertos a
     where a.listo_at <= p_now - make_interval(mins => a.no_salio)
  ) u
  ) t
  order by t.rn, t.organization_id
  limit 500;
end;
$$;
revoke all on function restaurantes.reparto_avisos_candidatos(timestamptz) from public, anon;
grant execute on function restaurantes.reparto_avisos_candidatos(timestamptz) to authenticated, service_role;

create or replace function restaurantes.handoffs_devolver_vencidos(p_ahora timestamptz, p_limite integer default 50)
returns table (handoff_id uuid, organization_id uuid, property_id uuid, conversation_id uuid, minutos integer, avisado boolean, cliente_sin_responder boolean)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  r record;
  v_pnid text;
  v_texto constant text := 'Gracias por esperar; le sigo atendiendo yo.';
  v_avisado boolean;
begin
  if auth.uid() is not null then
    raise exception 'handoffs_devolver_vencidos: solo la sesion de sistema' using errcode = '42501';
  end if;
  for r in
    -- Solo cuentan para el limite las tomas que YA vencieron, y se reparten entre organizaciones: una con muchas tomas abiertas no ocupa el lugar de las demas.
    select v.*
      from (
        select d.*, row_number() over (partition by d.org order by d.tomada_at, d.hid) as turno
          from (
          select h.id as hid, h.organization_id as org, h.property_id as prop, h.conversation_id as conv, h.ultimo_cliente_at,
                 c.phone, case when h.tomada_por_app then coalesce(cfg.handoff_regreso_app_minutos, 5) else coalesce(cfg.handoff_regreso_minutos, 15) end as mins,
                 (c.messages -> -1 ->> 'role') = 'user' as sin_resp,
                 h.tomada_por_app, h.tomada_at,
                 greatest(h.tomada_at, coalesce(h.ultima_humana_at, h.tomada_at), coalesce((
                   select max(m.created_at) from restaurantes.messaging_outbox m
                    where m.organization_id = h.organization_id and m.event_type = 'whatsapp.handoff_reply'
                      and m.dedupe_key like 'handoff-reply:' || h.id::text || ':%'
                 ), h.tomada_at)) as ultima_humana
            from restaurantes.conversation_handoff h
            join restaurantes.whatsapp_conversations c on c.id = h.conversation_id and c.organization_id = h.organization_id
            left join restaurantes.autopiloto_config cfg on cfg.property_id = h.property_id
           where h.canal = 'whatsapp' and h.estado = 'tomada' and h.tomada_at is not null
             and not exists (
               select 1 from restaurantes.whatsapp_sucursal_control w
                where w.property_id = h.property_id and w.agente_activo = false
             )
             and not exists (
               select 1 from restaurantes.solicitud_aprobacion s
                 join restaurantes.orders o on o.id = s.order_id
                where s.organization_id = h.organization_id and s.estado = 'pendiente' and s.tipo = 'pedido_grande'
                  and regexp_replace(regexp_replace(o.customer_phone, '[^0-9+]', '', 'g'), '^[+]?(52|521)(?=[0-9]{10}$)', '')
                      = regexp_replace(regexp_replace(c.phone, '[^0-9+]', '', 'g'), '^[+]?(52|521)(?=[0-9]{10}$)', '')
             )
          ) d
         where d.ultima_humana <= p_ahora - make_interval(mins => d.mins)
      ) v
      join restaurantes.conversation_handoff h on h.id = v.hid
     where h.estado = 'tomada'
       and coalesce(h.ultima_humana_at, h.tomada_at) <= p_ahora - make_interval(mins => v.mins)
     order by v.turno, v.tomada_at
     limit least(greatest(coalesce(p_limite, 50), 1), 200)
     for update of h skip locked
  loop
    update restaurantes.conversation_handoff set estado = 'devuelta', devuelta_at = p_ahora, updated_at = p_ahora
     where id = r.hid and estado = 'tomada';
    insert into restaurantes.conversation_note (organization_id, property_id, handoff_id, autor_id, texto)
    values (r.org, r.prop, r.hid, null, 'Devuelta al agente automaticamente: sin respuesta humana en ' || r.mins::text || ' minutos.');
    v_avisado := false;
    -- La frase fija solo sale dentro de la ventana de 24 h del cliente (fuera de ella haria falta plantilla).
    -- Una toma abierta por el eco de la app (coexistencia) NO manda la frase: el personal ya venia hablando con el cliente desde su telefono.
    if not r.tomada_por_app and r.ultimo_cliente_at is not null and r.ultimo_cliente_at > p_ahora - interval '24 hours' then
      select b.phone_number_id into v_pnid from restaurantes.whatsapp_branch_channel b where b.property_id = r.prop;
      if v_pnid is null then
        select o.phone_number_id into v_pnid from restaurantes.whatsapp_channel_config o where o.organization_id = r.org;
      end if;
      if v_pnid is not null then
        update restaurantes.whatsapp_conversations
           set messages = messages || jsonb_build_array(jsonb_build_object('role', 'assistant', 'content', v_texto, 'autor', 'agente', 'at', to_char(p_ahora at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
               updated_at = p_ahora
         where id = r.conv and organization_id = r.org;
        perform restaurantes.enqueue_messaging_outbox(
          r.org, 'whatsapp', 'whatsapp.handoff_reply', 'handoff-regreso:' || r.hid::text,
          jsonb_build_object('to', r.phone, 'phone_number_id', v_pnid, 'body', v_texto, 'transaccional', true)
        );
        v_avisado := true;
      end if;
    end if;
    return query select r.hid, r.org, r.prop, r.conv, r.mins, v_avisado, (r.tomada_por_app and coalesce(r.sin_resp, false));
  end loop;
end;
$$;
revoke all on function restaurantes.handoffs_devolver_vencidos(timestamptz, integer) from public, anon;
grant execute on function restaurantes.handoffs_devolver_vencidos(timestamptz, integer) to authenticated;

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
     where not exists (select 1 from restaurantes.agente_propuesta ya where ya.organization_id = p.organization_id and ya.tipo = 'agotado'
                          and ya.clave = 'agotado:' || p.property_id || ':' || p.product_id || ':' || (v_ahora at time zone restaurantes.voz_zona_horaria(p.property_id))::date)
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

create or replace function restaurantes.whatsapp_append_turn(
  p_organization_id uuid,
  p_phone text,
  p_new_messages jsonb,
  p_status text default null,
  p_order_id uuid default null,
  p_property_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes
as $$
declare
  -- Mensajes que conserva una conversacion: cada mensaje reescribe la fila completa.
  c_maximo constant integer := 2000;
  v_messages jsonb;
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_append_turn es solo para la sesión de sistema' using errcode = '42501';
  end if;

  if p_phone is null or btrim(p_phone) = '' or jsonb_typeof(p_new_messages) <> 'array' then
    raise exception 'invalid whatsapp turn';
  end if;

  insert into restaurantes.whatsapp_conversations (
    organization_id, phone, messages, status, order_id, property_id
  )
  values (
    p_organization_id,
    p_phone,
    p_new_messages,
    coalesce(p_status, 'active'),
    p_order_id,
    p_property_id
  )
  on conflict (organization_id, phone) do update
  set messages = case
        when jsonb_array_length(whatsapp_conversations.messages) + jsonb_array_length(excluded.messages) <= c_maximo
          then whatsapp_conversations.messages || excluded.messages
        else (
          select coalesce(jsonb_agg(e.valor order by e.n), '[]'::jsonb)
            from (
              select t.valor, t.n from jsonb_array_elements(whatsapp_conversations.messages || excluded.messages) with ordinality as t(valor, n)
               order by t.n desc limit c_maximo
            ) e
        )
      end,
      status = coalesce(p_status, whatsapp_conversations.status),
      order_id = coalesce(p_order_id, whatsapp_conversations.order_id),
      property_id = coalesce(p_property_id, whatsapp_conversations.property_id),
      updated_at = now()
  returning messages into v_messages;

  return v_messages;
end;
$$;
revoke all on function restaurantes.whatsapp_append_turn(uuid, text, jsonb, text, uuid, uuid) from public, anon;
grant execute on function restaurantes.whatsapp_append_turn(uuid, text, jsonb, text, uuid, uuid) to authenticated, service_role;

create function restaurantes.colonia_sin_domicilio(p_direccion text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  -- Lo que sigue a «col», «col.» o «colonia» hasta la primera coma, digito o palabra de domicilio.
  select case when length(c.v) between 3 and 60 then c.v end
    from (
      select btrim(regexp_replace(
               substring(coalesce(p_direccion, '') from '(?i)\mcol(?:onia|\.)?\s+([^,;#0-9\n]{2,60})'),
               '\s*\m(calle|c|av|ave|avenida|andador|and|privada|priv|prol|prolongacion|prolongación|blvd|boulevard|carretera|carr|km|entre|esq|esquina|por|x|num|numero|número|no|casa|depto|departamento|int|interior|ext|mz|manzana|lote|lt|cp|tel|cel)\M.*$',
               '', 'i')) as v
    ) c;
$$;
revoke all on function restaurantes.colonia_sin_domicilio(text) from public, anon, authenticated;

create or replace function restaurantes.reparto_datos_mensaje(p_organization_id uuid, p_property_id uuid, p_order_id uuid)
returns table (marca text, order_number bigint, colonia text, referencia text, forma_pago text, pago_transferencia_estado text, total numeric, paga_con numeric,
  datos_completos boolean, cliente_nombre text, cliente_direccion text, estado text, canal text, salio_at timestamptz)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
declare
  v_completos boolean;
begin
  if not restaurantes.reparto_es_equipo(p_organization_id, p_property_id) then
    raise exception 'reparto_datos_mensaje: sin acceso a la sucursal' using errcode = '42501';
  end if;
  select coalesce((select c.mensaje_datos_completos from restaurantes.reparto_config c where c.organization_id = p_organization_id), false) into v_completos;
  return query
  select coalesce(nullif(btrim(m.titular), ''), org.name)::text,
         o.order_number::bigint,
         coalesce(nullif(btrim(s.colonia), ''), restaurantes.colonia_sin_domicilio(o.customer_address))::text,
         o.indicaciones_entrega::text,
         o.payment_method::text,
         o.pago_transferencia_estado::text,
         o.total::numeric,
         o.paga_con::numeric,
         v_completos,
         case when v_completos then o.customer_name::text else null end,
         case when v_completos then o.customer_address::text else null end,
         o.status::text,
         o.canal::text,
         o.salio_at
    from restaurantes.orders o
    join core.organization org on org.id = o.organization_id
    left join restaurantes.storefront_marca m on m.organization_id = o.organization_id
    left join restaurantes.solicitud_reparto s on s.order_id = o.id and s.organization_id = o.organization_id
   where o.id = p_order_id and o.organization_id = p_organization_id and o.property_id = p_property_id;
end;
$$;
revoke all on function restaurantes.reparto_datos_mensaje(uuid, uuid, uuid) from public, anon;
grant execute on function restaurantes.reparto_datos_mensaje(uuid, uuid, uuid) to authenticated;
