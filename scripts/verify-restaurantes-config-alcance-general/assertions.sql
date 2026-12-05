-- Migracion 110 de restaurantes -- verificacion contra Postgres REAL: la configuracion de TODA la organizacion (privacidad y politica de
-- reincidencia de clientes) solo la escribe un owner/admin con acceso a todas las sucursales (`core.membership.property_ids` nulo).
-- Cada escenario corre en su propio `begin; ... rollback;`. Alias `should_fail` = debe terminar en ERROR;
-- alias `..._deberia_ser_N` = el ultimo valor (entero) esperado (ver scripts/verify-real-postgres-ci/run-gate.mjs).
-- Usuario real = rol authenticated con request.jwt.claim.sub = su id; sesion de sistema = claim vacio. Datos ficticios.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-00000110a000', 'restaurantes', 'Alcance Org A', 'alcance-a'),
  ('00000000-0000-0000-0000-00000110b000', 'restaurantes', 'Alcance Org B (ajena)', 'alcance-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-00000110a0a1', '00000000-0000-0000-0000-00000110a000', 'Sucursal A1'),
  ('00000000-0000-0000-0000-00000110a0a2', '00000000-0000-0000-0000-00000110a000', 'Sucursal A2'),
  ('00000000-0000-0000-0000-00000110b0b1', '00000000-0000-0000-0000-00000110b000', 'Sucursal B1')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-00000110a001', 'owner-a@alcance.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-00000110a002', 'admin-general-a@alcance.example.com', 'Admin general A', 'seed'),
  ('00000000-0000-0000-0000-00000110a003', 'admin-acotado-a@alcance.example.com', 'Admin acotado A (solo A1)', 'seed'),
  ('00000000-0000-0000-0000-00000110a004', 'staff-a@alcance.example.com', 'Staff A', 'seed'),
  ('00000000-0000-0000-0000-00000110b001', 'owner-b@alcance.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-00000110a001', '00000000-0000-0000-0000-00000110a000', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-00000110a002', '00000000-0000-0000-0000-00000110a000', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-00000110a003', '00000000-0000-0000-0000-00000110a000', array['00000000-0000-0000-0000-00000110a0a1']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-00000110a004', '00000000-0000-0000-0000-00000110a000', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-00000110b001', '00000000-0000-0000-0000-00000110b000', null, 'owner', 'owner')
on conflict do nothing;

\echo '=== PRIVACIDAD: positivo ==='
\echo '1. el dueño guarda la configuracion y el valor queda'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a001', true);
select * from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Responsable', 'https://ejemplo.test/aviso', 'v2', 90, 15, true);
reset role;
select conversation_retention_days::int as retencion_deberia_ser_90 from restaurantes.privacy_config where organization_id = '00000000-0000-0000-0000-00000110a000';
rollback;

\echo '1b. el admin general (property_ids nulo) guarda la configuracion'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a002', true);
select * from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Responsable', null, 'v2', 120, 20, false);
reset role;
select voice_retention_days::int as retencion_voz_deberia_ser_20 from restaurantes.privacy_config where organization_id = '00000000-0000-0000-0000-00000110a000';
rollback;

\echo '=== PRIVACIDAD: negativo ==='
\echo '2. el admin ACOTADO a una sucursal no la escribe (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a003', true);
select out_organization_id as should_fail from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Otro', 'https://ejemplo.test/otro', 'v9', 30, 0, false);
rollback;

\echo '2b. el rechazo es por permisos (SQLSTATE 42501, el que el API traduce a 403) y la fila del dueño queda intacta'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a001', true);
select * from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Responsable', 'https://ejemplo.test/aviso', 'v2', 90, 15, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a003', true);
do $$
begin
  begin
    perform * from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Otro', 'https://ejemplo.test/otro', 'v9', 30, 0, false);
    raise exception 'el admin acotado no debio poder escribir';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
select (conversation_retention_days = 90 and voice_retention_days = 15 and recording_consent_required and notice_url = 'https://ejemplo.test/aviso')::int as intacta_deberia_ser_1
  from restaurantes.privacy_config where organization_id = '00000000-0000-0000-0000-00000110a000';
rollback;

\echo '2c. el staff no la escribe'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a004', true);
select out_organization_id as should_fail from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Otro', null, 'v9', 30, 0, false);
rollback;

\echo '2d. el dueño de OTRA organizacion no la escribe (cross-tenant)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110b001', true);
select out_organization_id as should_fail from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Otro', null, 'v9', 30, 0, false);
rollback;

\echo '2e. una sesion sin actor (sistema) no la escribe'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select out_organization_id as should_fail from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Otro', null, 'v9', 30, 0, false);
rollback;

\echo '2f. anon no tiene EXECUTE'
begin;
set local role anon;
select out_organization_id as should_fail from restaurantes.update_privacy_config('00000000-0000-0000-0000-00000110a000', 'Otro', null, 'v9', 30, 0, false);
rollback;

\echo '=== POLITICA DE REINCIDENCIA: positivo ==='
\echo '3. el dueño guarda la politica y el valor queda'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a001', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 4, 45);
reset role;
select umbral_no_recogidos::int as umbral_deberia_ser_4 from restaurantes.cliente_politica where organization_id = '00000000-0000-0000-0000-00000110a000';
rollback;

\echo '3b. el admin general guarda la politica'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a002', true);
select (restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 5, 60) ->> 'ventana_dias')::int as ventana_deberia_ser_60;
rollback;

\echo '=== POLITICA DE REINCIDENCIA: negativo ==='
\echo '4. el admin ACOTADO a una sucursal no la escribe (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a003', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 0, 7) as should_fail;
rollback;

\echo '4b. el rechazo es por permisos (42501) y la politica del dueño queda intacta'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a001', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 4, 45);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a003', true);
do $$
begin
  begin
    perform restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 0, 7);
    raise exception 'el admin acotado no debio poder escribir';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
select (umbral_no_recogidos = 4 and ventana_dias = 45)::int as intacta_deberia_ser_1 from restaurantes.cliente_politica where organization_id = '00000000-0000-0000-0000-00000110a000';
rollback;

\echo '4c. el staff no la escribe'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a004', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 0, 7) as should_fail;
rollback;

\echo '4d. el dueño de OTRA organizacion no la escribe (cross-tenant)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110b001', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 0, 7) as should_fail;
rollback;

\echo '4e. una sesion sin actor (sistema) no la escribe'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 0, 7) as should_fail;
rollback;

\echo '4f. anon no tiene EXECUTE'
begin;
set local role anon;
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 0, 7) as should_fail;
rollback;

\echo '4g. la validacion de rango sigue igual para el dueño (umbral fuera de rango)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000110a001', true);
select restaurantes.cliente_politica_guardar('00000000-0000-0000-0000-00000110a000', 99, 45) as should_fail;
rollback;

\echo '=== ESTRUCTURA ==='
\echo '5. las dos funciones siguen siendo security definer con search_path fijo'
begin;
select count(*)::int as definer_con_search_path_deberia_ser_2
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'restaurantes'
   and p.proname in ('update_privacy_config', 'cliente_politica_guardar')
   and p.prosecdef
   and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%');
rollback;
