-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/db/migrations/0119_invitaciones_con_autoridad_vigente.sql: una invitación
-- solo vale si quien la creó todavía podría crearla, aceptarla no cambia el acceso de un miembro, y la baja o el cambio de rol revocan las pendientes.
-- Convenciones del gate: scripts/verify-real-postgres-ci/README.md. Sesión de sistema = authenticated sin claim.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000119a1', 'restaurantes', 'Cuenta A', 'inv-aut-a', 'active'),
  ('00000000-0000-0000-0000-0000000119b1', 'restaurantes', 'Cuenta B', 'inv-aut-b', 'active');
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-000000119011', '00000000-0000-0000-0000-0000000119a1', 'restaurantes', 'Sucursal 1', 'active'),
  ('00000000-0000-0000-0000-000000119012', '00000000-0000-0000-0000-0000000119a1', 'restaurantes', 'Sucursal 2', 'active');
insert into core.staff_user (id, email, full_name, created_via, password_hash) values
  ('00000000-0000-0000-0000-000000119101', 'super-0119@example.com', 'super', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119102', 'duena-0119@example.com', 'duena', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119103', 'duena2-0119@example.com', 'duena2', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119104', 'admin-0119@example.com', 'admin', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119105', 'adminsuc-0119@example.com', 'adminsuc', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119106', 'staff1-0119@example.com', 'staff1', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119107', 'staff2-0119@example.com', 'staff2', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119108', 'duenob-0119@example.com', 'duenob', 'seed', 'hash-original'),
  ('00000000-0000-0000-0000-000000119109', 'ajena-0119@example.com', 'ajena', 'seed', 'hash-original');
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-000000119101');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000119102', '00000000-0000-0000-0000-0000000119a1', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000119103', '00000000-0000-0000-0000-0000000119a1', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000119104', '00000000-0000-0000-0000-0000000119a1', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000119105', '00000000-0000-0000-0000-0000000119a1', array['00000000-0000-0000-0000-000000119011']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000119106', '00000000-0000-0000-0000-0000000119a1', array['00000000-0000-0000-0000-000000119011']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-000000119107', '00000000-0000-0000-0000-0000000119a1', array['00000000-0000-0000-0000-000000119012']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-000000119108', '00000000-0000-0000-0000-0000000119b1', null, 'owner', 'owner');
insert into core.staff_invite (email, organization_id, platform_role, vertical_role, property_ids, token_hash, invited_by, expires_at) values
  ('nueva-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'admin', 'admin', null, repeat('a', 64), '00000000-0000-0000-0000-000000119104', now() + interval '1 day'),
  ('nueva2-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'member', 'staff', null, repeat('b', 64), '00000000-0000-0000-0000-000000119104', now() + interval '1 day'),
  ('admin-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'admin', 'admin', null, repeat('c', 64), '00000000-0000-0000-0000-000000119102', now() + interval '1 day'),
  ('nueva3-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'owner', 'owner', null, repeat('d', 64), '00000000-0000-0000-0000-000000119103', now() + interval '1 day'),
  ('nueva4-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'member', 'staff', null, repeat('e', 64), '00000000-0000-0000-0000-000000119103', now() + interval '1 day'),
  ('duena-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'member', 'repartidor', array['00000000-0000-0000-0000-000000119011']::uuid[], repeat('f', 64), '00000000-0000-0000-0000-000000119104', now() + interval '1 day'),
  ('nueva5-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'owner', 'owner', null, repeat('1', 64), '00000000-0000-0000-0000-000000119101', now() + interval '1 day'),
  ('nueva6-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'member', 'staff', array['00000000-0000-0000-0000-000000119011']::uuid[], repeat('2', 64), '00000000-0000-0000-0000-000000119105', now() + interval '1 day'),
  ('nueva7-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'member', 'staff', null, repeat('3', 64), '00000000-0000-0000-0000-000000119105', now() + interval '1 day'),
  ('ajena-0119@example.com', '00000000-0000-0000-0000-0000000119a1', 'member', 'staff', null, repeat('4', 64), '00000000-0000-0000-0000-000000119102', now() + interval '1 day');

\echo '1. una invitacion vigente crea la cuenta y la membresia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('a', 64), 'Nombre', 'hash-nuevo');
reset role;
select count(*)::int as deberia_ser_1 from core.membership m join core.staff_user su on su.id = m.user_id where su.email = 'nueva-0119@example.com' and m.platform_role = 'admin' and su.password_hash = 'hash-nuevo';
rollback;

\echo '2. la de una cuenta existente agrega la membresia y no toca su contrasena -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('4', 64), 'Nombre', 'hash-nuevo');
reset role;
select count(*)::int as deberia_ser_1 from core.membership m join core.staff_user su on su.id = m.user_id where su.id = '00000000-0000-0000-0000-000000119109' and m.organization_id = '00000000-0000-0000-0000-0000000119a1' and su.password_hash = 'hash-original' and su.full_name = 'ajena';
rollback;

\echo '3. la de un superadmin vale aunque no sea miembro -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from core.accept_staff_invite(repeat('1', 64), 'Nombre', 'hash-nuevo');
rollback;

\echo '4. la de un administrador de sucursal vale dentro de su sucursal -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from core.accept_staff_invite(repeat('2', 64), 'Nombre', 'hash-nuevo');
rollback;

\echo '5. y no vale si abarca mas sucursales que las suyas -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select * from (select 1 as should_fail from core.accept_staff_invite(repeat('3', 64), 'Nombre', 'hash-nuevo')) x;
rollback;

\echo '6. a un miembro no le cambia el rol ni las sucursales -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from core.accept_staff_invite(repeat('f', 64), 'Nombre', 'hash-nuevo');
reset role;
select count(*)::int as deberia_ser_1 from core.membership where organization_id = '00000000-0000-0000-0000-0000000119a1' and user_id = '00000000-0000-0000-0000-000000119102' and platform_role = 'owner' and vertical_role = 'owner' and property_ids is null;
rollback;

\echo '7. quien creo la invitacion ya no es miembro (salio por otra via) -- RECHAZADO'
begin;
set local role authenticated;
reset role;
delete from core.membership where user_id = '00000000-0000-0000-0000-000000119104';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select * from (select 1 as should_fail from core.accept_staff_invite(repeat('a', 64), 'Nombre', 'hash-nuevo')) x;
rollback;

\echo '8. quien la creo ya no tiene el rango -- RECHAZADO'
begin;
set local role authenticated;
reset role;
update core.membership set platform_role = 'admin', vertical_role = 'admin' where user_id = '00000000-0000-0000-0000-000000119103';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select * from (select 1 as should_fail from core.accept_staff_invite(repeat('d', 64), 'Nombre', 'hash-nuevo')) x;
rollback;

\echo '9. la baja revoca las que creo la persona y las dirigidas a ella -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119102', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119104');
reset role;
select count(*)::int as deberia_ser_0 from core.staff_invite where status = 'pending' and token_hash in (repeat('a', 64), repeat('b', 64), repeat('c', 64), repeat('f', 64));
rollback;

\echo '10. y no toca las de los demas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119102', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119104');
reset role;
select count(*)::int as deberia_ser_6 from core.staff_invite where status = 'pending' and token_hash in (repeat('d', 64), repeat('e', 64), repeat('1', 64), repeat('2', 64), repeat('3', 64), repeat('4', 64));
rollback;

\echo '11. degradar a personal de sucursal revoca todas las suyas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119102', true);
select count(*) from core.update_membership_role('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119104', 'member', 'staff');
reset role;
select count(*)::int as deberia_ser_0 from core.staff_invite where status = 'pending' and token_hash in (repeat('a', 64), repeat('b', 64), repeat('c', 64), repeat('f', 64));
rollback;

\echo '12. pasar de dueno a administrador revoca solo las de rango dueno -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119102', true);
select count(*) from core.update_membership_role('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119103', 'admin', 'admin');
reset role;
select count(*)::int as deberia_ser_1 from core.staff_invite where status = 'pending' and token_hash in (repeat('d', 64), repeat('e', 64));
rollback;

\echo '13. un administrador de sucursal da de baja a personal de la suya -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119105', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119106');
reset role;
select count(*)::int as deberia_ser_0 from core.membership where user_id = '00000000-0000-0000-0000-000000119106';
rollback;

\echo '14. y no al de otra sucursal -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119105', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119107') as should_fail;
rollback;

\echo '15. ni a quien tiene acceso a todas -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119105', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119104') as should_fail;
rollback;

\echo '16. ni le cambia el rol -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119105', true);
select 1 as should_fail from core.update_membership_role('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119107', 'member', 'repartidor');
rollback;

\echo '17. un administrador no da de baja a un dueno -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119104', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119102') as should_fail;
rollback;

\echo '18. el dueno de otra cuenta no da de baja a nadie de esta -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119108', true);
select core.remove_membership('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119106') as should_fail;
rollback;

\echo '19. una persona con sesion no puede llamar a accept_staff_invite -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119102', true);
select * from (select 1 as should_fail from core.accept_staff_invite(repeat('a', 64), 'Nombre', 'hash-nuevo')) x;
rollback;

\echo '20. la funcion interna no se concede a authenticated -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000119102', true);
select core.revocar_invitaciones_de_persona('00000000-0000-0000-0000-0000000119a1', '00000000-0000-0000-0000-000000119104', null) as should_fail;
rollback;

\echo '21. anon no ejecuta ninguna de las cuatro y todas fijan search_path -- OK'
begin;
select count(*)::int as deberia_ser_4 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'core' and p.proname in ('accept_staff_invite', 'remove_membership', 'update_membership_role', 'revocar_invitaciones_de_persona')
    and p.prosecdef and p.proconfig::text like '%search_path=core%' and not has_function_privilege('anon', p.oid, 'execute');
rollback;
