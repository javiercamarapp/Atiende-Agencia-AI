-- 205 -- Datos del cliente y del repartidor: alcance por sucursal, borrado completo y purga que respeta los bloqueos legales.
--
-- QUE HACE (mismas firmas; solo cambian los cuerpos):
--   1. cliente_borrar_memoria (049): borra tambien `notes`, `import_nombre` e `import_notas`, que seguian visibles despues de una cancelacion.
--   2. cliente_exportar_arco (075) y cliente_borrar_memoria: exigen acceso a todas las sucursales.
--   3. perfil_repartidor_acceso (044): licencia y contacto de emergencia solo de personal de las sucursales de quien consulta.
--   4. solicitud_resolver (079): cancelar o rechazar pide el mismo permiso que cancelar desde el pedido (operador_puede, 090).
--   5. system_purge_expired_privacy_data (046): no toca datos con un bloqueo activo (core.purge_hold, 0036). purga_bloqueada es la comprobacion, interna.
--   6. guard_whatsapp_phone_number_id (023): rechaza un numero cuya credencial de Meta esta registrada a nombre de otra organizacion.
--   7. Triggers de la 0121 en restaurantes.privacy_config, restaurantes.cliente_politica (una fila por organizacion) y en el perfil del repartidor.
--
-- Justificacion de seguridad:
--  * Todas siguen siendo SECURITY DEFINER con search_path fijo y con las comprobaciones de rol y organizacion que ya tenian; aqui solo se agregan. EXECUTE
--    para authenticated, nada para public ni anon. purga_bloqueada no se concede a nadie: la llama la purga, del mismo dueno.
--  * Los triggers usan las funciones de la 0121 (packages/db), que no afectan a la sesion de sistema ni a quien no es miembro.
--
-- Compatibilidad: codigo viejo y nuevo funcionan con y sin ella. Requiere la 0121 (los triggers) y la 0036 (bloqueos).
--
-- REVERSA: volver a crear las funciones con su cuerpo anterior (049, 075, 044, 079, 046 y 023); drop trigger de los cuatro; drop function
--   restaurantes.purga_bloqueada(uuid, text). Lo que ya se borro de clientes cancelados no se recupera (esa era la peticion).

create function restaurantes.purga_bloqueada(p_organization_id uuid, p_data_class text)
returns boolean
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  select exists (
    select 1 from core.purge_hold h
     where h.organization_id = p_organization_id and h.released_at is null and (h.data_class is null or h.data_class = p_data_class)
  );
$$;
revoke all on function restaurantes.purga_bloqueada(uuid, text) from public, anon, authenticated;

