-- Verifica, contra Postgres REAL, packages/db/migrations/0108_guardia_sistema_facturacion_y_tokens.sql: cada una de las siete funciones
-- rechaza a un usuario con sesion (S), rechaza a anon (N) y conserva su resultado para la sesion de sistema (R).
-- Convenciones del gate (scripts/verify-real-postgres-ci/run-gate.mjs): begin/rollback por escenario; deberia_ser_N; should_fail.
\set ON_ERROR_STOP off
\pset pager off

insert into core.staff_user (id, email, full_name, created_via) values ('00000000-0000-0000-0000-0000000b8801', 'staff-0108@example.com', 'Staff 0108', 'seed') on conflict do nothing;
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-0000000b8800', 'restaurantes', 'Org 0108', 'org-0108', 'active') on conflict do nothing;
-- Quien invita es dueña: desde la 0119 la invitación solo vale si su creadora todavía podría crearla.
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values ('00000000-0000-0000-0000-0000000b8801', '00000000-0000-0000-0000-0000000b8800', 'owner', 'owner') on conflict do nothing;
insert into core.magic_link_token (staff_user_id, token_hash, expires_at) values ('00000000-0000-0000-0000-0000000b8801', 'mag-ok', now() + interval '1 hour'), ('00000000-0000-0000-0000-0000000b8801', 'mag-viejo', now() - interval '1 hour') on conflict do nothing;
insert into core.auth_exchange_code (staff_user_id, code_hash, expires_at) values ('00000000-0000-0000-0000-0000000b8801', 'cod-ok', now() + interval '1 hour') on conflict do nothing;
insert into core.revoked_refresh_token (jti, user_id, expires_at) values ('00000000-0000-0000-0000-0000000b88aa', '00000000-0000-0000-0000-0000000b8801', now() + interval '1 day') on conflict do nothing;
insert into core.staff_invite (email, organization_id, platform_role, vertical_role, token_hash, invited_by, expires_at) values ('invitada-0108@example.com', '00000000-0000-0000-0000-0000000b8800', 'member', 'staff', repeat('a', 64), '00000000-0000-0000-0000-0000000b8801', now() + interval '1 day') on conflict do nothing;

\echo 'S1. mark_billing_webhook_event_seen: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.mark_billing_webhook_event_seen('evt_a'); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'mark_billing_webhook_event_seen acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N1. mark_billing_webhook_event_seen: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.mark_billing_webhook_event_seen('evt_a') as should_fail;
rollback;

\echo 'R1. mark_billing_webhook_event_seen: la sesion de sistema conserva su resultado (primera vez true, repetido false) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.mark_billing_webhook_event_seen('evt_a') as x;
select ((select core.mark_billing_webhook_event_seen('evt_b')) and not (select core.mark_billing_webhook_event_seen('evt_a')))::int as deberia_ser_1;
rollback;

\echo 'S2. seal_billing_entity_order: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.seal_billing_entity_order('sub_a', 10); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'seal_billing_entity_order acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N2. seal_billing_entity_order: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.seal_billing_entity_order('sub_a', 10) as should_fail;
rollback;

\echo 'R2. seal_billing_entity_order: la sesion de sistema conserva su resultado (sella, resella y lee; entidad desconocida nula) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.seal_billing_entity_order('sub_a', 10);
select core.seal_billing_entity_order('sub_a', 25);
select (core.get_billing_entity_order('sub_a') = 25 and core.get_billing_entity_order('sub_z') is null)::int as deberia_ser_1;
rollback;

\echo 'S3. get_billing_entity_order: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.get_billing_entity_order('sub_a'); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'get_billing_entity_order acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N3. get_billing_entity_order: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.get_billing_entity_order('sub_a') as should_fail;
rollback;

\echo 'S4. is_refresh_token_revoked: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.is_refresh_token_revoked('00000000-0000-0000-0000-0000000b88aa'); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'is_refresh_token_revoked acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N4. is_refresh_token_revoked: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.is_refresh_token_revoked('00000000-0000-0000-0000-0000000b88aa') as should_fail;
rollback;

\echo 'R4. is_refresh_token_revoked: la sesion de sistema conserva su resultado (revocado true, desconocido false) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (core.is_refresh_token_revoked('00000000-0000-0000-0000-0000000b88aa') and not core.is_refresh_token_revoked('00000000-0000-0000-0000-0000000b88ab'))::int as deberia_ser_1;
rollback;

\echo 'S5. consume_magic_link_token: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.consume_magic_link_token('mag-ok'); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'consume_magic_link_token acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N5. consume_magic_link_token: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.consume_magic_link_token('mag-ok') as should_fail;
rollback;

\echo 'R5. consume_magic_link_token: la sesion de sistema conserva su resultado (reuso y vencido no devuelven cuenta) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.consume_magic_link_token('mag-ok');
select ((select count(*) from core.consume_magic_link_token('mag-ok')) + (select count(*) from core.consume_magic_link_token('mag-viejo')) = 0)::int as deberia_ser_1;
rollback;

\echo 'R5b. consume_magic_link_token: la sesion de sistema canjea un enlace vigente por su cuenta -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.consume_magic_link_token('mag-ok') where id = '00000000-0000-0000-0000-0000000b8801')::int as deberia_ser_1;
rollback;

\echo 'S6. consume_auth_exchange_code: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.consume_auth_exchange_code('cod-ok'); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'consume_auth_exchange_code acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N6. consume_auth_exchange_code: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.consume_auth_exchange_code('cod-ok') as should_fail;
rollback;

\echo 'R6. consume_auth_exchange_code: la sesion de sistema conserva su resultado (un codigo vigente devuelve su cuenta) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.consume_auth_exchange_code('cod-ok') where id = '00000000-0000-0000-0000-0000000b8801')::int as deberia_ser_1;
rollback;

\echo 'S7. accept_staff_invite: un usuario con sesion recibe 42501 y no otro error -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b8801', true);
do $x$
declare v_ok boolean := false;
begin
  begin perform core.accept_staff_invite(repeat('a', 64), 'Ana', 'hash-de-prueba'); exception when insufficient_privilege then v_ok := sqlerrm like '%solo la sesion de sistema%'; end;
  if not v_ok then raise exception 'accept_staff_invite acepto a un usuario'; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'N7. accept_staff_invite: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select core.accept_staff_invite(repeat('a', 64), 'Ana', 'hash-de-prueba') as should_fail;
rollback;

\echo 'R7. accept_staff_invite: la sesion de sistema conserva su resultado (acepta la invitacion y devuelve la cuenta) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select count(*) from core.accept_staff_invite(repeat('a', 64), 'Ana', 'hash-de-prueba') where email = 'invitada-0108@example.com')::int as deberia_ser_1;
rollback;
