-- 0119 -- Una invitación vale lo que vale hoy quien la creó, y aceptarla nunca cambia el acceso de quien ya es parte del equipo.
--
-- QUE HACE (mismas firmas y mismos permisos; solo cambian los cuerpos):
--   1. core.accept_staff_invite (última definición: 0108): rechaza la invitación si quien la creó ya no podría crearla (dejó el equipo, bajó de rango o
--      sus sucursales ya no cubren las de la invitación), salvo que sea superadmin de plataforma. Si la persona ya es miembro, su rol y sus
--      sucursales no se tocan (antes se sobrescribían con los de la invitación).
--   2. core.remove_membership (0024) y core.update_membership_role (0007): en la misma transacción revocan las invitaciones pendientes dirigidas a esa
--      persona y las que creó y ya no podría crear; un administrador de sucursal solo actúa sobre personal de sus sucursales.
--   3. core.revocar_invitaciones_de_persona: la parte común de (2), interna.
--
-- Justificación de seguridad:
--  * La API ya aplica estas reglas (apps/api/src/routes/auth.ts y admin-staff.ts) y funciona igual sin esta migración; aquí quedan junto al dato, sin
--    ventana entre leer y escribir, y también para invitaciones cuyo creador salió ANTES de desplegar ese código.
--  * SECURITY DEFINER con search_path fijo. accept_staff_invite sigue siendo solo de sistema (auth.uid() nulo); las otras dos siguen atadas a auth.uid().
--    EXECUTE solo para authenticated; la auxiliar no se concede a nadie: solo la llaman funciones del mismo dueño.
--  * El rechazo usa el mismo P0001 y el mismo texto que una invitación vencida: no dice por qué.
--  * Que la persona invitada sea quien dice ser (sesión de su cuenta si ya existe) lo exige la API: la función no conoce la sesión.
--  * Bloqueos: primero las invitaciones y después las membresías, en las tres funciones, para no cruzarse. La fila de la organización se bloquea antes
--    de leer rangos: dos dueños que se degradan a la vez no pueden dejarla sin dueño.
--
-- Compatibilidad: código viejo y nuevo funcionan con y sin ella. Orden de despliegue: cualquiera.
--
-- REVERSA: volver a crear accept_staff_invite (0108), remove_membership (0024) y update_membership_role (0007);
--   drop function core.revocar_invitaciones_de_persona(uuid, uuid, text).

create or replace function core.revocar_invitaciones_de_persona(p_organization_id uuid, p_user_id uuid, p_nuevo_rol text)
returns void
language sql
security definer
set search_path = core, pg_temp
as $$
  -- p_nuevo_rol null = deja la organización. Solo owner y admin invitan, y nunca por encima de su rango: basta con distinguir esos dos.
  update core.staff_invite i
    set status = 'revoked'
    where i.organization_id = p_organization_id
      and i.status = 'pending'
      and (
        lower(i.email) = (select lower(su.email) from core.staff_user su where su.id = p_user_id)
        or (i.invited_by = p_user_id
            and coalesce(p_nuevo_rol, '') <> 'owner'
            and (coalesce(p_nuevo_rol, '') <> 'admin' or i.platform_role = 'owner'))
      );
$$;

create or replace function core.accept_staff_invite(
  p_token_hash text,
  p_full_name text,
  p_password_hash text
)
returns table (
  staff_id uuid,
  email text,
  organization_id uuid,
  vertical text,
  platform_role text,
  vertical_role text,
  property_ids uuid[]
)
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
declare
  v_invite core.staff_invite%rowtype;
  v_staff_id uuid;
  v_rol_invitador text;
  v_sucursales_invitador uuid[];
