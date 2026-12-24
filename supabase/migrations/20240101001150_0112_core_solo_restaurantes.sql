-- 0112_core_solo_restaurantes.sql — core solo admite restaurantes: nombres neutros, CHECK de vertical y funciones sin otros giros.
--
-- Contexto: decision de Javier del 24-dic-2026: Atiende es unicamente para restaurantes. La 0111 borro las cuentas, planes y taxonomias de
-- otros giros que se podian borrar; aqui se quita lo que quedaba en el esquema core.
--
-- Que hace (idempotente):
--   1. Las organizaciones ARCHIVADAS de otro giro (conservadas por sus bitacoras inmutables) pasan a nombre neutro: «Cuenta retirada N», slug
--      `retirada-N`, vertical `restaurantes`. Aborta (55000) si hay una organizacion de otro giro SIN archivar: esa la decide una persona.
--      Ninguna bitacora depende de esos campos: la unica con cadena de hash (core.impersonation_audit_log) firma organization_id, actor,
--      motivo, detalle y fecha, nunca slug, nombre ni vertical; no se modifica ninguna fila de bitacora.
--   2. Los CHECK de vertical de core quedan con los valores que usa el producto. Donde haya filas historicas con otro valor (bitacoras o
--      consumo ya registrado) la restriccion queda NOT VALID: rige para lo nuevo, no reescribe ni borra lo anterior, y lo avisa con NOTICE.
--   3. Las funciones de core que enumeraban otros giros se redefinen: copia exacta de su ultima definicion sin esas ramas.
--   4. core.cfo_org_rows y core.cfo_uso_rows excluian estas cuentas solo por el slug `demo-%`; como el slug cambia, ahora excluyen ademas toda
--      organizacion archivada (mismo criterio que la 0110). Sin esto las cuentas retiradas aparecerian en el tablero CFO.
--   5. Borra core.ensure_demo_access_for_superadmin: ninguna ruta la llama.
--   6. Catalogos: borra de core.agent_definition los agentes de otros giros (ninguna tabla la referencia; core.agent_run guarda el id como texto y
--      conserva su historia). De core.retention_class borra las clases de otros giros que nadie referencia, con sus politicas de organizacion
--      (configuracion, no bitacora). Las que cita una bitacora inmutable (core.purge_run_log) o un bloqueo (core.purge_hold) se conservan como
--      clase interna: vertical `plataforma` y executor `vertical`, asi org_list_retention_policies no las lista, org_set_retention_policy las
--      rechaza, system_list_purge_targets no las programa y system_run_retention_purge responde `sin_ejecutor` sin borrar nada.
--
-- Justificacion de seguridad: solo RESTRINGE. No crea permisos ni policies, no desactiva ningun trigger; cada funcion conserva firma, tipo de
-- retorno, volatilidad, security definer, search_path, validacion de identidad, revokes y grants. Las archivadas siguen suspendidas.
-- Requiere la 0109 y la 0111. Compatibilidad: el codigo anterior y el nuevo funcionan con o sin ella (ninguno escribe otro valor).
-- Como revertir: re-aplicar los cuerpos citados en cada funcion y ampliar los CHECK; los nombres originales estan en el respaldo previo a la 0111.
-- Verificacion: scripts/verify-organizaciones-archivadas/ (Postgres real, en el gate de CI).

do $renombrar$
declare
  v_org record;
  v_n integer := 1;
begin
  if exists (select 1 from core.organization o where o.vertical <> 'restaurantes' and o.archived_at is null) then
    raise exception '0112: hay una organizacion de otro giro sin archivar' using errcode = '55000';
  end if;
  for v_org in
    select o.id from core.organization o
     where o.vertical <> 'restaurantes' and o.archived_at is not null
     order by o.created_at, o.id
  loop
    while exists (select 1 from core.organization x where x.slug = 'retirada-' || v_n) loop
      v_n := v_n + 1;
    end loop;
    update core.organization o
       set name = 'Cuenta retirada ' || v_n, slug = 'retirada-' || v_n, vertical = 'restaurantes'
     where o.id = v_org.id and o.archived_at is not null;
  end loop;
  -- core.property.vertical es una copia de la de su organizacion (core.set_property_vertical, que solo se dispara al cambiar de organizacion).
  update core.property p set vertical = o.vertical
    from core.organization o
   where o.id = p.organization_id and p.vertical <> o.vertical;
end;
$renombrar$;

do $restringir$
declare
  v_t record;
  v_fuera boolean;
begin
  for v_t in
    select * from (values
      ('organization',             array['restaurantes']),
      ('property',                 array['restaurantes']),
      ('prospecto',                array['restaurantes']),
      ('usage_cost_event',         array['restaurantes']),
      ('plan',                     array['restaurantes']),
      ('billing_snapshot_monthly', array['restaurantes']),
      ('cerebro_taxonomia',        array['restaurantes']),
      ('onboarding_evento',        array['restaurantes']),
      ('llm_usage_daily',          array['restaurantes', 'superadmin', 'plataforma', 'reportes']),
      ('data_chat_conversation',   array['restaurantes', 'plataforma']),
      ('data_chat_query_log',      array['restaurantes', 'plataforma']),
      ('data_chat_feedback',       array['restaurantes', 'plataforma']),
      ('copiloto_pin',             array['restaurantes', 'plataforma'])
    ) as t(tabla, valores)
  loop
    execute format('alter table core.%I drop constraint if exists %I', v_t.tabla, v_t.tabla || '_vertical_check');
    execute format('alter table core.%I add constraint %I check (vertical = any (%L::text[])) not valid', v_t.tabla, v_t.tabla || '_vertical_check', v_t.valores);
    execute format('select exists (select 1 from core.%I where vertical <> all ($1))', v_t.tabla) into v_fuera using v_t.valores;
    if v_fuera then
      raise notice '0112: core.% conserva filas historicas de otro giro; su CHECK queda NOT VALID', v_t.tabla;
    else
      execute format('alter table core.%I validate constraint %I', v_t.tabla, v_t.tabla || '_vertical_check');
    end if;
  end loop;
