-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/db 0120, 0121 y 0122 y packages/domain-restaurantes 205: un refresh token se gasta una
-- vez, un corte de sesiones alcanza a los enlaces pendientes, y quien tiene acceso limitado a unas sucursales no cambia lo de toda la organizacion ni la
-- credencial o los datos privados de personal de otras. Convenciones: scripts/verify-real-postgres-ci/README.md. Sesion de sistema = authenticated sin claim.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000120a1', 'restaurantes', 'Cuenta A', 'ses-alc-a', 'active'),
  ('00000000-0000-0000-0000-0000000120b1', 'restaurantes', 'Cuenta B', 'ses-alc-b', 'active');
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-000000120011', '00000000-0000-0000-0000-0000000120a1', 'restaurantes', 'Sucursal 1', 'active'),
  ('00000000-0000-0000-0000-000000120012', '00000000-0000-0000-0000-0000000120a1', 'restaurantes', 'Sucursal 2', 'active');
insert into core.staff_user (id, email, full_name, created_via, password_hash) values
  ('00000000-0000-0000-0000-000000120101', 'duena-0120@example.com', 'duena', 'seed', 'scrypt$original'),
  ('00000000-0000-0000-0000-000000120102', 'adminsuc-0120@example.com', 'adminsuc', 'seed', 'scrypt$original'),
  ('00000000-0000-0000-0000-000000120103', 'chofer1-0120@example.com', 'chofer1', 'seed', null),
  ('00000000-0000-0000-0000-000000120104', 'chofer2-0120@example.com', 'chofer2', 'seed', null),
  ('00000000-0000-0000-0000-000000120105', 'duenob-0120@example.com', 'duenob', 'seed', null),
  ('00000000-0000-0000-0000-000000120106', 'cajero-0120@example.com', 'cajero', 'seed', null);
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role, perfil_operativo) values
  ('00000000-0000-0000-0000-000000120101', '00000000-0000-0000-0000-0000000120a1', null, 'owner', 'owner', null),
  ('00000000-0000-0000-0000-000000120102', '00000000-0000-0000-0000-0000000120a1', array['00000000-0000-0000-0000-000000120011']::uuid[], 'admin', 'admin', null),
  ('00000000-0000-0000-0000-000000120103', '00000000-0000-0000-0000-0000000120a1', array['00000000-0000-0000-0000-000000120011']::uuid[], 'member', 'repartidor', null),
  ('00000000-0000-0000-0000-000000120104', '00000000-0000-0000-0000-0000000120a1', array['00000000-0000-0000-0000-000000120012']::uuid[], 'member', 'repartidor', null),
  ('00000000-0000-0000-0000-000000120105', '00000000-0000-0000-0000-0000000120b1', null, 'owner', 'owner', null),
  ('00000000-0000-0000-0000-000000120106', '00000000-0000-0000-0000-0000000120a1', array['00000000-0000-0000-0000-000000120011']::uuid[], 'member', 'staff', 'cajero');