create or replace function restaurantes.cliente_borrar_memoria(p_organization_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_addr integer;
  v_pref integer;
begin
  if not restaurantes.cliente_es_admin(p_organization_id) then
    raise exception 'cliente_borrar_memoria: solo owner/admin de la organizacion (derechos ARCO)' using errcode = '42501';
  end if;
  -- Reune chats, llamadas y pedidos de TODAS las sucursales: lo entrega (y lo borra) quien las gobierna todas.
  if exists (select 1 from core.membership m where m.organization_id = p_organization_id and m.user_id = auth.uid() and m.property_ids is not null) then
    raise exception 'cliente_borrar_memoria: tu acceso esta limitado a algunas sucursales' using errcode = '42501';
  end if;
  if not exists (select 1 from restaurantes.customers c where c.id = p_customer_id and c.organization_id = p_organization_id) then
    raise exception 'cliente inexistente en la organizacion' using errcode = '42501';
  end if;
  delete from restaurantes.customer_addresses a where a.customer_id = p_customer_id;
  get diagnostics v_addr = row_count;
  delete from restaurantes.customer_preferences cp where cp.customer_id = p_customer_id;
  get diagnostics v_pref = row_count;
  update restaurantes.customers c
     set name = null, staff_notes = null, notes = null, import_nombre = null, import_notas = null, fecha_nacimiento_dia = null, fecha_nacimiento_mes = null, updated_at = now()
   where c.id = p_customer_id;
  return jsonb_build_object('domicilios_borrados', v_addr, 'gustos_borrados', v_pref);
end;
$$;

create or replace function restaurantes.cliente_exportar_arco(p_organization_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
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
  -- Clave del titular: sus ultimos 10 digitos (mismo criterio que 040 para cruzar canales). Con menos de 7 digitos no se cruza nada
  -- por telefono (evita exportar datos de otra persona por un numero demasiado corto).
  v_digitos := regexp_replace(coalesce(v_c.phone, ''), '\D', '', 'g');
  v_clave := case when length(v_digitos) >= 7 then right(v_digitos, 10) else null end;
  v_hashes := case when v_clave is null then array[]::text[] else array[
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
         and (o.customer_id = v_c.id or (v_clave is not null and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) = v_clave))
    ),
    'conversaciones_whatsapp', (
      select coalesce(jsonb_agg(jsonb_build_object('desde', w.created_at, 'actualizada', w.updated_at, 'estado', w.status, 'mensajes', w.messages) order by w.created_at), '[]'::jsonb)
        from restaurantes.whatsapp_conversations w
       where w.organization_id = p_organization_id and v_clave is not null and right(regexp_replace(w.phone, '\D', '', 'g'), 10) = v_clave
    ),
    'solicitudes_de_contacto', (
      select coalesce(jsonb_agg(jsonb_build_object('fecha', r.created_at, 'nombre', r.customer_name, 'telefono', r.customer_phone, 'motivo', r.reason, 'mensaje', r.message, 'canal', r.source, 'atendida', r.resolved) order by r.created_at), '[]'::jsonb)
        from restaurantes.callback_requests r
       where r.organization_id = p_organization_id and v_clave is not null and right(regexp_replace(r.customer_phone, '\D', '', 'g'), 10) = v_clave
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
       where q.organization_id = p_organization_id and v_clave is not null and right(regexp_replace(q.customer_phone, '\D', '', 'g'), 10) = v_clave
    ),
    'no_incluido', jsonb_build_array(
      'Colas de envio de WhatsApp y correo (mensajes pendientes o ya enviados): son una copia transitoria de lo ya incluido y se depuran por retencion.',
      'Bitacoras de seguridad y de limite de uso: guardan solo huellas irreversibles (hash) de un identificador, no datos legibles del titular.',
      'Llamadas de voz cuyo identificador se guardo con una huella distinta a la del telefono registrado (otro formato de numero o una llave de seudonimizacion): solicitelas por la via ARCO del canal de voz.'
    )
  );
end;
$$;

create or replace function restaurantes.perfil_repartidor_acceso(p_organization_id uuid, p_user_id uuid, p_nivel text)
returns boolean
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from core.membership m
    where m.user_id = auth.uid()
      and m.organization_id = p_organization_id
      and (
        (m.user_id = p_user_id and m.vertical_role = 'repartidor')
        or (
          m.vertical_role = any (case when p_nivel = 'privado' then array['owner', 'admin'] else array['owner', 'admin', 'staff'] end)
          -- Lo privado (licencia y contacto de emergencia) solo de personal que quien consulta gobierna por completo.
          and (p_nivel <> 'privado' or m.property_ids is null or exists (
            select 1 from core.membership p where p.organization_id = p_organization_id and p.user_id = p_user_id and p.property_ids <@ m.property_ids
          ))
        )
      )
  );
$$;