end;
$restringir$;

drop function if exists core.ensure_demo_access_for_superadmin(uuid, text);

delete from core.agent_definition where vertical not in ('restaurantes', 'plataforma');

do $catalogo_retencion$
declare
  v_clase text;
begin
  for v_clase in select c.data_class from core.retention_class c where c.vertical not in ('restaurantes', 'plataforma') order by c.data_class loop
    delete from core.retention_policy p where p.data_class = v_clase;
    begin
      delete from core.retention_class c where c.data_class = v_clase;
    exception when foreign_key_violation then
      update core.retention_class c
         set vertical = 'plataforma', executor = 'vertical', description = 'Clase historica sin uso: se conserva solo porque la cita una bitacora inmutable.'
       where c.data_class = v_clase;
      raise notice '0112: la clase de retencion % queda como interna porque la cita una bitacora', v_clase;
    end;
  end loop;
end;
$catalogo_retencion$;

-- Paneles fijados del copiloto. (cuerpo de la 0045)
create or replace function core.copiloto_pin_create(
  p_organization_id uuid,
  p_conversation_id uuid,
  p_message_seq integer,
  p_block_index integer,
  p_tool text,
  p_args jsonb,
  p_title text
)
returns uuid
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_vertical text;
  v_title text := left(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')), 80);
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_id uuid;
  v_count integer;
begin
  if v_actor is null then
    raise exception 'core.copiloto_pin_create: requiere un actor autenticado (auth.uid() es NULL) -- nunca corre desde la sesion de sistema.'
      using errcode = '28000';
  end if;
  if p_organization_id is null or not exists (select 1 from core.membership m where m.organization_id = p_organization_id and m.user_id = v_actor) then
    raise exception 'core.copiloto_pin_create: el actor no pertenece a la organizacion.' using errcode = '42501';
  end if;
  select o.vertical into v_vertical from core.organization o where o.id = p_organization_id;
  if v_vertical is null or v_vertical <> 'restaurantes' then
    raise exception 'core.copiloto_pin_create: vertical no soportada.' using errcode = '22023';
  end if;
  if p_tool is null or p_tool !~ '^[a-z0-9_]{1,80}$' or jsonb_typeof(v_args) <> 'object' or pg_column_size(v_args) > 2000 or v_title = '' then
    raise exception 'core.copiloto_pin_create: argumentos invalidos.' using errcode = '22023';
  end if;
  if p_conversation_id is not null and not exists (
    select 1 from core.data_chat_conversation c
    where c.id = p_conversation_id and c.user_id = v_actor and c.scope = 'vertical' and c.organization_id = p_organization_id
  ) then
    raise exception 'core.copiloto_pin_create: la conversacion no existe.' using errcode = 'P0002';
  end if;

  -- Serializa las altas del mismo autor para que el tope no se rebase por carreras.
  perform pg_advisory_xact_lock(hashtextextended('copiloto_pin:' || v_actor::text || ':' || p_organization_id::text, 0));

  select p.id into v_id from core.copiloto_pin p
  where p.author_id = v_actor and p.organization_id = p_organization_id and p.tool = p_tool and p.args = v_args;
  if v_id is not null then
    return v_id;
  end if;

  select count(*) into v_count from core.copiloto_pin p where p.author_id = v_actor and p.organization_id = p_organization_id;
  if v_count >= 50 then
    raise exception 'core.copiloto_pin_create: limite_fijados (50).' using errcode = '54000';
  end if;

  insert into core.copiloto_pin (organization_id, vertical, author_id, conversation_id, message_seq, block_index, tool, args, title)
  values (p_organization_id, v_vertical, v_actor, p_conversation_id, p_message_seq, p_block_index, p_tool, v_args, v_title)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function core.copiloto_pin_create(uuid, uuid, integer, integer, text, jsonb, text) from public;
grant execute on function core.copiloto_pin_create(uuid, uuid, integer, integer, text, jsonb, text) to authenticated;

-- Conteo de accesos de emergencia para el parte diario. (cuerpo de la 0103; solo cambia un comentario)
create or replace function core.count_break_glass_abiertos_for_system(p_desde timestamptz, p_hasta timestamptz)
returns bigint
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
declare
  v_count bigint;
begin
  if auth.uid() is not null then
    raise exception 'count_break_glass_abiertos_for_system es solo para la sesión de sistema' using errcode = '42501';
  end if;
  -- Ningun producto vigente tiene sesiones de acceso de emergencia: el conteo es 0 (cierto), no null ("no se sabe").
  v_count := 0;
  return v_count;
end;
$$;

revoke all on function core.count_break_glass_abiertos_for_system(timestamptz, timestamptz) from public;
grant execute on function core.count_break_glass_abiertos_for_system(timestamptz, timestamptz) to authenticated;

-- Pasos de puesta en marcha. Interna: sin GRANT. (cuerpo de la 0074)
create or replace function core.org_onboarding_pasos(p_org uuid)
returns table (orden integer, paso text, titulo text, estado text, razon text)
language plpgsql stable set search_path = core, pg_temp as $$
declare
  v_vertical text;
  v_c record;
  v_n bigint;
begin
  select o.vertical into v_vertical from core.organization o where o.id = p_org;
  if v_vertical is null then
    return;
  end if;

  -- 1) WhatsApp configurado (solo verticales con WhatsApp propio)
  select * into v_c from core.org_conteo_vertical(p_org, v_vertical, 'whatsapp', null, null);
  if v_c.o_razon is distinct from 'no_aplica' then
    return query select 1, 'whatsapp'::text, 'WhatsApp configurado'::text,
      case when v_c.o_cantidad is null then 'no_se_pudo_medir' when v_c.o_cantidad > 0 then 'hecho' else 'pendiente' end,
      v_c.o_razon;
  end if;

  -- 2) Menu cargado
  select * into v_c from core.org_conteo_vertical(p_org, v_vertical, 'catalogo', null, null);
  if v_c.o_razon is distinct from 'no_aplica' then
    return query select 2, 'catalogo'::text,
      'Menú cargado'::text,
      case when v_c.o_cantidad is null then 'no_se_pudo_medir' when v_c.o_cantidad > 0 then 'hecho' else 'pendiente' end,
      v_c.o_razon;
  end if;

  -- 3) Staff invitado (mas de una membresia)
  select count(*) into v_n from core.membership m where m.organization_id = p_org;
  return query select 3, 'staff_invitado'::text, 'Staff invitado'::text, case when v_n > 1 then 'hecho' else 'pendiente' end, null::text;

  -- 4) Primera operacion real
  select * into v_c from core.org_conteo_vertical(p_org, v_vertical, 'operaciones', null, null);
  return query select 4, 'primera_operacion'::text, 'Primera operación real'::text,
    case when v_c.o_cantidad is null then 'no_se_pudo_medir' when v_c.o_cantidad > 0 then 'hecho' else 'pendiente' end,
    v_c.o_razon;

  -- 5) Plan asignado
  begin
    select count(*) into v_n from core.organization_plan op where op.organization_id = p_org;
    return query select 5, 'plan_asignado'::text, 'Plan asignado'::text, case when v_n > 0 then 'hecho' else 'pendiente' end, null::text;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 5, 'plan_asignado'::text, 'Plan asignado'::text, 'no_se_pudo_medir'::text, 'fuente_no_migrada'::text;
  end;

  -- 6) Contrato registrado
  begin
    select count(*) into v_n from core.customer_contract_version v where v.organization_id = p_org;
    return query select 6, 'contrato_registrado'::text, 'Contrato registrado'::text, case when v_n > 0 then 'hecho' else 'pendiente' end, null::text;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 6, 'contrato_registrado'::text, 'Contrato registrado'::text, 'no_se_pudo_medir'::text, 'fuente_no_migrada'::text;
  end;
