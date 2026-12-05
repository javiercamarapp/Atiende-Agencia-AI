-- Verifica, contra Postgres REAL (GRANT + auth.uid() reales), las migraciones
-- packages/db/migrations/0110_accept_staff_invite_informa_alta.sql y 0111_cuenta_autoservicio_sin_verificar.sql
-- (endurecimiento del alta por invitacion y de las cuentas autoservicio sin verificar):
--
--   A) Positivo: un correo sin cuenta nace con la contrasena recibida y la funcion devuelve user_created = true.
--   B) Negativo: un correo que YA tiene cuenta conserva su contrasena, su nombre y su origen; solo gana la membresia y la funcion
--      devuelve user_created = false. El token es de un solo uso; uno vencido o revocado se rechaza.
--   C) Cross-tenant: aceptar una invitacion de la organizacion A no crea ni cambia membresias en la organizacion B.
--   D) Anon y estructura: anon no tiene EXECUTE; la funcion es security definer con search_path fijo y sin EXECUTE para public.
--   E) Cuenta autoservicio sin verificar (0111): al aceptar una invitacion se re-inicializa (contrasena del formulario, verificada,
--      corte de sesiones, user_created = true); una autoservicio YA verificada se trata como cuenta existente. La funcion de
--      sistema core.reset_unverified_self_registered_staff solo actua sobre filas autoservicio sin verificar, solo en sesion de
--      sistema, nunca para anon ni para un usuario autenticado, y no toca cuentas de otra organizacion ni verificadas.
--
-- Convenciones del gate (scripts/verify-real-postgres-ci/run-gate.mjs): cada escenario es un begin/rollback propio; el alias
-- deberia_ser_N exige que la ultima fila valga N; los rechazos con SQLSTATE exacto se prueban con bloques DO que lanzan si NO ocurre
-- el codigo esperado. Sesion de SISTEMA = rol authenticated con request.jwt.claim.sub vacio (asi canjea su token el invitado).
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000a1000', 'restaurantes', 'Org A invitacion sesion', 'org-is-a', 'active'),
  ('00000000-0000-0000-0000-0000000a1001', 'hoteles', 'Org B invitacion sesion', 'org-is-b', 'active')
on conflict do nothing;
insert into core.staff_user (id, email, password_hash, full_name, created_via, email_verified_at) values
  ('00000000-0000-0000-0000-0000000a1100', 'owner-a-is@example.com', 'hash-owner-a', 'Duena A', 'seed', now()),
  ('00000000-0000-0000-0000-0000000a1101', 'existente-is@example.com', 'hash-propio-de-la-cuenta', 'Persona Existente', 'seed', now()),
  ('00000000-0000-0000-0000-0000000a1102', 'auto-sin-verificar-is@example.com', 'hash-del-registro-sin-verificar', 'Nombre Del Registro', 'registro_autoservicio', null),
  ('00000000-0000-0000-0000-0000000a1103', 'auto-verificada-is@example.com', 'hash-del-registro-verificado', 'Registro Verificado', 'registro_autoservicio', now())
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000a1100', '00000000-0000-0000-0000-0000000a1000', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000a1101', '00000000-0000-0000-0000-0000000a1001', null, 'owner', 'owner')
on conflict do nothing;
-- Invitaciones pendientes de la organizacion A (el hash es de prueba; la aplicacion guarda sha256 del token).
insert into core.staff_invite (id, email, organization_id, platform_role, vertical_role, property_ids, token_hash, invited_by, status, expires_at) values
  ('00000000-0000-0000-0000-0000000a1200', 'nueva-is@example.com', '00000000-0000-0000-0000-0000000a1000', 'member', 'staff', null, repeat('1', 64), '00000000-0000-0000-0000-0000000a1100', 'pending', now() + interval '7 days'),
  ('00000000-0000-0000-0000-0000000a1201', 'existente-is@example.com', '00000000-0000-0000-0000-0000000a1000', 'member', 'staff', null, repeat('2', 64), '00000000-0000-0000-0000-0000000a1100', 'pending', now() + interval '7 days'),
  ('00000000-0000-0000-0000-0000000a1202', 'vencida-is@example.com', '00000000-0000-0000-0000-0000000a1000', 'member', 'staff', null, repeat('3', 64), '00000000-0000-0000-0000-0000000a1100', 'pending', now() - interval '1 minute'),
  ('00000000-0000-0000-0000-0000000a1203', 'revocada-is@example.com', '00000000-0000-0000-0000-0000000a1000', 'member', 'staff', null, repeat('4', 64), '00000000-0000-0000-0000-0000000a1100', 'revoked', now() + interval '7 days'),
  ('00000000-0000-0000-0000-0000000a1204', 'auto-sin-verificar-is@example.com', '00000000-0000-0000-0000-0000000a1000', 'member', 'staff', null, repeat('5', 64), '00000000-0000-0000-0000-0000000a1100', 'pending', now() + interval '7 days'),
  ('00000000-0000-0000-0000-0000000a1205', 'auto-verificada-is@example.com', '00000000-0000-0000-0000-0000000a1000', 'member', 'staff', null, repeat('6', 64), '00000000-0000-0000-0000-0000000a1100', 'pending', now() + interval '7 days')
