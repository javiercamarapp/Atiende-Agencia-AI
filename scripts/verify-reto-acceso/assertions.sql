-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/db/migrations/0116_segundo_factor_al_entrar.sql: la bandera sigue al factor
-- y viaja en las lecturas del inicio de sesión; el reto vence, se agota, se usa una vez, es de una sola cuenta y solo lo mueve el sistema.
-- Convenciones del gate: scripts/verify-real-postgres-ci/README.md.
\set ON_ERROR_STOP off
\pset pager off

insert into core.staff_user (id, email, full_name, created_via, password_hash) values
  ('00000000-0000-0000-0000-0000000c1161', 'reto-a@example.com', 'Persona A', 'seed', 'scrypt$16384$8$1$00$00'),
  ('00000000-0000-0000-0000-0000000c1162', 'reto-b@example.com', 'Persona B', 'seed', 'scrypt$16384$8$1$00$00');

\echo '1. sin factor la bandera es falsa -- OK'
begin;
reset role;
select segundo_factor_activo::int as deberia_ser_0 from core.staff_user where id = '00000000-0000-0000-0000-0000000c1161';
rollback;

\echo '2. alta sin confirmar: sigue falsa -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
reset role;
select segundo_factor_activo::int as deberia_ser_0 from core.staff_user where id = '00000000-0000-0000-0000-0000000c1161';
rollback;

\echo '3. confirmar la prende -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
reset role;
select segundo_factor_activo::int as deberia_ser_1 from core.staff_user where id = '00000000-0000-0000-0000-0000000c1161';
rollback;

\echo '4. quitar el factor la apaga -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
select core.totp_disable('00000000-0000-0000-0000-0000000c1161');
reset role;
select segundo_factor_activo::int as deberia_ser_0 from core.staff_user where id = '00000000-0000-0000-0000-0000000c1161';
rollback;

\echo '5. el factor de A no toca a B -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
reset role;
select segundo_factor_activo::int as deberia_ser_0 from core.staff_user where id = '00000000-0000-0000-0000-0000000c1162';
rollback;

\echo '6. la persona no puede apagarse la bandera a mano -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
update core.staff_user set segundo_factor_activo = false where id = '00000000-0000-0000-0000-0000000c1161' returning 1 as should_fail;
rollback;

\echo '7. restablecer la contraseña no quita el factor -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.create_password_reset_token('00000000-0000-0000-0000-0000000c1161', 'rt', now() + interval '1 hour');
select core.consume_password_reset_token('rt', 'scrypt$16384$8$1$11$11');
reset role;
select segundo_factor_activo::int as deberia_ser_1 from core.staff_user where id = '00000000-0000-0000-0000-0000000c1161';
rollback;

\echo '8. la bandera viaja en find_staff_by_email -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (to_jsonb(s)->>'segundo_factor_activo')::boolean::int as deberia_ser_1 from core.find_staff_by_email('reto-a@example.com') s;
rollback;

\echo '9. la bandera viaja en consume_auth_exchange_code (enlace y Google) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.create_auth_exchange_code('00000000-0000-0000-0000-0000000c1161', 'cx', now() + interval '1 minute');
select (to_jsonb(s)->>'segundo_factor_activo')::boolean::int as deberia_ser_1 from core.consume_auth_exchange_code('cx') s;
rollback;

\echo '10. sin factor activo no se emite reto -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1162', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '11. el reto vence en 5 minutos exactos -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') = now() + interval '5 minutes')::int as deberia_ser_1;
rollback;

\echo '12. intentar devuelve la cuenta del reto -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select (core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is not distinct from '00000000-0000-0000-0000-0000000c1161'::uuid)::int as deberia_ser_1;
rollback;

\echo '13. el reto de A nunca devuelve a B aunque B tenga el suyo -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1162', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1162', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1162', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1162', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
select (core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is not distinct from '00000000-0000-0000-0000-0000000c1162'::uuid)::int as deberia_ser_0;
rollback;

\echo '14. sexto intento: agotado -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select (core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null)::int as deberia_ser_1;
rollback;

\echo '15. consumir entrega la cuenta -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select (core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is not distinct from '00000000-0000-0000-0000-0000000c1161'::uuid)::int as deberia_ser_1;
rollback;

\echo '16. un solo uso: consumir dos veces -- OK (null)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select (core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null)::int as deberia_ser_1;
rollback;

\echo '17. usado ya no acepta intentos -- OK (null)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select (core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null)::int as deberia_ser_1;
rollback;

\echo '18. consumir sin haber intentado -- OK (null)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select (core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null)::int as deberia_ser_1;
rollback;

\echo '19. vencido: ni intentar ni consumir -- OK (null)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
reset role;
update core.reto_acceso set expires_at = now() - interval '1 second';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null and core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null)::int as deberia_ser_1;
rollback;

\echo '20. cortar las sesiones anula los retos previos -- OK (null)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
reset role;
update core.staff_user set sessions_revoked_at = now() + interval '1 second' where id = '00000000-0000-0000-0000-0000000c1161';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') is null)::int as deberia_ser_1;
rollback;

\echo '21. un hash que no existe -- OK (null)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (core.reto_acceso_intentar('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') is null)::int as deberia_ser_1;
rollback;

\echo '22. con sesión de persona reto_acceso_crear('0 -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '25. anon reto_acceso_crear('0 -- RECHAZADO'
begin;
set local role anon;
select core.reto_acceso_crear('00000000-0000-0000-0000-0000000c1161', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '23. con sesión de persona reto_acceso_intentar -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '26. anon reto_acceso_intentar -- RECHAZADO'
begin;
set local role anon;
select core.reto_acceso_intentar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '24. con sesión de persona reto_acceso_consumir -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
select core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '27. anon reto_acceso_consumir -- RECHAZADO'
begin;
set local role anon;
select core.reto_acceso_consumir('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') as should_fail;
rollback;

\echo '28. authenticated no lee la tabla -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select count(*) as should_fail from core.reto_acceso;
rollback;

\echo '29. código de recuperación: el segundo uso ya no vale -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c1161', true);
select core.totp_begin_enrollment('00000000-0000-0000-0000-0000000c1161', 'cifrado');
select core.totp_confirm_enrollment('00000000-0000-0000-0000-0000000c1161', 100, array['h1','h2']);
select core.totp_consume_backup_code('00000000-0000-0000-0000-0000000c1161', 'h1');
select core.totp_consume_backup_code('00000000-0000-0000-0000-0000000c1161', 'h1')::int as deberia_ser_0;
rollback;
