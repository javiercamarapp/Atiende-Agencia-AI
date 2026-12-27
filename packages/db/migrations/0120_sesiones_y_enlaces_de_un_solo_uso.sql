-- 0120 -- Sesiones y enlaces de un solo uso: un refresh token se gasta en un paso, y un corte de sesiones alcanza a los enlaces pendientes.
--
-- QUE HACE:
--   1. core.consumir_refresh_token (nueva): gasta el token y dice si era la primera vez. Si vuelve a presentarse uno ya gastado hace rato, deja sin efecto
--      todo lo que descienda de ese inicio de sesion (la «familia» que lleva el propio token firmado).
--   2. core.consume_magic_link_token, core.consume_auth_exchange_code (0108) y core.consume_password_reset_token (0026): rechazan lo emitido antes del
--      ultimo corte de sesiones de la cuenta.
--   3. core.chofer_login_puede_solicitar (0059): los topes se evaluan antes que el bloqueo y hay un tope diario de codigos equivocados por numero.
--   4. core.record_billing_webhook_event (0018) y core.record_authz_audit_denial (0021): el tope comun de cada bitacora ya no se agota con lo que un solo
--      origen sin permisos puede provocar.
--
-- Justificacion de seguridad:
--  * Todas siguen siendo SECURITY DEFINER con search_path fijo y solo de sistema (auth.uid() nulo); EXECUTE para authenticated porque la sesion de sistema
--    corre con ese rol. Nada para public ni anon.
--  * La API ya aplica (1) y (2) sin esta migracion (apps/api/src/corte-sesiones.ts y PostgresCoreRepository.consumirRefreshToken); aqui quedan junto al dato.
--  * Las respuestas no dicen por que se rechazo un enlace.
--
-- Compatibilidad: codigo viejo y nuevo funcionan con y sin ella. Orden de despliegue: cualquiera.
--
-- REVERSA: drop function core.consumir_refresh_token(uuid, uuid, timestamptz, uuid); volver a crear las demas con su cuerpo anterior (0108, 0026, 0059,
--   0018 y 0021).

create function core.consumir_refresh_token(p_jti uuid, p_user_id uuid, p_expires_at timestamptz, p_familia uuid)
returns text
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_revocado timestamptz;
begin
  if auth.uid() is not null then
    raise exception 'consumir_refresh_token: solo la sesion de sistema' using errcode = '42501';
  end if;
  if p_familia is not null and exists (select 1 from core.revoked_refresh_token r where r.jti = p_familia) then
    return 'repetido';
  end if;
  insert into core.revoked_refresh_token (jti, user_id, expires_at) values (p_jti, p_user_id, p_expires_at)
  on conflict (jti) do nothing;
  if found then
    return 'ok';
  end if;
  select r.revoked_at into v_revocado from core.revoked_refresh_token r where r.jti = p_jti;
  -- Dos pestanas renovando a la vez: tampoco reciben sesion, pero no es motivo para cerrar la de la otra.
  if v_revocado > now() - interval '30 seconds' then
    return 'reciente';
  end if;
  if p_familia is not null then
    insert into core.revoked_refresh_token (jti, user_id, expires_at) values (p_familia, p_user_id, now() + interval '1 year')
    on conflict (jti) do nothing;
  end if;
  return 'repetido';
end;
$$;
revoke all on function core.consumir_refresh_token(uuid, uuid, timestamptz, uuid) from public, anon;
grant execute on function core.consumir_refresh_token(uuid, uuid, timestamptz, uuid) to authenticated;

create or replace function core.consume_magic_link_token(p_token_hash text)
returns setof core.staff_user
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'consume_magic_link_token: solo la sesion de sistema' using errcode = '42501';
  end if;
  return query
    with consumido as (
      update core.magic_link_token t
      set status = 'used', used_at = now()
      where token_hash = p_token_hash and status = 'pending' and expires_at > now()
        and not exists (
          -- Emitido antes del ultimo corte de sesiones (cambio de contrasena, «cerrar todas», baja): ya no abre nada.
          select 1 from core.staff_user cortado where cortado.id = t.staff_user_id and t.created_at < cortado.sessions_revoked_at
        )
      returning staff_user_id
    )
    select su.* from core.staff_user su join consumido c on c.staff_user_id = su.id;
end;
$$;

create or replace function core.consume_auth_exchange_code(p_code_hash text)
returns setof core.staff_user
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'consume_auth_exchange_code: solo la sesion de sistema' using errcode = '42501';
  end if;
  return query
    with consumido as (
      update core.auth_exchange_code t
      set status = 'used', used_at = now()
      where code_hash = p_code_hash and status = 'pending' and expires_at > now()
        and not exists (
          -- Emitido antes del ultimo corte de sesiones (cambio de contrasena, «cerrar todas», baja): ya no abre nada.
          select 1 from core.staff_user cortado where cortado.id = t.staff_user_id and t.created_at < cortado.sessions_revoked_at
        )
      returning staff_user_id
    )
    select su.* from core.staff_user su join consumido c on c.staff_user_id = su.id;
