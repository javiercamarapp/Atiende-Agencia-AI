-- Fixtures + assertions que verifican, contra Postgres REAL,
-- packages/domain-restaurantes/migrations/017_restaurantes_sistema_whatsapp_channel_config.sql bajo sesión de sistema real
-- (`packages/db/src/managed-postgres-engine.ts::withAppSession({ userId: null })` -- `set local role authenticated` + `auth.uid()`
-- SIEMPRE NULL, nunca `service_role`):
--   (A) el webhook de WhatsApp entrante resuelve la organización por `phone_number_id` (antes: RLS deny-all -- ni siquiera el
--       staff podía leer).
--   (B) controles negativos: el staff de otra organización no lee la config ajena, `anon` sigue sin acceso y nadie escribe directo.
--
-- Corre vía ./run.sh (local) o scripts/verify-real-postgres-ci/run-gate.mjs (CI).
-- Cada escenario vive en su propio `begin; ... rollback;` -- nada de esta sección
-- persiste. Los fixtures de abajo SÍ persisten (corren fuera de una transacción, como
-- superusuario, bypass RLS).
\set ON_ERROR_STOP off
\pset pager off

-- ---------------------------------------------------------------------------
-- Fixtures (persisten — corren como postgres, bypass RLS).
-- ---------------------------------------------------------------------------

-- Restaurantes: organización A (ejercitada de punta a punta) + organización B
-- (control cross-tenant), un staff real por cada una, config de WhatsApp de A.
insert into core.organization (id, vertical, name, slug, status) values
  ('73000000-0000-0000-0000-000000000001', 'restaurantes', 'Restaurante Flujos Sistema 2 A', 'flujos-sistema-2-rest-a', 'active'),
  ('73000000-0000-0000-0000-000000000002', 'restaurantes', 'Restaurante Flujos Sistema 2 B', 'flujos-sistema-2-rest-b', 'active')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('73000000-0000-0000-0000-0000000f0a01', 'owner-rest-a@flujos-sistema-2.example.com', 'Owner Rest A', 'seed'),
  ('73000000-0000-0000-0000-0000000f0b01', 'owner-rest-b@flujos-sistema-2.example.com', 'Owner Rest B', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('73000000-0000-0000-0000-0000000f0a01', '73000000-0000-0000-0000-000000000001', null, 'owner', 'owner'),
  ('73000000-0000-0000-0000-0000000f0b01', '73000000-0000-0000-0000-000000000002', null, 'owner', 'owner')
on conflict do nothing;

insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values
  ('73000000-0000-0000-0000-000000000001', '15559990001')
on conflict do nothing;

-- =============================================================================
-- (A) Restaurantes — webhook de WhatsApp entrante resuelve la organización por
--     phone_number_id bajo sesión de sistema.
-- =============================================================================

\echo '=== 1. restaurantes.whatsapp_channel_config SELECT: la sesion de sistema SI resuelve la organizacion por phone_number_id (antes: RLS deny-all, ni el staff podia leer) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as resuelve_organizacion_por_telefono_deberia_ser_1
  from restaurantes.whatsapp_channel_config where phone_number_id = '15559990001';
rollback;

\echo '=== 2. (control positivo) staff real de la organizacion A SIGUE viendo su propia config de whatsapp (misma policy, ahora con escape hatch) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '73000000-0000-0000-0000-0000000f0a01', true);
select count(*)::int as staff_ve_su_propia_config_deberia_ser_1
  from restaurantes.whatsapp_channel_config where organization_id = '73000000-0000-0000-0000-000000000001';
rollback;

\echo '=== 3. (control cross-tenant) staff real de la organizacion B NO ve la config de whatsapp de la organizacion A ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '73000000-0000-0000-0000-0000000f0b01', true);
select count(*)::int as staff_ajeno_no_ve_config_deberia_ser_0
  from restaurantes.whatsapp_channel_config where organization_id = '73000000-0000-0000-0000-000000000001';
rollback;

\echo '=== 4. anon SIGUE sin acceso a restaurantes.whatsapp_channel_config (sin GRANT a anon) ==='
begin;
set local role anon;
select phone_number_id as should_fail from restaurantes.whatsapp_channel_config limit 1;
rollback;

\echo '=== 5. (limite deliberado) un INSERT directo contra restaurantes.whatsapp_channel_config por staff real SIGUE bloqueado -- esta migracion es SOLO SELECT, sin policy de insert/update/delete ==='
begin;
-- as should_fail (INSERT no admite `as alias` al final de VALUES(...)).
set local role authenticated;
select set_config('request.jwt.claim.sub', '73000000-0000-0000-0000-0000000f0a01', true);
insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values ('73000000-0000-0000-0000-000000000001', '15559990099');
rollback;

\echo '=== FIN — revisa arriba: los escenarios marcados should_fail/deberia_ser_N deben terminar en ERROR o el valor N indicado; el resto debe devolver filas/RETURNING reales. ==='
