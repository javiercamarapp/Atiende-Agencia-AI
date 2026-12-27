\set ON_ERROR_STOP on
\pset pager off
\echo '=== 1. La ultima venta es la directa: Rappi y Uber mas recientes no la mueven, y una sucursal solo de plataforma no tiene fechas ==='
begin;
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-0000000204d1', 'restaurantes', 'Prueba', 'prueba-204', 'active'), ('00000000-0000-0000-0000-0000000204d2', 'restaurantes', 'Ajena', 'ajena-204', 'active');
insert into core.staff_user (id, email, full_name) values ('00000000-0000-0000-0000-0000000204a1', 'duenio@prueba.mx', 'Dueño'), ('00000000-0000-0000-0000-0000000204a2', 'ajeno@prueba.mx', 'Ajeno');
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000204a1', '00000000-0000-0000-0000-0000000204d1', 'owner', 'owner'), ('00000000-0000-0000-0000-0000000204a2', '00000000-0000-0000-0000-0000000204d2', 'owner', 'owner');
insert into core.property (id, organization_id, vertical, name) values ('00000000-0000-0000-0000-0000000204e1', '00000000-0000-0000-0000-0000000204d1', 'restaurantes', 'Mixta'), ('00000000-0000-0000-0000-0000000204e2', '00000000-0000-0000-0000-0000000204d1', 'restaurantes', 'Solo apps');
insert into restaurantes.branch_detail (property_id, slug, organization_id, zona_horaria) values
  ('00000000-0000-0000-0000-0000000204e1', 'mixta', '00000000-0000-0000-0000-0000000204d1', 'America/Merida'), ('00000000-0000-0000-0000-0000000204e2', 'solo-apps', '00000000-0000-0000-0000-0000000204d1', 'America/Merida');
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, source, canal, created_at, items)
select '00000000-0000-0000-0000-0000000204d1', p::uuid, 'x', '', 100, 'entregado', s, 'recoger', t::timestamptz, '[]'::jsonb from (values
  ('00000000-0000-0000-0000-0000000204e1', 'rappi', '2026-01-10T20:00:00Z'), ('00000000-0000-0000-0000-0000000204e1', 'whatsapp', '2026-03-02T20:00:00Z'),
  ('00000000-0000-0000-0000-0000000204e1', 'voice', '2026-12-06T20:00:00Z'), ('00000000-0000-0000-0000-0000000204e1', 'rappi', '2026-12-20T20:00:00Z'),
  ('00000000-0000-0000-0000-0000000204e1', 'uber', '2026-12-21T20:00:00Z'), ('00000000-0000-0000-0000-0000000204e2', 'rappi', '2026-12-20T20:00:00Z')) v(p, s, t);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000204a1', true);
set local role authenticated;
do $$
declare r record;
begin
  select * into strict r from restaurantes.cfo_cobertura('00000000-0000-0000-0000-0000000204d1', array['00000000-0000-0000-0000-0000000204e1'::uuid]);
  if (r.primer_dia, r.ultimo_dia) is distinct from ('2026-03-02'::date, '2026-12-06'::date) then raise exception 'mixta: % a %', r.primer_dia, r.ultimo_dia; end if;
  select * into strict r from restaurantes.cfo_cobertura('00000000-0000-0000-0000-0000000204d1', array['00000000-0000-0000-0000-0000000204e2'::uuid]);
  if r.primer_dia is not null or r.ultimo_dia is not null or r.zona <> 'America/Merida' then raise exception 'solo apps: %', r; end if;
end $$;
rollback;

\echo '=== 2. RECHAZADO: un visitante (anon) no puede ejecutarla ==='
begin;
set local role anon;
select count(*) as should_fail from restaurantes.cfo_cobertura('00000000-0000-0000-0000-0000000204d1', null);
rollback;

\echo '=== 3. RECHAZADO: quien no es de la organizacion no la lee ==='
begin;
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-0000000204d1', 'restaurantes', 'Prueba', 'prueba-204', 'active');
insert into core.staff_user (id, email, full_name) values ('00000000-0000-0000-0000-0000000204a2', 'ajeno@prueba.mx', 'Ajeno');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000204a2', true);
set local role authenticated;
select count(*) as should_fail from restaurantes.cfo_cobertura('00000000-0000-0000-0000-0000000204d1', null);
rollback;
