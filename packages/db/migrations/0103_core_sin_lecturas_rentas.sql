-- 0103_core_sin_lecturas_rentas.sql — Retiro de la vertical rentas, paso 1 de 2: core deja de leer el esquema rentas.
--
-- Contexto: Javier autorizó el 14-dic-2026 borrar el esquema `rentas` de producción (la vertical ya se retiró del código el 14-dic;
-- quedan ~4 filas de prueba). La 0104 hace el `drop schema`. Antes, esta migración quita de core las ÚNICAS 12 funciones que leen
-- `rentas.*` en su cuerpo (inventario con pg_proc.prosrc sobre una base con todas las migraciones; ninguna otra función fuera de
-- rentas, ni vista, ni llave foránea, ni trigger, ni tipo apunta a ese esquema; la única otra dependencia es una policy de
-- core.organization del portal de propietario, que quita la 0104). Sin este paso, tras el drop fallarían en tiempo
-- de ejecución con 42P01: entre ellas la purga diaria de retención (core.system_run_retention_purge, CRÍTICA) y la salud del outbox.
--
-- Qué cambia: cada función se redefine IDÉNTICA a su última versión (cuerpo copiado byte a byte de la migración que la definió por
-- última vez; ver la lista) salvo quitar la rama/el union que leía `rentas.*`. Misma firma, mismos tipos de retorno, mismo
-- `security definer`/`stable`, mismo search_path (solo `_arco_union` pierde `rentas` de su search_path, porque ya no lo usa), mismos
-- chequeos de caller (superadmin: `auth.uid() = p_caller_id` + core.is_platform_superadmin; sistema: `auth.uid() is null`) y los
-- mismos REVOKE/GRANT, que se reescriben abajo aunque `create or replace` ya los conserva.
--
--   función                                              última versión                         qué se quita
--   core._arco_union()                                   rentas 031                             union de rentas.arco_solicitud; `rentas` del search_path
--   core._desatascar_outbox_colgados(integer)            0016                                   el bloque de rentas.messaging_outbox (y su fila 'rentas')
--   core._reencolar_mensaje_muerto(uuid, text, uuid)     0016                                   la rama p_queue = 'rentas' (ahora: 'cola desconocida', 22023)
--   core.count_break_glass_abiertos_for_system(...)      0015                                   el count de la tabla de break-glass de rentas -> 0
--   core.get_consola_operaciones_for_superadmin(...)     0042                                   el bloque de rentas (ya no emite filas 'rentas')
--   core.get_operaciones_por_organizacion_for_superadmin 0056                                   el bloque de rentas
--   core.get_outbox_dead_message_for_superadmin(...)     0016                                   el union de rentas.messaging_outbox
--   core.get_outbox_health_for_superadmin(uuid)          0014                                   la cola 'rentas' y su union
--   core.get_outbox_health_for_system(...)               0015                                   la cola 'rentas', su union y su fila en sent_at_disponible
--   core.list_outbox_mensajes_muertos_for_superadmin     0016                                   el union de rentas.messaging_outbox
--   core.org_conteo_vertical(...)                        0074                                   las ramas 'rentas' (ahora: 'sin_fuente' / 'no_aplica')
--   core.system_run_retention_purge(...)                 rentas 028                             la rama que delegaba en rentas.system_purge_retencion
--                                                                                               (las clases rentas_* quedan como 'sin_ejecutor')
--
-- Lo que NO cambia: las ramas de hoteles, citas, despachos y licitaciones (su retiro no está decidido). Las filas de catálogo
-- core.retention_class 'rentas_huesped_pii'/'rentas_acceso_instrucciones' siguen (datos de core, no del esquema rentas): si alguna
-- organización 'rentas' llegara a la purga, se registra 'sin_ejecutor' sin tocar nada.
--
-- Compatibilidad: el TypeScript ya no tenía ninguna consulta a `rentas.*` (limpieza del 14-dic); el API lee filas por nombre de cola
-- o de vertical, así que una cola o vertical ausente simplemente no se muestra. Se puede aplicar antes o después de desplegar código.
--
-- Justificación de seguridad: no se agrega ni se amplía ningún permiso. Las funciones security definer conservan `set search_path`
-- fijo y `revoke` de public; las de superadmin siguen exigiendo `auth.uid() = p_caller_id` y superadmin vigente; las de sistema,
-- `auth.uid() is null` (42501 si no); las internas `_arco_union`, `_desatascar_outbox_colgados`, `_reencolar_mensaje_muerto` y
-- `org_conteo_vertical` siguen sin EXECUTE para public/anon/authenticated (solo las llaman otras funciones security definer).
-- Verificación: scripts/verify-rentas-retiro/ (Postgres real) + los verify de outbox, salud, resumen, acciones, consola, privacidad
-- y organizaciones del gate.
-- Rollback: reaplicar las definiciones de las migraciones listadas (mientras exista el esquema rentas); tras la 0104 no hay a qué volver.