end;
$$;

revoke all on function core.org_onboarding_pasos(uuid) from public;

-- Tope de sucursales por organizacion. Interna: sin GRANT. Conserva el parametro porque core.crear_propiedad_interna la llama con el. (cuerpo de la 0071)
create or replace function core.propiedad_tope_por_organizacion(p_vertical text)
returns integer
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select 50;
$$;

revoke all on function core.propiedad_tope_por_organizacion(text) from public;
comment on function core.propiedad_tope_por_organizacion(text) is
  'Tope temporal de sucursales por organizacion hasta ligarlo al plan (50). Espejo TS: TOPE_PROPIEDADES_POR_ORGANIZACION.';

-- Solicitud de accion sobre una organizacion. (cuerpo de la 0038)
create or replace function core.request_org_admin_action(p_caller_id uuid, p_tipo text, p_organization_id uuid, p_payload jsonb, p_motivo text)
returns core.org_admin_action language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_status text;
  v_row core.org_admin_action;
  v_contrato_id uuid;
  v_contrato_version integer;
  v_tiene_contrato boolean := false;
  v_doble boolean := false;
  v_vence interval := interval '10 minutes';
begin
  perform core.superadmin_require_caller(p_caller_id, 'request_org_admin_action');
  if char_length(v_motivo) < 20 then
    raise exception 'request_org_admin_action: motivo obligatorio (minimo 20 caracteres)' using errcode = '22023';
  end if;
  if p_tipo not in ('alta', 'suspender', 'reactivar', 'cambiar_plan') then
    raise exception 'request_org_admin_action: tipo invalido' using errcode = '22023';
  end if;

  if p_tipo = 'alta' then
    if p_organization_id is not null then
      raise exception 'request_org_admin_action: alta no recibe organization_id' using errcode = '22023';
    end if;
    if coalesce(v_payload->>'vertical', '') <> 'restaurantes'
       or char_length(btrim(coalesce(v_payload->>'name', ''))) not between 2 and 120
       or coalesce(v_payload->>'slug', '') !~ '^[a-z0-9]([a-z0-9-]{0,98}[a-z0-9])?$' then
      raise exception 'request_org_admin_action: alta requiere payload {vertical, name (2-120), slug valido}' using errcode = '22023';
    end if;
    if exists (select 1 from core.organization o where o.slug = v_payload->>'slug') then
      raise exception 'request_org_admin_action: el slug ya existe' using errcode = '23505';
    end if;
    v_payload := jsonb_build_object('vertical', v_payload->>'vertical', 'name', btrim(v_payload->>'name'), 'slug', v_payload->>'slug');
  else
    select o.status into v_status from core.organization o where o.id = p_organization_id;
    if not found then
      raise exception 'request_org_admin_action: la organizacion no existe' using errcode = 'P0002';
    end if;
    select c.contract_id, c.version into v_contrato_id, v_contrato_version from core.org_contrato_vigente(p_organization_id) c;
    v_tiene_contrato := found;
    if p_tipo = 'suspender' then
      if v_status = 'suspended' then
        raise exception 'request_org_admin_action: la organizacion ya esta suspendida' using errcode = '55006';
      end if;
      v_payload := '{}'::jsonb;
      -- Doble control: suspender con contrato vigente corta un servicio comprometido por contrato.
      if v_tiene_contrato then
        v_doble := true;
        v_vence := interval '60 minutes';
      end if;
    elsif p_tipo = 'reactivar' then
      if v_status <> 'suspended' then
        raise exception 'request_org_admin_action: la organizacion no esta suspendida' using errcode = '55006';
      end if;
      v_payload := '{}'::jsonb;
    else
      if coalesce(v_payload->>'plan', '') not in ('trial', 'active') then
        raise exception 'request_org_admin_action: cambiar_plan requiere payload {plan: trial|active}' using errcode = '22023';
      end if;
      if v_status = 'suspended' then
        raise exception 'request_org_admin_action: reactiva la organizacion antes de cambiar su plan' using errcode = '55006';
      end if;
      if v_status = v_payload->>'plan' then
        raise exception 'request_org_admin_action: la organizacion ya tiene ese plan' using errcode = '55006';
      end if;
      if v_payload->>'plan' = 'trial' and v_tiene_contrato then
        raise exception 'request_org_admin_action: una organizacion con contrato vigente no puede pasar a cuenta de prueba (enmienda o vence el contrato primero)' using errcode = '55006';
      end if;
      v_payload := jsonb_build_object('plan', v_payload->>'plan');
    end if;
  end if;

  -- Una solicitud pendiente que ya vencio no debe bloquear a la organizacion (el indice unico solo admite una
  -- pendiente): se marca vencida aqui, con su evento, en lugar de depender de que su autor la confirme o cancele.
  if p_organization_id is not null then
    for v_row in
      update core.org_admin_action a set estado = 'expired'
       where a.organization_id = p_organization_id and a.estado = 'pending' and a.vence_en <= now()
      returning a.*
    loop
      insert into core.superadmin_security_event (area, event, actor_user_id, organization_id, detail)
      values ('org', 'org_action_expired', p_caller_id, p_organization_id, jsonb_build_object('action_id', v_row.id, 'al_solicitar', true));
    end loop;
  end if;

  begin
    insert into core.org_admin_action (tipo, organization_id, payload, motivo, creado_por, vence_en, requiere_doble_control, contrato_id, contrato_version)
    values (p_tipo, p_organization_id, v_payload, v_motivo, p_caller_id, now() + v_vence, v_doble,
            case when v_tiene_contrato and p_tipo in ('suspender', 'cambiar_plan') then v_contrato_id end,
            case when v_tiene_contrato and p_tipo in ('suspender', 'cambiar_plan') then v_contrato_version end)
    returning * into v_row;
  exception when unique_violation then
    raise exception 'request_org_admin_action: ya hay una accion pendiente para esta organizacion' using errcode = '55006';
  end;
  insert into core.superadmin_security_event (area, event, actor_user_id, organization_id, detail)
  values ('org', 'org_action_requested', p_caller_id, p_organization_id,
          jsonb_build_object('action_id', v_row.id, 'tipo', p_tipo, 'motivo', v_motivo, 'doble_control', v_doble,
                             'contrato_id', v_row.contrato_id, 'contrato_version', v_row.contrato_version));
  return v_row;
