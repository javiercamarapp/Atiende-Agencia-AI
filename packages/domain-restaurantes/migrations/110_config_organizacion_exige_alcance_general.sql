-- Configuracion de TODA la organizacion: exige alcance de toda la organizacion tambien en la base. Endurecimiento / defensa en profundidad.
--
-- `restaurantes.privacy_config` (030) y `restaurantes.cliente_politica` (049) guardan UNA fila por organizacion: retencion de conversaciones y
-- de voz, consentimiento de grabacion, enlace del aviso de privacidad, y la politica de reincidencia de clientes. Sus funciones de escritura
-- comprobaban solo el rol (owner/admin). Un administrador con membresia ACOTADA a algunas sucursales (`core.membership.property_ids` no nulo)
-- gobierna solo esas sucursales: no debe cambiar una fila que rige a todas. El API ya lo exige (`assertAdminGeneral`); esta migracion pone la
-- misma regla en la base, para que no dependa de una sola capa.
--
-- Unico cambio respecto de las definiciones vigentes (030 y 049, que ninguna migracion posterior redefine): ademas del rol, la membresia del
-- actor debe tener `property_ids is null`. Firma, cuerpo, validaciones, SQLSTATE y GRANTs quedan identicos.
--
-- Justificacion de seguridad:
--   * restaurantes.update_privacy_config / restaurantes.cliente_politica_guardar: siguen siendo security definer con `set search_path` fijo;
--     el actor sale de auth.uid() (nunca de un parametro) y debe ser owner/admin de LA organizacion pedida CON alcance de toda la organizacion.
--     El rechazo conserva el SQLSTATE 42501 que el API ya traduce a 403. REVOKE de public y anon; GRANT solo a `authenticated` (igual que antes).
--   * No se toca ninguna tabla, policy ni GRANT de columna.
--
-- Orden de despliegue: CUALQUIER ORDEN. El TypeScript no depende de esta migracion: el control de alcance del API corre antes de llamar a la
-- funcion, y con la base sin migrar la funcion anterior sigue aceptando al owner/admin general exactamente igual.

create or replace function restaurantes.update_privacy_config(
  p_organization_id uuid,
  p_responsible_name text,
  p_notice_url text,
  p_notice_version text,
  p_conversation_retention_days integer,
  p_voice_retention_days integer,
  p_recording_consent_required boolean
)
returns table (out_organization_id uuid)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_acotado boolean;
begin
  if v_actor is null then
    raise exception 'restaurantes.update_privacy_config: requiere un actor autenticado' using errcode = '28000';
  end if;
  select m.vertical_role, m.property_ids is not null into v_role, v_acotado
    from core.membership m
   where m.organization_id = p_organization_id and m.user_id = v_actor;
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'restaurantes.update_privacy_config: solo owner/admin de la organizacion' using errcode = '42501';
  end if;
  if v_acotado then
    raise exception 'restaurantes.update_privacy_config: requiere acceso a todas las sucursales de la organizacion' using errcode = '42501';
  end if;

  insert into restaurantes.privacy_config as c (
    organization_id, responsible_name, notice_url, notice_version, conversation_retention_days, voice_retention_days, recording_consent_required, updated_by, updated_at
  ) values (
    p_organization_id, nullif(btrim(p_responsible_name), ''), nullif(btrim(p_notice_url), ''), coalesce(p_notice_version, 'v1'),
    coalesce(p_conversation_retention_days, 180), coalesce(p_voice_retention_days, 30),
    coalesce(p_recording_consent_required, true), v_actor, now()
  )
  on conflict (organization_id) do update set
    responsible_name = excluded.responsible_name,
    notice_url = excluded.notice_url,
    notice_version = excluded.notice_version,
    conversation_retention_days = excluded.conversation_retention_days,
    voice_retention_days = excluded.voice_retention_days,
    recording_consent_required = excluded.recording_consent_required,
    updated_by = excluded.updated_by,
    updated_at = now();

  return query select p_organization_id;
end;
$$;

revoke all on function restaurantes.update_privacy_config(uuid, text, text, text, integer, integer, boolean) from public, anon;
grant execute on function restaurantes.update_privacy_config(uuid, text, text, text, integer, integer, boolean) to authenticated;

create or replace function restaurantes.cliente_politica_guardar(p_organization_id uuid, p_umbral integer, p_ventana_dias integer)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_acotado boolean;
begin
  if v_actor is null then
    raise exception 'cliente_politica_guardar: requiere un actor autenticado' using errcode = '28000';
  end if;
  select m.vertical_role, m.property_ids is not null into v_role, v_acotado from core.membership m where m.organization_id = p_organization_id and m.user_id = v_actor;
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'cliente_politica_guardar: solo owner/admin de la organizacion' using errcode = '42501';
  end if;
  if v_acotado then
    raise exception 'cliente_politica_guardar: requiere acceso a todas las sucursales de la organizacion' using errcode = '42501';
  end if;
  if p_umbral is null or p_umbral < 0 or p_umbral > 20 or p_ventana_dias is null or p_ventana_dias < 7 or p_ventana_dias > 365 then
    raise exception 'umbral (0 a 20) o ventana (7 a 365 dias) fuera de rango' using errcode = '22023';
  end if;
  insert into restaurantes.cliente_politica as p (organization_id, umbral_no_recogidos, ventana_dias, updated_by, updated_at)
  values (p_organization_id, p_umbral, p_ventana_dias, v_actor, now())
  on conflict (organization_id) do update
    set umbral_no_recogidos = excluded.umbral_no_recogidos, ventana_dias = excluded.ventana_dias, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('umbral_no_recogidos', p_umbral, 'ventana_dias', p_ventana_dias);
end;
$$;
revoke all on function restaurantes.cliente_politica_guardar(uuid, integer, integer) from public, anon;
grant execute on function restaurantes.cliente_politica_guardar(uuid, integer, integer) to authenticated;