-- -----------------------------------------------------------------------------------------------------------------------
-- 1) core._arco_union(): vista unificada de solicitudes ARCO de las verticales (la leen las funciones de privacidad de plataforma).
--    Interna: sin EXECUTE para nadie salvo el dueño.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core._arco_union()
returns table (
  organization_id uuid, vertical text, request_id uuid, right_type text, channel text,
  native_status text, status_bucket text, opened_at timestamptz,
  response_due_at timestamptz, execution_due_at timestamptz, due_at timestamptz,
  resolved_at timestamptz, is_open boolean, is_overdue boolean
)
language sql stable security definer set search_path = core, citas, restaurantes, hoteles, pg_temp as $$
  with u as (
    select r.organization_id, 'citas'::text as vertical, r.id as request_id, r.right_type, r.channel,
           r.status as native_status,
           case r.status when 'pendiente_confirmacion' then 'por_confirmar' when 'recibida' then 'abierta'
             when 'en_proceso' then 'en_proceso' when 'bloqueada' then 'bloqueada' when 'resuelta' then 'resuelta'
             when 'rechazada' then 'rechazada' else 'cerrada' end as status_bucket,
           r.requested_at as opened_at, r.response_due_at, r.execution_due_at, r.resolved_at
      from citas.data_rights_requests r
    union all
    select r.organization_id, 'restaurantes', r.id, r.right_type, r.channel, r.status,
           case r.status when 'pendiente_confirmacion' then 'por_confirmar' when 'recibida' then 'abierta'
             when 'en_proceso' then 'en_proceso' when 'bloqueada' then 'bloqueada' when 'resuelta' then 'resuelta'
             when 'rechazada' then 'rechazada' else 'cerrada' end,
           r.requested_at, r.response_due_at, r.execution_due_at, r.resolved_at
      from restaurantes.data_rights_requests r
    union all
    select a.organization_id, 'hoteles', a.id, a.right_type, a.channel, a.status,
           case a.status when 'pendiente_verificacion' then 'por_confirmar' when 'recibida' then 'abierta' when 'en_revision' then 'en_proceso'
             when 'procedente' then 'en_proceso' when 'improcedente' then 'rechazada' else 'resuelta' end,
           a.created_at, a.response_due_on::timestamp at time zone 'UTC',
           a.execution_due_on::timestamp at time zone 'UTC', a.executed_at
      from hoteles.arco_request a
  )
  select u.organization_id, u.vertical, u.request_id, u.right_type, u.channel, u.native_status, u.status_bucket,
         u.opened_at, u.response_due_at, u.execution_due_at,
         case when u.status_bucket = 'abierta' then u.response_due_at else coalesce(u.execution_due_at, u.response_due_at) end,
         u.resolved_at,
         u.status_bucket in ('abierta', 'en_proceso', 'bloqueada'),
         u.status_bucket in ('abierta', 'en_proceso', 'bloqueada')
           and case when u.status_bucket = 'abierta' then u.response_due_at else coalesce(u.execution_due_at, u.response_due_at) end < now()
    from u;
$$;
revoke all on function core._arco_union() from public, anon, authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 2) core._desatascar_outbox_colgados(integer): devuelve a 'pending' filas 'processing' colgadas. Interna: solo la invocan la
--    función de sistema del cron y la confirmación de un intent de superadmin; el chequeo de contexto del cuerpo no cambia.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core._desatascar_outbox_colgados(p_umbral_minutos integer)
returns table (queue_name text, aplica boolean, filas_movidas bigint, motivo text)
language plpgsql
security definer
set search_path = core, pg_temp
as $$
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
    update citas.messaging_outbox
    set status = 'pending', claimed_at = null
    where status = 'processing' and claimed_at is not null and claimed_at < now() - make_interval(mins => v_umbral) and attempts < 5
    returning id
  loop
    insert into core.automation_action_log (tipo, tabla, objetivo_id, detalle)
    values ('outbox_desatascado', 'citas.messaging_outbox', v_id::text, jsonb_build_object('umbralMinutos', v_umbral));
    v_count := v_count + 1;
  end loop;
  queue_name := 'citas'; aplica := true; filas_movidas := v_count; motivo := null;
  return next;

  v_count := 0;
  for v_id in
    update hoteles.messaging_outbox
    set status = 'pending', claimed_at = null
    where status = 'processing' and claimed_at is not null and claimed_at < now() - make_interval(mins => v_umbral) and attempts < 5
    returning id
  loop
    insert into core.automation_action_log (tipo, tabla, objetivo_id, detalle)
    values ('outbox_desatascado', 'hoteles.messaging_outbox', v_id::text, jsonb_build_object('umbralMinutos', v_umbral));
    v_count := v_count + 1;
  end loop;
  queue_name := 'hoteles'; aplica := true; filas_movidas := v_count; motivo := null;
  return next;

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

  queue_name := 'despachos'; aplica := false; filas_movidas := null;
  motivo := 'sin columna claimed_at: no se puede saber con certeza desde cuándo una fila processing está colgada';
  return next;

  queue_name := 'licitaciones'; aplica := false; filas_movidas := null;
  motivo := 'sin columna claimed_at: no se puede saber con certeza desde cuándo una fila processing está colgada';
  return next;

  return;
