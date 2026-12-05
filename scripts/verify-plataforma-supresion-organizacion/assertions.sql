-- Migracion 0112 -- verificacion contra Postgres REAL de la lista de supresion POR ORGANIZACION.
-- Cada escenario corre en su propio `begin; ... rollback;`. Alias `should_fail` = debe terminar en ERROR;
-- alias `..._deberia_ser_N` = el ultimo valor (entero) esperado (ver scripts/verify-real-postgres-ci/run-gate.mjs).
-- Sesion de SISTEMA = rol authenticated con request.jwt.claim.sub vacio; usuario real = claim con su id.
-- Datos ficticios. Los hashes salen de valores ficticios: nunca hay telefonos ni correos reales.
--   sha256('atiende:supresion:v1:telefono:+525512345678') = a896f051...ef4120 (mismo vector que verify-plataforma-supresion)
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-00000112a000', 'restaurantes', 'Supresion Org A', 'org-supresion-org-a', 'active'),
  ('00000000-0000-0000-0000-00000112b000', 'restaurantes', 'Supresion Org B', 'org-supresion-org-b', 'active')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-00000112a001', 'owner-sup-org-a@example.com', 'Owner A', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-00000112a001', '00000000-0000-0000-0000-00000112a000', null, 'owner', 'owner')
on conflict do nothing;

\echo '=== REGISTRO Y CONSULTA (sesion de sistema) ==='
\echo '1. el sistema registra una baja nueva en la organizacion A: devuelve true'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes')::int as nueva_deberia_ser_1;
rollback;

\echo '2. idempotente: la segunda vez devuelve false y queda UNA fila'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes')::int as segunda_deberia_ser_0;
rollback;

\echo '2b. tras dos registros iguales solo existe una fila'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
reset role;
select count(*)::int as filas_deberia_ser_1 from core.supresion_contacto_organizacion where valor_hash = 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120';
rollback;

\echo '3. esta_suprimido_en_organizacion devuelve true en la organizacion que registro'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as suprimido_deberia_ser_1;
rollback;

\echo '=== AISLAMIENTO ENTRE ORGANIZACIONES ==='
\echo '4. la baja de A NO responde por B (cross-tenant)'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112b000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as suprimido_en_b_deberia_ser_0;
rollback;

\echo '4b. la baja de A NO entra a la lista global de plataforma'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.esta_suprimido('telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as suprimido_global_deberia_ser_0;
rollback;

\echo '4c. el tipo cuenta: registrado como telefono, el mismo hash como correo no esta suprimido'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'correo', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as suprimido_deberia_ser_0;
rollback;

\echo '=== REACTIVACION (sesion de sistema) ==='
\echo '5. reactivar quita la baja de ESA organizacion: devuelve true y deja de estar suprimido'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.reactivar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120');
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as suprimido_deberia_ser_0;
rollback;

\echo '5b. reactivar sin baja previa devuelve false'
begin;
set local role authenticated;
select core.reactivar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as quitada_deberia_ser_0;
rollback;

\echo '5c. reactivar en B NO quita la baja de A (cross-tenant)'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
select core.reactivar_supresion_organizacion('00000000-0000-0000-0000-00000112b000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120');
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as sigue_en_a_deberia_ser_1;
rollback;

\echo '5d. reactivar en una organizacion NO borra una baja de la lista GLOBAL'
begin;
set local role authenticated;
select core.registrar_supresion('telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'baja', 'whatsapp.citas', null);
select core.reactivar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120');
select core.esta_suprimido('telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120')::int as global_intacta_deberia_ser_1;
rollback;

\echo '=== SOLO SISTEMA: una sesion de usuario no registra, no reactiva ni consulta ==='
\echo '6. sesion de staff (auth.uid real, dueño de A) NO puede registrar'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000112a001', true);
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes') as should_fail;
rollback;

\echo '6b. sesion de staff NO puede reactivar'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000112a001', true);
select core.reactivar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120') as should_fail;
rollback;

\echo '6c. sesion de staff NO puede consultar'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000112a001', true);
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120') as should_fail;
rollback;

\echo '=== ANON: sin EXECUTE ==='
\echo '7. anon NO puede registrar'
begin;
set local role anon;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes') as should_fail;
rollback;

\echo '7b. anon NO puede reactivar'
begin;
set local role anon;
select core.reactivar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120') as should_fail;
rollback;

\echo '7c. anon NO puede consultar'
begin;
set local role anon;
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120') as should_fail;
rollback;

\echo '=== TABLA: sin acceso directo para los roles de la aplicacion ==='
\echo '8. authenticated (sistema) NO lee la tabla directo'
begin;
set local role authenticated;
select count(*) as should_fail from core.supresion_contacto_organizacion;
rollback;

\echo '8b. authenticated (sistema) NO escribe la tabla directo'
begin;
set local role authenticated;
insert into core.supresion_contacto_organizacion (organization_id, tipo, valor_hash, origen) values ('00000000-0000-0000-0000-00000112a000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'directo') returning 1 as should_fail;
rollback;

\echo '8c. authenticated (sistema) NO borra la tabla directo'
begin;
set local role authenticated;
delete from core.supresion_contacto_organizacion returning 1 as should_fail;
rollback;

\echo '8d. anon NO lee la tabla directo'
begin;
set local role anon;
select count(*) as should_fail from core.supresion_contacto_organizacion;
rollback;

\echo '=== PARAMETROS INVALIDOS ==='
\echo '9. organizacion nula se rechaza'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion(null, 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes') as should_fail;
rollback;

\echo '9b. un valor en claro (no es SHA-256 en hex) se rechaza'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112a000', 'telefono', '+525512345678', 'whatsapp.restaurantes') as should_fail;
rollback;

\echo '9c. un tipo desconocido se rechaza'
begin;
set local role authenticated;
select core.esta_suprimido_en_organizacion('00000000-0000-0000-0000-00000112a000', 'sms', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120') as should_fail;
rollback;

\echo '9d. una organizacion inexistente se rechaza (llave foranea)'
begin;
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-0000deadbeef', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes') as should_fail;
rollback;

\echo '=== ESTRUCTURA ==='
\echo '10. al borrar la organizacion se va su lista (cascade)'
begin;
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-00000112c000', 'restaurantes', 'Supresion Org C', 'org-supresion-org-c', 'active');
set local role authenticated;
select core.registrar_supresion_organizacion('00000000-0000-0000-0000-00000112c000', 'telefono', 'a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120', 'whatsapp.restaurantes');
reset role;
delete from core.organization where id = '00000000-0000-0000-0000-00000112c000';
select count(*)::int as filas_deberia_ser_0 from core.supresion_contacto_organizacion where organization_id = '00000000-0000-0000-0000-00000112c000';
rollback;

\echo '11. las tres funciones son security definer con search_path fijo'
begin;
select count(*)::int as definer_con_search_path_deberia_ser_3
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'core'
   and p.proname in ('registrar_supresion_organizacion', 'reactivar_supresion_organizacion', 'esta_suprimido_en_organizacion')
   and p.prosecdef
   and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%');
rollback;

\echo '12. RLS habilitado en la tabla y sin ninguna policy'
begin;
select ((select relrowsecurity from pg_class where oid = 'core.supresion_contacto_organizacion'::regclass)::int
        + (select (count(*) = 0)::int from pg_policies where schemaname = 'core' and tablename = 'supresion_contacto_organizacion'))::int as rls_sin_policies_deberia_ser_2;
rollback;