begin
  if auth.uid() is not null then
    raise exception 'accept_staff_invite: solo la sesion de sistema' using errcode = '42501';
  end if;

  select * into v_invite from core.staff_invite where token_hash = p_token_hash for update;
  if not found or v_invite.status <> 'pending' or v_invite.expires_at < now() then
    raise exception 'invitación inválida, ya usada/revocada, o expirada' using errcode = 'P0001';
  end if;

  select m.platform_role, m.property_ids into v_rol_invitador, v_sucursales_invitador
    from core.membership m
    where m.organization_id = v_invite.organization_id and m.user_id = v_invite.invited_by
    for share;
  if not coalesce(
       (v_rol_invitador = 'owner' or (v_rol_invitador = 'admin' and v_invite.platform_role <> 'owner'))
       and (v_sucursales_invitador is null or v_invite.property_ids <@ v_sucursales_invitador),
       false)
     and not exists (select 1 from core.platform_superadmin s where s.staff_user_id = v_invite.invited_by)
  then
    raise exception 'invitación inválida, ya usada/revocada, o expirada' using errcode = 'P0001';
  end if;

  if p_full_name is null or length(trim(p_full_name)) = 0 then
    raise exception 'full_name requerido' using errcode = 'P0001';
  end if;
  if p_password_hash is null or length(p_password_hash) = 0 then
    raise exception 'password_hash requerido' using errcode = 'P0001';
  end if;

  select id into v_staff_id from core.staff_user where core.staff_user.email = v_invite.email;
  if v_staff_id is null then
    insert into core.staff_user (email, password_hash, full_name, created_via, email_verified_at)
    values (v_invite.email, p_password_hash, p_full_name, 'invite', now())
    returning id into v_staff_id;
  end if;

  insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role)
  values (v_staff_id, v_invite.organization_id, v_invite.property_ids, v_invite.platform_role, v_invite.vertical_role)
  on conflict (user_id, organization_id) do nothing;

  update core.staff_invite
    set status = 'accepted', accepted_at = now(), accepted_by = v_staff_id
    where id = v_invite.id;

  return query
    select v_staff_id, v_invite.email, v_invite.organization_id, o.vertical, m.platform_role, m.vertical_role, m.property_ids
    from core.organization o
    join core.membership m on m.organization_id = o.id and m.user_id = v_staff_id
    where o.id = v_invite.organization_id;
end;
$$;