end;
$$;
revoke all on function core._desatascar_outbox_colgados(integer) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------------------------------------------------
-- 3) core._reencolar_mensaje_muerto(uuid, text, uuid): reencola un mensaje 'dead'. Interna: exige el intent confirmándose del mismo
--    caller; una cola 'rentas' ya no existe y cae en 'cola desconocida' (22023).
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core._reencolar_mensaje_muerto(p_intent_id uuid, p_queue text, p_mensaje_id uuid)
returns boolean
language plpgsql
security definer
set search_path = core, pg_temp
as $$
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

  if p_queue = 'citas' then
    update citas.messaging_outbox set status = 'pending', attempts = 0, claimed_at = null, next_attempt_at = now()
    where id = p_mensaje_id and status = 'dead';
  elsif p_queue = 'hoteles' then
    update hoteles.messaging_outbox set status = 'pending', attempts = 0, claimed_at = null, next_attempt_at = now()
    where id = p_mensaje_id and status = 'dead';
  elsif p_queue = 'restaurantes' then
    update restaurantes.messaging_outbox set status = 'pending', attempts = 0, claimed_at = null, next_attempt_at = now()
    where id = p_mensaje_id and status = 'dead';
  elsif p_queue = 'despachos' then
    update despachos.messaging_outbox set status = 'pending', attempts = 0
    where id = p_mensaje_id and status = 'dead';
  elsif p_queue = 'licitaciones' then
    update licitaciones.messaging_outbox set status = 'pending', attempts = 0
    where id = p_mensaje_id and status = 'dead';
  else
    raise exception 'cola desconocida: %', p_queue using errcode = '22023';
  end if;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;
revoke all on function core._reencolar_mensaje_muerto(uuid, text, uuid) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------------------------------------------------
-- 4) core.count_break_glass_abiertos_for_system(timestamptz, timestamptz): KPI del resumen diario. Solo sesión de sistema
--    (`auth.uid() is null`, 42501 si no); EXECUTE a authenticated porque es el rol de la sesión de sistema del API.
-- -----------------------------------------------------------------------------------------------------------------------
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
  -- 0103: el break-glass solo existio en la vertical rentas (su tabla break_glass_session), retirada el 14-dic-2026: no hay
  -- ninguna sesion posible en ninguna vertical, asi que el conteo es 0 (cierto), no null ("no se sabe").
  v_count := 0;
  return v_count;
end;
$$;
revoke all on function core.count_break_glass_abiertos_for_system(timestamptz, timestamptz) from public;
grant execute on function core.count_break_glass_abiertos_for_system(timestamptz, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 5) core.get_consola_operaciones_for_superadmin(uuid, date, date): operaciones por vertical y día de la consola. Solo superadmin
--    caller-bound (sin filas si no lo es).
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.get_consola_operaciones_for_superadmin(p_caller_id uuid, p_desde date, p_hasta date)
returns table (vertical text, dia date, cantidad bigint, razon text)
language plpgsql stable security definer set search_path = core, pg_temp as $$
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

  -- hoteles
  begin
    return query
      with ev as (select (r.created_at at time zone 'America/Mexico_City')::date as dia from hoteles.reservation r where r.status::text not in ('cancelada', 'cotizada', 'no_show'))
      select 'hoteles'::text, null::date, (select count(*) from ev)::bigint, null::text
      union all
      select 'hoteles'::text, (p_desde + n)::date, (select count(*) from ev where ev.dia = (p_desde + n)::date)::bigint, null::text
      from generate_series(0, p_hasta - p_desde) n;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'hoteles'::text, null::date, null::bigint, 'fuente_no_migrada'::text;
  end;

  -- citas
  begin
    return query
      with ev as (select (a.created_at at time zone 'America/Mexico_City')::date as dia from citas.appointments a where a.status not in ('cancelled', 'no_show'))
      select 'citas'::text, null::date, (select count(*) from ev)::bigint, null::text
      union all
      select 'citas'::text, (p_desde + n)::date, (select count(*) from ev where ev.dia = (p_desde + n)::date)::bigint, null::text
      from generate_series(0, p_hasta - p_desde) n;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'citas'::text, null::date, null::bigint, 'fuente_no_migrada'::text;
  end;

  -- licitaciones
  begin
    return query
      with ev as (
        select (t.created_at at time zone 'America/Mexico_City')::date as dia
        from licitaciones.tender t
        where exists (select 1 from licitaciones.requirement_item ri where ri.tender_id = t.id)
      )
      select 'licitaciones'::text, null::date, (select count(*) from ev)::bigint, null::text
      union all
      select 'licitaciones'::text, (p_desde + n)::date, (select count(*) from ev where ev.dia = (p_desde + n)::date)::bigint, null::text
      from generate_series(0, p_hasta - p_desde) n;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'licitaciones'::text, null::date, null::bigint, 'fuente_no_migrada'::text;
  end;

  -- despachos: sin fuente persistida
  return query select 'despachos'::text, null::date, null::bigint, 'sin_fuente'::text;