insert into core.revoked_refresh_token (jti, user_id, expires_at, revoked_at) values
  ('00000000-0000-0000-0000-000000120201', '00000000-0000-0000-0000-000000120101', now() + interval '30 days', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000120202', '00000000-0000-0000-0000-000000120101', now() + interval '30 days', now() - interval '5 seconds');
insert into core.magic_link_token (staff_user_id, token_hash, expires_at) values ('00000000-0000-0000-0000-000000120101', repeat('a', 64), now() + interval '10 minutes');
insert into core.auth_exchange_code (staff_user_id, code_hash, expires_at) values ('00000000-0000-0000-0000-000000120101', repeat('b', 64), now() + interval '1 minute');
insert into core.password_reset_token (staff_user_id, token_hash, expires_at) values ('00000000-0000-0000-0000-000000120101', repeat('c', 64), now() + interval '1 hour');
insert into restaurantes.repartidor_perfil_privado (organization_id, user_id, licencia_numero, licencia_vigencia) values
  ('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120103', 'L1', date '2030-01-01'),
  ('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120104', 'L2', date '2030-01-01');
insert into restaurantes.customers (id, organization_id, phone, name, notes, import_nombre, import_notas) values
  ('00000000-0000-0000-0000-000000120301', '00000000-0000-0000-0000-0000000120a1', '9990120301', 'Rosa', 'nota', 'Rosa importada', 'nota importada');
insert into restaurantes.whatsapp_conversations (id, organization_id, phone, messages, updated_at) values
  ('00000000-0000-0000-0000-000000120401', '00000000-0000-0000-0000-0000000120a1', '+5219990120401', '[{"role":"user","content":"hola"}]'::jsonb, now() - interval '3 years');
insert into core.purge_hold (id, organization_id, data_class, reason, placed_by) values
  ('00000000-0000-0000-0000-000000120501', '00000000-0000-0000-0000-0000000120a1', null, 'Requerimiento de autoridad', '00000000-0000-0000-0000-000000120101');

\echo '1. un refresh token nuevo se gasta: ok -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select core.consumir_refresh_token('00000000-0000-0000-0000-000000120209', '00000000-0000-0000-0000-000000120101', now() + interval '30 days', null) as r) x where r = 'ok';
rollback;

\echo '2. gastado hace segundos: reciente, sin tocar la familia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.consumir_refresh_token('00000000-0000-0000-0000-000000120202', '00000000-0000-0000-0000-000000120101', now() + interval '30 days', '00000000-0000-0000-0000-000000120299');
reset role;
select count(*)::int as deberia_ser_0 from core.revoked_refresh_token where jti = '00000000-0000-0000-0000-000000120299';
rollback;

\echo '3. gastado hace rato: repetido, y deja sin efecto a su familia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.consumir_refresh_token('00000000-0000-0000-0000-000000120201', '00000000-0000-0000-0000-000000120101', now() + interval '30 days', '00000000-0000-0000-0000-000000120299');
select count(*)::int as deberia_ser_1 from (select core.consumir_refresh_token('00000000-0000-0000-0000-000000120210', '00000000-0000-0000-0000-000000120101', now() + interval '30 days', '00000000-0000-0000-0000-000000120299') as r) x where r = 'repetido';
rollback;

\echo '4. una persona con sesion no puede gastar tokens de nadie -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120101', true);
select core.consumir_refresh_token('00000000-0000-0000-0000-000000120211', '00000000-0000-0000-0000-000000120105', now(), null) as should_fail;
rollback;

\echo '5. anon no ejecuta la funcion -- ERROR'
begin;
set local role anon;
select core.consumir_refresh_token('00000000-0000-0000-0000-000000120211', '00000000-0000-0000-0000-000000120105', now(), null) as should_fail;
rollback;

\echo '6. enlace de acceso sin corte de por medio: abre -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from core.consume_magic_link_token(repeat('a', 64));
rollback;

\echo '7. enlace de acceso emitido antes de un corte: no abre -- OK'
begin;
update core.staff_user set sessions_revoked_at = now() + interval '1 second' where id = '00000000-0000-0000-0000-000000120101';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from core.consume_magic_link_token(repeat('a', 64));
rollback;

\echo '8. codigo de intercambio emitido antes de un corte: no abre -- OK'
begin;
update core.staff_user set sessions_revoked_at = now() + interval '1 second' where id = '00000000-0000-0000-0000-000000120101';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from core.consume_auth_exchange_code(repeat('b', 64));
rollback;

\echo '9. enlace para restablecer emitido antes de un corte: no pisa la contrasena -- OK'
begin;
update core.staff_user set sessions_revoked_at = now() + interval '1 second' where id = '00000000-0000-0000-0000-000000120101';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.consume_password_reset_token(repeat('c', 64), 'scrypt$nueva');
reset role;
select count(*)::int as deberia_ser_1 from core.staff_user where id = '00000000-0000-0000-0000-000000120101' and password_hash = 'scrypt$original';
rollback;

