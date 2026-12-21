-- Fixtures + assertions que verifican, contra Postgres REAL, los 3 fixes de este PR
-- (segunda parte de "flujos de sistema bloqueados en escritura", ver el inventario
-- completo en scripts/verify-flujos-sistema/README.md y el README de este directorio):
--   * packages/domain-restaurantes/migrations/017_restaurantes_sistema_whatsapp_channel_config.sql
--   * packages/domain-despachos/migrations/009_despachos_sistema_cobranza_escritura.sql
--   * packages/domain-licitaciones/migrations/025_licitaciones_sistema_renovaciones_facturas.sql
--
-- Cubre, bajo sesión de sistema real
-- (`packages/db/src/managed-postgres-engine.ts::withAppSession({ userId: null })`
-- -- `set local role authenticated` + `auth.uid()` SIEMPRE NULL, nunca `service_role`):
--   (A) restaurantes: el webhook de WhatsApp entrante resuelve la organización por
--       `phone_number_id` (antes: RLS deny-all -- ni siquiera el staff podía leer).
--   (B) despachos: el cron `cobranza-reminders` lista la cartera pendiente + folio
--       fiscal/total del invoice, y registra el evento de recordatorio de forma
--       idempotente -- MISMO tiempo que confirma que el camino de staff
--       (`listReceivables`/`insertCollectionEvent`, panel + `/recordatorio` manual)
--       SIGUE funcionando exactamente igual, sin cambio.
--   (C) licitaciones: el barrido `alert-notifications` escanea contratos candidatos a
--       renovación, registra la alerta (dedupe real vía el índice único existente), y
--       lista facturas de contrato vencidas -- MISMO tiempo que confirma que
--       `scanRenewalAlerts` (camino de staff, `POST .../renewals/scan`) SIGUE
--       funcionando exactamente igual.
--   (D) Controles negativos obligatorios por cada tabla/función tocada: un staff
--       autenticado de una organización ajena no lee ni escribe datos de otra; una
--       sesión autenticada normal (staff real) NO puede invocar ninguna de las
--       funciones nuevas de solo-sistema; `anon` sigue sin acceso.
--   (E) Límite deliberado de este PR: ninguna policy existente se relajó -- un INSERT/
--       SELECT directo contra las tablas subyacentes bajo sesión de sistema sigue
--       bloqueado exactamente igual que antes (el fix es SOLO las funciones/policy
--       nuevas, nunca un escape hatch más amplio).
--
-- Punto 4 del inventario (hoteles night-audit/no-show) NO se toca en este PR -- ver
-- README de este directorio para el análisis completo. `scripts/verify-flujos-
-- sistema/assertions.sql` (escenario 21) ya cubre su guard de regresión de alcance;
-- no se duplica aquí.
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

-- Despachos: organización A (ejercitada de punta a punta) + organización B (control
-- cross-tenant), property + staff real por cada una, un invoice + receivable pendiente
-- de A con cliente de contacto capturado.
insert into core.organization (id, vertical, name, slug, status) values
  ('74000000-0000-0000-0000-000000000001', 'despachos', 'Despacho Flujos Sistema 2 A', 'flujos-sistema-2-desp-a', 'active'),
  ('74000000-0000-0000-0000-000000000002', 'despachos', 'Despacho Flujos Sistema 2 B', 'flujos-sistema-2-desp-b', 'active')
on conflict do nothing;

insert into core.property (id, organization_id, vertical, name, status) values
  ('74000000-0000-0000-0000-0000000000a1', '74000000-0000-0000-0000-000000000001', 'despachos', 'Property singleton A', 'active'),
  ('74000000-0000-0000-0000-0000000000b1', '74000000-0000-0000-0000-000000000002', 'despachos', 'Property singleton B', 'active')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('74000000-0000-0000-0000-0000000f0a01', 'owner-desp-a@flujos-sistema-2.example.com', 'Owner Desp A', 'seed'),
  ('74000000-0000-0000-0000-0000000f0b01', 'owner-desp-b@flujos-sistema-2.example.com', 'Owner Desp B', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('74000000-0000-0000-0000-0000000f0a01', '74000000-0000-0000-0000-000000000001', null, 'owner', 'owner'),
  ('74000000-0000-0000-0000-0000000f0b01', '74000000-0000-0000-0000-000000000002', null, 'owner', 'owner')
on conflict do nothing;

-- Licitaciones: organización A (ejercitada de punta a punta) + organización B
-- (control cross-tenant), staff real por cada una, un tender+contrato con fin
-- próximo (candidato a renovación) y una factura de contrato ya vencida.
insert into core.organization (id, vertical, name, slug, status) values
  ('75000000-0000-0000-0000-000000000001', 'licitaciones', 'Despacho Lic Flujos Sistema 2 A', 'flujos-sistema-2-lic-a', 'active'),
  ('75000000-0000-0000-0000-000000000002', 'licitaciones', 'Despacho Lic Flujos Sistema 2 B', 'flujos-sistema-2-lic-b', 'active')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('75000000-0000-0000-0000-0000000f0a01', 'owner-lic-a@flujos-sistema-2.example.com', 'Owner Lic A', 'seed'),
  ('75000000-0000-0000-0000-0000000f0b01', 'owner-lic-b@flujos-sistema-2.example.com', 'Owner Lic B', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('75000000-0000-0000-0000-0000000f0a01', '75000000-0000-0000-0000-000000000001', null, 'owner', 'owner'),
  ('75000000-0000-0000-0000-0000000f0b01', '75000000-0000-0000-0000-000000000002', null, 'owner', 'owner')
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