on conflict do nothing;

-- ═══════════════════════════════════════════════════════════════════════════
-- A) Positivo: cuenta nueva
-- ═══════════════════════════════════════════════════════════════════════════
\echo 'A1. correo sin cuenta: la funcion devuelve user_created = true -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.accept_staff_invite(repeat('1', 64), 'Persona Nueva', 'hash-del-formulario') r where r.user_created is true and r.email = 'nueva-is@example.com' and r.vertical = 'restaurantes')::int as deberia_ser_1;
rollback;

\echo 'A2. correo sin cuenta: la cuenta nace con la contrasena recibida, verificada y con origen invite, y con su membresia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('1', 64), 'Persona Nueva', 'hash-del-formulario');
reset role;
select (select count(*) from core.staff_user u join core.membership m on m.user_id = u.id
  where u.email = 'nueva-is@example.com' and u.password_hash = 'hash-del-formulario' and u.created_via = 'invite' and u.email_verified_at is not null
    and m.organization_id = '00000000-0000-0000-0000-0000000a1000' and m.platform_role = 'member' and m.vertical_role = 'staff')::int as deberia_ser_1;
rollback;

-- ═══════════════════════════════════════════════════════════════════════════
-- B) Negativo: cuenta existente, token de un solo uso, vencido, revocado
-- ═══════════════════════════════════════════════════════════════════════════
\echo 'B1. correo que YA tiene cuenta: la funcion devuelve user_created = false y el id de la cuenta existente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.accept_staff_invite(repeat('2', 64), 'Otro Nombre', 'hash-del-formulario') r where r.user_created is false and r.staff_id = '00000000-0000-0000-0000-0000000a1101')::int as deberia_ser_1;
rollback;

\echo 'B2. correo que YA tiene cuenta: conserva contrasena, nombre y origen; la contrasena del formulario no se guarda -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('2', 64), 'Otro Nombre', 'hash-del-formulario');
reset role;
select (select count(*) from core.staff_user u where u.id = '00000000-0000-0000-0000-0000000a1101' and u.password_hash = 'hash-propio-de-la-cuenta' and u.full_name = 'Persona Existente' and u.created_via = 'seed')::int as deberia_ser_1;
rollback;

\echo 'B3. correo que YA tiene cuenta: la membresia de la organizacion que invita si se agrega -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('2', 64), 'Otro Nombre', 'hash-del-formulario');
reset role;
select (select count(*) from core.membership m where m.user_id = '00000000-0000-0000-0000-0000000a1101' and m.organization_id = '00000000-0000-0000-0000-0000000a1000' and m.vertical_role = 'staff')::int as deberia_ser_1;
rollback;

\echo 'B4. el token es de un solo uso: la segunda aceptacion termina en P0001 -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('1', 64), 'Persona Nueva', 'hash-del-formulario');
do $$ declare v_ok boolean := false; begin
  begin perform core.accept_staff_invite(repeat('1', 64), 'Otra Vez', 'otro-hash'); exception when sqlstate 'P0001' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE P0001'; end if;
