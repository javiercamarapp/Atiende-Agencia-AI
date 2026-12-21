-- 0105_core_sin_lecturas_verticales_retiradas.sql — Retiro de hoteles, despachos, licitaciones y citas, paso 1 de 3: core deja de leer
-- esos esquemas.
--
-- Contexto: decisión de Javier del 21-dic-2026: Atiende es SOLO restaurantes. Las verticales hoteles, despachos, licitaciones, citas y
-- rentas se retiran por completo (rentas ya se retiró con la 0103/0104; el código de las demás ya no las sirve: VERTICALES_RETIRADAS en
-- @atiende/core-tenancy). La 0106 limpia los datos de las 5 organizaciones demo retiradas y la 0107 hace el `drop schema`. Antes, esta
-- migración quita de core las ÚNICAS 18 funciones que leen `hoteles.*`, `despachos.*`, `licitaciones.*` o `citas.*` en su cuerpo
-- (inventario con pg_proc.prosrc sobre producción y sobre una base con todas las migraciones: ninguna otra función fuera de esos
-- esquemas, ni vista, policy, trigger, tipo de columna ni llave foránea de core/restaurantes apunta a ellos; solo `_arco_union` los
-- tenía en su search_path). Sin este paso, tras el drop fallarían en tiempo de ejecución con 42P01 (salud del outbox, consola,
-- resumen diario, privacidad de plataforma, alta de sucursal).
--
-- Qué cambia: cada función se redefine con la definición VIGENTE en producción (pg_get_functiondef, 21-dic-2026; el código es idéntico
-- al de la última migración que la definió, solo cambian comentarios) quitando las ramas, uniones y colas de las verticales retiradas.
-- Misma firma, mismos tipos de retorno, mismo `security definer`/`stable`, mismo search_path (solo `_arco_union` pierde `citas` y
-- `hoteles`), mismos chequeos de caller y los mismos permisos (se reafirman abajo aunque `create or replace` ya los conserva):
--
--   función                                              qué se quita
--   core._arco_union()                                   uniones de citas.data_rights_requests y hoteles.arco_request
--   core._desatascar_outbox_colgados(integer)            colas citas, hoteles, despachos y licitaciones (solo queda restaurantes)
--   core._reencolar_mensaje_muerto(uuid, text, uuid)     ramas citas/hoteles/despachos/licitaciones (ahora: 'cola desconocida', 22023)
--   core.crear_propiedad_interna(...)                    alta de citas/hoteles; toda vertical que no sea restaurantes: 'vertical no soportada'
--   core.get_consola_conversaciones_wa_for_superadmin    bloques hoteles/citas y filas 'sin_whatsapp' de las retiradas
--   core.get_consola_operaciones_for_superadmin          bloques hoteles, citas, licitaciones y despachos
--   core.get_operaciones_por_organizacion_for_superadmin bloques hoteles, citas, despachos y licitaciones
--   core.get_outbox_dead_message_for_superadmin          uniones de las 4 colas retiradas
--   core.get_outbox_health_for_superadmin(uuid)          colas retiradas (solo queda la fila 'restaurantes')
--   core.get_outbox_health_for_system(...)               colas retiradas y la tabla sent_at_disponible (restaurantes sí tiene sent_at)
--   core.list_outbox_mensajes_muertos_for_superadmin     uniones de las 4 colas retiradas
--   core.org_conteo_vertical(...)                        ramas de las retiradas (ahora 'sin_fuente' / 'sin_whatsapp' / 'no_aplica')
--   core.propiedad_pasos_activacion(uuid)                pasos de citas y hoteles (otra vertical: sin pasos, como licitaciones antes)
--   core.trial_notice_claim(timestamptz)                 la exclusión por citas.demo_organization (queda la de restaurantes)
--
-- Se ELIMINAN (drop function) las 4 que solo existían para verticales retiradas y que ningún TypeScript ni ninguna otra función llama:
--   core.get_fichas_conciliados_for_superadmin(uuid)           (despachos)
--   core.get_fichas_documentos_extraidos_for_superadmin(uuid)  (licitaciones)
--   core.list_licitaciones_source_runs_for_superadmin(uuid)    (licitaciones)
--   core.list_licitaciones_source_runs_for_system()            (licitaciones)
--
-- Lo que NO cambia: los datos de los-taquitos-de-pm, grupo-sandritos, demo-restaurantes y demo-cadena (esta migración no toca filas);
-- las funciones que solo nombran las verticales como TEXTO (validaciones de vertical en planes, invitaciones, demo, copiloto): no
-- dependen de los esquemas. El CHECK de core.organization.vertical conserva las verticales retiradas (las 5 filas demo se conservan).
--
-- Compatibilidad: el API lee filas por nombre de cola o de vertical; una cola o vertical ausente simplemente no se muestra. Se puede
-- aplicar antes o después de desplegar el código.
--
-- Justificación de seguridad: no se agrega ni se amplía ningún permiso. Las funciones security definer conservan `set search_path`
-- fijo y `revoke` de public; las de superadmin siguen exigiendo `auth.uid() = p_caller_id` y superadmin vigente; las de sistema,
-- `auth.uid() is null` (42501 si no); las internas (`_arco_union`, `_desatascar_outbox_colgados`, `_reencolar_mensaje_muerto`,
-- `crear_propiedad_interna`, `org_conteo_vertical`, `propiedad_pasos_activacion`) siguen sin EXECUTE para public/anon/authenticated.
-- Quitar funciones reduce superficie.
-- Verificación: scripts/verify-verticales-retiro/ (Postgres real, en el gate de CI).
-- Rollback: mientras existan los esquemas, reaplicar las definiciones previas (pg_get_functiondef de producción antes de aplicar);
-- tras la 0107 no hay a qué volver.

