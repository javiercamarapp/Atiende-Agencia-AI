-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/db/migrations/0117_superadmin_quitar_segundo_factor.sql: un superadmin
-- quita el segundo factor de una persona del equipo, con motivo y bitácora inmutable; nunca el suyo ni el de otro superadmin.
-- Convenciones del gate: scripts/verify-real-postgres-ci/README.md.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000117a1', 'restaurantes', 'Cuenta A', 'quitar-2fa-a', 'active'),
  ('00000000-0000-0000-0000-0000000117b1', 'restaurantes', 'Cuenta B', 'quitar-2fa-b', 'active');
insert into core.staff_user (id, email, full_name, created_via, password_hash) values
  ('00000000-0000-0000-0000-000000011701', 'superadmin@example.com', 'Superadmin', 'seed', 'scrypt$16384$8$1$00$00'),
  ('00000000-0000-0000-0000-000000011702', 'superadmin2@example.com', 'Superadmin Dos', 'seed', 'scrypt$16384$8$1$00$00'),
  ('00000000-0000-0000-0000-000000011703', 'persona@example.com', 'Persona', 'seed', 'scrypt$16384$8$1$00$00'),
  ('00000000-0000-0000-0000-000000011704', 'companera@example.com', 'Companera', 'seed', 'scrypt$16384$8$1$00$00'),
  ('00000000-0000-0000-0000-000000011705', 'finanzas@example.com', 'Finanzas', 'seed', 'scrypt$16384$8$1$00$00'),
  ('00000000-0000-0000-0000-000000011706', 'dueno@example.com', 'Dueno', 'seed', 'scrypt$16384$8$1$00$00');
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-000000011701'), ('00000000-0000-0000-0000-000000011702'), ('00000000-0000-0000-0000-000000011705');
insert into core.cfo_zone_role (staff_user_id, rol, reason) values ('00000000-0000-0000-0000-000000011705', 'finanzas', 'Consulta de finanzas de solo lectura');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000011706', '00000000-0000-0000-0000-0000000117a1', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000011703', '00000000-0000-0000-0000-0000000117a1', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000011704', '00000000-0000-0000-0000-0000000117a1', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000011702', '00000000-0000-0000-0000-0000000117a1', null, 'admin', 'admin');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011703', false);
select core.totp_begin_enrollment('00000000-0000-0000-0000-000000011703', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-000000011703', 100, array['h1']);
select set_config('request.jwt.claim.sub', '', false);
select core.reto_acceso_crear('00000000-0000-0000-0000-000000011703', repeat('a', 64));
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011704', false);
select core.totp_begin_enrollment('00000000-0000-0000-0000-000000011704', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-000000011704', 100, array['h1']);
select set_config('request.jwt.claim.sub', '', false);
select core.reto_acceso_crear('00000000-0000-0000-0000-000000011704', repeat('b', 64));
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', false);
select core.totp_begin_enrollment('00000000-0000-0000-0000-000000011701', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-000000011701', 100, array['h1']);
select set_config('request.jwt.claim.sub', '', false);
select core.reto_acceso_crear('00000000-0000-0000-0000-000000011701', repeat('c', 64));
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011702', false);
select core.totp_begin_enrollment('00000000-0000-0000-0000-000000011702', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-000000011702', 100, array['h1']);
select set_config('request.jwt.claim.sub', '', false);
select core.reto_acceso_crear('00000000-0000-0000-0000-000000011702', repeat('d', 64));

\echo '1. quitarlo borra el factor -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select count(*)::int as deberia_ser_0 from core.staff_totp where staff_user_id = '00000000-0000-0000-0000-000000011703';
rollback;

\echo '2. y sus codigos de recuperacion -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select count(*)::int as deberia_ser_0 from core.staff_backup_code where staff_user_id = '00000000-0000-0000-0000-000000011703';
rollback;

\echo '3. y apaga la bandera que pide el codigo al entrar -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select segundo_factor_activo::int as deberia_ser_0 from core.staff_user where id = '00000000-0000-0000-0000-000000011703';
rollback;

\echo '4. y anula sus retos -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select count(*)::int as deberia_ser_0 from core.reto_acceso where staff_user_id = '00000000-0000-0000-0000-000000011703';
rollback;

\echo '5. un reto emitido antes ya no se puede intentar ni consumir -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role authenticated;
select (core.reto_acceso_intentar(repeat('a', 64)) is not null)::int + (core.reto_acceso_consumir(repeat('a', 64)) is not null)::int as deberia_ser_0;
rollback;

\echo '6. no toca a otra persona de la misma cuenta (factor, codigos y reto) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select (select count(*) from core.staff_totp where staff_user_id = '00000000-0000-0000-0000-000000011704')::int + (select count(*) from core.staff_backup_code where staff_user_id = '00000000-0000-0000-0000-000000011704')::int + (select count(*) from core.reto_acceso where staff_user_id = '00000000-0000-0000-0000-000000011704')::int as deberia_ser_3;
rollback;

\echo '7. no cambia la contrasena de la persona -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select count(*)::int as deberia_ser_1 from core.staff_user where id = '00000000-0000-0000-0000-000000011703' and password_hash = 'scrypt$16384$8$1$00$00';
rollback;

\echo '8. queda un evento con quien, a quien, cuenta, motivo y correo enmascarado -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
select count(*)::int as deberia_ser_1 from core.superadmin_security_event where area = 'org' and event = 'org_second_factor_removed' and actor_user_id = '00000000-0000-0000-0000-000000011701' and target_user_id = '00000000-0000-0000-0000-000000011703' and organization_id = '00000000-0000-0000-0000-0000000117a1' and detail = jsonb_build_object('email', 'p***@example.com', 'motivo', 'Perdio su telefono y sus codigos, identidad confirmada.');
rollback;

\echo '9. el evento no se puede editar -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
update core.superadmin_security_event set detail = '{}'::jsonb where event = 'org_second_factor_removed' returning 1 as should_fail;
rollback;

\echo '10. el evento no se puede borrar -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
delete from core.superadmin_security_event where event = 'org_second_factor_removed' returning 1 as should_fail;
rollback;

\echo '11. repetirlo: ya no hay factor -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '12. la persona puede volver a activarlo despues -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as quitado;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011703', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-000000011703', 'cifrado2');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-000000011703', 200, array['h9']);
reset role;
select segundo_factor_activo::int as deberia_ser_1 from core.staff_user where id = '00000000-0000-0000-0000-000000011703';
rollback;

\echo '13. a si mismo -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011701', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '14. a otro superadmin -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011702', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '15. un dueno de la cuenta que no es superadmin -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011706', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011706', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '16. la propia persona -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011703', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011703', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '17. con el id de un superadmin ajeno (caller falso) -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011706', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '18. superadmin con rol restringido de finanzas -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011705', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011705', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '19. sesion de sistema sin persona -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '20. anon no la puede ejecutar -- RECHAZADO'
begin;
set local role anon;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '21. indicando una cuenta de la que no es parte -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117b1', '00000000-0000-0000-0000-000000011703', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '22. motivo corto -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'corto') as should_fail;
rollback;

\echo '23. motivo de puros espacios -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', '                                        ') as should_fail;
rollback;

\echo '24. motivo de mas de 500 caracteres -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011703', 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx') as should_fail;
rollback;

\echo '25. persona sin factor activo -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011706', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '26. un alta sin confirmar no cuenta como factor -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011706', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-000000011706', 'cifrado');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select core.superadmin_quitar_segundo_factor('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1', '00000000-0000-0000-0000-000000011706', 'Perdio su telefono y sus codigos, identidad confirmada.') as should_fail;
rollback;

\echo '27. la lectura dice quien lo tiene -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select count(*)::int as deberia_ser_1 from jsonb_array_elements(core.list_org_team_for_superadmin('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1')->'miembros') m where m->>'userId' = '00000000-0000-0000-0000-000000011703' and (m->>'segundoFactorActivo')::boolean and not (m->>'esSuperadmin')::boolean;
rollback;

\echo '28. y quien no, y quien es superadmin -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select count(*)::int as deberia_ser_2 from jsonb_array_elements(core.list_org_team_for_superadmin('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1')->'miembros') m where (m->>'userId' = '00000000-0000-0000-0000-000000011706' and not (m->>'segundoFactorActivo')::boolean) or (m->>'userId' = '00000000-0000-0000-0000-000000011702' and (m->>'esSuperadmin')::boolean);
rollback;

\echo '29. la lectura conserva lo que ya devolvia -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011701', true);
select (core.list_org_team_for_superadmin('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1') ?& array['vertical', 'miembros', 'invitaciones', 'sucursales'] and (core.list_org_team_for_superadmin('00000000-0000-0000-0000-000000011701', '00000000-0000-0000-0000-0000000117a1')->'miembros'->0) ?& array['userId', 'correo', 'rol', 'platformRole', 'propertyIds', 'altaEn'])::int as deberia_ser_1;
rollback;

\echo '30. la lectura sigue vacia para quien no es superadmin -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000011706', true);
select (core.list_org_team_for_superadmin('00000000-0000-0000-0000-000000011706', '00000000-0000-0000-0000-0000000117a1') is null)::int as deberia_ser_1;
rollback;

\echo '31. los eventos anteriores siguen siendo validos -- OK'
begin;
insert into core.superadmin_security_event (area, event, actor_user_id) select 'org', x, '00000000-0000-0000-0000-000000011701' from unnest(array['mfa_reset', 'switch_set', 'org_action_approved', 'org_invite_revoked']) x;
select count(*)::int as deberia_ser_4 from core.superadmin_security_event where actor_user_id = '00000000-0000-0000-0000-000000011701';
rollback;