create or replace function core.remove_membership(
  p_organization_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_caller_role text;
  v_target_role text;
  v_caller_props uuid[];
  v_target_props uuid[];
  v_rank_caller int;
  v_rank_target int;
  v_owner_count int;
begin
  if p_target_user_id = auth.uid() then
    raise exception 'no puedes darte de baja a ti mismo' using errcode = 'P0001';
  end if;

  perform 1 from core.organization o where o.id = p_organization_id for no key update;

  select m.platform_role, m.property_ids into v_caller_role, v_caller_props
    from core.membership m
    where m.organization_id = p_organization_id and m.user_id = auth.uid();
  if v_caller_role is null then
    raise exception 'no perteneces a esta organización' using errcode = 'P0001';
  end if;

  select m.platform_role, m.property_ids into v_target_role, v_target_props
    from core.membership m
    where m.organization_id = p_organization_id and m.user_id = p_target_user_id;
  if v_target_role is null then
    raise exception 'el staff indicado no pertenece a esta organización' using errcode = 'P0001';
  end if;

  v_rank_caller := case v_caller_role when 'owner' then 4 when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end;
  v_rank_target := case v_target_role when 'owner' then 4 when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end;

  if v_rank_caller < 3 then
    raise exception 'tu rol no alcanza para dar de baja a un staff' using errcode = 'P0001';
  end if;
  if v_rank_caller < v_rank_target then
    raise exception 'no puedes dar de baja a alguien con más alcance que el tuyo' using errcode = 'P0001';
  end if;
  if v_caller_props is not null and not coalesce(v_target_props <@ v_caller_props, false) then
    raise exception 'solo puedes dar de baja a personal de tus sucursales' using errcode = 'P0001';
  end if;

  if v_target_role = 'owner' then
    select count(*) into v_owner_count
      from core.membership m
      where m.organization_id = p_organization_id and m.platform_role = 'owner';
    if v_owner_count <= 1 then
      raise exception 'no puedes dejar la organización sin ningún owner' using errcode = 'P0001';
    end if;
  end if;

  perform core.revocar_invitaciones_de_persona(p_organization_id, p_target_user_id, null);
  delete from core.membership m
    where m.organization_id = p_organization_id and m.user_id = p_target_user_id;
end;
$$;

create or replace function core.update_membership_role(
  p_organization_id uuid,
  p_target_user_id uuid,
  p_new_platform_role text,
  p_new_vertical_role text
)
returns table (
  user_id uuid,
  email text,
  full_name text,
  platform_role text,
  vertical_role text,
  property_ids uuid[]
)
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_caller_role text;
  v_target_role text;
  v_caller_props uuid[];
  v_target_props uuid[];
  v_rank_caller int;
  v_rank_target_current int;
  v_rank_target_new int;
begin
  if p_new_platform_role not in ('owner','admin','member','viewer') then
    raise exception 'platform_role inválido' using errcode = 'P0001';
  end if;

  if p_target_user_id = auth.uid() then
    raise exception 'no puedes cambiar tu propio rol' using errcode = 'P0001';
  end if;

  perform 1 from core.organization o where o.id = p_organization_id for no key update;

  select m.platform_role, m.property_ids into v_caller_role, v_caller_props
    from core.membership m
    where m.organization_id = p_organization_id and m.user_id = auth.uid();
  if v_caller_role is null then
    raise exception 'no perteneces a esta organización' using errcode = 'P0001';
  end if;

  select m.platform_role, m.property_ids into v_target_role, v_target_props
    from core.membership m
    where m.organization_id = p_organization_id and m.user_id = p_target_user_id;
  if v_target_role is null then
    raise exception 'el staff indicado no pertenece a esta organización' using errcode = 'P0001';
  end if;

  v_rank_caller := case v_caller_role when 'owner' then 4 when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end;
  v_rank_target_current := case v_target_role when 'owner' then 4 when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end;
  v_rank_target_new := case p_new_platform_role when 'owner' then 4 when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end;

  if v_rank_caller < 3 then
    raise exception 'tu rol no alcanza para cambiar roles de staff' using errcode = 'P0001';
  end if;
  if v_rank_caller < v_rank_target_current or v_rank_caller < v_rank_target_new then
    raise exception 'no puedes cambiar el rol de alguien con más alcance que el tuyo, ni asignar un rol por encima del tuyo' using errcode = 'P0001';
  end if;
  if v_caller_props is not null and not coalesce(v_target_props <@ v_caller_props, false) then
    raise exception 'solo puedes cambiar el rol del personal de tus sucursales' using errcode = 'P0001';
  end if;

  perform core.revocar_invitaciones_de_persona(p_organization_id, p_target_user_id, p_new_platform_role);
  update core.membership m
    set platform_role = p_new_platform_role, vertical_role = p_new_vertical_role
    where m.organization_id = p_organization_id and m.user_id = p_target_user_id;

  return query
    select su.id, su.email, su.full_name, m.platform_role, m.vertical_role, m.property_ids
    from core.membership m
    join core.staff_user su on su.id = m.user_id
    where m.organization_id = p_organization_id and m.user_id = p_target_user_id;
end;
$$;

revoke all on function core.revocar_invitaciones_de_persona(uuid, uuid, text) from public, anon, authenticated;
revoke all on function core.accept_staff_invite(text, text, text) from public, anon;
grant execute on function core.accept_staff_invite(text, text, text) to authenticated;
revoke all on function core.remove_membership(uuid, uuid) from public, anon;
grant execute on function core.remove_membership(uuid, uuid) to authenticated;
revoke all on function core.update_membership_role(uuid, uuid, text, text) from public, anon;
grant execute on function core.update_membership_role(uuid, uuid, text, text) to authenticated;
