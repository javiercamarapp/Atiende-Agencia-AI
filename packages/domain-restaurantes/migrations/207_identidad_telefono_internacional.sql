-- 207: la identidad de un telefono es el numero internacional completo, no su terminacion.
--
-- Por que: la clave eran los ultimos 10 digitos, asi que un numero de otro pais que termina igual que uno de Mexico se tomaba por el mismo cliente. Ahora Mexico
-- conserva su clave de siempre (10 digitos nacionales, con +52, +521, 52, 521 o los prefijos de marcacion 01/044/045: nadie pierde historial) y un numero de otro
-- pais usa el internacional completo con «+», que nunca coincide con uno de 10 digitos.
--
-- Que cambia: una funcion nueva (`clave_telefono`, espejo de `normalizePhone` en packages/domain-restaurantes/src/phone.ts: cambian juntas) y las funciones que
-- comparaban `right(..., 10)` pasan a comparar esa clave; su firma, permisos y demas reglas quedan igual. `handoffs_devolver_vencidos` usa la misma regla desde la
-- 215. De paso, `marketing_revocar_por_telefono` reconoce al cliente guardado con 10 digitos cuando la baja llega con +521.
--
-- Datos: no se modifica ninguna fila. Los pedidos viejos de clientes extranjeros quedaron con 10 digitos y siguen en el panel; no se les adivina el pais.
--
-- Justificacion de seguridad:
--   * clave_telefono es pura (no lee tablas), sin EXECUTE para public, anon ni authenticated: solo la usan funciones security definer de este esquema.
--   * Las demas conservan su `security definer`, su search_path fijo, su candado (sesion de sistema o rol) y sus permisos: `create or replace` no los toca.
--   * La comparacion es mas estricta que antes: ninguna funcion devuelve datos que antes no devolviera, salvo la baja de mercadotecnia, que ahora si encuentra al titular.
--
-- Reversa: volver a crear cada funcion con su version anterior (0114, 049, 071, 077, 101, 107, 108, 196, 052, 205) y `drop function restaurantes.clave_telefono(text)`.
create or replace function restaurantes.clave_telefono(p_telefono text)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case
           when p_telefono is null then null
           when char_length(x.d) < 7 then btrim(p_telefono)
           -- Mexico: 10 digitos, 52 + 10 o 521 + 10. Con prefijo internacional, 10 digitos en total son de otro pais.
           when x.d ~ '^(52|521)?[0-9]{10}$' and not (x.internacional and char_length(x.d) = 10) then right(x.d, 10)
           -- «+52 044 999 123 4567»: lada de pais y ademas el prefijo de marcacion de antes.
           when x.d ~ '^52(01|044|045)[0-9]{10}$' then right(x.d, 10)
           when x.internacional then '+' || x.d
           when char_length(x.d) < 10 then x.d
           when x.d like '0%' then right(x.d, 10)
           else '+' || x.d
         end
    from (
      -- «00» con mas de 10 digitos es prefijo internacional; con 10 es la lada ficticia 000 de la demostracion.
      select case when p_telefono ~ '^[[:space:]]*00' and char_length(y.t) > 10 then substr(y.t, 3) else y.t end as d,
             p_telefono ~ '^[[:space:]]*[+]' or (p_telefono ~ '^[[:space:]]*00' and char_length(y.t) > 10) as internacional
        from (select regexp_replace(p_telefono, '[^0-9]', '', 'g') as t) y
    ) x;
$$;
revoke all on function restaurantes.clave_telefono(text) from public, anon, authenticated;

