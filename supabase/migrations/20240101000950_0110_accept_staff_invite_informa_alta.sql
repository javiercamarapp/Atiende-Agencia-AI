-- 0110_accept_staff_invite_informa_alta.sql
--
-- Endurecimiento del alta por invitacion (defensa en profundidad). core.accept_staff_invite (0002, corregida en 0053) reutiliza la
-- fila de core.staff_user cuando el correo invitado ya tiene cuenta, pero no le decia a quien la llama si la cuenta ya existia o si
-- acaba de nacer con la contrasena del formulario. Sin ese dato la capa de aplicacion no puede separar los dos casos, que deben
-- tratarse distinto: una cuenta NUEVA nace con las credenciales que su duena acaba de fijar; una cuenta EXISTENTE conserva las suyas
-- y solo gana la membresia (la persona entra despues con sus propias credenciales).
--
-- Cambio: la funcion devuelve una columna mas, `user_created boolean`:
--   * true  = esta llamada inserto la fila de core.staff_user (la contrasena guardada es la recibida en p_password_hash);
--   * false = el correo ya tenia cuenta: no se toca su contrasena, su nombre ni su verificacion; solo se agrega/actualiza la membresia.
-- El resto del cuerpo es identico al de 0053 (mismas validaciones, mismo upsert de membresia, mismo cierre de la invitacion).
--
-- Por que DROP + CREATE: Postgres no permite cambiar las columnas de salida de una funcion con `create or replace`. Ambas sentencias
-- corren en la misma transaccion de la migracion, asi que ninguna sesion ve la funcion ausente. La firma de ENTRADA no cambia
-- (text, text, text): el codigo anterior a este cambio sigue funcionando contra la base migrada (ignora la columna extra) y el codigo
-- nuevo sigue funcionando contra la base sin migrar (si la columna no viene, decide por si mismo; ver PostgresCoreRepository).
--
-- Seguridad:
--   * security definer con `set search_path = core, pg_temp` (sin search_path heredable del llamador).
--   * `revoke all ... from public, anon` y `grant execute` solo a `authenticated`: es el rol de toda sesion de la aplicacion, incluida
--     la sesion de sistema con la que el invitado (todavia sin cuenta) canjea su token. Nunca anon. El DROP elimina los permisos
--     anteriores, por eso se reestablecen aqui completos; no se agrega ningun permiso que no existiera.
--   * La funcion no recibe ningun identificador de usuario ni de organizacion: todo sale de la fila de core.staff_invite localizada
--     por el hash del token (de un solo uso, con vencimiento, bloqueada con FOR UPDATE).
--   * `user_created` no revela nada a quien no tenga ya el token valido: se devuelve solo despues de consumirlo.
--
-- Requiere: 0002 (core.staff_invite), 0053 (definicion vigente). Idempotente (drop if exists + create).
-- Verificacion contra Postgres real: scripts/verify-auth-invitacion-sesion/.

drop function if exists core.accept_staff_invite(text, text, text);

create function core.accept_staff_invite(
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
  property_ids uuid[],
  user_created boolean
)
language plpgsql
security definer
set search_path = core, pg_temp
as $$
#variable_conflict use_column
declare
  v_invite core.staff_invite%rowtype;
  v_staff_id uuid;
  v_created boolean := false;
begin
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
    v_created := true;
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
    select v_staff_id, v_invite.email, v_invite.organization_id, o.vertical, v_invite.platform_role, v_invite.vertical_role, v_invite.property_ids, v_created
    from core.organization o
    where o.id = v_invite.organization_id;
end;
$$;

revoke all on function core.accept_staff_invite(text, text, text) from public, anon;
grant execute on function core.accept_staff_invite(text, text, text) to authenticated;
