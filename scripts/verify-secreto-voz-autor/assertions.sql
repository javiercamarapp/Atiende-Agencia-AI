-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/domain-restaurantes 216: el secreto de voz de una sucursal deja de servir cuando quien lo
-- genero se da de baja, cambia de rol o pierde la sucursal, y generar otro lo restablece. Convenciones: scripts/verify-real-postgres-ci/README.md.
-- Secretos: 'a' = sucursal 1, generado por el admin; 'b' = sucursal 2, generado por la dueña; 'c' = anterior de la sucursal 2, generado por el admin (en gracia).
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000216a1', 'restaurantes', 'Cuenta A', 'voz-autor-a', 'active'),
  ('00000000-0000-0000-0000-0000000216b1', 'restaurantes', 'Cuenta B', 'voz-autor-b', 'active');
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-000000216011', '00000000-0000-0000-0000-0000000216a1', 'restaurantes', 'Sucursal 1', 'active'),
  ('00000000-0000-0000-0000-000000216012', '00000000-0000-0000-0000-0000000216a1', 'restaurantes', 'Sucursal 2', 'active');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-000000216101', 'duena-216@example.com', 'duena', 'seed'),
  ('00000000-0000-0000-0000-000000216102', 'admin-216@example.com', 'admin', 'seed'),
  ('00000000-0000-0000-0000-000000216103', 'adminsuc-216@example.com', 'adminsuc', 'seed'),
  ('00000000-0000-0000-0000-000000216105', 'duenob-216@example.com', 'duenob', 'seed');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000216101', '00000000-0000-0000-0000-0000000216a1', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000216102', '00000000-0000-0000-0000-0000000216a1', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000216103', '00000000-0000-0000-0000-0000000216a1', array['00000000-0000-0000-0000-000000216011']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000216105', '00000000-0000-0000-0000-0000000216b1', null, 'owner', 'owner');
insert into restaurantes.voice_branch_secret (property_id, organization_id, secret_hash, secret_hint, rotated_by, previous_hash, previous_valid_until, previous_by) values
  ('00000000-0000-0000-0000-000000216011', '00000000-0000-0000-0000-0000000216a1', repeat('a', 64), 'aaaa', '00000000-0000-0000-0000-000000216102', null, null, null),
  ('00000000-0000-0000-0000-000000216012', '00000000-0000-0000-0000-0000000216a1', repeat('b', 64), 'bbbb', '00000000-0000-0000-0000-000000216101', repeat('c', 64), now() + interval '1 hour', '00000000-0000-0000-0000-000000216102');

\echo '1. con su autor vigente el secreto coincide -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '2. baja del autor: su secreto deja de coincidir -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select core.remove_membership('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102');
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '3. baja del autor: tampoco coincide en el turno de voz -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select core.remove_membership('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102');
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from restaurantes.voz_turno_resolver_secreto(repeat('a', 64));
rollback;

\echo '4. baja del autor: el anterior que genero pierde su ventana de gracia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select core.remove_membership('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102');
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('c', 64)) as p) x where p is not null;
rollback;

\echo '5. baja del autor: el secreto que genero otra persona sigue vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select core.remove_membership('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102');
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('b', 64)) as p) x where p is not null;
rollback;

\echo '6. baja del autor: aviso para la dueña, sin el secreto ni su pista -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select core.remove_membership('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102');
select set_config('request.jwt.claim.sub', '', true);
reset role;
select count(*)::int as deberia_ser_1 from core.notification where staff_user_id = '00000000-0000-0000-0000-000000216101' and tipo = 'restaurantes.voz.secreto_revocado' and titulo || cuerpo !~ 'aaaa';
rollback;

\echo '7. baja del autor: la cuenta B no recibe nada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select core.remove_membership('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102');
select set_config('request.jwt.claim.sub', '', true);
reset role;
select count(*)::int as deberia_ser_0 from core.notification where staff_user_id = '00000000-0000-0000-0000-000000216105';
rollback;

\echo '8. de admin a staff: su secreto deja de coincidir -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select * from core.update_membership_role('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102', 'member', 'staff');
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '9. pierde esa sucursal: su secreto deja de coincidir -- OK'
begin;
update core.membership set property_ids = array['00000000-0000-0000-0000-000000216012']::uuid[] where user_id = '00000000-0000-0000-0000-000000216102';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '10. un cambio que conserva el permiso no revoca nada -- OK'
begin;
update core.membership set property_ids = array['00000000-0000-0000-0000-000000216011']::uuid[] where user_id = '00000000-0000-0000-0000-000000216102';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '11. se borra la cuenta del autor: su secreto deja de coincidir -- OK'
begin;
delete from core.staff_user where id = '00000000-0000-0000-0000-000000216102';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '12. volver a darlo de alta no revive el secreto -- OK'
begin;
delete from core.membership where user_id = '00000000-0000-0000-0000-000000216102';
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values ('00000000-0000-0000-0000-000000216102', '00000000-0000-0000-0000-0000000216a1', 'admin', 'admin');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '13. generar otro lo restablece -- OK'
begin;
delete from core.membership where user_id = '00000000-0000-0000-0000-000000216102';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select restaurantes.rotate_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216011', repeat('d', 64), 'dddd', 3600);
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('d', 64)) as p) x where p is not null;
rollback;

\echo '14. al generar otro, el revocado no recupera ventana de gracia -- OK'
begin;
delete from core.membership where user_id = '00000000-0000-0000-0000-000000216102';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select restaurantes.rotate_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216011', repeat('d', 64), 'dddd', 3600);
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '15. al rotar uno vigente, el anterior conserva su ventana -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select restaurantes.rotate_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216011', repeat('d', 64), 'dddd', 3600);
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as p) x where p is not null;
rollback;

\echo '16. borrar la organizacion completa no se bloquea -- OK'
begin;
delete from core.membership where organization_id = '00000000-0000-0000-0000-0000000216b1';
delete from core.organization where id = '00000000-0000-0000-0000-0000000216b1';
select count(*)::int as deberia_ser_0 from core.organization where id = '00000000-0000-0000-0000-0000000216b1';
rollback;

\echo '17. un admin limitado a la sucursal 1 no genera el secreto de la 2 -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216103', true);
select restaurantes.rotate_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216012', repeat('e', 64), 'eeee', 0) as should_fail;
rollback;

\echo '18. la dueña de otra cuenta no genera el secreto de esta -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216105', true);
select restaurantes.rotate_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216011', repeat('e', 64), 'eeee', 0) as should_fail;
rollback;

\echo '19. nadie con sesion llama a la revocacion directamente -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216105', true);
select restaurantes.revocar_secretos_de_voz_de('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102') as should_fail;
rollback;

\echo '20. anon tampoco -- ERROR'
begin;
set local role anon;
select restaurantes.revocar_secretos_de_voz_de('00000000-0000-0000-0000-0000000216a1', '00000000-0000-0000-0000-000000216102') as should_fail;
rollback;

\echo '21. una persona con sesion no comprueba secretos -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select restaurantes.verify_voice_branch_secret('00000000-0000-0000-0000-0000000216a1', repeat('a', 64)) as should_fail;
rollback;

\echo '22. la tabla sigue sin leerse por nadie con sesion -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000216101', true);
select revoked_at as should_fail from restaurantes.voice_branch_secret;
rollback;