create or replace function core.correo_handoff_ya_escalado(p_organization_id uuid, p_handoff_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
begin
  if auth.uid() is not null then
    raise exception 'core.correo_handoff_ya_escalado: solo la sesion de sistema (auth.uid() es NULL).' using errcode = '42501';
  end if;
  return exists (
    select 1
    from restaurantes.agent_runtime_settings s
    join restaurantes.conversation_handoff h on h.organization_id = s.organization_id and h.id = p_handoff_id
    join restaurantes.whatsapp_conversations w on w.id = h.conversation_id
    join restaurantes.callback_requests c on c.organization_id = s.organization_id
     and restaurantes.clave_telefono(c.customer_phone) = restaurantes.clave_telefono(w.phone)
    where s.organization_id = p_organization_id
      and s.cerebro_v2 and s.avisos_correo_escalera
      and c.resolved = false
      and c.created_at > now() - interval '24 hours'
      -- El de posible baja solo sale una vez (nivel 1) y nunca escala al dueño: no cubre la espera.
      and position('[posible baja' in coalesce(c.message, '')) = 0
  );
end;
$function$;

create or replace function restaurantes.aviso_en_camino_contexto(p_organization_id uuid, p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_o restaurantes.orders;
  v_clave text;
  v_huellas text[];
  v_activo boolean;
  v_ventana boolean;
  v_consentimiento text;
  v_plantilla jsonb;
begin
  select * into v_o from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id;
  if not found then
    return null;
  end if;
  if not restaurantes.aviso_en_camino_puede(p_organization_id, v_o.property_id, v_o.assigned_repartidor_id) then
    raise exception 'aviso_en_camino_contexto: sin acceso a este pedido' using errcode = '42501';
  end if;

  select c.activo into v_activo from restaurantes.aviso_en_camino_config c where c.organization_id = p_organization_id;

  -- Huellas del telefono en los formatos que llegan de Meta: +52 / +521 si es de Mexico, o el internacional completo si es de otro pais.
  v_clave := restaurantes.clave_telefono(coalesce(v_o.customer_phone, ''));
  v_huellas := case
    when v_clave ~ '^[0-9]{10}$' then array[encode(sha256(convert_to('+52' || v_clave, 'UTF8')), 'hex'), encode(sha256(convert_to('+521' || v_clave, 'UTF8')), 'hex')]
    when v_clave ~ '^[+][0-9]{8,15}$' then array[encode(sha256(convert_to(v_clave, 'UTF8')), 'hex')]
    else array[]::text[]
  end;

  -- Ventana de 24 h de Meta (con 1 h de margen para la demora del despachador): el cliente escribio a la organizacion hace menos de 23 h.
  v_ventana := cardinality(v_huellas) > 0 and exists (
    select 1 from restaurantes.whatsapp_inbound_events e
    where e.organization_id = p_organization_id
      and e.phone_hash = any (v_huellas)
      and e.claimed_at > now() - interval '23 hours'
  );

  -- Consentimiento de avisos (091): una revocacion (BAJA/STOP o un NO registrado) gana; vigente = otorgado y no revocado.
  select case when bool_or(c.revocado_en is not null or not c.otorgado) then 'revocado'
              when bool_or(c.otorgado and c.revocado_en is null) then 'vigente'
         end
    into v_consentimiento
  from restaurantes.whatsapp_aviso_consentimiento c
  where c.organization_id = p_organization_id and c.telefono_hash = any (v_huellas);

  select jsonb_build_object('nombre', p.nombre, 'idioma', p.idioma, 'variables', to_jsonb(p.variables))
    into v_plantilla
  from core.whatsapp_plantilla p
  where p.organization_id = p_organization_id and p.vertical = 'restaurantes' and p.evento = 'order.en_camino' and p.estado = 'aprobada'
  order by p.aprobada_en desc nulls last, p.id
  limit 1;

  return jsonb_build_object(
    'activo', coalesce(v_activo, true),
    'ventana_abierta', v_ventana,
    'consentimiento', coalesce(v_consentimiento, 'sin_registro'),
    -- Pedido capturado por personal (llamada/mostrador/whatsapp manual, 090): sin consentimiento registrado no se avisa (091).
    'requiere_consentimiento', v_o.canal_captura is not null,
    'aviso_whatsapp', v_o.aviso_whatsapp,
    'plantilla', v_plantilla,
    'ya_avisado', coalesce(v_o.aviso_en_camino in ('texto', 'plantilla'), false)
  );
end;
$function$;

create or replace function restaurantes.compensacion_codigo_disponible(p_organization_id uuid, p_phone text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_tel text := restaurantes.clave_telefono(coalesce(p_phone, ''));
  v_codigo text;
begin
  -- Solo la sesion de sistema (agentes de WhatsApp y voz): un usuario nunca lee los codigos de los clientes.
  if auth.uid() is not null or char_length(v_tel) < 10 then
    return null;
  end if;
  select s.codigo_descuento into v_codigo
    from restaurantes.solicitud_aprobacion s
    join restaurantes.orders o on o.id = s.order_id and o.organization_id = s.organization_id
    join restaurantes.promotions p on p.organization_id = s.organization_id and p.code = s.codigo_descuento
   where s.organization_id = p_organization_id
     and s.tipo = 'compensacion' and s.estado = 'resuelta' and s.decision = 'descuento_proximo' and s.codigo_descuento is not null
     and restaurantes.clave_telefono(o.customer_phone) = v_tel
     and p.is_active
     and (p.max_uses is null or p.times_used < p.max_uses)
     and (p.starts_at is null or p.starts_at <= now())
     and (p.ends_at is null or p.ends_at >= now())
   order by s.resuelta_at desc nulls last
   limit 1;
  return v_codigo;
end;
$function$;

create or replace function restaurantes.handoff_eco_app(p_organization_id uuid, p_property_id uuid, p_phone text, p_ahora timestamp with time zone DEFAULT now())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_conv_id uuid;
  v_conv_prop uuid;
  v_prop uuid;
  v_h restaurantes.conversation_handoff;
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'handoff_eco_app es solo de sistema' using errcode = '42501';
  end if;
  select c.id, c.property_id into v_conv_id, v_conv_prop from restaurantes.whatsapp_conversations c
    where c.organization_id = p_organization_id
      and restaurantes.clave_telefono(c.phone) = restaurantes.clave_telefono(p_phone)
    order by c.updated_at desc limit 1;
  v_prop := coalesce(p_property_id, v_conv_prop);
  if v_conv_id is null or v_prop is null then
    return null;
  end if;
  -- La sucursal tiene que ser de la organizacion (el numero firmado la resolvio, pero no se confia): sin esto un property_id ajeno abriria la toma.
  if not exists (select 1 from core.property pr where pr.id = v_prop and pr.organization_id = p_organization_id) then
    return null;
  end if;
  if not restaurantes.handoff_conversacion_valida(p_organization_id, v_prop, 'whatsapp', v_conv_id) then
    return null;
  end if;
  for i in 1..2 loop
    select * into v_h from restaurantes.conversation_handoff h
      where h.canal = 'whatsapp' and h.conversation_id = v_conv_id and h.organization_id = p_organization_id and h.estado in ('pendiente', 'tomada')
      for update;
    if found then
      if v_h.estado = 'pendiente' then
        update restaurantes.conversation_handoff
          set estado = 'tomada', tomada_por_app = true, tomada_at = p_ahora, ultima_humana_at = p_ahora, updated_at = now()
          where id = v_h.id;
      else
        update restaurantes.conversation_handoff set ultima_humana_at = greatest(coalesce(ultima_humana_at, p_ahora), p_ahora), updated_at = now() where id = v_h.id;
      end if;
      return v_h.id;
    end if;
    begin
      insert into restaurantes.conversation_handoff (organization_id, property_id, canal, conversation_id, estado, solicitado_por, motivo, tomada_at, tomada_por_app, ultima_humana_at)
        values (p_organization_id, v_prop, 'whatsapp', v_conv_id, 'tomada', 'staff', 'personal_app', p_ahora, true, p_ahora)
        returning id into v_id;
      return v_id;
    exception when unique_violation then
      null; -- otra sesion abrio la toma entre el select y el insert: reintenta.
    end;
  end loop;
  return null;
end;
$function$;

create or replace function restaurantes.handoff_whatsapp_toma_por_app(p_organization_id uuid, p_phone text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
begin
  if auth.uid() is not null then
    raise exception 'handoff_whatsapp_toma_por_app es solo de sistema' using errcode = '42501';
  end if;
  return exists (
    select 1 from restaurantes.conversation_handoff h
      join restaurantes.whatsapp_conversations c on c.id = h.conversation_id and c.organization_id = h.organization_id
     where h.organization_id = p_organization_id and h.canal = 'whatsapp'
       and restaurantes.clave_telefono(c.phone) = restaurantes.clave_telefono(p_phone) and h.estado = 'tomada' and h.tomada_por_app
  );
end;
$function$;

create or replace function restaurantes.whatsapp_eco_append(p_organization_id uuid, p_phone text, p_message jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_wamid text := p_message ->> 'wamid';
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_eco_append es solo de sistema' using errcode = '42501';
  end if;
  if p_phone is null or btrim(p_phone) = '' or jsonb_typeof(p_message) <> 'object' or v_wamid is null or v_wamid = '' then
    raise exception 'whatsapp_eco_append: eco invalido' using errcode = '22023';
  end if;
  select c.id into v_id from restaurantes.whatsapp_conversations c
    where c.organization_id = p_organization_id
      and restaurantes.clave_telefono(c.phone) = restaurantes.clave_telefono(p_phone)
    order by c.updated_at desc limit 1
    for update;
  if v_id is null then
    return 'sin_conversacion'; -- un eco NUNCA crea la conversacion (contaria en los KPIs y fijaria el ancla de la ventana de 24 h)
  end if;
  if exists (select 1 from restaurantes.whatsapp_conversations c, jsonb_array_elements(c.messages) m where c.id = v_id and m ->> 'wamid' = v_wamid) then
    return 'duplicado';
  end if;
  -- Sin tocar updated_at (ancla de la ventana de 24 h) ni property_id.
  update restaurantes.whatsapp_conversations set messages = messages || jsonb_build_array(p_message) where id = v_id;
  return 'guardado';
end;
$function$;

create or replace function restaurantes.sistema_pago_transferencia_avisar(p_organization_id uuid, p_phone10 text, p_desde timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'restaurantes', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_property uuid;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pago_transferencia_avisar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or char_length(coalesce(restaurantes.clave_telefono(p_phone10), '')) < 10 then
    return null;
  end if;
  select o.id, o.property_id into v_id, v_property
    from restaurantes.orders o
   where o.organization_id = p_organization_id
     and restaurantes.clave_telefono(o.customer_phone) = restaurantes.clave_telefono(p_phone10)
     and o.payment_method = 'transferencia'
     and o.pago_transferencia_estado in ('pendiente', 'por_verificar', 'no_llego')
     and o.status not in ('cancelado', 'entregado', 'completado', 'no_recogido')
     and o.created_at >= coalesce(p_desde, now() - interval '7 days')
   order by o.created_at desc, o.id desc
   limit 1
   for update;
  if v_id is null then
    return null;
  end if;
  update restaurantes.orders
     set pago_transferencia_estado = 'por_verificar', pago_transferencia_aviso_at = now()
   where id = v_id and organization_id = p_organization_id and pago_transferencia_estado in ('pendiente', 'no_llego');
  return jsonb_build_object('order_id', v_id, 'property_id', v_property, 'estado', 'por_verificar');
end;
$function$;

create or replace function restaurantes.sistema_pago_transferencia_reciente(p_organization_id uuid, p_phone10 text, p_desde timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'pg_temp'
AS $function$
declare
  v_estado text;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pago_transferencia_reciente es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or char_length(coalesce(restaurantes.clave_telefono(p_phone10), '')) < 10 then
    return null;
  end if;
  select o.pago_transferencia_estado into v_estado
    from restaurantes.orders o
   where o.organization_id = p_organization_id
     and restaurantes.clave_telefono(o.customer_phone) = restaurantes.clave_telefono(p_phone10)
     and o.payment_method = 'transferencia'
     and o.status <> 'cancelado'
     and o.created_at >= coalesce(p_desde, now() - interval '7 days')
   order by o.created_at desc, o.id desc
   limit 1;
  return v_estado;
end;
$function$;

create or replace function restaurantes.sistema_pedido_reciente_por_telefono(p_organization_id uuid, p_phone text, p_since timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'pg_temp'
AS $function$
declare
  v_row restaurantes.orders;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pedido_reciente_por_telefono es solo para la sesión de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or p_phone is null then
    return null;
  end if;
  select * into v_row
    from restaurantes.orders o
   where o.organization_id = p_organization_id
     and restaurantes.clave_telefono(o.customer_phone) = restaurantes.clave_telefono(p_phone)
     and o.created_at >= p_since
     and o.status <> 'cancelado'
   order by o.created_at desc, o.id desc
   limit 1;
  if not found then
    return null;
  end if;
  return to_jsonb(v_row);
end;
$function$;

create or replace function restaurantes.marketing_revocar_por_telefono(p_organization_id uuid, p_telefono text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_digitos text := regexp_replace(coalesce(p_telefono, ''), '[^0-9]', '', 'g');
  v_cliente uuid;
  v_total integer := 0;
begin
  if auth.uid() is not null then
    raise exception 'marketing_revocar_por_telefono: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if length(v_digitos) < 8 then
    raise exception 'marketing_revocar_por_telefono: telefono invalido' using errcode = '22023';
  end if;
  for v_cliente in
    select c.id from restaurantes.customers c where c.organization_id = p_organization_id and restaurantes.clave_telefono(c.phone) = restaurantes.clave_telefono(p_telefono)
  loop
    if restaurantes.marketing_registrar_consentimiento(p_organization_id, v_cliente, 'whatsapp', false, 'baja_whatsapp') then
      v_total := v_total + 1;
    else
      -- Ya estaba revocado (o nunca otorgado): igual se limpian mensajes de campana que hubieran quedado pendientes.
      perform restaurantes.marketing_cancelar_pendientes(p_organization_id, v_cliente);
    end if;
  end loop;
  return v_total;
end;
$function$;

create or replace function restaurantes.cliente_exportar_arco(p_organization_id uuid, p_customer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_c restaurantes.customers;
  v_digitos text;
  v_clave text;
  v_hashes text[];
begin
  if not restaurantes.cliente_es_admin(p_organization_id) then
    raise exception 'cliente_exportar_arco: solo owner/admin de la organizacion (derechos ARCO)' using errcode = '42501';
  end if;
  -- Reune chats, llamadas y pedidos de TODAS las sucursales: lo entrega (y lo borra) quien las gobierna todas.
  if exists (select 1 from core.membership m where m.organization_id = p_organization_id and m.user_id = auth.uid() and m.property_ids is not null) then
    raise exception 'cliente_exportar_arco: tu acceso esta limitado a algunas sucursales' using errcode = '42501';
  end if;
  select * into v_c from restaurantes.customers c where c.id = p_customer_id and c.organization_id = p_organization_id;
  if not found then
    return null;
  end if;
  -- Clave del titular: la misma de sus pedidos y conversaciones (clave_telefono). Con menos de 7 digitos no se cruza nada
  -- por telefono (evita exportar datos de otra persona por un numero demasiado corto).
  v_digitos := regexp_replace(coalesce(v_c.phone, ''), '\D', '', 'g');
  v_clave := case when length(v_digitos) >= 7 then restaurantes.clave_telefono(v_c.phone) else null end;
  v_hashes := case when v_clave is null then array[]::text[] when v_clave like '+%' then array[encode(sha256(convert_to(v_digitos, 'UTF8')), 'hex')] else array[
    encode(sha256(convert_to(v_digitos, 'UTF8')), 'hex'),
    encode(sha256(convert_to(v_clave, 'UTF8')), 'hex'),
    encode(sha256(convert_to('52' || v_clave, 'UTF8')), 'hex'),
    encode(sha256(convert_to('521' || v_clave, 'UTF8')), 'hex')
  ] end;
  return jsonb_build_object(
    'nombre', v_c.name,
    'telefono', v_c.phone,
    'fecha_nacimiento_dia', v_c.fecha_nacimiento_dia,
    'fecha_nacimiento_mes', v_c.fecha_nacimiento_mes,
    'notas_del_restaurante', v_c.staff_notes,
    'primer_registro', v_c.created_at,
    'domicilios', restaurantes.cliente_direcciones_json(v_c.id),
    'gustos', restaurantes.cliente_gustos_json(v_c.id),
    'pedidos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'numero', o.order_number, 'fecha', o.created_at, 'estado', o.status, 'total', o.total, 'productos', o.items, 'sucursal', o.branch,
        'nombre_en_el_pedido', o.customer_name, 'telefono_en_el_pedido', o.customer_phone, 'direccion_de_entrega', o.customer_address,
        'canal', o.canal, 'origen', o.source, 'notas', o.notes, 'nota_de_incidencia', o.incident_note,
        'transcripcion_de_llamada', o.call_transcript, 'grabacion_de_llamada', o.call_recording_url,
        'consentimiento_de_aviso', (
          select jsonb_build_object('version_del_aviso', pc.notice_version, 'canal', pc.channel, 'fecha', pc.accepted_at)
            from restaurantes.order_privacy_consent pc where pc.order_id = o.id and pc.organization_id = p_organization_id
        )
      ) order by o.created_at desc), '[]'::jsonb)
        from restaurantes.orders o
       where o.organization_id = p_organization_id
         and (o.customer_id = v_c.id or (v_clave is not null and restaurantes.clave_telefono(o.customer_phone) = v_clave))
    ),
    'conversaciones_whatsapp', (
      select coalesce(jsonb_agg(jsonb_build_object('desde', w.created_at, 'actualizada', w.updated_at, 'estado', w.status, 'mensajes', w.messages) order by w.created_at), '[]'::jsonb)
        from restaurantes.whatsapp_conversations w
       where w.organization_id = p_organization_id and v_clave is not null and restaurantes.clave_telefono(w.phone) = v_clave
    ),
    'solicitudes_de_contacto', (
      select coalesce(jsonb_agg(jsonb_build_object('fecha', r.created_at, 'nombre', r.customer_name, 'telefono', r.customer_phone, 'motivo', r.reason, 'mensaje', r.message, 'canal', r.source, 'atendida', r.resolved) order by r.created_at), '[]'::jsonb)
        from restaurantes.callback_requests r
       where r.organization_id = p_organization_id and v_clave is not null and restaurantes.clave_telefono(r.customer_phone) = v_clave
    ),
    'llamadas_de_voz', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'inicio', vc.started_at, 'fin', vc.ended_at, 'duracion_s', vc.duration_s, 'resultado', vc.resultado,
        'turnos', (select coalesce(jsonb_agg(jsonb_build_object('rol', t.rol, 'texto', t.texto, 'fecha', t.created_at) order by t.seq), '[]'::jsonb)
                     from restaurantes.voice_turn t where t.conversation_id = vc.id)
      ) order by vc.started_at), '[]'::jsonb)
        from restaurantes.voice_conversation vc
       where vc.organization_id = p_organization_id and vc.caller_hash = any (v_hashes)
    ),
    'solicitudes_arco', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'derecho', q.right_type, 'canal', q.channel, 'estado', q.status, 'detalle', q.detail, 'solicitada', q.requested_at, 'resuelta', q.resolved_at, 'nota_de_resolucion', q.resolution_note,
        'historial', (select coalesce(jsonb_agg(jsonb_build_object('evento', e.event, 'de', e.from_status, 'a', e.to_status, 'nota', e.note, 'fecha', e.created_at) order by e.created_at, e.seq), '[]'::jsonb)
                        from restaurantes.data_rights_events e where e.request_id = q.id)
      ) order by q.requested_at), '[]'::jsonb)
        from restaurantes.data_rights_requests q
       where q.organization_id = p_organization_id and v_clave is not null and restaurantes.clave_telefono(q.customer_phone) = v_clave
    ),
    'no_incluido', jsonb_build_array(
      'Colas de envio de WhatsApp y correo (mensajes pendientes o ya enviados): son una copia transitoria de lo ya incluido y se depuran por retencion.',
      'Bitacoras de seguridad y de limite de uso: guardan solo huellas irreversibles (hash) de un identificador, no datos legibles del titular.',
      'Llamadas de voz cuyo identificador se guardo con una huella distinta a la del telefono registrado (otro formato de numero o una llave de seudonimizacion): solicitelas por la via ARCO del canal de voz.'
    )
  );