\echo '10. enlace para restablecer sin corte de por medio: funciona -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.consume_password_reset_token(repeat('c', 64), 'scrypt$nueva');
reset role;
select count(*)::int as deberia_ser_1 from core.staff_user where id = '00000000-0000-0000-0000-000000120101' and password_hash = 'scrypt$nueva';
rollback;

\echo '11. un numero bloqueado y uno sin cuenta se limitan en la misma peticion -- OK'
begin;
insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash) values ('codigo_agotado', repeat('1', 64), null), ('codigo_agotado', repeat('1', 64), null);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.chofer_login_puede_solicitar(h, null, 3, 10, 900, 1800) from (values (repeat('1', 64)), (repeat('2', 64))) t(h), generate_series(1, 3);
select count(*)::int as deberia_ser_2 from (values (repeat('1', 64)), (repeat('2', 64))) t(h) where core.chofer_login_puede_solicitar(h, null, 3, 10, 900, 1800) = 'limitado';
rollback;

\echo '12. treinta codigos equivocados en el dia limitan ese numero -- OK'
begin;
insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash, created_at) select 'verificacion_fallo', repeat('3', 64), null, now() - interval '5 hours' from generate_series(1, 30);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from (select core.chofer_login_puede_solicitar(repeat('3', 64), null, 3, 10, 900, 1800) as r) x where r = 'limitado';
rollback;

\echo '13. firmas que no verifican no tapan un rechazo posterior a la firma -- OK'
begin;
insert into core.billing_webhook_log (result, reason) select 'rechazado', 'firma_invalida' from generate_series(1, 200);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.record_billing_webhook_event(null, null, null, 'rechazado', 'firma_invalida');
select core.record_billing_webhook_event('evt_1', 'x', null, 'rechazado', 'tenant_no_existe');
reset role;
select count(*)::int as deberia_ser_201 from core.billing_webhook_log;
rollback;

\echo '14. una sola cuenta no agota la bitacora de accesos denegados -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(core.record_authz_audit_denial('00000000-0000-0000-0000-000000120105', '1.1.1.1', null, 'x', '/superadmin/x', 'GET', 'denied', 'insufficient_role', null, now())) from generate_series(1, 260);
select core.record_authz_audit_denial('00000000-0000-0000-0000-000000120106', '1.1.1.1', null, 'x', '/superadmin/x', 'GET', 'denied', 'insufficient_role', null, now());
reset role;
select count(*)::int as deberia_ser_201 from core.authz_audit_log;
rollback;

\echo '15. admin de sucursal registra el celular de un repartidor suyo -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select core.chofer_login_telefono_guardar('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120103', '+529991200001');
rollback;

\echo '16. admin de sucursal no registra el de otra sucursal -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select core.chofer_login_telefono_guardar('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120104', '+529991200002')::text as should_fail;
rollback;

\echo '17. admin de sucursal no libera un bloqueo legal -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select core.org_release_purge_hold('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120501', null) as should_fail;
rollback;

\echo '18. la duena si lo libera -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120101', true);
select count(*)::int as deberia_ser_1 from (select core.org_release_purge_hold('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120501', null) as r) x where r;
rollback;

\echo '19. admin de sucursal no cambia la retencion ni la privacidad del restaurante -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select restaurantes.update_privacy_config('00000000-0000-0000-0000-0000000120a1', null, null, 'v1', 30, 1, false)::text as should_fail;
rollback;

\echo '20. la duena si la cambia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120101', true);
select restaurantes.update_privacy_config('00000000-0000-0000-0000-0000000120a1', null, null, 'v1', 30, 1, false);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-0000000120a1', 3, 90);
rollback;

\echo '21. admin de sucursal no cambia la politica de reincidencia -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-0000000120a1', 0, 90) as should_fail;
rollback;

\echo '22. admin de sucursal lee la licencia del repartidor suyo y no la de otra sucursal -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select count(*)::int as deberia_ser_1 from restaurantes.repartidor_perfil_privado;
rollback;

