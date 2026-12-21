-- Fixtures + assertions que verifican, contra Postgres REAL, los recorridos de
-- STAFF AUTENTICADO (sesión con `auth.uid()` real + membership real -- a
-- diferencia de scripts/verify-flujos-sistema(-2)/verify-hoteles-night-audit-sistema,
-- que cubren la sesión de SISTEMA para las mismas 6 verticales) para hoteles
-- (recepción, de punta a punta) + restaurantes + citas (los 2 siguientes en
-- prioridad -- ver README de este directorio). rentas/despachos/licitaciones
-- quedan para un segundo PR, ver README.
--
-- Cubre el fix real de este PR:
--   * packages/domain-hoteles/migrations/025_reserva_lifecycle_staff_grants.sql
-- (3 bugs en la máquina de estados de reservas de recepción -- ver el comentario
-- de cabecera de esa migración para la causa raíz completa de cada uno).
--
-- Corre vía ./run.sh (local) o scripts/verify-real-postgres-ci/run-gate.mjs (CI).
-- Cada escenario vive en su propio `begin; ... rollback;` -- nada de esta sección
-- persiste, salvo los fixtures de abajo (corren fuera de una transacción, como
-- superusuario, bypass RLS). IMPORTANTE: cada bloque es TOTALMENTE autocontenido
-- (no confía en que un bloque anterior haya persistido nada), mismo patrón que
-- scripts/verify-hoteles-night-audit-sistema/assertions.sql. `-- as should_fail`
-- dentro de un bloque (en vez de `as should_fail` real) marca escenarios cuya
-- sentencia objetivo (típicamente un INSERT sin RETURNING) no admite alias de
-- columna -- ver scripts/verify-real-postgres-ci/run-gate.mjs (`SHOULD_FAIL_RE`
-- matchea el texto completo del bloque, comentarios incluidos).
\set ON_ERROR_STOP off
\pset pager off

-- ---------------------------------------------------------------------------
-- Fixtures (persisten — corren como postgres, bypass RLS).
-- ---------------------------------------------------------------------------