end;
$function$;

create or replace function restaurantes.cliente_ficha(p_organization_id uuid, p_customer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'restaurantes', 'core', 'pg_temp'
AS $function$
declare
  v_c restaurantes.customers;
  v_hashes text[];
begin
  if not restaurantes.cliente_es_gestor(p_organization_id) then
    raise exception 'cliente_ficha: solo owner/admin/staff de la organizacion' using errcode = '42501';
  end if;
  select * into v_c from restaurantes.customers c where c.id = p_customer_id and c.organization_id = p_organization_id;
  if not found then
    return null;
  end if;
  -- whatsapp_conversations.phone se guarda como +<codigo de pais><numero> y customers.phone es la clave de identidad; el
  -- servicio de voz hashea TODOS los digitos que recibe del proveedor. Se aceptan las formas habituales de un mismo numero.
  v_hashes := array(
    select encode(sha256(convert_to(f, 'UTF8')), 'hex')
      from unnest(case when v_c.phone like '+%' then array[substr(v_c.phone, 2)] else array[v_c.phone, '52' || v_c.phone, '521' || v_c.phone, '01' || v_c.phone] end) as f
  );

  return jsonb_build_object(
    'customer', jsonb_build_object(
      'id', v_c.id, 'name', v_c.name, 'phone', v_c.phone, 'order_count', v_c.order_count, 'last_order_at', v_c.last_order_at,
      'created_at', v_c.created_at, 'fecha_nacimiento_dia', v_c.fecha_nacimiento_dia, 'fecha_nacimiento_mes', v_c.fecha_nacimiento_mes,
      'staff_notes', v_c.staff_notes
    ),
    'addresses', restaurantes.cliente_direcciones_json(v_c.id),
    'preferences', restaurantes.cliente_gustos_json(v_c.id),
    'confiabilidad', restaurantes.cliente_confiabilidad_json(p_organization_id, v_c.id),
    'orders', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', x.id, 'order_number', x.order_number, 'created_at', x.created_at, 'status', x.status, 'total', x.total,
               'items', x.items, 'branch', x.branch, 'source', x.source, 'payment_method', x.payment_method,
               'pedido_falso', x.pedido_falso_at is not null
             ) order by x.created_at desc), '[]'::jsonb)
        from (
          select o.id, o.order_number, o.created_at, o.status, o.total, o.items, o.branch, o.source, o.payment_method, o.pedido_falso_at
            from restaurantes.orders o
           where o.customer_id = v_c.id and o.organization_id = p_organization_id
           order by o.created_at desc
           limit 20
        ) x
    ),
    'whatsapp', (
      select jsonb_build_object('conversaciones', count(*), 'ultima_actividad', max(w.updated_at), 'mensajes', coalesce(sum(jsonb_array_length(w.messages)), 0))
        from restaurantes.whatsapp_conversations w
       where w.organization_id = p_organization_id and restaurantes.clave_telefono(w.phone) = restaurantes.clave_telefono(v_c.phone)
    ),
    'llamadas', (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'started_at', x.started_at, 'duration_s', x.duration_s, 'resultado', x.resultado) order by x.started_at desc), '[]'::jsonb)
        from (
          select vc.id, vc.started_at, vc.duration_s, vc.resultado
            from restaurantes.voice_conversation vc
           where vc.organization_id = p_organization_id and vc.caller_hash = any (v_hashes) and vc.canal = 'llamada'
           order by vc.started_at desc
           limit 10
        ) x
    )
  );
end;
$function$;