end;
$$;

create or replace function core.consume_password_reset_token(p_token_hash text, p_new_password_hash text)
returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  v_staff uuid;
begin
  if auth.uid() is not null then
    raise exception 'consume_password_reset_token: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_new_password_hash is null or p_new_password_hash !~ '^scrypt\$' then
    raise exception 'consume_password_reset_token: hash invalido' using errcode = '22023';
  end if;
  update core.password_reset_token t
     set used_at = now()
   where token_hash = p_token_hash and used_at is null and expires_at > now()
     and not exists (
       -- Emitido antes del ultimo corte de sesiones (cambio de contrasena, «cerrar todas», baja): ya no abre nada.
       select 1 from core.staff_user cortado where cortado.id = t.staff_user_id and t.created_at < cortado.sessions_revoked_at
     )
   returning staff_user_id into v_staff;
  if v_staff is null then
    return null;
  end if;
  update core.staff_user
     set password_hash = p_new_password_hash,
         sessions_revoked_at = date_trunc('second', now()),
         email_verified_at = coalesce(email_verified_at, now())
   where id = v_staff;
  update core.password_reset_token set used_at = now() where staff_user_id = v_staff and used_at is null;
  return v_staff;
end;
$$;

create or replace function core.chofer_login_puede_solicitar(
  p_telefono_hash text, p_ip_hash text, p_max_telefono int, p_max_ip int, p_ventana_segundos int, p_bloqueo_segundos int
) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  v_tel int;
  v_ip int;
  v_agotados int;
  v_fallos int;
begin
  if auth.uid() is not null then
    raise exception 'chofer_login_puede_solicitar: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_max_telefono < 1 or p_max_ip < 1 or p_ventana_segundos < 1 or p_bloqueo_segundos < 1 then
    raise exception 'parametros de limite invalidos' using errcode = '22023';
  end if;
  -- Higiene acotada: purga como maximo 50 eventos de mas de 30 dias por llamada.
  delete from core.chofer_login_evento where id in (select id from core.chofer_login_evento where created_at < now() - interval '30 days' limit 50);
  perform pg_advisory_xact_lock(hashtextextended(p_telefono_hash, 0));

  -- Los topes van ANTES del bloqueo y cuentan tambien las solicitudes bloqueadas: un numero con cuenta y uno sin ella reciben lo mismo en la misma
  -- peticion.
  select count(*) into v_tel from core.chofer_login_evento
    where telefono_hash = p_telefono_hash and tipo in ('solicitud', 'solicitud_bloqueada') and created_at > now() - make_interval(secs => p_ventana_segundos);
  if p_ip_hash is not null then
    select count(*) into v_ip from core.chofer_login_evento
      where ip_hash = p_ip_hash and tipo in ('solicitud', 'solicitud_bloqueada') and created_at > now() - make_interval(secs => p_ventana_segundos);
  else
    v_ip := 0;
  end if;
  -- Codigos equivocados de TODO el dia contra ese numero, sin importar cuantos codigos se hayan pedido. Se cuenta igual tenga o no cuenta.
  select count(*) into v_fallos from core.chofer_login_evento
    where telefono_hash = p_telefono_hash and tipo in ('verificacion_fallo', 'codigo_agotado') and created_at > now() - interval '24 hours';
  if v_tel >= p_max_telefono or v_ip >= p_max_ip or v_fallos >= 30 then
    insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash) values ('solicitud_limitada', p_telefono_hash, p_ip_hash);
    return 'limitado';
  end if;

  select count(*) into v_agotados from core.chofer_login_evento
    where telefono_hash = p_telefono_hash and tipo = 'codigo_agotado' and created_at > now() - make_interval(secs => p_bloqueo_segundos);
  if v_agotados >= 2 then
    insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash) values ('solicitud_bloqueada', p_telefono_hash, p_ip_hash);
    return 'bloqueado';
  end if;

  insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash) values ('solicitud', p_telefono_hash, p_ip_hash);
  return 'ok';
end;
$$;