end;
$$;

revoke all on function core.request_org_admin_action(uuid, text, uuid, jsonb, text) from public;
grant execute on function core.request_org_admin_action(uuid, text, uuid, jsonb, text) to authenticated;

-- Taxonomia del cerebro de ventas. (cuerpo de la 0051)
create or replace function core.save_cerebro_taxonomia_for_superadmin(
  p_caller_id uuid,
  p_vertical text,
  p_contenido jsonb,
  p_plan_id text,
  p_nota text,
  p_validada boolean default false
)
returns core.cerebro_taxonomia
language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_actual core.cerebro_taxonomia;
  v_c jsonb := coalesce(p_contenido, '{}'::jsonb);
  v_mensajes jsonb;
  v_plan_vertical text;
  v_row core.cerebro_taxonomia;
begin
  perform core.superadmin_require_caller(p_caller_id, 'save_cerebro_taxonomia_for_superadmin');
  if p_vertical is null or p_vertical <> 'restaurantes' then
    raise exception 'save_cerebro_taxonomia_for_superadmin: vertical invalida' using errcode = '22023';
  end if;
  if jsonb_typeof(v_c) <> 'object' then
    raise exception 'save_cerebro_taxonomia_for_superadmin: p_contenido debe ser un objeto' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('core.cerebro_taxonomia:' || p_vertical));
  select * into v_actual from core.cerebro_taxonomia where vertical = p_vertical order by version desc limit 1;

  v_mensajes := case when v_c ? 'mensajes_base' then v_c -> 'mensajes_base' else v_actual.mensajes_base end;
  if v_mensajes is null then
    raise exception 'save_cerebro_taxonomia_for_superadmin: mensajes_base requerido' using errcode = '22023';
  end if;
  if v_mensajes::text ~* '([0-9][0-9.,]*\s*%|\$\s*[0-9]|[0-9]\s*(mxn|pesos))' then
    raise exception 'mensajes_promesa_cifras: un mensaje base no puede prometer cifras (porcentajes ni montos)' using errcode = '23514';
  end if;

  if p_plan_id is not null then
    select pl.vertical into v_plan_vertical from core.plan pl where pl.id = p_plan_id;
    if v_plan_vertical is null then
      raise exception 'save_cerebro_taxonomia_for_superadmin: el plan % no existe', p_plan_id using errcode = '22023';
    end if;
    if v_plan_vertical <> p_vertical then
      raise exception 'save_cerebro_taxonomia_for_superadmin: el plan % es de la vertical %, no de %', p_plan_id, v_plan_vertical, p_vertical using errcode = '22023';
    end if;
  end if;

  insert into core.cerebro_taxonomia (
    vertical, version, subtipos, rangos_tamano, senales, icp, objeciones, mensajes_base, contexto,
    plan_id, estado_validacion, nota_cambio, creado_por
  ) values (
    p_vertical, coalesce(v_actual.version, 0) + 1,
    coalesce(case when v_c ? 'subtipos' then v_c -> 'subtipos' end, v_actual.subtipos, '[]'::jsonb),
    coalesce(case when v_c ? 'rangos_tamano' then v_c -> 'rangos_tamano' end, v_actual.rangos_tamano, '{}'::jsonb),
    coalesce(case when v_c ? 'senales' then v_c -> 'senales' end, v_actual.senales, '[]'::jsonb),
    coalesce(case when v_c ? 'icp' then v_c -> 'icp' end, v_actual.icp, '{}'::jsonb),
    coalesce(case when v_c ? 'objeciones' then v_c -> 'objeciones' end, v_actual.objeciones, '[]'::jsonb),
    v_mensajes,
    coalesce(case when v_c ? 'contexto' then v_c -> 'contexto' end, v_actual.contexto, '{}'::jsonb),
    p_plan_id,
    case when coalesce(p_validada, false) then 'validada' else 'propuesta_validar_con_javier' end,
    nullif(btrim(coalesce(p_nota, '')), ''),
    p_caller_id
  ) returning * into v_row;
  return v_row;