end;
$$;
revoke all on function core.get_consola_operaciones_for_superadmin(uuid, date, date) from public, anon;
grant execute on function core.get_consola_operaciones_for_superadmin(uuid, date, date) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 6) core.get_operaciones_por_organizacion_for_superadmin(...): conteos por organización para el Copiloto de superadmin. Solo
--    superadmin completo y caller-bound; sin datos personales. Su comentario (0056) se conserva con `create or replace`.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.get_operaciones_por_organizacion_for_superadmin(
  p_caller_id uuid, p_desde date, p_hasta date, p_hoy date, p_organization_id uuid default null
)
returns table (
  organization_id uuid, vertical text, operaciones bigint, ingresos numeric, escalaciones bigint, abiertos bigint, vencidos bigint, razon text
)
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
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

  -- hoteles
  begin
    return query
      select o.id, 'hoteles'::text, coalesce(op.n, 0)::bigint, coalesce(op.ingresos, 0)::numeric, null::bigint, coalesce(ab.n, 0)::bigint, null::bigint, null::text
        from core.organization o
        left join (
          select r.organization_id, count(*) as n, sum(r.total_amount) as ingresos
            from hoteles.reservation r
           where r.status::text not in ('cancelada', 'cotizada', 'no_show') and (r.created_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
           group by r.organization_id
        ) op on op.organization_id = o.id
        left join (
          select r.organization_id, count(*) as n
            from hoteles.reservation r
           where r.status::text not in ('cancelada', 'cotizada', 'no_show') and r.check_in_date <= p_hoy and r.check_out_date > p_hoy
           group by r.organization_id
        ) ab on ab.organization_id = o.id
       where o.vertical = 'hoteles' and (p_organization_id is null or o.id = p_organization_id);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query
      select o.id, 'hoteles'::text, null::bigint, null::numeric, null::bigint, null::bigint, null::bigint, 'fuente_no_migrada'::text
        from core.organization o where o.vertical = 'hoteles' and (p_organization_id is null or o.id = p_organization_id);
  end;

  -- citas
  begin
    return query
      select o.id, 'citas'::text, coalesce(op.n, 0)::bigint, null::numeric, null::bigint, coalesce(ab.n, 0)::bigint, null::bigint, null::text
        from core.organization o
        left join (
          select a.organization_id, count(*) as n
            from citas.appointments a
           where a.status not in ('cancelled', 'no_show') and (a.created_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
           group by a.organization_id
        ) op on op.organization_id = o.id
        left join (
          select a.organization_id, count(*) as n
            from citas.appointments a
           where a.status in ('pending', 'confirmed') and a.starts_at >= (p_hoy::timestamp at time zone 'America/Mexico_City')
           group by a.organization_id
        ) ab on ab.organization_id = o.id
       where o.vertical = 'citas' and (p_organization_id is null or o.id = p_organization_id);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query
      select o.id, 'citas'::text, null::bigint, null::numeric, null::bigint, null::bigint, null::bigint, 'fuente_no_migrada'::text
        from core.organization o where o.vertical = 'citas' and (p_organization_id is null or o.id = p_organization_id);
  end;

  -- despachos
  begin
    return query
      select o.id, 'despachos'::text, coalesce(op.n, 0)::bigint, null::numeric, null::bigint, coalesce(ab.n, 0)::bigint, coalesce(ab.vencidos, 0)::bigint, null::text
        from core.organization o
        left join (
          select i.organization_id, count(*) as n
            from despachos.invoice i
           where (i.created_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
           group by i.organization_id
        ) op on op.organization_id = o.id
        left join (
          select d.organization_id, count(*) as n, count(*) filter (where d.fecha_limite < p_hoy) as vencidos
            from despachos.fiscal_deadline d
           where d.estado <> 'completado'
           group by d.organization_id
        ) ab on ab.organization_id = o.id
       where o.vertical = 'despachos' and (p_organization_id is null or o.id = p_organization_id);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query
      select o.id, 'despachos'::text, null::bigint, null::numeric, null::bigint, null::bigint, null::bigint, 'fuente_no_migrada'::text
        from core.organization o where o.vertical = 'despachos' and (p_organization_id is null or o.id = p_organization_id);
  end;

  -- licitaciones
  begin
    return query
      select o.id, 'licitaciones'::text, coalesce(op.n, 0)::bigint, null::numeric, null::bigint, coalesce(ab.n, 0)::bigint, null::bigint, null::text
        from core.organization o
        left join (
          select t.organization_id, count(*) as n
            from licitaciones.tender t
           where (t.created_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
           group by t.organization_id
        ) op on op.organization_id = o.id
        left join (
          select t.organization_id, count(*) as n
            from licitaciones.tender t
           where t.submission_deadline >= (p_hoy::timestamp at time zone 'America/Mexico_City')
           group by t.organization_id
        ) ab on ab.organization_id = o.id
       where o.vertical = 'licitaciones' and (p_organization_id is null or o.id = p_organization_id);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query
      select o.id, 'licitaciones'::text, null::bigint, null::numeric, null::bigint, null::bigint, null::bigint, 'fuente_no_migrada'::text
        from core.organization o where o.vertical = 'licitaciones' and (p_organization_id is null or o.id = p_organization_id);
  end;
end;
$$;
revoke all on function core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid) from public, anon;
grant execute on function core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 7) core.get_outbox_dead_message_for_superadmin(uuid, text, uuid): detalle de un mensaje muerto. Solo superadmin caller-bound.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.get_outbox_dead_message_for_superadmin(p_caller_id uuid, p_queue text, p_mensaje_id uuid)
returns table (queue_name text, id uuid, organization_id uuid, organization_name text, channel text, event_type text, payload jsonb, error text, created_at timestamptz)
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  unioned as (
    select 'citas' as queue_name, m.id, m.organization_id, m.channel, m.event_type, m.payload, coalesce(m.last_error, m.last_error_class) as error, m.created_at from citas.messaging_outbox m where m.status = 'dead' and m.id = p_mensaje_id
    union all
    select 'hoteles', m.id, m.organization_id, m.channel, m.event_type, m.payload, m.last_error_class, m.created_at from hoteles.messaging_outbox m where m.status = 'dead' and m.id = p_mensaje_id
    union all
    select 'restaurantes', m.id, m.organization_id, m.channel, m.event_type, m.payload, m.last_error_class, m.created_at from restaurantes.messaging_outbox m where m.status = 'dead' and m.id = p_mensaje_id
    union all
    select 'despachos', m.id, m.organization_id, m.channel, m.event_type, m.payload, m.last_error, m.created_at from despachos.messaging_outbox m where m.status = 'dead' and m.id = p_mensaje_id
    union all
    select 'licitaciones', m.id, m.organization_id, m.channel, m.event_type, m.payload, m.last_error, m.created_at from licitaciones.messaging_outbox m where m.status = 'dead' and m.id = p_mensaje_id
  )
  select u.queue_name, u.id, u.organization_id, o.name, u.channel, u.event_type, u.payload, u.error, u.created_at
  from unioned u
  join core.organization o on o.id = u.organization_id
  where u.queue_name = p_queue and (select ok from authorized);
$$;
revoke all on function core.get_outbox_dead_message_for_superadmin(uuid, text, uuid) from public;
grant execute on function core.get_outbox_dead_message_for_superadmin(uuid, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 8) core.get_outbox_health_for_superadmin(uuid): salud de las colas de salida. Solo superadmin caller-bound.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.get_outbox_health_for_superadmin(p_caller_id uuid)
returns table (
  queue_name text,
  pending_count bigint,
  processing_count bigint,
  sent_count bigint,
  failed_count bigint,
  dead_count bigint,
  oldest_pending_seconds bigint,
  last_sent_at timestamptz
)
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  queues (queue_name) as (
    values ('citas'), ('hoteles'), ('restaurantes'), ('despachos'), ('licitaciones')
  ),
  unioned as (
    select 'citas' as queue_name, status, created_at, null::timestamptz as sent_at from citas.messaging_outbox
    union all
    select 'hoteles', status, created_at, sent_at from hoteles.messaging_outbox
    union all
    select 'restaurantes', status, created_at, sent_at from restaurantes.messaging_outbox
    union all
    select 'despachos', status, created_at, null::timestamptz from despachos.messaging_outbox
    union all
    select 'licitaciones', status, created_at, null::timestamptz from licitaciones.messaging_outbox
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
$$;
revoke all on function core.get_outbox_health_for_superadmin(uuid) from public;
grant execute on function core.get_outbox_health_for_superadmin(uuid) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 9) core.get_outbox_health_for_system(timestamptz, timestamptz): la misma salud para el resumen diario. Solo sesión de sistema.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.get_outbox_health_for_system(p_desde timestamptz, p_hasta timestamptz)
returns table (
  queue_name text,
  pending_count bigint,
  processing_count bigint,
  sent_count bigint,
  failed_count bigint,
  dead_count bigint,
  oldest_pending_seconds bigint,
  last_sent_at timestamptz,
  sent_hoy bigint,
  fallidos_hoy bigint,
  muertos_hoy bigint
)
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'get_outbox_health_for_system es solo para la sesión de sistema' using errcode = '42501';
  end if;

  return query
  with queues (queue_name) as (
    values ('citas'), ('hoteles'), ('restaurantes'), ('despachos'), ('licitaciones')
  ),
  unioned as (
    select 'citas' as queue_name, status, created_at, null::timestamptz as sent_at from citas.messaging_outbox
    union all
    select 'hoteles', status, created_at, sent_at from hoteles.messaging_outbox
    union all
    select 'restaurantes', status, created_at, sent_at from restaurantes.messaging_outbox
    union all
    select 'despachos', status, created_at, null::timestamptz from despachos.messaging_outbox
    union all
    select 'licitaciones', status, created_at, null::timestamptz from licitaciones.messaging_outbox
  ),
  -- Si la propia vertical no tiene columna sent_at (citas/despachos/licitaciones
  -- -- ver el comentario de arriba), `sent_hoy` debe ser `null`, no `0` (que
  -- confundiría "no se sabe" con "cero enviados hoy") -- `bool_and` sobre "esta
  -- fila tiene sent_at no nulo" nunca aplica porque puede que la vertical no
  -- tenga NINGUNA fila; en vez de eso se resuelve por el nombre de cola fijo.
  sent_at_disponible (queue_name, disponible) as (
    values ('citas', false), ('hoteles', true), ('restaurantes', true), ('despachos', false), ('licitaciones', false)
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
    case when d.disponible then coalesce(count(*) filter (where u.status = 'sent' and u.sent_at >= p_desde and u.sent_at < p_hasta), 0)::bigint else null end,
    coalesce(count(*) filter (where u.status = 'failed' and u.created_at >= p_desde and u.created_at < p_hasta), 0)::bigint,
    coalesce(count(*) filter (where u.status = 'dead' and u.created_at >= p_desde and u.created_at < p_hasta), 0)::bigint
  from queues q
  join sent_at_disponible d on d.queue_name = q.queue_name
  left join unioned u on u.queue_name = q.queue_name
  group by q.queue_name, d.disponible
  order by q.queue_name;
end;
$$;
revoke all on function core.get_outbox_health_for_system(timestamptz, timestamptz) from public;
grant execute on function core.get_outbox_health_for_system(timestamptz, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 10) core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer): lista de mensajes muertos. Solo superadmin caller-bound.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.list_outbox_mensajes_muertos_for_superadmin(p_caller_id uuid, p_limit integer default 20)
returns table (queue_name text, id uuid, organization_id uuid, organization_name text, channel text, event_type text, error text, created_at timestamptz)
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  unioned as (
    select 'citas' as queue_name, m.id, m.organization_id, m.channel, m.event_type, coalesce(m.last_error, m.last_error_class) as error, m.created_at from citas.messaging_outbox m where m.status = 'dead'
    union all
    select 'hoteles', m.id, m.organization_id, m.channel, m.event_type, m.last_error_class, m.created_at from hoteles.messaging_outbox m where m.status = 'dead'
    union all
    select 'restaurantes', m.id, m.organization_id, m.channel, m.event_type, m.last_error_class, m.created_at from restaurantes.messaging_outbox m where m.status = 'dead'
    union all
    select 'despachos', m.id, m.organization_id, m.channel, m.event_type, m.last_error, m.created_at from despachos.messaging_outbox m where m.status = 'dead'
    union all
    select 'licitaciones', m.id, m.organization_id, m.channel, m.event_type, m.last_error, m.created_at from licitaciones.messaging_outbox m where m.status = 'dead'
  )
  select u.queue_name, u.id, u.organization_id, o.name, u.channel, u.event_type, u.error, u.created_at
  from unioned u
  join core.organization o on o.id = u.organization_id
  where (select ok from authorized)
  order by u.created_at asc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;
revoke all on function core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer) from public;
grant execute on function core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer) to authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 11) core.org_conteo_vertical(uuid, text, text, date, date): conteo por vertical para la ficha de organización. Security invoker
--    (la llaman funciones security definer de superadmin); sin EXECUTE para public/anon/authenticated.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.org_conteo_vertical(p_org uuid, p_vertical text, p_metrica text, p_desde date, p_hasta date)
returns table (o_cantidad bigint, o_razon text)
language plpgsql stable set search_path = core, pg_temp as $$
declare
  v_desde date := coalesce(p_desde, '-infinity'::date);
  v_hasta date := coalesce(p_hasta, 'infinity'::date);
  v_n bigint;