create or replace function restaurantes.solicitud_resolver(
  p_organization_id uuid,
  p_solicitud_id uuid,
  p_decision text,
  p_motivo text,
  p_valor integer default null,
  p_item_indices integer[] default null
) returns table (
  aplicado boolean, estado text, decision text, tipo text, order_id uuid, property_id uuid,
  estado_pedido text, codigo_descuento text, reposicion_order_id uuid, motivo_resolucion text
)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_s restaurantes.solicitud_aprobacion;
  v_o restaurantes.orders;
  v_to text;
  v_codigo text;
  v_tope integer;
  v_repo uuid;
  v_items jsonb;
  v_uid uuid := auth.uid();
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  select * into v_s from restaurantes.solicitud_aprobacion s where s.id = p_solicitud_id and s.organization_id = p_organization_id for update;
  if not found or v_uid is null or not restaurantes.handoff_actor_en_sucursal(p_organization_id, v_s.property_id, false) then
    raise exception 'solicitud_resolver: inexistente o sin acceso' using errcode = '42501';
  end if;
  if v_s.estado = 'resuelta' then
    return query select false, v_s.estado, v_s.decision, v_s.tipo, v_s.order_id, v_s.property_id,
      (select o.status from restaurantes.orders o where o.id = v_s.order_id), v_s.codigo_descuento, v_s.reposicion_order_id, v_s.motivo_resolucion;
    return;
  end if;
  if (v_s.tipo = 'pedido_grande' and p_decision not in ('aprobar', 'rechazar'))
     or (v_s.tipo = 'cancelacion' and p_decision not in ('cancelar', 'mantener'))
     or (v_s.tipo = 'compensacion' and p_decision not in ('sin_compensacion', 'reponer_producto', 'descuento_proximo'))
     or (v_s.tipo = 'pausa_sucursal' and p_decision not in ('pausar', 'descartar')) then
    raise exception 'solicitud_resolver: decision invalida para %', v_s.tipo using errcode = '22023';
  end if;
  if v_motivo is not null and char_length(v_motivo) > 200 then
    raise exception 'solicitud_resolver: motivo demasiado largo' using errcode = '22023';
  end if;
  -- QA R2 seguridad-03: reponer producto (pedido de $0 a cocina) y emitir un codigo de descuento son decisiones de dinero: solo owner/admin
  -- con alcance a la sucursal. "Sin compensacion" y las decisiones de pedido grande/cancelacion siguen abiertas al staff con alcance.
  if v_s.tipo = 'compensacion' and p_decision in ('reponer_producto', 'descuento_proximo')
     and not restaurantes.handoff_actor_en_sucursal(p_organization_id, v_s.property_id, true) then
    raise exception 'solicitud_resolver: reponer o descontar solo lo decide un owner/admin' using errcode = '42501';
  end if;

  -- Cancelar o rechazar anula la venta: el mismo permiso que cancelar desde el pedido (perfil operativo, 090).
  if p_decision in ('cancelar', 'rechazar') and not restaurantes.operador_puede(p_organization_id, v_s.property_id, 'cancelar') then
    raise exception 'solicitud_resolver: tu perfil no puede cancelar pedidos' using errcode = '42501';
  end if;

  if v_s.order_id is not null then
    select * into v_o from restaurantes.orders o where o.id = v_s.order_id and o.organization_id = p_organization_id for update;
  end if;

  if v_s.tipo = 'pedido_grande' then
    if v_o.status <> 'por_aprobar' then
      -- Ya no esta por aprobar (alguien lo cancelo o lo movio): se cierra la solicitud sin tocar el pedido.
      update restaurantes.solicitud_aprobacion s set estado = 'resuelta', decision = case when p_decision = 'aprobar' then 'aprobar' else 'rechazar' end,
        motivo_resolucion = 'pedido_ya_no_estaba_por_aprobar', resuelta_at = now(), resuelta_por = v_uid where s.id = v_s.id;
      return query select false, 'resuelta'::text, p_decision, v_s.tipo, v_s.order_id, v_s.property_id, v_o.status, null::text, null::uuid, 'pedido_ya_no_estaba_por_aprobar'::text;
      return;
    end if;
    if p_decision = 'aprobar' then
      v_to := case when v_o.programado_para is not null and v_o.programado_para > now() then 'programado' else 'pending' end;
      perform set_config('app.motivo', 'aprobado', true);
    else
      if v_motivo is null or v_motivo not in ('cliente_desistio', 'sin_producto', 'fuera_de_zona', 'duplicado', 'error_agente', 'otro') then
        raise exception 'solicitud_resolver: rechazar exige un motivo de la lista cerrada' using errcode = '22023';
      end if;
      v_to := 'cancelado';
      perform set_config('app.motivo', v_motivo, true);
    end if;
    update restaurantes.orders set status = v_to where orders.id = v_o.id and orders.status = 'por_aprobar';
    perform set_config('app.motivo', '', true);
    v_o.status := v_to;
  elsif v_s.tipo = 'cancelacion' and p_decision = 'cancelar' then
    if v_motivo is null or v_motivo not in ('cliente_desistio', 'sin_producto', 'fuera_de_zona', 'duplicado', 'error_agente', 'otro') then
      raise exception 'solicitud_resolver: cancelar exige un motivo de la lista cerrada' using errcode = '22023';
    end if;
    if v_o.status not in ('pending', 'programado', 'preparando', 'listo_para_recoger', 'no_recogido', 'problema', 'por_aprobar') then
      -- Ya salio o ya cerro: no se puede cancelar; la decision queda como mantener.
      update restaurantes.solicitud_aprobacion s set estado = 'resuelta', decision = 'mantener', motivo_resolucion = 'no_cancelable_' || v_o.status,
        resuelta_at = now(), resuelta_por = v_uid where s.id = v_s.id;
      -- CAMBIO de la 079 (cierre honesto de #470): la decision SI se aplico en esta llamada (la solicitud se cerro como "mantener" ahora mismo), asi que el
      -- llamador debe disparar el aviso al cliente "no se pudo cancelar" y la bitacora. Antes devolvia aplicado = false (indistinguible de un doble clic).
      return query select true, 'resuelta'::text, 'mantener'::text, v_s.tipo, v_s.order_id, v_s.property_id, v_o.status, null::text, null::uuid, ('no_cancelable_' || v_o.status)::text;
      return;
    end if;
    perform set_config('app.motivo', v_motivo, true);
    update restaurantes.orders set status = 'cancelado' where orders.id = v_o.id;
    perform set_config('app.motivo', '', true);
    v_o.status := 'cancelado';
  elsif v_s.tipo = 'compensacion' and p_decision = 'descuento_proximo' then
    -- QA R2 seguridad-03: un solo codigo de compensacion por pedido (sin esto, cada nueva queja del mismo pedido emitia otro).
    if exists (select 1 from restaurantes.solicitud_aprobacion x
                where x.organization_id = p_organization_id and x.order_id = v_s.order_id and x.id <> v_s.id and x.codigo_descuento is not null) then
      raise exception 'solicitud_resolver: este pedido ya recibio un codigo de compensacion' using errcode = '22023';
    end if;
    select c.compensacion_tope_pct into v_tope from restaurantes.autopiloto_config_leer(p_organization_id, v_s.property_id) c;
    if p_valor is null or p_valor < 1 or p_valor > coalesce(v_tope, 20) then
      raise exception 'solicitud_resolver: el descuento debe ser de 1 a % por ciento', coalesce(v_tope, 20) using errcode = '22023';
    end if;
    v_codigo := 'GRACIAS-' || upper(substr(md5(random()::text || clock_timestamp()::text || v_s.id::text), 1, 8));
    insert into restaurantes.promotions (organization_id, code, name, description, type, value, starts_at, ends_at, max_uses, is_active)
    values (p_organization_id, v_codigo, 'Compensacion de un solo uso', 'Compensacion por una queja; un solo uso.', 'percentage', p_valor,
            now(), now() + interval '30 days', 1, true);
  elsif v_s.tipo = 'compensacion' and p_decision = 'reponer_producto' then
    if v_o.id is null then
      raise exception 'solicitud_resolver: la compensacion no tiene pedido' using errcode = '22023';
    end if;
    -- QA R2 seguridad-03: una sola reposicion sin costo por pedido original.
    if exists (select 1 from restaurantes.solicitud_aprobacion x
                where x.organization_id = p_organization_id and x.order_id = v_s.order_id and x.id <> v_s.id and x.reposicion_order_id is not null) then
      raise exception 'solicitud_resolver: este pedido ya tuvo una reposicion sin costo' using errcode = '22023';
    end if;
    if p_item_indices is null or cardinality(p_item_indices) = 0 or cardinality(p_item_indices) > 20 then
      raise exception 'solicitud_resolver: elija al menos un renglon a reponer' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(jsonb_set(it.elem, '{price}', '0'::jsonb)), '[]'::jsonb) into v_items
      from jsonb_array_elements(v_o.items) with ordinality as it(elem, ord)
     where (it.ord - 1)::integer = any (p_item_indices);
    if jsonb_array_length(v_items) = 0 then
      raise exception 'solicitud_resolver: renglones a reponer invalidos' using errcode = '22023';
    end if;
    -- QA R2 seguridad-03: tope de unidades por reposicion sin costo (un renglon de cantidad enorme no se repone entero).
    if (select coalesce(sum(case when jsonb_typeof(e -> 'quantity') = 'number' then (e ->> 'quantity')::numeric else 1 end), 0)
          from jsonb_array_elements(v_items) as e) > 20 then
      raise exception 'solicitud_resolver: la reposicion sin costo admite hasta 20 unidades' using errcode = '22023';
    end if;
    insert into restaurantes.orders (organization_id, property_id, customer_id, customer_name, customer_phone, customer_address, branch, total,
                                     status, items, source, notes, payment_method, canal, idempotency_key)
    values (p_organization_id, v_o.property_id, v_o.customer_id, v_o.customer_name, v_o.customer_phone, v_o.customer_address, v_o.branch, 0,
            'pending', v_items, 'admin', 'Reposicion sin costo del pedido #' || v_o.order_number::text || '.', null, v_o.canal,
            encode(sha256(convert_to('reposicion:' || v_s.id::text, 'utf8')), 'hex'))
    on conflict (organization_id, idempotency_key) where idempotency_key is not null do nothing
    returning orders.id into v_repo;
    if v_repo is null then
      select o2.id into v_repo from restaurantes.orders o2
       where o2.organization_id = p_organization_id and o2.idempotency_key = encode(sha256(convert_to('reposicion:' || v_s.id::text, 'utf8')), 'hex');
    end if;
  end if;

  update restaurantes.solicitud_aprobacion s set
    estado = 'resuelta', decision = p_decision,
    -- Seguridad (defensa en profundidad de datos personales): el motivo solo se conserva si pertenece a la lista cerrada; un texto libre del staff
    -- (que podria incluir nombres o telefonos) en aprobar/mantener/sin_compensacion/etc. NO se guarda. Cancelar y rechazar ya lo exigen de la lista.
    motivo_resolucion = case when v_motivo in ('cliente_desistio', 'sin_producto', 'fuera_de_zona', 'duplicado', 'error_agente', 'otro') then v_motivo else null end,
    codigo_descuento = v_codigo,
    reposicion_order_id = v_repo, resuelta_at = now(), resuelta_por = v_uid
  where s.id = v_s.id;
  return query select true, 'resuelta'::text, p_decision, v_s.tipo, v_s.order_id, v_s.property_id, v_o.status, v_codigo, v_repo,
    case when v_motivo in ('cliente_desistio', 'sin_producto', 'fuera_de_zona', 'duplicado', 'error_agente', 'otro') then v_motivo else null end;