end;
$$;

revoke all on function core.save_cerebro_taxonomia_for_superadmin(uuid, text, jsonb, text, text, boolean) from public;
grant execute on function core.save_cerebro_taxonomia_for_superadmin(uuid, text, jsonb, text, text, boolean) to authenticated;

-- Invitacion de equipo desde superadmin. (cuerpo de la 0070)
create or replace function core.superadmin_invite_staff(
  p_caller_id uuid,
  p_organization_id uuid,
  p_email text,
  p_vertical_role text,
  p_property_ids uuid[],
  p_token_hash text,
  p_motivo text,
  p_confirmar_segundo_owner boolean default false
)
returns table (id uuid, email text, vertical_role text, platform_role text, property_ids uuid[], status text, expires_at timestamptz, created_at timestamptz)
language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_vertical text;
  v_platform_role text;
  v_props uuid[];
  v_row core.staff_invite;
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_invite_staff');
  if char_length(v_motivo) < 20 then
    raise exception 'superadmin_invite_staff: motivo obligatorio (minimo 20 caracteres)' using errcode = '22023';
  end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then
    raise exception 'superadmin_invite_staff: correo invalido' using errcode = '22023';
  end if;
  if p_token_hash is null or char_length(p_token_hash) < 32 then
    raise exception 'superadmin_invite_staff: token_hash requerido' using errcode = '22023';
  end if;

  select o.vertical into v_vertical from core.organization o where o.id = p_organization_id;
  if v_vertical is null then
    raise exception 'superadmin_invite_staff: organizacion no encontrada' using errcode = 'P0002';
  end if;

  -- Lista blanca: rol del restaurante -> platform_role fijo (espejo de PLATFORM_ROLE_BY_VERTICAL_ROLE de domain-restaurantes).
  v_platform_role := case v_vertical
    when 'restaurantes' then case p_vertical_role
      when 'owner' then 'owner' when 'admin' then 'admin' when 'staff' then 'member' when 'repartidor' then 'member' else null end
    else null
  end;
  if v_platform_role is null then
    raise exception 'superadmin_invite_staff: rol fuera de la lista blanca de la vertical %', v_vertical using errcode = '22023';
  end if;

  -- Sucursales: null = todas; si se indican, deben existir y ser de ESTA organizacion.
  if p_property_ids is not null then
    select array_agg(distinct x) into v_props from unnest(p_property_ids) x;
    if v_props is null or cardinality(v_props) = 0 then
      raise exception 'superadmin_invite_staff: property_ids vacio (usa null para todas las sucursales)' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(v_props) x where x is null or not exists (select 1 from core.property p where p.id = x and p.organization_id = p_organization_id)) then
      raise exception 'superadmin_invite_staff: alguna sucursal no pertenece a la organizacion' using errcode = '22023';
    end if;
  end if;

  if exists (
    select 1 from core.staff_user u join core.membership m on m.user_id = u.id
    where lower(u.email) = v_email and m.organization_id = p_organization_id
  ) then
    raise exception 'superadmin_invite_staff: ese correo ya es miembro de la organizacion' using errcode = '23505';
  end if;
  if exists (
    select 1 from core.staff_invite i
    where i.organization_id = p_organization_id and lower(i.email) = v_email and i.status = 'pending' and i.expires_at > now()
  ) then
    raise exception 'superadmin_invite_staff: ya hay una invitacion pendiente para ese correo (reenviala o revocala)' using errcode = '23505';
  end if;

  -- Segundo owner (platform_role owner, sea cual sea el nombre del rol en la vertical): solo con confirmacion explicita.
  if v_platform_role = 'owner' and not coalesce(p_confirmar_segundo_owner, false) and (
    exists (select 1 from core.membership m where m.organization_id = p_organization_id and m.platform_role = 'owner')
    or exists (select 1 from core.staff_invite i where i.organization_id = p_organization_id and i.platform_role = 'owner' and i.status = 'pending' and i.expires_at > now())
  ) then
    raise exception 'superadmin_invite_staff: la organizacion ya tiene un owner (confirma explicitamente un segundo owner)' using errcode = '55000';
  end if;

  insert into core.staff_invite (email, organization_id, platform_role, vertical_role, property_ids, token_hash, invited_by, expires_at)
  values (v_email, p_organization_id, v_platform_role, p_vertical_role, v_props, p_token_hash, p_caller_id, now() + interval '7 days')
  returning * into v_row;

  insert into core.superadmin_security_event (area, event, actor_user_id, organization_id, detail)
  values ('org', 'org_invite_created', p_caller_id, p_organization_id,
    jsonb_build_object('invite_id', v_row.id, 'email', core.mask_email(v_email), 'vertical_role', p_vertical_role, 'property_ids', v_props, 'motivo', v_motivo));

  return query select v_row.id, v_row.email, v_row.vertical_role, v_row.platform_role, v_row.property_ids, v_row.status, v_row.expires_at, v_row.created_at;