create or replace function core.record_billing_webhook_event(
  p_provider_event_id text,
  p_event_type text,
  p_organization_id uuid,
  p_result text,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_rechazos_recientes bigint;
begin
  if auth.uid() is not null then
    raise exception 'record_billing_webhook_event es solo para la sesión de sistema' using errcode = '42501';
  end if;

  if p_result not in ('procesado', 'ignorado', 'rechazado', 'error') then
    raise exception 'record_billing_webhook_event: result inválido: %', p_result;
  end if;

  -- Organización desconocida/borrada entre el momento del evento y este
  -- INSERT -> se guarda `null` (nunca se lanza por una FK rota: esta escritura
  -- es best-effort, ver el comentario de cabecera arriba).
  if p_organization_id is not null and not exists (select 1 from core.organization where id = p_organization_id) then
    p_organization_id := null;
  end if;

  -- El tope es solo para lo que cualquiera puede provocar (firma que no verifica); un rechazo posterior a la firma siempre queda registrado.
  if p_result = 'rechazado' and p_reason = 'firma_invalida' then
    select count(*) into v_rechazos_recientes
    from core.billing_webhook_log
    where result = 'rechazado' and reason = 'firma_invalida' and created_at > now() - interval '1 minute';
    if v_rechazos_recientes >= 200 then
      return;
    end if;
  end if;

  insert into core.billing_webhook_log (provider_event_id, event_type, organization_id, result, reason)
  values (p_provider_event_id, p_event_type, p_organization_id, p_result, p_reason);
end;
$$;

create or replace function core.record_authz_audit_denial(
  p_actor_user_id uuid,
  p_actor_ip text,
  p_organization_id uuid,
  p_action text,
  p_route text,
  p_method text,
  p_decision text,
  p_reason text,
  p_metadata jsonb,
  p_occurred_at timestamptz
)
returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  v_id uuid;
  v_recent_count bigint;
  -- Ventana móvil + tope del punto "Tope defensivo" de la cabecera de esta
  -- migración -- ~500 filas/minuto sostenidas en el peor caso, muy por
  -- encima de cualquier ráfaga real (el rate-limiter de `requireAdminAccess`
  -- ya acota a 30/5min POR actor+ruta), pero con un techo duro para que
  -- ningún volumen de actores/rutas distintos en paralelo pueda llenar la
  -- tabla sin límite.
  c_window_minutes constant int := 10;
  c_max_per_window constant bigint := 5000;
  -- Por persona (o por IP si no hay sesion): una sola cuenta no puede agotar el tope comun y tapar los intentos de las demas.
  c_max_per_actor constant bigint := 200;
begin
  if auth.uid() is not null then
    raise exception 'record_authz_audit_denial: solo puede invocarse desde una sesión de sistema (auth.uid() debe ser NULL)' using errcode = '28000';
  end if;

  if p_decision is null or p_decision not in ('allowed', 'denied') then
    raise exception 'record_authz_audit_denial: decision invalida (esperaba allowed|denied)' using errcode = '22023';
  end if;
  if p_reason is not null and p_reason not in ('insufficient_role', 'route_not_mapped', 'rate_limited', 'no_membership') then
    raise exception 'record_authz_audit_denial: reason invalido' using errcode = '22023';
  end if;

  select count(*) into v_recent_count
  from core.authz_audit_log
  where occurred_at > now() - make_interval(mins => c_window_minutes)
    and (case when p_actor_user_id is not null then actor_user_id = p_actor_user_id else actor_user_id is null and actor_ip is not distinct from left(p_actor_ip, 64) end);
  if v_recent_count >= c_max_per_actor then
    return null;
  end if;

  select count(*) into v_recent_count
  from core.authz_audit_log
  where occurred_at > now() - make_interval(mins => c_window_minutes);
  if v_recent_count >= c_max_per_window then
    return null;
  end if;

  insert into core.authz_audit_log (
    actor_user_id, actor_ip, organization_id, action, route, method, decision, reason, metadata, occurred_at
  )
  values (
    p_actor_user_id,
    left(p_actor_ip, 64),
    p_organization_id,
    left(coalesce(p_action, ''), 100),
    left(coalesce(p_route, ''), 300),
    left(coalesce(p_method, ''), 10),
    p_decision,
    p_reason,
    coalesce(p_metadata, '{}'::jsonb),
    coalesce(p_occurred_at, now())
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function core.consume_magic_link_token(text) from public, anon;
grant execute on function core.consume_magic_link_token(text) to authenticated;
revoke all on function core.consume_auth_exchange_code(text) from public, anon;
grant execute on function core.consume_auth_exchange_code(text) to authenticated;
revoke all on function core.consume_password_reset_token(text, text) from public, anon;
grant execute on function core.consume_password_reset_token(text, text) to authenticated;
revoke all on function core.chofer_login_puede_solicitar(text, text, int, int, int, int) from public, anon;
grant execute on function core.chofer_login_puede_solicitar(text, text, int, int, int, int) to authenticated;
revoke all on function core.record_billing_webhook_event(text, text, uuid, text, text) from public, anon;
grant execute on function core.record_billing_webhook_event(text, text, uuid, text, text) to authenticated;
revoke all on function core.record_authz_audit_denial(uuid, text, uuid, text, text, text, text, text, jsonb, timestamptz) from public, anon;
grant execute on function core.record_authz_audit_denial(uuid, text, uuid, text, text, text, text, text, jsonb, timestamptz) to authenticated;