begin
  begin
    if p_metrica = 'operaciones' then
      if p_vertical = 'restaurantes' then
        select count(*) into v_n from restaurantes.orders x
          where x.organization_id = p_org and x.status <> 'cancelado' and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      elsif p_vertical = 'hoteles' then
        select count(*) into v_n from hoteles.reservation x
          where x.organization_id = p_org and x.status::text not in ('cancelada', 'cotizada', 'no_show') and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      elsif p_vertical = 'citas' then
        select count(*) into v_n from citas.appointments x
          where x.organization_id = p_org and x.status not in ('cancelled', 'no_show') and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      elsif p_vertical = 'despachos' then
        -- 0074: la primera operacion de un despacho es un CFDI importado de alguno de sus clientes (antes: 'sin_fuente', nunca 100 %).
        select count(*) into v_n from despachos.invoice x
          where x.organization_id = p_org and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      elsif p_vertical = 'licitaciones' then
        select count(*) into v_n from licitaciones.tender t
          where t.organization_id = p_org and exists (select 1 from licitaciones.requirement_item ri where ri.tender_id = t.id)
            and (t.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      else
        return query select null::bigint, 'sin_fuente'::text;
        return;
      end if;
    elsif p_metrica = 'conversaciones' then
      if p_vertical = 'restaurantes' then
        select count(*) into v_n from restaurantes.whatsapp_conversations x
          where x.organization_id = p_org and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      elsif p_vertical = 'hoteles' then
        select count(*) into v_n from hoteles.whatsapp_conversations x
          where x.organization_id = p_org and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      elsif p_vertical = 'citas' then
        select count(*) into v_n from citas.whatsapp_conversations x
          where x.organization_id = p_org and (x.created_at at time zone 'America/Mexico_City')::date between v_desde and v_hasta;
      else
        return query select null::bigint, 'sin_whatsapp'::text;
        return;
      end if;
    elsif p_metrica = 'catalogo' then
      if p_vertical = 'restaurantes' then
        select count(*) into v_n from restaurantes.products x where x.organization_id = p_org and x.is_available;
      elsif p_vertical = 'hoteles' then
        select count(*) into v_n from hoteles.room x where x.organization_id = p_org;
      elsif p_vertical = 'citas' then
        select count(*) into v_n from citas.services x where x.organization_id = p_org and x.is_active;
      elsif p_vertical = 'despachos' then
        -- 0074: el "catalogo" de un despacho es su cartera: clientes (core.property) con ficha fiscal (RFC obligatorio en la tabla).
        select count(*) into v_n from despachos.cliente_ficha x where x.organization_id = p_org;
      else
        return query select null::bigint, 'no_aplica'::text;
        return;
      end if;
    elsif p_metrica = 'whatsapp' then
      if p_vertical = 'restaurantes' then
        select (select count(*) from restaurantes.whatsapp_channel_config x where x.organization_id = p_org)
             + (select count(*) from restaurantes.whatsapp_branch_channel x where x.organization_id = p_org) into v_n;
      elsif p_vertical = 'hoteles' then
        select count(*) into v_n from hoteles.whatsapp_channel_config x where x.organization_id = p_org and x.enabled;
      elsif p_vertical = 'citas' then
        select count(*) into v_n from citas.whatsapp_config x where x.organization_id = p_org and x.is_active;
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
$$;
revoke all on function core.org_conteo_vertical(uuid, text, text, date, date) from public, anon, authenticated;

-- -----------------------------------------------------------------------------------------------------------------------
-- 12) core.system_run_retention_purge(uuid, text, boolean, integer): purga diaria por retención (cron). Solo sesión de sistema
--    (`auth.uid() is null`); EXECUTE a authenticated porque es el rol de la sesión de sistema del API.
-- -----------------------------------------------------------------------------------------------------------------------
create or replace function core.system_run_retention_purge(p_org uuid, p_data_class text, p_dry_run boolean default false, p_limit integer default 500)
returns table (out_run_id uuid, out_status text, out_retention_days integer, out_rows_affected integer, out_rows_anonymized integer, out_rows_protected integer)
language plpgsql security definer set search_path = core, restaurantes, pg_temp as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 5000);
  v_dry boolean := coalesce(p_dry_run, false);
  v_class core.retention_class%rowtype;
  v_days integer;
  v_cutoff timestamptz;
  v_affected integer := 0;
  v_anon integer := 0;
  v_protected integer := 0;
  v_status text;
  v_blocked text;
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'system_run_retention_purge: solo para la sesion de sistema' using errcode = '42501';
  end if;
  if not exists (select 1 from core.organization o where o.id = p_org) then
    raise exception 'system_run_retention_purge: la organizacion no existe' using errcode = '22023';
  end if;
  select * into v_class from core.retention_class c where c.data_class = p_data_class;
  if not found then
    raise exception 'system_run_retention_purge: clase de dato desconocida' using errcode = '22023';
  end if;

  select e.out_days into v_days from core._retention_effective(p_org, p_data_class) e;
  v_cutoff := now() - make_interval(days => v_days);

  if v_class.executor <> 'plataforma' then
    v_status := 'sin_ejecutor';
  elsif exists (
    select 1 from core.purge_hold h
     where h.organization_id = p_org and h.released_at is null and (h.data_class is null or h.data_class = p_data_class)
  ) then
    v_status := 'bloqueada';
    v_blocked := 'retencion_legal_activa';
  elsif p_data_class = 'restaurantes_whatsapp_conversaciones' then
    select count(*) into v_protected
      from restaurantes.whatsapp_conversations w
     where w.organization_id = p_org and w.messages <> '[]'::jsonb and w.updated_at < v_cutoff
       and exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = w.organization_id and r.customer_phone = w.phone and r.status in ('recibida', 'en_proceso', 'bloqueada')
       );
    if v_dry then
      select count(*) into v_affected from (
        select 1 from restaurantes.whatsapp_conversations w
         where w.organization_id = p_org and w.messages <> '[]'::jsonb and w.updated_at < v_cutoff
           and not exists (
             select 1 from restaurantes.data_rights_requests r
              where r.organization_id = w.organization_id and r.customer_phone = w.phone and r.status in ('recibida', 'en_proceso', 'bloqueada')
           )
         order by w.updated_at limit v_limit
      ) s;
    else
      with victims as (
        select w.id from restaurantes.whatsapp_conversations w
         where w.organization_id = p_org and w.messages <> '[]'::jsonb and w.updated_at < v_cutoff
           and not exists (
             select 1 from restaurantes.data_rights_requests r
              where r.organization_id = w.organization_id and r.customer_phone = w.phone and r.status in ('recibida', 'en_proceso', 'bloqueada')
           )
         order by w.updated_at limit v_limit
      ), cleared as (
        update restaurantes.whatsapp_conversations w set messages = '[]'::jsonb from victims v where w.id = v.id returning 1
      )
      select count(*) into v_affected from cleared;
    end if;
    v_status := case when v_dry then 'simulacion' else 'ok' end;
  elsif p_data_class = 'restaurantes_voz_transcripciones' then
    select count(*) into v_protected
      from restaurantes.voice_conversation c
     where c.organization_id = p_org and (c.ended_at is not null or c.started_at < now() - interval '1 day') and c.started_at < v_cutoff
       and (exists (select 1 from restaurantes.voice_turn t where t.conversation_id = c.id) or c.caller_hash is not null)
       and exists (
         select 1 from restaurantes.data_rights_requests r
          where r.organization_id = c.organization_id and r.status in ('recibida', 'en_proceso', 'bloqueada')
            and c.caller_hash = encode(sha256(convert_to(regexp_replace(r.customer_phone, '\D', '', 'g'), 'UTF8')), 'hex')
       );
    if v_dry then
      select count(*), count(*) filter (where s.has_hash) into v_affected, v_anon from (
        select c.caller_hash is not null as has_hash
          from restaurantes.voice_conversation c
         where c.organization_id = p_org and (c.ended_at is not null or c.started_at < now() - interval '1 day') and c.started_at < v_cutoff
           and (exists (select 1 from restaurantes.voice_turn t where t.conversation_id = c.id) or c.caller_hash is not null)
           and not exists (
             select 1 from restaurantes.data_rights_requests r
              where r.organization_id = c.organization_id and r.status in ('recibida', 'en_proceso', 'bloqueada')
                and c.caller_hash = encode(sha256(convert_to(regexp_replace(r.customer_phone, '\D', '', 'g'), 'UTF8')), 'hex')
           )
         order by c.started_at limit v_limit
      ) s;
      -- En simulacion rows_affected cuenta llamadas candidatas (no turnos): se documenta en el catalogo.
    else
      with old_calls as (
        select c.id from restaurantes.voice_conversation c
         where c.organization_id = p_org and (c.ended_at is not null or c.started_at < now() - interval '1 day') and c.started_at < v_cutoff
           and (exists (select 1 from restaurantes.voice_turn t where t.conversation_id = c.id) or c.caller_hash is not null)
           and not exists (
             select 1 from restaurantes.data_rights_requests r
              where r.organization_id = c.organization_id and r.status in ('recibida', 'en_proceso', 'bloqueada')
                and c.caller_hash = encode(sha256(convert_to(regexp_replace(r.customer_phone, '\D', '', 'g'), 'UTF8')), 'hex')
           )
         order by c.started_at limit v_limit
      ), del_turns as (
        delete from restaurantes.voice_turn t using old_calls o where t.conversation_id = o.id returning 1
      ), anon as (
        update restaurantes.voice_conversation c set caller_hash = null from old_calls o where c.id = o.id and c.caller_hash is not null returning 1
      )
      select (select count(*) from del_turns), (select count(*) from anon) into v_affected, v_anon;
    end if;
    v_status := case when v_dry then 'simulacion' else 'ok' end;
  else
    v_status := 'sin_ejecutor';
  end if;

  insert into core.purge_run_log (organization_id, data_class, status, retention_days, cutoff_at, rows_affected, rows_anonymized, rows_protected, blocked_reason)
  values (p_org, p_data_class, v_status, v_days, v_cutoff, v_affected, v_anon, v_protected, v_blocked)
  returning id into v_id;

  return query select v_id, v_status, v_days, v_affected, v_anon, v_protected;
end;
$$;
revoke all on function core.system_run_retention_purge(uuid, text, boolean, integer) from public, anon;
grant execute on function core.system_run_retention_purge(uuid, text, boolean, integer) to authenticated;
