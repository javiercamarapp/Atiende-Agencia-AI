-- 0117 -- Salida de emergencia del segundo factor: un superadmin se lo quita a una persona del equipo de una cuenta (perdió el teléfono y sus códigos).
--
-- QUE HACE (aditivo; requiere la 0116):
--   1. core.superadmin_quitar_segundo_factor(caller, organización, persona, motivo): borra el factor y sus códigos de recuperación, anula los retos de
--      acceso de esa persona y escribe el evento, todo en la misma transacción. El trigger de la 0116 apaga staff_user.segundo_factor_activo.
--   2. La bitácora inmutable (core.superadmin_security_event) admite el evento 'org_second_factor_removed'. La lista repite la de la 0053.
--   3. core.list_org_team_for_superadmin agrega a cada miembro `segundoFactorActivo` y `esSuperadmin`. El resto del cuerpo es el de la 0070.
--
-- Justificación de seguridad:
--  * SECURITY DEFINER con search_path fijo; superadmin_require_caller exige auth.uid() = p_caller_id, superadmin de plataforma real y sin rol
--    restringido de finanzas. EXECUTE solo para authenticated; anon y public no lo tienen.
--  * Nadie se lo quita a sí mismo ni a otro superadmin por aquí (42501): si no, una sesión de superadmin robada desactivaría su propia protección.
--  * La persona debe ser miembro de la organización indicada (P0002): la acción siempre queda ligada a una cuenta en la bitácora.
--  * Motivo de 20 a 500 caracteres (22023). La verificación reciente (step-up) la exige la API, sin excepción para quien no
--    tiene su propio factor activo (exigirStepUp obligatorio).
--  * No abre sesión ni cambia la contraseña: la persona sigue necesitando su primer paso.
--  * La lectura no gana alcance: mismos permisos que antes y dos booleanos por miembro, sin secretos.
--
-- Compatibilidad con la base SIN migrar: la función no existe (42883 -> la API responde 503) y la lectura no trae las llaves nuevas (la consola no
-- ofrece el botón). Orden de despliegue: cualquiera.
--
-- REVERSA: drop function if exists core.superadmin_quitar_segundo_factor(uuid, uuid, uuid, text); volver a crear list_org_team_for_superadmin con el
--   cuerpo de la 0070. El CHECK ampliado se queda: la bitácora es inmutable y puede tener ya eventos nuevos.

alter table core.superadmin_security_event drop constraint superadmin_security_event_event_check;
alter table core.superadmin_security_event add constraint superadmin_security_event_event_check check (event in (
  'mfa_enroll_started', 'mfa_activated', 'mfa_verified', 'mfa_failed', 'mfa_locked', 'mfa_replay', 'mfa_reset',
  'switch_set',
  'org_action_requested', 'org_action_executed', 'org_action_cancelled', 'org_action_expired',
  'org_action_approved',
  'org_invite_created', 'org_invite_resent', 'org_invite_revoked',
  'org_second_factor_removed'
));

create or replace function core.superadmin_quitar_segundo_factor(p_caller_id uuid, p_organization_id uuid, p_user_id uuid, p_motivo text)
returns uuid language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_email text;
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_quitar_segundo_factor');
  if char_length(v_motivo) < 20 or char_length(v_motivo) > 500 then
    raise exception 'superadmin_quitar_segundo_factor: motivo obligatorio (de 20 a 500 caracteres)' using errcode = '22023';
  end if;
  if p_user_id = p_caller_id then
    raise exception 'superadmin_quitar_segundo_factor: no puedes quitarte tu propia verificación en dos pasos desde aquí' using errcode = '42501';
  end if;
  -- Bloquea la cuenta: dos superadmins a la vez no escriben dos eventos, y un reto en curso espera a que esto termine.
  select u.email into v_email from core.staff_user u
    where u.id = p_user_id and exists (select 1 from core.membership m where m.user_id = u.id and m.organization_id = p_organization_id)
    for update;
  if not found then
    raise exception 'superadmin_quitar_segundo_factor: esa persona no es parte del equipo de esta cuenta' using errcode = 'P0002';
  end if;
  -- Se mira la tabla: is_platform_superadmin (0012) solo responde por quien llama y para otra persona siempre da false.
  if exists (select 1 from core.platform_superadmin s where s.staff_user_id = p_user_id) then
    raise exception 'superadmin_quitar_segundo_factor: no se puede quitar la verificación en dos pasos a otro superadmin desde aquí' using errcode = '42501';
  end if;
  if not exists (select 1 from core.staff_totp t where t.staff_user_id = p_user_id and t.confirmed_at is not null) then
    raise exception 'superadmin_quitar_segundo_factor: esa persona no tiene activa la verificación en dos pasos' using errcode = '55000';
  end if;
  delete from core.staff_backup_code where staff_user_id = p_user_id;
  delete from core.staff_totp where staff_user_id = p_user_id;
  delete from core.reto_acceso where staff_user_id = p_user_id;
  insert into core.superadmin_security_event (area, event, actor_user_id, target_user_id, organization_id, detail)
  values ('org', 'org_second_factor_removed', p_caller_id, p_user_id, p_organization_id,
    jsonb_build_object('email', core.mask_email(v_email), 'motivo', v_motivo));
  return p_user_id;
end;
$$;
revoke all on function core.superadmin_quitar_segundo_factor(uuid, uuid, uuid, text) from public, anon;
grant execute on function core.superadmin_quitar_segundo_factor(uuid, uuid, uuid, text) to authenticated;

create or replace function core.list_org_team_for_superadmin(p_caller_id uuid, p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = core, pg_temp as $$
declare
  v_vertical text;
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return null;
  end if;
  select o.vertical into v_vertical from core.organization o where o.id = p_organization_id;
  if v_vertical is null then
    return null;
  end if;
  return jsonb_build_object(
    'vertical', v_vertical,
    'miembros', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', m.user_id, 'correo', core.mask_email(u.email), 'rol', m.vertical_role, 'platformRole', m.platform_role,
        'propertyIds', to_jsonb(m.property_ids), 'altaEn', m.created_at,
        'segundoFactorActivo', u.segundo_factor_activo, 'esSuperadmin',
        exists (select 1 from core.platform_superadmin s where s.staff_user_id = u.id)) order by m.created_at, u.email)
      from core.membership m join core.staff_user u on u.id = m.user_id
      where m.organization_id = p_organization_id), '[]'::jsonb),
    'invitaciones', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'correo', core.mask_email(i.email), 'rol', i.vertical_role, 'platformRole', i.platform_role,
        'propertyIds', to_jsonb(i.property_ids), 'creadaEn', i.created_at, 'venceEn', i.expires_at, 'vencida', i.expires_at <= now()) order by i.created_at desc)
      from core.staff_invite i
      where i.organization_id = p_organization_id and i.status = 'pending'), '[]'::jsonb),
    'sucursales', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.name, 'estado', p.status) order by p.name)
      from core.property p where p.organization_id = p_organization_id), '[]'::jsonb)
  );
end;
$$;
revoke all on function core.list_org_team_for_superadmin(uuid, uuid) from public, anon;
grant execute on function core.list_org_team_for_superadmin(uuid, uuid) to authenticated;
