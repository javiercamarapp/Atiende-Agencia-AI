-- 0111_cuenta_autoservicio_sin_verificar.sql
--
-- Endurecimiento (defensa en profundidad) de las cuentas nacidas por registro autoservicio. Ese registro crea la fila de
-- core.staff_user con la contrasena del formulario ANTES de que alguien demuestre que controla el buzon; hasta que el correo se
-- verifica, la contrasena de esa fila no acredita a la duena del buzon. Dos flujos posteriores SI acreditan el buzon y hasta ahora
-- reutilizaban la fila tal cual:
--   1) aceptar una invitacion de staff enviada a ese correo (core.accept_staff_invite), y
--   2) entrar con Google con ese correo (la aplicacion vincula la identidad de Google a la fila existente).
-- A partir de esta migracion, cuando la fila es `created_via = 'registro_autoservicio'` y `email_verified_at is null`, esos dos
-- flujos la RE-INICIALIZAN: la contrasena anterior deja de servir, se cortan sus sesiones y el correo queda verificado por el flujo
-- que lo acredito. Una cuenta ya verificada (o de cualquier otro origen) no se toca: conserva sus credenciales.
--
-- 1) core.accept_staff_invite (misma firma y mismas columnas que 0110, `create or replace`): si la cuenta existente es
--    autoservicio sin verificar, se le fija la contrasena y el nombre del formulario, se marca verificada y se fija el corte de
--    sesiones; la funcion devuelve user_created = true porque las credenciales de la cuenta quedan definidas por esta aceptacion
--    (igual que en un alta nueva). El resto del cuerpo no cambia.
--
-- 2) core.reset_unverified_self_registered_staff(p_staff_id) (NUEVA): para el inicio con Google. Borra la contrasena (la persona
--    entra con Google o fija una nueva desde «Olvide mi contrasena»), marca el correo verificado y fija el corte de sesiones, SOLO
--    si la fila es autoservicio sin verificar; devuelve si la re-inicializo. No hace nada sobre cualquier otra cuenta.
--
-- Seguridad:
--   * Ambas son security definer con `set search_path = core, pg_temp`, `revoke all ... from public, anon` y `grant execute` solo a
--     `authenticated` (rol de toda sesion de la aplicacion). Nunca anon.
--   * core.reset_unverified_self_registered_staff es SOLO de sistema: exige `auth.uid() is null` (42501 si no). La llama el
--     servidor en sesion de sistema despues de que Google verifico el correo; ningun usuario autenticado puede invocarla sobre su
--     cuenta ni sobre la de otro. No recibe correo ni contrasena: solo el id, y el `where` limita el efecto a filas autoservicio sin
--     verificar, asi que no sirve para borrar la contrasena de una cuenta verificada.
--   * core.accept_staff_invite sigue sin recibir identificadores de usuario u organizacion: todo sale de la invitacion localizada por
--     el hash del token de un solo uso. La re-inicializacion solo ocurre sobre la cuenta cuyo correo es el de la invitacion.
--   * El corte de sesiones usa date_trunc('second', now()), como 0026/0033, para que la sesion que se emite justo despues (su `iat`
--     va en segundos) no quede antes del corte.
--
-- Requiere: 0006 (sessions_revoked_at), 0110 (definicion vigente de core.accept_staff_invite). Idempotente (create or replace).
-- Verificacion contra Postgres real: scripts/verify-auth-invitacion-sesion/ (seccion E).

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
  v_created_via text;
  v_verified_at timestamptz;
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

  select u.id, u.created_via, u.email_verified_at into v_staff_id, v_created_via, v_verified_at
    from core.staff_user u where u.email = v_invite.email for update;
  if v_staff_id is null then
    insert into core.staff_user (email, password_hash, full_name, created_via, email_verified_at)
    values (v_invite.email, p_password_hash, p_full_name, 'invite', now())
    returning id into v_staff_id;
    v_created := true;
  elsif v_created_via = 'registro_autoservicio' and v_verified_at is null then
    -- Cuenta autoservicio cuyo correo nunca se verifico: la invitacion acredita el buzon, asi que las credenciales de la cuenta
    -- pasan a ser las de esta aceptacion (ver cabecera).
    update core.staff_user u
      set password_hash = p_password_hash,
          full_name = p_full_name,
          email_verified_at = now(),
          sessions_revoked_at = date_trunc('second', now())
      where u.id = v_staff_id;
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

create or replace function core.reset_unverified_self_registered_staff(p_staff_id uuid)
returns boolean
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_n integer;
begin
  if auth.uid() is not null then
    raise exception 'solo sistema' using errcode = '42501';
  end if;
  update core.staff_user u
    set password_hash = null,
        email_verified_at = now(),
        sessions_revoked_at = date_trunc('second', now())
    where u.id = p_staff_id
      and u.created_via = 'registro_autoservicio'
      and u.email_verified_at is null;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

revoke all on function core.reset_unverified_self_registered_staff(uuid) from public, anon;
grant execute on function core.reset_unverified_self_registered_staff(uuid) to authenticated;