end;
$$;

create or replace function restaurantes.system_purge_expired_privacy_data(p_limit integer default 500)
returns table (
  out_conversations_cleared integer,
  out_voice_turns_deleted integer,
  out_voice_calls_anonymized integer,
  out_orders_voice_cleared integer,
  out_outbox_payloads_erased integer,
  out_staff_notifications_erased integer
)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 5000);
  v_conv integer := 0;
  v_turns integer := 0;
  v_calls integer := 0;
  v_orders integer := 0;
  v_outbox integer := 0;
  v_notifs integer := 0;
begin
  if auth.uid() is not null then
    raise exception 'system_purge_expired_privacy_data es solo para la sesion de sistema' using errcode = '42501';
  end if;

  -- (030) conversaciones de WhatsApp: se vacian los mensajes.
  with victims as (
    select w.id
      from restaurantes.whatsapp_conversations w
      left join restaurantes.privacy_config pc on pc.organization_id = w.organization_id
     where w.messages <> '[]'::jsonb
       and w.updated_at < now() - make_interval(days => coalesce(pc.conversation_retention_days, 180))
       and not restaurantes.purga_bloqueada(w.organization_id, 'restaurantes_whatsapp_conversaciones')
       and not exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = w.organization_id and regexp_replace(r.customer_phone, '\D', '', 'g') = regexp_replace(w.phone, '\D', '', 'g')
            and r.status in ('recibida', 'en_proceso', 'bloqueada')
       )
     order by w.updated_at
     limit v_limit
  ), cleared as (
    update restaurantes.whatsapp_conversations w
       set messages = '[]'::jsonb
      from victims v
     where w.id = v.id
    returning 1
  )
  select count(*) into v_conv from cleared;

  -- (030 + QA-04) llamadas de voz: turnos borrados y caller_hash anulado. `v_calls` cuenta las llamadas
  -- PROCESADAS del lote (con o sin caller_hash).
  with old_calls as (
    select c.id
      from restaurantes.voice_conversation c
      left join restaurantes.privacy_config pc on pc.organization_id = c.organization_id
     where (c.ended_at is not null or c.started_at < now() - interval '1 day')
       and c.started_at < now() - make_interval(days => coalesce(pc.voice_retention_days, 30))
       and (
         exists (select 1 from restaurantes.voice_turn t where t.conversation_id = c.id)
         or c.caller_hash is not null
       )
       and not restaurantes.purga_bloqueada(c.organization_id, 'restaurantes_voz_transcripciones')
       and not exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = c.organization_id
            and r.status in ('recibida', 'en_proceso', 'bloqueada')
            and c.caller_hash = encode(sha256(convert_to(regexp_replace(r.customer_phone, '\D', '', 'g'), 'UTF8')), 'hex')
       )
     order by c.started_at
     limit v_limit
  ), del_turns as (
    delete from restaurantes.voice_turn t using old_calls o where t.conversation_id = o.id returning 1
  ), anon as (
    update restaurantes.voice_conversation c set caller_hash = null
      from old_calls o where c.id = o.id and c.caller_hash is not null returning 1
  )
  select (select count(*) from del_turns), (select count(*) from old_calls) into v_turns, v_calls;

  -- (QA-05) transcripcion y URL de grabacion que la API publica y crear_pedido guardan en el pedido: misma
  -- retencion de voz de la organizacion.
  with viejos as (
    select o.id
      from restaurantes.orders o
      left join restaurantes.privacy_config pc on pc.organization_id = o.organization_id
     where (o.call_transcript is not null or o.call_recording_url is not null)
       and o.created_at < now() - make_interval(days => coalesce(pc.voice_retention_days, 30))
       and not restaurantes.purga_bloqueada(o.organization_id, 'restaurantes_voz_transcripciones')
       and not exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = o.organization_id and regexp_replace(r.customer_phone, '\D', '', 'g') = regexp_replace(o.customer_phone, '\D', '', 'g')
            and r.status in ('recibida', 'en_proceso', 'bloqueada')
       )
     order by o.created_at
     limit v_limit
  ), limpios as (
    update restaurantes.orders o
       set call_transcript = null, call_recording_url = null
      from viejos v
     where o.id = v.id
    returning 1
  )
  select count(*) into v_orders from limpios;

  -- (QA-05) cola de mensajes ya terminada (enviada, fallida o muerta): el payload lleva telefono y texto. Una fila
  -- pendiente o en proceso NO se toca (todavia se va a enviar). Misma retencion que las conversaciones.
  with viejos as (
    select m.id
      from restaurantes.messaging_outbox m
      left join restaurantes.privacy_config pc on pc.organization_id = m.organization_id
     where m.status not in ('pending', 'processing')
       and m.payload <> '{"erased": true}'::jsonb
       and m.created_at < now() - make_interval(days => coalesce(pc.conversation_retention_days, 180))
       and not restaurantes.purga_bloqueada(m.organization_id, 'restaurantes_whatsapp_conversaciones')
       and not exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = m.organization_id
            and r.status in ('recibida', 'en_proceso', 'bloqueada')
            and regexp_replace(r.customer_phone, '\D', '', 'g') = regexp_replace(coalesce(m.payload->>'to', ''), '\D', '', 'g')
       )
     order by m.created_at
     limit v_limit
  ), borrados as (
    update restaurantes.messaging_outbox m
       set payload = '{"erased": true}'::jsonb
      from viejos v
     where m.id = v.id
    returning 1
  )
  select count(*) into v_outbox from borrados;

  -- (QA-05) bandeja del staff: el texto lleva el nombre del cliente. Se reemplaza por un texto neutro.
  with viejos as (
    select n.id
      from restaurantes.staff_order_notification n
      left join restaurantes.privacy_config pc on pc.organization_id = n.organization_id
      left join restaurantes.orders o on o.id = n.order_id
     where n.message <> 'Aviso depurado por retencion de datos'
       and n.created_at < now() - make_interval(days => coalesce(pc.conversation_retention_days, 180))
       and not restaurantes.purga_bloqueada(n.organization_id, 'restaurantes_whatsapp_conversaciones')
       and not exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = n.organization_id and regexp_replace(r.customer_phone, '\D', '', 'g') = regexp_replace(o.customer_phone, '\D', '', 'g')
            and r.status in ('recibida', 'en_proceso', 'bloqueada')
       )
     order by n.created_at
     limit v_limit
  ), borrados as (
    update restaurantes.staff_order_notification n
       set message = 'Aviso depurado por retencion de datos'
      from viejos v
     where n.id = v.id
    returning 1
  )
  select count(*) into v_notifs from borrados;

  return query select v_conv, v_turns, v_calls, v_orders, v_outbox, v_notifs;