-- Hoteles: organización A (ejercitada de punta a punta) + organización B (control
-- cross-tenant), cada una con su property y staff owner real, más un staff de A
-- SIN acceso a la property A1 (membership real, property_ids acotado a otra
-- property que no existe en los fixtures -- "caso negativo con un rol sin
-- permiso").
insert into core.organization (id, vertical, name, slug, status) values
  ('80000000-0000-0000-0000-000000000001', 'hoteles', 'Hotel Flujos Staff A', 'flujos-staff-hotel-a', 'active'),
  ('80000000-0000-0000-0000-000000000002', 'hoteles', 'Hotel Flujos Staff B', 'flujos-staff-hotel-b', 'active')
on conflict do nothing;

insert into core.property (id, organization_id, vertical, name, status) values
  ('80000000-0000-0000-0000-0000000000a1', '80000000-0000-0000-0000-000000000001', 'hoteles', 'Property A1', 'active'),
  ('80000000-0000-0000-0000-0000000000b1', '80000000-0000-0000-0000-000000000002', 'hoteles', 'Property B1', 'active')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('80000000-0000-0000-0000-0000000f0a01', '80000000-0000-0000-0000-000000000001', null, 'owner', 'owner'),
  ('80000000-0000-0000-0000-0000000f0b01', '80000000-0000-0000-0000-000000000002', null, 'owner', 'owner'),
  -- property_ids apunta SOLO a una property que no existe en estos fixtures -- este
  -- staff SÍ es miembro real de la organización A, pero `core.has_property_access`/
  -- `hoteles.can_manage_reservations` deben rechazarlo para la property A1.
  ('80000000-0000-0000-0000-0000000f0c01', '80000000-0000-0000-0000-000000000001',
   array['80000000-0000-0000-0000-0000000000c1']::uuid[], 'member', 'frontdesk')
on conflict do nothing;

-- Restaurantes: organización A (ejercitada de punta a punta) + organización B
-- (control cross-tenant), branch/property de A, staff owner real de A y B, un
-- repartidor real de A, y un staff_user de A SIN NINGÚN membership (0 filas en
-- core.membership) -- "caso negativo con un rol sin permiso": las policies ALL de
-- categories/products/promotions/orders de esta vertical no distinguen
-- vertical_role (cualquier miembro de la organización puede gestionar el menú),
-- así que el control negativo real aquí es "sin membership en absoluto", no un
-- rol más débil -- ver README.
insert into core.organization (id, vertical, name, slug, status) values
  ('82000000-0000-0000-0000-000000000001', 'restaurantes', 'Restaurante Flujos Staff A', 'flujos-staff-rest-a', 'active'),
  ('82000000-0000-0000-0000-000000000002', 'restaurantes', 'Restaurante Flujos Staff B', 'flujos-staff-rest-b', 'active')
on conflict do nothing;

insert into core.property (id, organization_id, vertical, name, status) values
  ('82000000-0000-0000-0000-0000000000a1', '82000000-0000-0000-0000-000000000001', 'restaurantes', 'Branch A1', 'active')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('82000000-0000-0000-0000-0000000f0a01', 'owner-a@flujos-staff-rest.example.test', 'Owner A', 'seed'),
  ('82000000-0000-0000-0000-0000000f0b01', 'owner-b@flujos-staff-rest.example.test', 'Owner B', 'seed'),
  ('82000000-0000-0000-0000-0000000f0a02', 'repartidor-a@flujos-staff-rest.example.test', 'Repartidor A', 'seed'),
  ('82000000-0000-0000-0000-0000000f0a03', 'sin-membership-a@flujos-staff-rest.example.test', 'Sin Membership A', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('82000000-0000-0000-0000-0000000f0a01', '82000000-0000-0000-0000-000000000001', null, 'owner', 'owner'),
  ('82000000-0000-0000-0000-0000000f0b01', '82000000-0000-0000-0000-000000000002', null, 'owner', 'owner'),
  ('82000000-0000-0000-0000-0000000f0a02', '82000000-0000-0000-0000-000000000001', null, 'member', 'repartidor')
on conflict do nothing;
-- '...f0a03' (Sin Membership A) deliberadamente SIN fila en core.membership.

-- Un pedido ya "recibido" (simulando la llegada por WhatsApp/voz bajo sesión de
-- sistema vía `create_order_idempotent`, que es exclusiva de sistema -- ver
-- README) -- los escenarios de abajo ejercitan que STAFF lo avanza por sus
-- estados, no la recepción en sí (ya cubierta por scripts/verify-flujos-sistema*
-- para esta vertical).
insert into restaurantes.orders (id, customer_name, customer_phone, organization_id, branch, property_id, total, status, items, source, dedupe_fingerprint) values
  ('82000000-0000-0000-0000-0000000000e1', 'Cliente Flujos Staff', '+525500000010', '82000000-0000-0000-0000-000000000001', 'Branch A1', '82000000-0000-0000-0000-0000000000a1', 150, 'pending', '[]'::jsonb, 'whatsapp', repeat('7', 64))
on conflict do nothing;

-- Citas: organización A (ejercitada de punta a punta) + organización B (control
-- cross-tenant), property de A, staff owner real de A y B, y un staff de A SIN
-- acceso a la property A1 (mismo patrón que hoteles -- membership_covers_property
-- debe rechazarlo).
insert into core.organization (id, vertical, name, slug, status) values
  ('84000000-0000-0000-0000-000000000001', 'citas', 'Citas Flujos Staff A', 'flujos-staff-citas-a', 'active'),
  ('84000000-0000-0000-0000-000000000002', 'citas', 'Citas Flujos Staff B', 'flujos-staff-citas-b', 'active')
on conflict do nothing;

insert into core.property (id, organization_id, vertical, name, status) values
  ('84000000-0000-0000-0000-0000000000a1', '84000000-0000-0000-0000-000000000001', 'citas', 'Sucursal A1', 'active')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('84000000-0000-0000-0000-0000000f0a01', '84000000-0000-0000-0000-000000000001', null, 'owner', 'owner'),
  ('84000000-0000-0000-0000-0000000f0b01', '84000000-0000-0000-0000-000000000002', null, 'owner', 'owner'),
  ('84000000-0000-0000-0000-0000000f0c01', '84000000-0000-0000-0000-000000000001',
   array['84000000-0000-0000-0000-0000000000c1']::uuid[], 'member', 'staff')
on conflict do nothing;

































-- =============================================================================
-- RESTAURANTES — alta de catálogo + ciclo de vida del pedido + repartidor + promo.
-- =============================================================================

\echo '=== 18. staff da de alta una categoría ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a01', true);
insert into restaurantes.categories (organization_id, name, slug, display_order)
values ('82000000-0000-0000-0000-000000000001', 'Bebidas', 'bebidas-flujos-staff', 0)
returning (id is not null)::int as staff_crea_categoria_deberia_ser_1;
rollback;

\echo '=== 19. staff da de alta un producto ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a01', true);
insert into restaurantes.products (organization_id, name, price, is_available)
values ('82000000-0000-0000-0000-000000000001', 'Agua flujos staff', 20, true)
returning (id is not null)::int as staff_crea_producto_deberia_ser_1;
rollback;

