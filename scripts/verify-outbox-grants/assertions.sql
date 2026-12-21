-- Fixtures + assertions that verify, against REAL Postgres (real RLS + real GRANT —
-- NOT the in-memory test repo, which never applies either), that the fix in
-- migrations 86-91 (*_email_outbox_authenticated_grants.sql) actually works for the
-- only outbox that remains (restaurantes; Atiende is restaurants-only since 21-dic-2026
-- and migration 0107 dropped the hoteles/citas/despachos/licitaciones schemas, so their
-- outbox scenarios were removed): the outbox functions are callable by `authenticated`,
-- AND the internal authorization check each function adds actually blocks a staff
-- session without real access to the target organization (never a silent cross-tenant
-- leak from the GRANT).
--
-- Every scenario below runs inside its own `begin; ... rollback;` — nothing here
-- persists. Expected errors are marked with the `as should_fail` alias.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-00000000000d', 'restaurantes', 'Org D (restaurantes)', 'org-d-restaurantes')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-000000000001', 'staff-a@example.com', 'Staff A', 'seed'),
  ('00000000-0000-0000-0000-000000000002', 'staff-other@example.com', 'Staff Other', 'seed')
on conflict do nothing;

-- staff 1 pertenece a la org D; staff 2 no pertenece a NINGUNA — es el caso "staff real pero sin acceso".
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', null, 'admin', 'admin')
on conflict do nothing;

\echo '=== 1. (retiro de verticales, 0104 y 0107) ya no existen las colas de rentas, hoteles, citas, despachos ni licitaciones ==='
begin;
select count(*) as esquemas_retirados_deberia_ser_0 from pg_namespace where nspname in ('rentas', 'hoteles', 'citas', 'despachos', 'licitaciones');
rollback;

\echo '=== 2. sesion de sistema (auth.uid() IS NULL) SI puede encolar (restaurantes.enqueue_messaging_outbox) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.enqueue_messaging_outbox('00000000-0000-0000-0000-00000000000d', 'email', 'test.event', 'dedupe-sys-1', '{}'::jsonb) as enqueued_id;
rollback;

\echo '=== 3. staff CON membership SI puede encolar (restaurantes.enqueue_messaging_outbox) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select restaurantes.enqueue_messaging_outbox('00000000-0000-0000-0000-00000000000d', 'email', 'staff.invite', 'dedupe-rest-1', '{}'::jsonb) as enqueued_id;
rollback;

\echo '=== 4. staff SIN membership de la org objetivo es RECHAZADO (cross-tenant) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select restaurantes.enqueue_messaging_outbox('00000000-0000-0000-0000-00000000000d', 'email', 'test.event', 'dedupe-nomember-1', '{}'::jsonb) as should_fail;
rollback;

\echo '=== 5. staff con sesion real NO puede reclamar el lote de correo (claim_email_outbox_batch es solo de sistema) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select count(*) as should_fail from restaurantes.claim_email_outbox_batch(5);
rollback;

\echo '=== 6. sesion de sistema SI puede encolar + reclamar el lote de correo ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.enqueue_messaging_outbox('00000000-0000-0000-0000-00000000000d', 'email', 'test.event', 'dedupe-sys-2', '{}'::jsonb) as enqueued_id;
select count(*) as reclamados_deberia_ser_1 from restaurantes.claim_email_outbox_batch(5);
rollback;

\echo '=== 7. anon no puede encolar (sin GRANT a anon) ==='
begin;
set local role anon;
select restaurantes.enqueue_messaging_outbox('00000000-0000-0000-0000-00000000000d', 'email', 'test.event', 'dedupe-anon-1', '{}'::jsonb) as should_fail;
rollback;