end $$;
rollback;

\echo 'B5. invitacion vencida: P0001 -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $$ declare v_ok boolean := false; begin
  begin perform core.accept_staff_invite(repeat('3', 64), 'Tarde', 'hash-del-formulario'); exception when sqlstate 'P0001' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE P0001'; end if;
end $$;
rollback;

\echo 'B6. invitacion revocada: P0001 y no nace ninguna cuenta -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $$ declare v_ok boolean := false; begin
  begin perform core.accept_staff_invite(repeat('4', 64), 'Revocada', 'hash-del-formulario'); exception when sqlstate 'P0001' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE P0001'; end if;
end $$;
reset role;
select (select count(*) from core.staff_user where email = 'revocada-is@example.com')::int as deberia_ser_0;
rollback;

\echo 'B7. token inexistente: P0001 -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $$ declare v_ok boolean := false; begin
  begin perform core.accept_staff_invite(repeat('9', 64), 'Nadie', 'hash-del-formulario'); exception when sqlstate 'P0001' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE P0001'; end if;
end $$;
rollback;

-- ═══════════════════════════════════════════════════════════════════════════
-- C) Cross-tenant
-- ═══════════════════════════════════════════════════════════════════════════
\echo 'C1. aceptar una invitacion de la org A no agrega a nadie a la org B -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('1', 64), 'Persona Nueva', 'hash-del-formulario');
reset role;
select (select count(*) from core.membership m join core.staff_user u on u.id = m.user_id where u.email = 'nueva-is@example.com' and m.organization_id <> '00000000-0000-0000-0000-0000000a1000')::int as deberia_ser_0;
rollback;

\echo 'C2. la cuenta existente conserva intacta su membresia de la org B (mismo rol) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('2', 64), 'Otro Nombre', 'hash-del-formulario');
reset role;
select (select count(*) from core.membership m where m.user_id = '00000000-0000-0000-0000-0000000a1101' and m.organization_id = '00000000-0000-0000-0000-0000000a1001' and m.platform_role = 'owner' and m.vertical_role = 'owner')::int as deberia_ser_1;
rollback;

-- ═══════════════════════════════════════════════════════════════════════════
-- D) Anon y estructura
-- ═══════════════════════════════════════════════════════════════════════════
\echo 'D1. anon no puede ejecutar la funcion: 42501 -- RECHAZADO'
begin;
set local role anon;
do $$ declare v_ok boolean := false; begin
  begin perform core.accept_staff_invite(repeat('1', 64), 'Anon', 'hash-del-formulario'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE 42501'; end if;
end $$;
rollback;

\echo 'D2. anon y public sin EXECUTE; authenticated con EXECUTE -- OK'
begin;
select (case when not has_function_privilege('anon', 'core.accept_staff_invite(text, text, text)', 'execute')
              and not has_function_privilege('public', 'core.accept_staff_invite(text, text, text)', 'execute')
              and has_function_privilege('authenticated', 'core.accept_staff_invite(text, text, text)', 'execute') then 1 else 0 end)::int as deberia_ser_1;
rollback;

\echo 'D3. security definer con search_path fijo (core, pg_temp) -- OK'
begin;
select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'core' and p.proname = 'accept_staff_invite' and p.prosecdef and p.proconfig @> array['search_path=core, pg_temp'])::int as deberia_ser_1;
rollback;

\echo 'D4. existe UNA sola definicion de la funcion (la anterior fue reemplazada, no duplicada) -- OK'
begin;
select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = 'accept_staff_invite')::int as deberia_ser_1;
rollback;

-- ═══════════════════════════════════════════════════════════════════════════
-- E) Cuenta autoservicio sin verificar (0111)
-- ═══════════════════════════════════════════════════════════════════════════
\echo 'E1. aceptar con una cuenta autoservicio SIN verificar: user_created = true sobre la misma fila -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.accept_staff_invite(repeat('5', 64), 'La Persona Real', 'hash-del-formulario') r where r.user_created is true and r.staff_id = '00000000-0000-0000-0000-0000000a1102')::int as deberia_ser_1;
rollback;