\echo '=== 20. staff avanza un pedido ya recibido por sus estados (pending -> preparando -> en_camino -> entregado) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a01', true);
update restaurantes.orders set status = 'preparando' where id = '82000000-0000-0000-0000-0000000000e1' and organization_id = '82000000-0000-0000-0000-000000000001' and status = 'pending';
update restaurantes.orders set status = 'en_camino' where id = '82000000-0000-0000-0000-0000000000e1' and organization_id = '82000000-0000-0000-0000-000000000001' and status = 'preparando';
update restaurantes.orders set status = 'entregado', delivered_at = now() where id = '82000000-0000-0000-0000-0000000000e1' and organization_id = '82000000-0000-0000-0000-000000000001' and status = 'en_camino'
returning (status = 'entregado' and delivered_at is not null)::int as staff_avanza_pedido_hasta_entregado_deberia_ser_1;
rollback;

\echo '=== 21. staff asigna un repartidor al pedido ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a01', true);
update restaurantes.orders set assigned_repartidor_id = '82000000-0000-0000-0000-0000000f0a02', estimated_delivery_at = now() + interval '30 min'
where id = '82000000-0000-0000-0000-0000000000e1' and organization_id = '82000000-0000-0000-0000-000000000001'
returning (assigned_repartidor_id = '82000000-0000-0000-0000-0000000f0a02')::int as staff_asigna_repartidor_deberia_ser_1;
rollback;

\echo '=== 22. staff crea una promoción (alta de catálogo -- la redención en sí es system-only, ver escenario 22b) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a01', true);
insert into restaurantes.promotions (organization_id, code, name, type, value, is_active)
values ('82000000-0000-0000-0000-000000000001', 'FLUJOSSTAFF10', '10 off flujos staff', 'percentage', 10, true)
returning (id is not null)::int as staff_crea_promocion_deberia_ser_1;
rollback;

\echo '=== 22b. (límite deliberado, ajeno a este PR) restaurantes.increment_promotion_uses es EXCLUSIVA de sesión de sistema desde packages/domain-restaurantes/migrations/018_restaurantes_caller_binding_fase3.sql (otro agente, prefijos ...000147-000151, "caller binding") -- el único caller real es el checkout público (createOrder, sesión de sistema); un staff real SIGUE rechazado al llamarla directo ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a01', true);
insert into restaurantes.promotions (organization_id, code, name, type, value, is_active)
values ('82000000-0000-0000-0000-000000000001', 'FLUJOSSTAFF10B', '10 off flujos staff b', 'percentage', 10, true)
returning id \gset flujos_staff_promo_
select restaurantes.increment_promotion_uses('82000000-0000-0000-0000-000000000001', :'flujos_staff_promo_id') as should_fail;
rollback;

\echo '=== 23. (rol sin permiso) staff_user de la organización A SIN NINGÚN membership NO puede dar de alta una categoría ==='
begin;
-- as should_fail (INSERT no admite `as alias` al final de VALUES(...)).
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0a03', true);
insert into restaurantes.categories (organization_id, name, slug, display_order)
values ('82000000-0000-0000-0000-000000000001', 'Sin permiso', 'sin-permiso-flujos-staff', 0);
rollback;

\echo '=== 24. (cross-tenant) staff real de la organización B NO ve el pedido de la organización A ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0b01', true);
select count(*)::int as staff_ajeno_no_ve_pedido_deberia_ser_0
  from restaurantes.orders where id = '82000000-0000-0000-0000-0000000000e1';
rollback;

\echo '=== 25. (cross-tenant) staff real de la organización B NO puede actualizar el pedido de la organización A -- 0 filas, sin error ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '82000000-0000-0000-0000-0000000f0b01', true);
update restaurantes.orders set status = 'cancelado' where id = '82000000-0000-0000-0000-0000000000e1' and organization_id = '82000000-0000-0000-0000-000000000001';
-- `reset role` (bypass RLS) SOLO para verificar el estado resultante -- staff B
-- no tiene policy de SELECT que le deje ver este pedido de la organización A en
-- absoluto, así que sin esto la cuenta daría 0 por invisibilidad, no por
-- confirmar que el UPDATE de arriba en verdad no tocó nada.
reset role;
select count(*)::int as pedido_ajeno_sigue_pending_deberia_ser_1
  from restaurantes.orders where id = '82000000-0000-0000-0000-0000000000e1' and status = 'pending';
rollback;

\echo '=== 26. anon NO puede leer pedidos (sin GRANT a anon) ==='
begin;
set local role anon;
select id as should_fail from restaurantes.orders limit 1;
rollback;





















\echo '=== FIN — revisa arriba: los escenarios marcados should_fail/deberia_ser_N deben terminar en ERROR o el valor N indicado; el resto debe devolver filas/RETURNING reales. ==='
