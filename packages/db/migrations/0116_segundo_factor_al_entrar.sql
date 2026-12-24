-- 0116 -- El segundo factor (0026) protege la entrada: quien lo activó escribe su código antes de recibir una sesión. Nadie más cambia.
--
-- QUE HACE (aditivo):
--   1. core.staff_user.segundo_factor_activo: copia de «tiene un factor confirmado» (core.staff_totp), mantenida por trigger en la misma transacción.
--      Viaja en la MISMA lectura con la que el servidor identifica a la persona (find_staff_by_email, find_staff_by_id, consume_auth_exchange_code...
--      devuelven la fila completa): no hay una segunda lectura que pueda fallar y dejar pasar a alguien. Se rellena con lo que ya exista.
--   2. core.reto_acceso: el reto que recibe quien ya demostró el primer paso (contraseña, enlace, Google, celular). Guarda solo el hash del reto.
--      Fijo en SQL: 5 minutos de vida, 5 intentos, un solo uso, ligado a una cuenta.
--   3. reto_acceso_crear / reto_acceso_intentar / reto_acceso_consumir. El código se comprueba entre «intentar» (gasta un intento ANTES de mirar el
--      código) y «consumir» (atómico: de dos peticiones simultáneas solo una obtiene la cuenta).
--
-- Justificación de seguridad:
--  * Tabla con RLS y sin GRANT para nadie: solo se toca por las tres funciones, SECURITY DEFINER con search_path fijo y solo sesión de sistema
--    (auth.uid() nulo): ocurren antes de que exista sesión. Una persona con sesión recibe 42501; anon no tiene EXECUTE.
--  * reto_acceso_crear no emite retos para cuentas sin factor activo (22023): un reto nunca sustituye al factor.
--  * Un reto emitido antes de cambiar la contraseña o de «cerrar todas las sesiones» (sessions_revoked_at) deja de servir.
--  * El límite por cuenta (5 fallos seguidos, 15 minutos) sigue en totp_register_failure (0026): pedir retos nuevos no da más intentos.
--  * staff_user no gana GRANTs: la persona ya leía su propia fila y nadie salvo service_role puede escribirla; la columna solo la mueve el trigger.
--
-- Compatibilidad con la base SIN migrar: el TypeScript lee la columna con to_jsonb (null si no existe). Sin ella todo entra como hoy y /auth/2fa/*
-- responde «no disponible», así que nadie puede activar un factor que todavía no protegería. Orden de despliegue: cualquiera.
--
-- REVERSA: drop function if exists core.reto_acceso_consumir(text), core.reto_acceso_intentar(text), core.reto_acceso_crear(uuid, text);
--   drop table if exists core.reto_acceso; drop trigger if exists staff_totp_refleja_activo_trg on core.staff_totp;
--   drop function if exists core.staff_totp_refleja_activo(); alter table core.staff_user drop column if exists segundo_factor_activo;

alter table core.staff_user add column if not exists segundo_factor_activo boolean not null default false;
comment on column core.staff_user.segundo_factor_activo is 'Hay un segundo factor confirmado en core.staff_totp. Solo la escribe el trigger staff_totp_refleja_activo_trg.';

create or replace function core.staff_totp_refleja_activo()
returns trigger language plpgsql security definer set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    update core.staff_user set segundo_factor_activo = false where id = old.staff_user_id and segundo_factor_activo;
  else
    update core.staff_user set segundo_factor_activo = (new.confirmed_at is not null)
      where id = new.staff_user_id and segundo_factor_activo is distinct from (new.confirmed_at is not null);
  end if;
  return null;
end;
$$;
revoke all on function core.staff_totp_refleja_activo() from public, anon, authenticated;
drop trigger if exists staff_totp_refleja_activo_trg on core.staff_totp;
create trigger staff_totp_refleja_activo_trg after insert or delete or update of confirmed_at on core.staff_totp
  for each row execute function core.staff_totp_refleja_activo();

update core.staff_user u set segundo_factor_activo = true
  where not u.segundo_factor_activo and exists (select 1 from core.staff_totp t where t.staff_user_id = u.id and t.confirmed_at is not null);

create table if not exists core.reto_acceso (
  token_hash    text primary key check (char_length(token_hash) between 32 and 200),
  staff_user_id uuid not null references core.staff_user(id) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '5 minutes',
  intentos      integer not null default 0 check (intentos between 0 and 5),
  used_at       timestamptz
);
create index if not exists reto_acceso_staff_idx on core.reto_acceso (staff_user_id, expires_at);
alter table core.reto_acceso enable row level security;
revoke all on core.reto_acceso from public, anon, authenticated;

create or replace function core.reto_acceso_crear(p_staff_id uuid, p_token_hash text)
returns timestamptz language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_vence timestamptz;
begin
  if auth.uid() is not null then
    raise exception 'reto_acceso_crear: solo la sesion de sistema' using errcode = '42501';
  end if;
  if not exists (select 1 from core.staff_user where id = p_staff_id and segundo_factor_activo) then
    raise exception 'reto_acceso_crear: la cuenta no tiene un segundo factor activo' using errcode = '22023';
  end if;
  delete from core.reto_acceso where staff_user_id = p_staff_id and expires_at < now() - interval '1 day';
  insert into core.reto_acceso (token_hash, staff_user_id) values (p_token_hash, p_staff_id) returning expires_at into v_vence;
  return v_vence;
end;
$$;

-- Gasta un intento y dice de qué cuenta es el reto; null = no existe, venció, ya se usó, agotó sus intentos o es anterior a un corte de sesiones.
create or replace function core.reto_acceso_intentar(p_token_hash text)
returns uuid language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_staff uuid;
begin
  if auth.uid() is not null then
    raise exception 'reto_acceso_intentar: solo la sesion de sistema' using errcode = '42501';
  end if;
  update core.reto_acceso r set intentos = r.intentos + 1
    from core.staff_user u
    where r.token_hash = p_token_hash and u.id = r.staff_user_id
      and r.used_at is null and r.expires_at > now() and r.intentos < 5
      and (u.sessions_revoked_at is null or r.created_at >= u.sessions_revoked_at)
    returning r.staff_user_id into v_staff;
  return v_staff;
end;
$$;

-- Un solo uso: solo la primera llamada obtiene la cuenta.
create or replace function core.reto_acceso_consumir(p_token_hash text)
returns uuid language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_staff uuid;
begin
  if auth.uid() is not null then
    raise exception 'reto_acceso_consumir: solo la sesion de sistema' using errcode = '42501';
  end if;
  update core.reto_acceso r set used_at = now()
    from core.staff_user u
    where r.token_hash = p_token_hash and u.id = r.staff_user_id
      and r.used_at is null and r.expires_at > now() and r.intentos > 0
      and (u.sessions_revoked_at is null or r.created_at >= u.sessions_revoked_at)
    returning r.staff_user_id into v_staff;
  return v_staff;
end;
$$;

revoke all on function core.reto_acceso_crear(uuid, text) from public, anon;
revoke all on function core.reto_acceso_intentar(text) from public, anon;
revoke all on function core.reto_acceso_consumir(text) from public, anon;
grant execute on function core.reto_acceso_crear(uuid, text) to authenticated;
grant execute on function core.reto_acceso_intentar(text) to authenticated;
grant execute on function core.reto_acceso_consumir(text) to authenticated;