end;
$$;

create or replace function restaurantes.guard_whatsapp_phone_number_id()
returns trigger
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  -- La credencial de Meta que registro la plataforma dice de quien es el numero, aunque todavia no este conectado a ninguna sucursal.
  if exists (select 1 from core.whatsapp_meta_numero n where n.phone_number_id = new.phone_number_id and n.organization_id <> new.organization_id) then
    raise exception 'restaurantes_whatsapp_phone_number_id_en_uso: el numero ya esta conectado a otra organizacion' using errcode = '23505';
  end if;
  if tg_table_name = 'whatsapp_branch_channel' then
    if exists (
      select 1 from restaurantes.whatsapp_channel_config c
      where c.phone_number_id = new.phone_number_id and c.organization_id <> new.organization_id
    ) then
      raise exception 'restaurantes_whatsapp_phone_number_id_en_uso: el numero ya esta conectado a otra organizacion'
        using errcode = '23505';
    end if;
  else
    if exists (
      select 1 from restaurantes.whatsapp_branch_channel b
      where b.phone_number_id = new.phone_number_id and b.organization_id <> new.organization_id
    ) then
      raise exception 'restaurantes_whatsapp_phone_number_id_en_uso: el numero ya esta conectado a otra organizacion'
        using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function restaurantes.cliente_borrar_memoria(uuid, uuid) from public, anon;