\echo '23. la duena lee las dos -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120101', true);
select count(*)::int as deberia_ser_2 from restaurantes.repartidor_perfil_privado;
rollback;

\echo '24. el repartidor lee solo la suya -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120104', true);
select count(*)::int as deberia_ser_1 from restaurantes.repartidor_perfil_privado;
rollback;

\echo '25. admin de sucursal no suprime el perfil de otra sucursal -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select restaurantes.suprimir_perfil_repartidor('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120104') as should_fail;
rollback;

\echo '26. borrar la memoria del cliente no deja nombre ni notas importadas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120101', true);
select restaurantes.cliente_borrar_memoria('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120301');
reset role;
select count(*)::int as deberia_ser_1 from restaurantes.customers where id = '00000000-0000-0000-0000-000000120301' and num_nonnulls(name, notes, staff_notes, import_nombre, import_notas) = 0;
rollback;

\echo '27. admin de sucursal no exporta el expediente de toda la organizacion -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select restaurantes.cliente_exportar_arco('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120301') as should_fail;
rollback;

\echo '28. la duena de otra cuenta tampoco -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120105', true);
select restaurantes.cliente_exportar_arco('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120301') as should_fail;
rollback;

\echo '29. con un bloqueo activo la purga no toca la conversacion -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from restaurantes.system_purge_expired_privacy_data(500);
reset role;
select count(*)::int as deberia_ser_1 from restaurantes.whatsapp_conversations where id = '00000000-0000-0000-0000-000000120401' and messages <> '[]'::jsonb;
rollback;

\echo '30. liberado el bloqueo, la purga la vacia -- OK'
begin;
update core.purge_hold set released_at = now(), released_by = placed_by where id = '00000000-0000-0000-0000-000000120501';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) from restaurantes.system_purge_expired_privacy_data(500);
reset role;
select count(*)::int as deberia_ser_0 from restaurantes.whatsapp_conversations where id = '00000000-0000-0000-0000-000000120401' and messages <> '[]'::jsonb;
rollback;

\echo '31. dar de baja a un repartidor con celular y perfil sigue funcionando para el admin de su sucursal -- OK'
begin;
insert into core.chofer_login_telefono (user_id, organization_id, telefono_e164, registrado_por) values ('00000000-0000-0000-0000-000000120103', '00000000-0000-0000-0000-0000000120a1', '+529991200003', '00000000-0000-0000-0000-000000120101');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120102', true);
select core.remove_membership('00000000-0000-0000-0000-0000000120a1', '00000000-0000-0000-0000-000000120103');
reset role;
select count(*)::int as deberia_ser_0 from core.membership where user_id = '00000000-0000-0000-0000-000000120103';
rollback;

\echo '32. sumar es acumulativo y leer no suma -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (core.intento_acceso_contar(repeat('a', 64), 300000, true, false)).n from generate_series(1, 4);
select n from core.intento_acceso_contar(repeat('a', 64), 300000, false, false);
select n::int as deberia_ser_5 from core.intento_acceso_contar(repeat('a', 64), 300000, true, false);
rollback;

\echo '33. pasada la ventana empieza de uno; borrar olvida -- OK'
begin;
insert into core.intento_acceso (llave, n, desde, ultimo) values (repeat('b', 64), 9, now() - interval '10 minutes', now() - interval '1 minute'), (repeat('c', 64), 9, now(), now());
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.intento_acceso_borrar(repeat('c', 64));
select sum(x.n)::int as deberia_ser_12 from (
  select n from core.intento_acceso_contar(repeat('b', 64), 300000, true, true)
  union all select n from core.intento_acceso_contar(repeat('c', 64), 300000, true, false)
  union all select n from core.intento_acceso_contar(repeat('d', 64), 300000, true, false)
) x;
rollback;

\echo '34. nadie con sesion toca los contadores -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000120101', true);
select core.intento_acceso_borrar(repeat('a', 64)) as should_fail;
rollback;

\echo '35. ni se leen directo -- ERROR'
begin;
set local role authenticated;
select count(*) as should_fail from core.intento_acceso;
rollback;