\echo 'E2. la fila queda con la contrasena y el nombre del formulario, verificada y con corte de sesiones; la contrasena del registro ya no esta -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('5', 64), 'La Persona Real', 'hash-del-formulario');
reset role;
select (select count(*) from core.staff_user u where u.id = '00000000-0000-0000-0000-0000000a1102' and u.password_hash = 'hash-del-formulario' and u.full_name = 'La Persona Real'
  and u.email_verified_at is not null and u.sessions_revoked_at is not null and u.sessions_revoked_at = date_trunc('second', u.sessions_revoked_at))::int as deberia_ser_1;
rollback;

\echo 'E3. una autoservicio YA verificada es cuenta existente: user_created = false y conserva su contrasena -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('6', 64), 'Otro Nombre', 'hash-del-formulario') r where r.user_created is false;
reset role;
select (select count(*) from core.staff_user u where u.id = '00000000-0000-0000-0000-0000000a1103' and u.password_hash = 'hash-del-registro-verificado' and u.full_name = 'Registro Verificado' and u.sessions_revoked_at is null)::int as deberia_ser_1;
rollback;

\echo 'E4. E3 devuelve user_created = false -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.accept_staff_invite(repeat('6', 64), 'Otro Nombre', 'hash-del-formulario') r where r.user_created is false)::int as deberia_ser_1;
rollback;

\echo 'E5. reset de sistema sobre una autoservicio sin verificar: devuelve true, borra la contrasena, verifica y corta sesiones -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1102');
reset role;
select (select count(*) from core.staff_user u where u.id = '00000000-0000-0000-0000-0000000a1102' and u.password_hash is null and u.email_verified_at is not null and u.sessions_revoked_at is not null)::int as deberia_ser_1;
rollback;

\echo 'E6. reset de sistema devuelve true solo la primera vez (la segunda ya esta verificada) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (case when core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1102') is true
              and core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1102') is false then 1 else 0 end)::int as deberia_ser_1;
rollback;

\echo 'E7. reset de sistema sobre una cuenta verificada o de otro origen (otra organizacion): false y no toca su contrasena -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1103'), core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1101');
reset role;
select (select count(*) from core.staff_user u where (u.id = '00000000-0000-0000-0000-0000000a1103' and u.password_hash = 'hash-del-registro-verificado')
   or (u.id = '00000000-0000-0000-0000-0000000a1101' and u.password_hash = 'hash-propio-de-la-cuenta' and u.sessions_revoked_at is null))::int as deberia_ser_2;
rollback;

\echo 'E8. un usuario autenticado no puede invocar el reset (ni sobre si mismo ni sobre otra cuenta): 42501 -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000a1100', true);
do $$ declare v_ok boolean := false; begin
  begin perform core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1102'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE 42501'; end if;
end $$;
reset role;
select (select count(*) from core.staff_user u where u.id = '00000000-0000-0000-0000-0000000a1102' and u.password_hash = 'hash-del-registro-sin-verificar' and u.email_verified_at is null)::int as deberia_ser_1;
rollback;

\echo 'E9. anon no puede ejecutar el reset: 42501 -- RECHAZADO'
begin;
set local role anon;
do $$ declare v_ok boolean := false; begin
  begin perform core.reset_unverified_self_registered_staff('00000000-0000-0000-0000-0000000a1102'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'esperaba SQLSTATE 42501'; end if;
end $$;
rollback;

\echo 'E10. el reset: sin EXECUTE para anon/public, security definer con search_path fijo -- OK'
begin;
select (case when not has_function_privilege('anon', 'core.reset_unverified_self_registered_staff(uuid)', 'execute')
              and not has_function_privilege('public', 'core.reset_unverified_self_registered_staff(uuid)', 'execute')
              and has_function_privilege('authenticated', 'core.reset_unverified_self_registered_staff(uuid)', 'execute')
              and (select p.prosecdef and p.proconfig @> array['search_path=core, pg_temp'] from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = 'reset_unverified_self_registered_staff')
         then 1 else 0 end)::int as deberia_ser_1;
rollback;