end;
$$;

revoke all on function core.superadmin_invite_staff(uuid, uuid, text, text, uuid[], text, text, boolean) from public;
grant execute on function core.superadmin_invite_staff(uuid, uuid, text, text, uuid[], text, text, boolean) to authenticated;

-- Alta y edicion de planes. (cuerpo de la 0028)
create or replace function core.superadmin_upsert_plan(
  p_caller_id uuid, p_id text, p_nombre text, p_vertical text,
  p_precio_base_mxn_centavos bigint, p_precio_asiento_mxn_centavos bigint, p_asientos_incluidos integer, p_activo boolean
) returns void language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_vertical_actual text;
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_upsert_plan');
  if p_id is null or p_id !~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$' then
    raise exception 'superadmin_upsert_plan: id invalido (minusculas, digitos y guiones, 3-60)' using errcode = '22023';
  end if;
  if p_nombre is null or char_length(btrim(p_nombre)) < 2 or char_length(p_nombre) > 80 then
    raise exception 'superadmin_upsert_plan: nombre invalido (2-80 caracteres)' using errcode = '22023';
  end if;
  if p_vertical is null or p_vertical <> 'restaurantes' then
    raise exception 'superadmin_upsert_plan: vertical invalida' using errcode = '22023';
  end if;
  if (p_precio_base_mxn_centavos is not null and p_precio_base_mxn_centavos < 0)
     or (p_precio_asiento_mxn_centavos is not null and p_precio_asiento_mxn_centavos < 0)
     or coalesce(p_asientos_incluidos, 0) < 0 then
    raise exception 'superadmin_upsert_plan: precios y asientos incluidos no pueden ser negativos' using errcode = '22023';
  end if;

  select pl.vertical into v_vertical_actual from core.plan pl where pl.id = p_id for update;
  if v_vertical_actual is not null and v_vertical_actual <> p_vertical
     and exists (select 1 from core.organization_plan op where op.plan_id = p_id) then
    raise exception 'superadmin_upsert_plan: no se puede cambiar la vertical de un plan con organizaciones asignadas' using errcode = '55006';
  end if;

  insert into core.plan (id, nombre, vertical, precio_base_mxn_centavos, precio_asiento_mxn_centavos, asientos_incluidos, activo, updated_by)
  values (p_id, btrim(p_nombre), p_vertical, p_precio_base_mxn_centavos, p_precio_asiento_mxn_centavos, coalesce(p_asientos_incluidos, 0), coalesce(p_activo, true), p_caller_id)
  on conflict (id) do update set
    nombre = excluded.nombre, vertical = excluded.vertical,
    precio_base_mxn_centavos = excluded.precio_base_mxn_centavos,
    precio_asiento_mxn_centavos = excluded.precio_asiento_mxn_centavos,
    asientos_incluidos = excluded.asientos_incluidos, activo = excluded.activo,
    updated_at = now(), updated_by = excluded.updated_by;

  perform core.plan_audit_write('plan_upserted', p_caller_id, null, p_id, jsonb_build_object(
    'nombre', btrim(p_nombre), 'vertical', p_vertical, 'precio_base_mxn_centavos', p_precio_base_mxn_centavos,
    'precio_asiento_mxn_centavos', p_precio_asiento_mxn_centavos, 'asientos_incluidos', coalesce(p_asientos_incluidos, 0), 'activo', coalesce(p_activo, true)));
end;
$$;

