-- 0108_guardia_sistema_facturacion_y_tokens.sql — Siete funciones de solo sistema rechazan una sesión de usuario.
--
-- Hallazgo (auditoría del 21-dic-2026): estas funciones `security definer` conceden EXECUTE a `authenticated` (la API se conecta con ese
-- rol y `sub` vacío, así que el permiso es necesario), pero no comprobaban quién llama. Con un JWT de usuario y el esquema `core`
-- expuesto por la API REST de Supabase, se podía sellar el orden de una entidad de facturación o marcar como visto un evento del
-- webhook de cobro (el evento real se ignoraría después).
--
-- Cierre: la misma guardia que core.registro_autoservicio_completar (0077): `auth.uid()` no nulo -> 42501. No cambia firmas, tipos de
-- retorno, permisos ni el resultado para la sesión de sistema. Las que eran `language sql` pasan a plpgsql, que permite `raise`.
--
-- Compatibilidad: ProductionCoreRepository ya abre las siete con `userId: null`; no hay cambio de código que desplegar antes o después.
-- Cómo revertir: reaplicar las definiciones de 0003, 0008_auth_exchange_code, 0009_magic_link_login y 0009_billing_saas_schema y
--   0053_superadmin_alta_equipo.
-- Verificación: scripts/verify-guardia-sistema-core/ (Postgres real, en el gate de CI).

create or replace function core.mark_billing_webhook_event_seen(p_event_id text)
returns boolean
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'mark_billing_webhook_event_seen: solo la sesion de sistema' using errcode = '42501';
  end if;
  insert into core.billing_webhook_event (event_id) values (p_event_id)
  on conflict (event_id) do nothing;
  return found;
end;
$$;

create or replace function core.get_billing_entity_order(p_entity_id text)
returns bigint
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'get_billing_entity_order: solo la sesion de sistema' using errcode = '42501';
  end if;
  return (select last_applied_created_unix from core.billing_entity_order where entity_id = p_entity_id);
end;
$$;

create or replace function core.seal_billing_entity_order(p_entity_id text, p_created_unix bigint)
returns void
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'seal_billing_entity_order: solo la sesion de sistema' using errcode = '42501';
  end if;
  insert into core.billing_entity_order (entity_id, last_applied_created_unix)
  values (p_entity_id, p_created_unix)
  on conflict (entity_id) do update set last_applied_created_unix = excluded.last_applied_created_unix;
end;
$$;

create or replace function core.is_refresh_token_revoked(p_jti uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'is_refresh_token_revoked: solo la sesion de sistema' using errcode = '42501';
  end if;
  return exists (select 1 from core.revoked_refresh_token where jti = p_jti);
end;
$$;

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
      update core.magic_link_token
      set status = 'used', used_at = now()
      where token_hash = p_token_hash and status = 'pending' and expires_at > now()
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
      update core.auth_exchange_code
      set status = 'used', used_at = now()
      where code_hash = p_code_hash and status = 'pending' and expires_at > now()
      returning staff_user_id
    )
    select su.* from core.staff_user su join consumido c on c.staff_user_id = su.id;
end;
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
begin
  if auth.uid() is not null then
    raise exception 'accept_staff_invite: solo la sesion de sistema' using errcode = '42501';
  end if;

  select * into v_invite from core.staff_invite where token_hash = p_token_hash for update;
  if not found or v_invite.status <> 'pending' or v_invite.expires_at < now() then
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
  on conflict (user_id, organization_id) do update
    set property_ids = excluded.property_ids,
        platform_role = excluded.platform_role,
        vertical_role = excluded.vertical_role;

  update core.staff_invite
    set status = 'accepted', accepted_at = now(), accepted_by = v_staff_id
    where id = v_invite.id;

  return query
    select v_staff_id, v_invite.email, v_invite.organization_id, o.vertical, v_invite.platform_role, v_invite.vertical_role, v_invite.property_ids
    from core.organization o
    where o.id = v_invite.organization_id;
end;
$$;

revoke all on function core.mark_billing_webhook_event_seen(text) from public, anon;
grant execute on function core.mark_billing_webhook_event_seen(text) to authenticated;
revoke all on function core.get_billing_entity_order(text) from public, anon;
grant execute on function core.get_billing_entity_order(text) to authenticated;
revoke all on function core.seal_billing_entity_order(text, bigint) from public, anon;
grant execute on function core.seal_billing_entity_order(text, bigint) to authenticated;
revoke all on function core.is_refresh_token_revoked(uuid) from public, anon;
grant execute on function core.is_refresh_token_revoked(uuid) to authenticated;
revoke all on function core.consume_magic_link_token(text) from public, anon;
grant execute on function core.consume_magic_link_token(text) to authenticated;
revoke all on function core.consume_auth_exchange_code(text) from public, anon;
grant execute on function core.consume_auth_exchange_code(text) to authenticated;
revoke all on function core.accept_staff_invite(text, text, text) from public, anon;
grant execute on function core.accept_staff_invite(text, text, text) to authenticated;
