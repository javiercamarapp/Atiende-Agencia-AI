-- 201 -- La respuesta de una persona del equipo (y la frase con que el agente retoma) es TRANSACCIONAL. Prefijo de supabase/migrations: 20240101001220.
-- Requiere: 101 (handoffs_devolver_vencidos), 102 (handoff_responder_whatsapp).
--
-- Defecto: el despachador de WhatsApp solo deja pasar a un telefono de la lista de bajas (core.supresion_contacto) los mensajes con `transaccional: true`. Estas dos
-- funciones encolaban sin ese campo, asi que se trataban como avisos proactivos: si el cliente habia pedido BAJA de promociones y despues escribia al restaurante, la
-- respuesta de la persona se descartaba (`suprimido`) aunque el panel dijera «encolado». Con el tope de mensajes del plan en `pausar` tambien se omitia.
--
-- Que cambia: SOLO se agrega 'transaccional', true al payload de
--   1. restaurantes.handoff_responder_whatsapp   (copia exacta de la 102)
--   2. restaurantes.handoffs_devolver_vencidos   (copia exacta de la 101: «Gracias por esperar; le sigo atendiendo yo.»)
-- Los demas emisores de una conversacion iniciada por el cliente (turno del agente, acuse de toma pendiente, ubicacion, menu en PDF, BAJA/ALTA confirmada) ya lo mandaban
-- desde TypeScript. Las campanas (052) siguen con 'transaccional', false: la baja las suprime.
--
-- Justificacion de seguridad: mismas firmas, `security definer`, `search_path` fijo, autorizacion y rechazos; los revoke/grant se repiten identicos y no amplian nada. Ambas solo
-- encolan dentro de las 24 h desde el ultimo mensaje del cliente, asi que `transaccional` nunca cubre un mensaje que inicie el negocio.
-- Orden de despliegue: cualquiera (el TypeScript no cambia). REVERSA: volver a crear handoff_responder_whatsapp de la 102 y handoffs_devolver_vencidos de la 101.

create or replace function restaurantes.handoff_responder_whatsapp(
  p_organization_id uuid,
  p_property_id uuid,
  p_handoff_id uuid,
  p_texto text
) returns uuid
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_h restaurantes.conversation_handoff;
  v_phone text;
  v_pnid text;
  v_texto text := btrim(p_texto);
  v_outbox uuid;
  v_conv_actividad timestamptz;
  v_ancla timestamptz;
begin
  if v_uid is null or not restaurantes.handoff_actor_en_sucursal(p_organization_id, p_property_id, false) then
    raise exception 'handoff_responder_whatsapp: sin acceso a la sucursal' using errcode = '42501';
  end if;
  if v_texto is null or char_length(v_texto) not between 1 and 1000 then
    raise exception 'handoff_responder_whatsapp: mensaje vacio o demasiado largo' using errcode = '22023';
  end if;
  select * into v_h from restaurantes.conversation_handoff h
    where h.id = p_handoff_id and h.organization_id = p_organization_id and h.property_id = p_property_id and h.canal = 'whatsapp'
    for update;
  if not found or v_h.estado <> 'tomada' or v_h.tomada_por is distinct from v_uid then
    raise exception 'handoff_responder_whatsapp: solo quien tiene tomada la conversacion puede responder' using errcode = '42501';
  end if;
  select c.phone, c.updated_at into v_phone, v_conv_actividad from restaurantes.whatsapp_conversations c
    where c.id = v_h.conversation_id and c.organization_id = p_organization_id;
  if v_phone is null then
    raise exception 'handoff_responder_whatsapp: conversacion inexistente' using errcode = '42501';
  end if;
  select b.phone_number_id into v_pnid from restaurantes.whatsapp_branch_channel b where b.property_id = p_property_id;
  if v_pnid is null then
    select o.phone_number_id into v_pnid from restaurantes.whatsapp_channel_config o where o.organization_id = p_organization_id;
  end if;
  if v_pnid is null then
    raise exception 'handoff_responder_whatsapp: la sucursal no tiene numero de WhatsApp configurado' using errcode = 'P0002';
  end if;
  -- Ventana de 24 h de WhatsApp: fuera de ella solo Meta admite una plantilla aprobada, no texto libre.
  v_ancla := coalesce(
    greatest(v_h.ultimo_cliente_at, case when v_h.solicitado_por = 'agente' then v_h.solicitada_at end),
    v_conv_actividad
  );
  if v_ancla < now() - interval '24 hours' then
    raise exception 'handoff_responder_whatsapp: pasaron mas de 24 horas desde el ultimo mensaje del cliente' using errcode = '55W24';
  end if;
  -- Fija el ancla antes de que la respuesta toque `updated_at` de la conversacion (si no, el propio staff reabriria la ventana).
  if v_h.ultimo_cliente_at is null then
    update restaurantes.conversation_handoff set ultimo_cliente_at = v_ancla, updated_at = now() where id = v_h.id;
  end if;
  update restaurantes.whatsapp_conversations
    set messages = messages || jsonb_build_array(jsonb_build_object('role', 'assistant', 'content', v_texto, 'autor', 'humano', 'staff_id', v_uid, 'at', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
        updated_at = now()
    where id = v_h.conversation_id and organization_id = p_organization_id;
  v_outbox := restaurantes.enqueue_messaging_outbox(
    p_organization_id, 'whatsapp', 'whatsapp.handoff_reply',
    'handoff-reply:' || p_handoff_id::text || ':' || gen_random_uuid()::text,
    jsonb_build_object('to', v_phone, 'phone_number_id', v_pnid, 'body', v_texto, 'transaccional', true)
  );
  return v_outbox;
end;
$$;
revoke all on function restaurantes.handoff_responder_whatsapp(uuid, uuid, uuid, text) from public, anon;
grant execute on function restaurantes.handoff_responder_whatsapp(uuid, uuid, uuid, text) to authenticated, service_role;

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
    select h.id as hid, h.organization_id as org, h.property_id as prop, h.conversation_id as conv, h.ultimo_cliente_at,
           c.phone, case when h.tomada_por_app then coalesce(cfg.handoff_regreso_app_minutos, 5) else coalesce(cfg.handoff_regreso_minutos, 15) end as mins,
           (c.messages -> -1 ->> 'role') = 'user' as sin_resp,
           h.tomada_por_app,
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
            and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) = right(regexp_replace(c.phone, '\D', '', 'g'), 10)
       )
     order by h.tomada_at
     limit least(greatest(coalesce(p_limite, 50), 1), 200)
     for update of h skip locked
  loop
    if r.ultima_humana > p_ahora - make_interval(mins => r.mins) then
      continue;
    end if;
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