revoke all on function core.superadmin_upsert_plan(uuid, text, text, text, bigint, bigint, integer, boolean) from public;
grant execute on function core.superadmin_upsert_plan(uuid, text, text, text, bigint, bigint, integer, boolean) to authenticated;

-- Filas del tablero CFO por organizacion. Interna: sin GRANT. Agrega el filtro de archivadas.
create or replace function core.cfo_org_rows(p_month date)
returns table (
  organization_id uuid, organization_name text, organization_slug text, vertical text, org_status text,
  plan_id text, plan_nombre text, precio_base_mxn_centavos bigint, precio_asiento_mxn_centavos bigint, asientos_incluidos integer,
  billing_status text, billing_seats integer, billing_period_end timestamptz, sucursales_activas integer,
  llm_micro_usd bigint, voz_micro_usd bigint, whatsapp_micro_usd bigint, telefonia_micro_usd bigint, otros_micro_usd bigint,
  eventos_total bigint, eventos_estimados bigint, minutos_voz numeric, mensajes numeric,
  llm_cap_micro_usd bigint, llm_alert_pct numeric, limites jsonb,
  mxn_por_usd numeric, fx_fecha date, fx_fuente text
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
declare
  v_from date;
  v_to date;
  v_tope date;
  v_fx_rate numeric;
  v_fx_fecha date;
  v_fx_fuente text;
  v_demo_ids uuid[] := '{}';
begin
  v_from := date_trunc('month', coalesce(p_month, current_date))::date;
  v_to := (v_from + interval '1 month')::date;
  -- Mismo criterio que elegirTipoCambio (apps/api/src/routes/superadmin-costos.ts): el mas
  -- reciente con fecha <= fin de mes (o <= hoy si es el mes en curso). Sin tipo de cambio, NULL.
  v_tope := case when v_from = date_trunc('month', current_date)::date then current_date else (v_to - 1) end;
  select f.mxn_por_usd, f.fecha, f.fuente into v_fx_rate, v_fx_fecha, v_fx_fuente
    from core.fx_rate f where f.fecha <= v_tope order by f.fecha desc limit 1;
  begin
    select coalesce(array_agg(d.organization_id), '{}') into v_demo_ids from restaurantes.demo_organization d;
  exception when undefined_table or undefined_column or insufficient_privilege then
    v_demo_ids := '{}';
  end;
  return query
    select o.id, o.name, o.slug, o.vertical, o.status,
      pl.id, pl.nombre, pl.precio_base_mxn_centavos, pl.precio_asiento_mxn_centavos, pl.asientos_incluidos,
      ob.status, ob.seats, ob.current_period_end, coalesce(pc.n, 0)::integer,
      coalesce(l.cost, 0)::bigint,
      coalesce(e.voz, 0)::bigint, coalesce(e.whatsapp, 0)::bigint, coalesce(e.telefonia, 0)::bigint, coalesce(e.otros, 0)::bigint,
      coalesce(e.total, 0)::bigint, coalesce(e.estimados, 0)::bigint,
      coalesce(e.minutos_voz, 0)::numeric, coalesce(e.mensajes, 0)::numeric,
      coalesce(b.monthly_cap_micro_usd, core.default_llm_org_monthly_cap_micro_usd())::bigint,
      coalesce(b.alert_threshold_pct, 80)::numeric,
      coalesce((select jsonb_agg(jsonb_build_object('metrica', pm.metrica, 'limite', pm.limite, 'accion', pm.accion_al_exceder) order by pm.metrica)
                from core.plan_limit pm where pm.plan_id = pl.id), '[]'::jsonb),
      v_fx_rate, v_fx_fecha, v_fx_fuente
    from core.organization o
    left join core.organization_plan op on op.organization_id = o.id
    left join core.plan pl on pl.id = op.plan_id
    left join core.organization_billing ob on ob.organization_id = o.id
    left join core.llm_org_budget b on b.organization_id = o.id
    left join lateral (
      select count(*) as n from core.property p where p.organization_id = o.id and p.status = 'active'
    ) pc on true
    left join lateral (
      select sum(u.cost_micro_usd) as cost
      from core.llm_usage_daily u
      where u.organization_id = o.id and u.usage_date >= v_from and u.usage_date < v_to
    ) l on true
    left join lateral (
      select
        sum(x.costo_micro_usd) filter (where x.categoria = 'voz') as voz,
        sum(x.costo_micro_usd) filter (where x.categoria = 'whatsapp') as whatsapp,
        sum(x.costo_micro_usd) filter (where x.categoria = 'telefonia') as telefonia,
        sum(x.costo_micro_usd) filter (where x.categoria in ('sms', 'email', 'storage')) as otros,
        count(*) as total,
        count(*) filter (where x.costo_estimado) as estimados,
        sum(case x.unidad when 'minuto' then x.cantidad when 'segundo' then x.cantidad / 60 else 0 end) filter (where x.categoria = 'voz') as minutos_voz,
        sum(x.cantidad) filter (where x.categoria = 'whatsapp' and x.unidad = 'mensaje') as mensajes
      from core.usage_cost_event x
      where x.organization_id = o.id and x.occurred_at >= v_from::timestamptz and x.occurred_at < v_to::timestamptz
    ) e on true
    where not (o.id = any (v_demo_ids) or o.slug like 'demo-%')
      and o.archived_at is null
      and o.archived_at is null
    order by o.name, o.id;
end;
$$;

revoke all on function core.cfo_org_rows(date) from public;

-- Uso mensual del tablero CFO. Interna: sin GRANT. Agrega el filtro de archivadas.
create or replace function core.cfo_uso_rows(p_caller_id uuid, p_desde date, p_hasta date)
returns table (
  organization_id uuid, mes date, vertical text,
  llm_micro_usd bigint, eventos_micro_usd bigint,
  llamadas integer, segundos_voz bigint, segundos_por_proveedor jsonb,
  pedidos integer, pedidos_voz integer, pedidos_whatsapp integer,
  conversaciones_wa integer, minutos_facturables bigint,
  plan jsonb
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
declare
  v_desde date := date_trunc('month', p_desde)::date;
  v_hasta date := date_trunc('month', p_hasta)::date;
  v_demo_ids uuid[] := '{}';
  v_hay_voz boolean := to_regclass('restaurantes.voice_conversation') is not null;
  v_hay_pedidos boolean := to_regclass('restaurantes.orders') is not null;
  v_hay_medidor boolean := to_regprocedure('restaurantes.uso_facturable_mes(uuid,uuid,date)') is not null;
  r record;
  v_desde_ts timestamptz;
  v_hasta_ts timestamptz;
  v_uso jsonb;
begin
  if v_desde is null or v_hasta is null or v_hasta < v_desde or v_hasta > (v_desde + interval '23 months')::date then
    raise exception 'cfo_uso_rows: rango invalido (maximo 24 meses)' using errcode = '22023';
  end if;
  begin
    select coalesce(array_agg(d.organization_id), '{}') into v_demo_ids from restaurantes.demo_organization d;
  exception when undefined_table or undefined_column or insufficient_privilege then
    v_demo_ids := '{}';
  end;
  for r in
    select o.id as org_id, o.vertical as org_vertical, o.timezone as tz, m.mes::date as m_mes,
      (select to_jsonb(pl) from core.organization_plan op join core.plan pl on pl.id = op.plan_id where op.organization_id = o.id) as plan_json
    from core.organization o
    cross join generate_series(v_desde, v_hasta, interval '1 month') as m(mes)
    where not (o.id = any (v_demo_ids) or o.slug like 'demo-%')
      and o.archived_at is null
      and o.archived_at is null
    order by o.id, m.mes
  loop
    organization_id := r.org_id;
    mes := r.m_mes;
    vertical := r.org_vertical;
    plan := r.plan_json;
    select coalesce(sum(u.cost_micro_usd), 0)::bigint into llm_micro_usd
      from core.llm_usage_daily u
      where u.organization_id = r.org_id and u.usage_date >= r.m_mes and u.usage_date < (r.m_mes + interval '1 month')::date;
    select coalesce(sum(x.costo_micro_usd), 0)::bigint into eventos_micro_usd
      from core.usage_cost_event x
      where x.organization_id = r.org_id and x.occurred_at >= r.m_mes::timestamptz and x.occurred_at < (r.m_mes + interval '1 month')::timestamptz;

    llamadas := null; segundos_voz := null; segundos_por_proveedor := null;
    pedidos := null; pedidos_voz := null; pedidos_whatsapp := null;
    conversaciones_wa := null; minutos_facturables := null;
    if r.org_vertical = 'restaurantes' then
      -- Mes calendario en la zona horaria del negocio (mismo criterio que el medidor de cobro).
      v_desde_ts := r.m_mes::timestamp at time zone coalesce(r.tz, 'America/Mexico_City');
      v_hasta_ts := (r.m_mes + interval '1 month')::timestamp at time zone coalesce(r.tz, 'America/Mexico_City');
      if v_hay_voz then
        -- Llamadas reales cerradas (sin previews ni llamadas en curso), igual que el medidor de cobro.
        select coalesce(sum(t.n), 0)::integer, coalesce(sum(t.s), 0)::bigint,
               coalesce(jsonb_object_agg(t.proveedor, t.s) filter (where t.proveedor is not null), '{}'::jsonb)
          into llamadas, segundos_voz, segundos_por_proveedor
        from (
          select vc.proveedor, sum(vc.duration_s)::bigint as s, count(*) as n
          from restaurantes.voice_conversation vc
          where vc.organization_id = r.org_id and vc.canal = 'llamada' and vc.duration_s is not null
            and vc.started_at >= v_desde_ts and vc.started_at < v_hasta_ts
          group by vc.proveedor
        ) t;
      end if;
      if v_hay_pedidos then
        select count(*)::integer, (count(*) filter (where o2.source = 'voice'))::integer, (count(*) filter (where o2.source = 'whatsapp'))::integer
          into pedidos, pedidos_voz, pedidos_whatsapp
        from restaurantes.orders o2
        where o2.organization_id = r.org_id and o2.status <> 'cancelado'
          and o2.created_at >= v_desde_ts and o2.created_at < v_hasta_ts;
      end if;
      if v_hay_medidor then
        begin
          v_uso := restaurantes.uso_facturable_mes(p_caller_id, r.org_id, r.m_mes);
          if v_uso is not null then
            conversaciones_wa := (v_uso ->> 'conversacionesWa')::integer;
            minutos_facturables := (v_uso ->> 'minutosVoz')::bigint;
          end if;
        exception when undefined_function or undefined_table or undefined_column then
          conversaciones_wa := null;
          minutos_facturables := null;
        end;
      end if;
    end if;
    return next;
  end loop;
end;
$$;

revoke all on function core.cfo_uso_rows(uuid, date, date) from public;