grant execute on function restaurantes.cliente_borrar_memoria(uuid, uuid) to authenticated;
revoke all on function restaurantes.cliente_exportar_arco(uuid, uuid) from public, anon;
grant execute on function restaurantes.cliente_exportar_arco(uuid, uuid) to authenticated;
revoke all on function restaurantes.perfil_repartidor_acceso(uuid, uuid, text) from public, anon;
grant execute on function restaurantes.perfil_repartidor_acceso(uuid, uuid, text) to authenticated, service_role;
revoke all on function restaurantes.solicitud_resolver(uuid, uuid, text, text, integer, integer[]) from public, anon;
grant execute on function restaurantes.solicitud_resolver(uuid, uuid, text, text, integer, integer[]) to authenticated;
revoke all on function restaurantes.system_purge_expired_privacy_data(integer) from public, anon;
grant execute on function restaurantes.system_purge_expired_privacy_data(integer) to authenticated;
revoke all on function restaurantes.guard_whatsapp_phone_number_id() from public, anon, authenticated;

create trigger alcance_organizacion_trg before insert or update or delete on restaurantes.privacy_config
  for each row execute function core.exigir_alcance_organizacion();
create trigger alcance_organizacion_trg before insert or update or delete on restaurantes.cliente_politica
  for each row execute function core.exigir_alcance_organizacion();
create trigger alcance_sobre_persona_trg before insert or update or delete on restaurantes.repartidor_perfil
  for each row execute function core.exigir_alcance_sobre_persona();
create trigger alcance_sobre_persona_trg before insert or update or delete on restaurantes.repartidor_perfil_privado
  for each row execute function core.exigir_alcance_sobre_persona();