CREATE OR REPLACE FUNCTION core._arco_union()
 RETURNS TABLE(organization_id uuid, vertical text, request_id uuid, right_type text, channel text, native_status text, status_bucket text, opened_at timestamp with time zone, response_due_at timestamp with time zone, execution_due_at timestamp with time zone, due_at timestamp with time zone, resolved_at timestamp with time zone, is_open boolean, is_overdue boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'restaurantes', 'pg_temp'
AS $function$
  with u as (
    select r.organization_id, 'restaurantes'::text as vertical, r.id as request_id, r.right_type, r.channel,
           r.status as native_status,
           case r.status when 'pendiente_confirmacion' then 'por_confirmar' when 'recibida' then 'abierta'
             when 'en_proceso' then 'en_proceso' when 'bloqueada' then 'bloqueada' when 'resuelta' then 'resuelta'
             when 'rechazada' then 'rechazada' else 'cerrada' end as status_bucket,
           r.requested_at as opened_at, r.response_due_at, r.execution_due_at, r.resolved_at
      from restaurantes.data_rights_requests r
  )
  select u.organization_id, u.vertical, u.request_id, u.right_type, u.channel, u.native_status, u.status_bucket,
         u.opened_at, u.response_due_at, u.execution_due_at,
         case when u.status_bucket = 'abierta' then u.response_due_at else coalesce(u.execution_due_at, u.response_due_at) end,
         u.resolved_at,
         u.status_bucket in ('abierta', 'en_proceso', 'bloqueada'),
         u.status_bucket in ('abierta', 'en_proceso', 'bloqueada')
           and case when u.status_bucket = 'abierta' then u.response_due_at else coalesce(u.execution_due_at, u.response_due_at) end < now()
    from u;
$function$;

CREATE OR REPLACE FUNCTION core._desatascar_outbox_colgados(p_umbral_minutos integer)
 RETURNS TABLE(queue_name text, aplica boolean, filas_movidas bigint, motivo text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare
  v_umbral integer := greatest(1, coalesce(p_umbral_minutos, 30));
  v_id uuid;
  v_count bigint;
begin
  -- Defensa en profundidad, INDEPENDIENTE del REVOKE de abajo (ver ese
  -- comentario para el porqué no basta con revoke): esta función solo hace
  -- algo real en dos contextos -- sesión de SISTEMA (`auth.uid() is null`,
  -- invocada por `desatascar_outbox_colgados_for_system`, el cron), o una
  -- sesión de superadmin con un intent `ejecutar_mantenimiento_ahora`
  -- REALMENTE confirmándose para ESE MISMO caller en ESTA MISMA transacción
  -- (`confirmado_en is not null and estado = 'pending'` -- esa combinación
  -- SOLO existe entre el UPDATE atómico de claim y el UPDATE final de
  -- `confirmar_superadmin_action_intent_for_superadmin`, nunca fuera de esa
  -- ventana, y `core.superadmin_action_intent` no tiene NINGÚN GRANT directo
  -- -- nadie puede fabricar esa fila desde afuera). Un `authenticated`
  -- cualquiera que de algún modo obtuviera EXECUTE sobre esta función
  -- (p. ej. un `ALTER DEFAULT PRIVILEGES` preexistente en el proyecto real
  -- de Supabase que el REVOKE de abajo ya neutraliza, pero esto es
  -- redundante a propósito) sigue sin poder pasar este chequeo.
  if auth.uid() is not null and not exists (
    select 1 from core.superadmin_action_intent i
    where i.creado_por = auth.uid()
      and i.tipo = 'ejecutar_mantenimiento_ahora'
      and i.confirmado_en is not null
      and i.estado = 'pending'
  ) then
    raise exception '_desatascar_outbox_colgados: contexto de invocación inválido (requiere sesión de sistema, o un intent ejecutar_mantenimiento_ahora confirmándose para este caller)' using errcode = '42501';
  end if;

  v_count := 0;
  for v_id in
    update restaurantes.messaging_outbox
    set status = 'pending', claimed_at = null
    where status = 'processing' and claimed_at is not null and claimed_at < now() - make_interval(mins => v_umbral) and attempts < 5
    returning id
  loop
    insert into core.automation_action_log (tipo, tabla, objetivo_id, detalle)
    values ('outbox_desatascado', 'restaurantes.messaging_outbox', v_id::text, jsonb_build_object('umbralMinutos', v_umbral));
    v_count := v_count + 1;
  end loop;
  queue_name := 'restaurantes'; aplica := true; filas_movidas := v_count; motivo := null;
  return next;

  return;
end;
$function$;

CREATE OR REPLACE FUNCTION core._reencolar_mensaje_muerto(p_intent_id uuid, p_queue text, p_mensaje_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare
  v_rows integer;
begin
  if not exists (
    select 1 from core.superadmin_action_intent i
    where i.id = p_intent_id
      and i.tipo = 'reencolar_mensaje_muerto'
      and i.creado_por = auth.uid()
      and i.confirmado_en is not null
      and i.estado = 'pending'
      and i.payload ->> 'queue' = p_queue
      and (i.payload ->> 'mensajeId')::uuid = p_mensaje_id
  ) then
    raise exception '_reencolar_mensaje_muerto: contexto de invocación inválido (requiere un intent reencolar_mensaje_muerto confirmándose para este caller, con el mismo queue/mensajeId)' using errcode = '42501';
  end if;

  if p_queue = 'restaurantes' then
    update restaurantes.messaging_outbox set status = 'pending', attempts = 0, claimed_at = null, next_attempt_at = now()
    where id = p_mensaje_id and status = 'dead';
  else
    raise exception 'cola desconocida: %', p_queue using errcode = '22023';
  end if;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$function$;

CREATE OR REPLACE FUNCTION core.crear_propiedad_interna(p_organization_id uuid, p_nombre text, p_zona_horaria text, p_actor uuid, p_origen text, p_motivo text)
 RETURNS TABLE(out_property_id uuid, out_slug text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare
  v_org core.organization%rowtype;
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_zona text := nullif(btrim(coalesce(p_zona_horaria, '')), '');
  v_tope integer;
  v_property uuid;
  v_base text;
  v_slug text;
  v_n integer := 1;
begin
  select * into v_org from core.organization o where o.id = p_organization_id;
  if v_org.id is null then
    raise exception 'crear_propiedad: organizacion no encontrada' using errcode = 'P0002';
  end if;
  if v_org.status = 'suspended' then
    raise exception 'crear_propiedad: la organizacion esta suspendida' using errcode = '42501';
  end if;
  -- Atiende solo opera restaurantes (21-dic-2026): las organizaciones de verticales retiradas son filas historicas sin alta.
  if v_org.vertical <> 'restaurantes' then
    raise exception 'crear_propiedad: vertical no soportada' using errcode = '22023';
  end if;
  if char_length(v_nombre) < 2 or char_length(v_nombre) > 120 then
    raise exception 'crear_propiedad: el nombre debe tener entre 2 y 120 caracteres' using errcode = '22023';
  end if;
  if v_zona is not null and not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_zona) then
    raise exception 'crear_propiedad: zona horaria IANA invalida' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('core.crear_propiedad:' || p_organization_id::text, 0));
  v_tope := core.propiedad_tope_por_organizacion(v_org.vertical);
  if (select count(*) from core.property p where p.organization_id = p_organization_id) >= v_tope then
    raise exception 'crear_propiedad: la organizacion ya tiene el maximo de % sucursales/propiedades', v_tope using errcode = '54000';
  end if;
  if exists (select 1 from core.property p where p.organization_id = p_organization_id and lower(p.name) = lower(v_nombre)) then
    raise exception 'crear_propiedad: ya existe una sucursal/propiedad con ese nombre' using errcode = '23505';
  end if;

  -- Nace INACTIVA: no recibe pedidos ni aparece al cliente hasta que el dueño la active con E (pasos de P completos).
  insert into core.property (organization_id, name, status) values (p_organization_id, v_nombre, 'inactive') returning id into v_property;

  if v_org.vertical = 'restaurantes' then
    -- btrim DESPUES de left: el corte a 60 puede caer justo en un '-' (el slug nunca empieza ni termina en '-').
    v_base := btrim(left(btrim(regexp_replace(lower(translate(v_nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'aeiouunaeiouun')), '[^a-z0-9]+', '-', 'g'), '-'), 60), '-');
    if v_base is null or v_base = '' then
      v_base := 'sucursal';
    end if;
    v_slug := v_base;
    while exists (select 1 from restaurantes.branch_detail bd where bd.organization_id = p_organization_id and bd.slug = v_slug) loop
      v_n := v_n + 1;
      v_slug := v_base || '-' || v_n;
    end loop;
    insert into restaurantes.branch_detail (property_id, organization_id, slug, display_order, zona_horaria)
    values (v_property, p_organization_id, v_slug,
            coalesce((select max(bd.display_order) + 1 from restaurantes.branch_detail bd where bd.organization_id = p_organization_id), 0),
            v_zona);
  end if;

  insert into core.propiedad_alta_log (organization_id, property_id, vertical, origen, accion, actor_user_id, motivo)
  values (p_organization_id, v_property, v_org.vertical, p_origen, 'alta', p_actor, p_motivo);

  return query select v_property, v_slug;
end;
$function$;

CREATE OR REPLACE FUNCTION core.get_consola_conversaciones_wa_for_superadmin(p_caller_id uuid)
 RETURNS TABLE(vertical text, total bigint, razon text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  begin
    return query select 'restaurantes'::text, count(*)::bigint, null::text from restaurantes.whatsapp_conversations;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'restaurantes'::text, null::bigint, 'fuente_no_migrada'::text;
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION core.get_consola_operaciones_for_superadmin(p_caller_id uuid, p_desde date, p_hasta date)
 RETURNS TABLE(vertical text, dia date, cantidad bigint, razon text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'get_consola_operaciones_for_superadmin: rango invalido (maximo 400 dias)' using errcode = '22023';
  end if;

  -- restaurantes
  begin
    return query
      with ev as (select (o.created_at at time zone 'America/Mexico_City')::date as dia from restaurantes.orders o where o.status <> 'cancelado')
      select 'restaurantes'::text, null::date, (select count(*) from ev)::bigint, null::text
      union all
      select 'restaurantes'::text, (p_desde + n)::date, (select count(*) from ev where ev.dia = (p_desde + n)::date)::bigint, null::text
      from generate_series(0, p_hasta - p_desde) n;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'restaurantes'::text, null::date, null::bigint, 'fuente_no_migrada'::text;
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION core.get_operaciones_por_organizacion_for_superadmin(p_caller_id uuid, p_desde date, p_hasta date, p_hoy date, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(organization_id uuid, vertical text, operaciones bigint, ingresos numeric, escalaciones bigint, abiertos bigint, vencidos bigint, razon text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_esc jsonb := null;
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  if core.cfo_zone_resolve_role(p_caller_id) is distinct from 'superadmin' then
    return;
  end if;
  if p_desde is null or p_hasta is null or p_hoy is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'get_operaciones_por_organizacion_for_superadmin: rango invalido (maximo 400 dias)' using errcode = '22023';
  end if;

  -- restaurantes (las escalaciones viven en una migracion posterior: se leen aparte para no perder pedidos si falta)
  begin
    select coalesce(jsonb_object_agg(x.organization_id::text, x.n), '{}'::jsonb) into v_esc
      from (
        select h.organization_id, count(*) as n
          from restaurantes.conversation_handoff h
         where (h.solicitada_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
         group by h.organization_id
      ) x;
  exception when undefined_table or undefined_column or insufficient_privilege then
    v_esc := null;
  end;
  begin
    return query
      select o.id, 'restaurantes'::text,
             coalesce(op.n, 0)::bigint, coalesce(op.ingresos, 0)::numeric,
             case when v_esc is null then null::bigint else coalesce((v_esc ->> o.id::text)::bigint, 0) end,
             coalesce(ab.n, 0)::bigint, null::bigint, null::text
        from core.organization o
        left join (
          select r.organization_id, count(*) as n, sum(r.total) as ingresos
            from restaurantes.orders r
           where r.status <> 'cancelado' and (r.created_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
           group by r.organization_id
        ) op on op.organization_id = o.id
        left join (
          select r.organization_id, count(*) as n from restaurantes.orders r where r.status in ('pending', 'preparando', 'en_camino') group by r.organization_id
        ) ab on ab.organization_id = o.id
       where o.vertical = 'restaurantes' and (p_organization_id is null or o.id = p_organization_id);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query
      select o.id, 'restaurantes'::text, null::bigint, null::numeric, null::bigint, null::bigint, null::bigint, 'fuente_no_migrada'::text
        from core.organization o where o.vertical = 'restaurantes' and (p_organization_id is null or o.id = p_organization_id);
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION core.get_outbox_dead_message_for_superadmin(p_caller_id uuid, p_queue text, p_mensaje_id uuid)
 RETURNS TABLE(queue_name text, id uuid, organization_id uuid, organization_name text, channel text, event_type text, payload jsonb, error text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  unioned as (
    select 'restaurantes'::text as queue_name, m.id, m.organization_id, m.channel, m.event_type, m.payload, m.last_error_class as error, m.created_at from restaurantes.messaging_outbox m where m.status = 'dead' and m.id = p_mensaje_id
  )
  select u.queue_name, u.id, u.organization_id, o.name, u.channel, u.event_type, u.payload, u.error, u.created_at
  from unioned u
  join core.organization o on o.id = u.organization_id
  where u.queue_name = p_queue and (select ok from authorized);
$function$;

CREATE OR REPLACE FUNCTION core.get_outbox_health_for_superadmin(p_caller_id uuid)
 RETURNS TABLE(queue_name text, pending_count bigint, processing_count bigint, sent_count bigint, failed_count bigint, dead_count bigint, oldest_pending_seconds bigint, last_sent_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  queues (queue_name) as (
    values ('restaurantes')
  ),
  unioned as (
    select 'restaurantes'::text as queue_name, status, created_at, sent_at from restaurantes.messaging_outbox
  )
  select
    q.queue_name,
    coalesce(count(*) filter (where u.status = 'pending'), 0)::bigint as pending_count,
    coalesce(count(*) filter (where u.status = 'processing'), 0)::bigint as processing_count,
    coalesce(count(*) filter (where u.status = 'sent'), 0)::bigint as sent_count,
    coalesce(count(*) filter (where u.status = 'failed'), 0)::bigint as failed_count,
    coalesce(count(*) filter (where u.status = 'dead'), 0)::bigint as dead_count,
    (extract(epoch from (now() - min(u.created_at) filter (where u.status = 'pending'))))::bigint as oldest_pending_seconds,
    max(u.sent_at) as last_sent_at
  from queues q
  left join unioned u on u.queue_name = q.queue_name
  where (select ok from authorized)
  group by q.queue_name
  order by q.queue_name;
$function$;

CREATE OR REPLACE FUNCTION core.get_outbox_health_for_system(p_desde timestamp with time zone, p_hasta timestamp with time zone)
 RETURNS TABLE(queue_name text, pending_count bigint, processing_count bigint, sent_count bigint, failed_count bigint, dead_count bigint, oldest_pending_seconds bigint, last_sent_at timestamp with time zone, sent_hoy bigint, fallidos_hoy bigint, muertos_hoy bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
begin
  if auth.uid() is not null then
    raise exception 'get_outbox_health_for_system es solo para la sesión de sistema' using errcode = '42501';
  end if;

  return query
  with queues (queue_name) as (
    values ('restaurantes'::text)
  ),
  unioned as (
    select 'restaurantes'::text as queue_name, status, created_at, sent_at from restaurantes.messaging_outbox
  )
  select
    q.queue_name,
    coalesce(count(*) filter (where u.status = 'pending'), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'processing'), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'sent'), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'failed'), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'dead'), 0)::bigint,
    (extract(epoch from (now() - min(u.created_at) filter (where u.status = 'pending'))))::bigint,
    max(u.sent_at),
    -- restaurantes.messaging_outbox tiene sent_at: `sent_hoy` siempre es medible.
    coalesce(count(*) filter (where u.status = 'sent' and u.sent_at >= p_desde and u.sent_at < p_hasta), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'failed' and u.created_at >= p_desde and u.created_at < p_hasta), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'dead' and u.created_at >= p_desde and u.created_at < p_hasta), 0)::bigint
  from queues q
  left join unioned u on u.queue_name = q.queue_name
  group by q.queue_name
  order by q.queue_name;
end;
$function$;

CREATE OR REPLACE FUNCTION core.list_outbox_mensajes_muertos_for_superadmin(p_caller_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(queue_name text, id uuid, organization_id uuid, organization_name text, channel text, event_type text, error text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  unioned as (
    select 'restaurantes'::text as queue_name, m.id, m.organization_id, m.channel, m.event_type, m.last_error_class as error, m.created_at from restaurantes.messaging_outbox m where m.status = 'dead'
  )
  select u.queue_name, u.id, u.organization_id, o.name, u.channel, u.event_type, u.error, u.created_at
  from unioned u
  join core.organization o on o.id = u.organization_id
  where (select ok from authorized)
  order by u.created_at asc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$function$;

CREATE OR REPLACE FUNCTION core.org_conteo_vertical(p_org uuid, p_vertical text, p_metrica text, p_desde date, p_hasta date)
 RETURNS TABLE(o_cantidad bigint, o_razon text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare
  v_desde date := coalesce(p_desde, '-infinity'::date);
  v_hasta date := coalesce(p_hasta, 'infinity'::date);
  v_n bigint;
begin
  -- Atiende solo opera restaurantes (21-dic-2026). Una organizacion de una vertical retirada (fila historica) ya no tiene fuente:
  -- se responde con la razon honesta de cada metrica, igual que antes para una vertical sin esa fuente.
  begin
    if p_metrica = 'operaciones' then
      if p_vertical = 'restaurantes' then
        select count(*) into v_n from restaurantes.orders x
          where x.organization_id = p_org and x.status <> 'cancelado' and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      else
        return query select null::bigint, 'sin_fuente'::text;
        return;
      end if;
    elsif p_metrica = 'conversaciones' then
      if p_vertical = 'restaurantes' then
        select count(*) into v_n from restaurantes.whatsapp_conversations x
          where x.organization_id = p_org and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      else
        return query select null::bigint, 'sin_whatsapp'::text;
        return;
      end if;
    elsif p_metrica = 'catalogo' then
      if p_vertical = 'restaurantes' then
        select count(*) into v_n from restaurantes.products x where x.organization_id = p_org and x.is_available;
      else
        return query select null::bigint, 'no_aplica'::text;
        return;
      end if;
    elsif p_metrica = 'whatsapp' then
      if p_vertical = 'restaurantes' then
        select (select count(*) from restaurantes.whatsapp_channel_config x where x.organization_id = p_org)
             + (select count(*) from restaurantes.whatsapp_branch_channel x where x.organization_id = p_org) into v_n;
      else
        return query select null::bigint, 'no_aplica'::text;
        return;
      end if;
    else
      raise exception 'org_conteo_vertical: metrica desconocida' using errcode = '22023';
    end if;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select null::bigint, 'fuente_no_migrada'::text;
    return;
  end;
  return query select v_n, null::text;
end;
$function$;

CREATE OR REPLACE FUNCTION core.propiedad_pasos_activacion(p_property_id uuid)
 RETURNS TABLE(orden integer, paso text, titulo text, hecho boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_vertical text;
  v_ok boolean;
  v_domicilio boolean;
  v_politica jsonb;
begin
  select p.organization_id, o.vertical into v_org, v_vertical
  from core.property p join core.organization o on o.id = p.organization_id
  where p.id = p_property_id;
  if v_org is null then
    return;
  end if;

  if v_vertical = 'restaurantes' then
    v_ok := false;
    begin
      select exists (select 1 from restaurantes.branch_products bp where bp.property_id = p_property_id and bp.is_available) into v_ok;
    exception when undefined_table or undefined_column then
      v_ok := false;
    end;
    return query select 1, 'menu'::text, 'Menú: al menos un producto disponible en la sucursal'::text, coalesce(v_ok, false);

    v_politica := null;
    begin
      select to_jsonb(bp) into v_politica from restaurantes.branch_policy bp where bp.property_id = p_property_id;
    exception when undefined_table or undefined_column then
      v_politica := null;
    end;
    v_ok := v_politica is not null
      and jsonb_typeof(v_politica -> 'horario') = 'array'
      and jsonb_array_length(v_politica -> 'horario') > 0;
    return query select 2, 'horario'::text, 'Horario de la sucursal'::text, coalesce(v_ok, false);

    -- Solo recoger (acepta_domicilio = false, 057): la cobertura de entrega no aplica. Sin la columna o sin politica: si reparte.
    v_domicilio := coalesce((v_politica ->> 'acepta_domicilio')::boolean, true);
    if v_domicilio then
      v_ok := false;
      begin
        select exists (select 1 from restaurantes.branch_delivery_zone z where z.property_id = p_property_id) into v_ok;
      exception when undefined_table or undefined_column then
        v_ok := false;
      end;
    else
      v_ok := true;
    end if;
    return query select 3, 'zona_de_entrega'::text, 'Cobertura de entrega: al menos una colonia (o sucursal solo para recoger)'::text, coalesce(v_ok, false);

  end if;
  -- Otra vertical (solo filas historicas de verticales retiradas): sin pasos.
end;
$function$;

CREATE OR REPLACE FUNCTION core.trial_notice_claim(p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(organization_id uuid, organization_name text, vertical text, slug text, dias_antes integer, trial_ends_at timestamp with time zone, es_reintento boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare
  v_demos uuid[] := '{}';
  v_ids uuid[];
begin
  if auth.uid() is not null then
    raise exception 'trial_notice_claim: solo sesion de sistema' using errcode = '42501';
  end if;
  -- Organizaciones demo: nunca reciben avisos de prueba. La tabla de marca es de una migracion de restaurantes; sin ella, sin exclusion.
  if to_regclass('restaurantes.demo_organization') is not null then
    execute 'select coalesce(array_agg(d.organization_id), ''{}''::uuid[]) from restaurantes.demo_organization d' into v_ids;
    v_demos := v_demos || v_ids;
  end if;
  return query
    with nuevos as (
      insert into core.trial_notice_log as l (organization_id, dias_antes, trial_ends_at, claimed_at)
      select o.id, d.dias::smallint, o.trial_ends_at, p_now
      from core.organization o
      cross join (values (7), (3), (1)) d(dias)
      where o.status = 'trial'
        and o.trial_ends_at is not null
        and o.trial_ends_at > p_now
        and ((o.trial_ends_at at time zone o.timezone)::date - (p_now at time zone o.timezone)::date) = d.dias
        and not (o.id = any(v_demos))
      union all
      select o.id, 0::smallint, o.trial_ends_at, p_now
      from core.organization o
      where o.status = 'trial'
        and o.trial_ends_at is not null
        and o.trial_ends_at <= p_now
        and o.trial_ends_at > p_now - interval '30 days'
        and not (o.id = any(v_demos))
      on conflict do nothing
      returning l.organization_id, l.dias_antes, l.trial_ends_at
    ), reintentos as (
      update core.trial_notice_log l
      set intentos = l.intentos + 1, claimed_at = p_now
      from core.organization o
      where o.id = l.organization_id
        and o.status = 'trial'
        and l.trial_ends_at = o.trial_ends_at
        and (l.trial_ends_at > p_now or (l.dias_antes = 0 and l.trial_ends_at > p_now - interval '30 days'))
        and l.correo_estado in ('pendiente', 'error', 'no_configurado')
        and l.intentos < 3
        and l.claimed_at < p_now - interval '30 minutes'
        and not (l.organization_id = any(v_demos))
        and not exists (select 1 from nuevos n where n.organization_id = l.organization_id and n.dias_antes = l.dias_antes)
      returning l.organization_id, l.dias_antes, l.trial_ends_at
    ), todos as (
      select n.organization_id, n.dias_antes, n.trial_ends_at, false as es_reintento from nuevos n
      union all
      select r.organization_id, r.dias_antes, r.trial_ends_at, true from reintentos r
    )
    select t.organization_id, o.name, o.vertical, o.slug, t.dias_antes::integer, t.trial_ends_at, t.es_reintento
    from todos t join core.organization o on o.id = t.organization_id;
end;
$function$;

-- Permisos: los mismos que tenían (create or replace los conserva; se reafirman para que la migración sea autocontenida).
-- Internas: solo las invocan otras funciones security definer (dueño).
revoke all on function core._arco_union() from public, anon, authenticated;
revoke all on function core._desatascar_outbox_colgados(integer) from public, anon, authenticated;
revoke all on function core._reencolar_mensaje_muerto(uuid, text, uuid) from public, anon, authenticated;
revoke all on function core.crear_propiedad_interna(uuid, text, text, uuid, text, text) from public, anon, authenticated;
revoke all on function core.org_conteo_vertical(uuid, text, text, date, date) from public, anon, authenticated;
revoke all on function core.propiedad_pasos_activacion(uuid) from public, anon, authenticated;
-- De superadmin (se atan a auth.uid() = p_caller_id adentro) y de sistema (exigen auth.uid() is null adentro): EXECUTE solo a
-- authenticated, que es el rol con el que el API abre la sesión; nunca a anon.
revoke all on function core.get_consola_conversaciones_wa_for_superadmin(uuid) from public, anon;
grant execute on function core.get_consola_conversaciones_wa_for_superadmin(uuid) to authenticated;
revoke all on function core.get_consola_operaciones_for_superadmin(uuid, date, date) from public, anon;
grant execute on function core.get_consola_operaciones_for_superadmin(uuid, date, date) to authenticated;
revoke all on function core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid) from public, anon;
grant execute on function core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid) to authenticated;
revoke all on function core.get_outbox_dead_message_for_superadmin(uuid, text, uuid) from public, anon;
grant execute on function core.get_outbox_dead_message_for_superadmin(uuid, text, uuid) to authenticated;
revoke all on function core.get_outbox_health_for_superadmin(uuid) from public, anon;
grant execute on function core.get_outbox_health_for_superadmin(uuid) to authenticated;
revoke all on function core.get_outbox_health_for_system(timestamptz, timestamptz) from public, anon;
grant execute on function core.get_outbox_health_for_system(timestamptz, timestamptz) to authenticated;
revoke all on function core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer) from public, anon;
grant execute on function core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer) to authenticated;
revoke all on function core.trial_notice_claim(timestamptz) from public, anon;
grant execute on function core.trial_notice_claim(timestamptz) to authenticated;

-- Funciones que solo servían a verticales retiradas: se quitan (idempotente con if exists).
drop function if exists core.get_fichas_conciliados_for_superadmin(uuid);
drop function if exists core.get_fichas_documentos_extraidos_for_superadmin(uuid);
drop function if exists core.list_licitaciones_source_runs_for_superadmin(uuid);
drop function if exists core.list_licitaciones_source_runs_for_system();
