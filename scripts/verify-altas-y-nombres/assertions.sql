-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales):
--   A) 197 restaurantes.auditoria_actores: owner/admin resuelve nombres de su bitácora; staff, otra organización, sistema y anon no; el equipo de la
--      plataforma sale sin nombre; un id que no está en la bitácora no se revela.
--   B) 0113 core.superadmin_nombres_personas: solo el propio superadmin; caller-binding falso, staff y anon no.
--   C) la lista de «lo que falta» (SQL_POR_ACTIVAR de packages/db/src/alta-propiedad-repository.ts) dice lo mismo que core.propiedad_pasos_activacion.
--   D) copiar el menú de otra sucursal (copiarMenuDeSucursal de domain-restaurantes): owner sí, sin pisar; staff y otra organización no.
-- C y D llevan la consulta tal cual sale del TypeScript, con los parámetros sustituidos.
-- Convenciones del gate: scripts/verify-real-postgres-ci/README.md.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000b1970', 'restaurantes', 'Resto nombres', 'resto-nombres', 'active'),
  ('00000000-0000-0000-0000-0000000b1971', 'restaurantes', 'Resto ajeno', 'resto-ajeno-197', 'active');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000b2001', 'duena-197@example.com', 'Dueña Prueba', 'seed'),
  ('00000000-0000-0000-0000-0000000b2002', 'staff-197@example.com', 'Cajera Prueba', 'seed'),
  ('00000000-0000-0000-0000-0000000b2003', 'ajeno-197@example.com', 'Dueño Ajeno', 'seed'),
  ('00000000-0000-0000-0000-0000000b2004', 'anterior-197@example.com', 'Persona Anterior', 'seed'),
  ('00000000-0000-0000-0000-0000000b2005', 'soporte-197@example.com', 'Soporte Plataforma', 'seed'),
  ('00000000-0000-0000-0000-0000000b2006', 'suelta-197@example.com', 'Nadie En Bitácora', 'seed');
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000b2005');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000b2001', '00000000-0000-0000-0000-0000000b1970', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000b2002', '00000000-0000-0000-0000-0000000b1970', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000b2003', '00000000-0000-0000-0000-0000000b1971', null, 'owner', 'owner');
insert into core.property (id, organization_id, name, status) values
  ('00000000-0000-0000-0000-0000000b3001', '00000000-0000-0000-0000-0000000b1970', 'Norte', 'active'), ('00000000-0000-0000-0000-0000000b3002', '00000000-0000-0000-0000-0000000b1970', 'Sur', 'inactive'), ('00000000-0000-0000-0000-0000000b3003', '00000000-0000-0000-0000-0000000b1970', 'Playa', 'inactive'), ('00000000-0000-0000-0000-0000000b3004', '00000000-0000-0000-0000-0000000b1971', 'Ajena', 'active');
insert into restaurantes.branch_detail (property_id, organization_id, slug, display_order) values
  ('00000000-0000-0000-0000-0000000b3001', '00000000-0000-0000-0000-0000000b1970', 'norte', 0), ('00000000-0000-0000-0000-0000000b3002', '00000000-0000-0000-0000-0000000b1970', 'sur', 1), ('00000000-0000-0000-0000-0000000b3003', '00000000-0000-0000-0000-0000000b1970', 'playa', 2), ('00000000-0000-0000-0000-0000000b3004', '00000000-0000-0000-0000-0000000b1971', 'ajena', 0);
insert into core.propiedad_alta_log (organization_id, property_id, vertical, origen, accion, actor_user_id) values ('00000000-0000-0000-0000-0000000b1970', '00000000-0000-0000-0000-0000000b3002', 'restaurantes', 'dueno', 'alta', '00000000-0000-0000-0000-0000000b2001');
insert into restaurantes.products (id, organization_id, name, price) values
  ('00000000-0000-0000-0000-0000000b4001', '00000000-0000-0000-0000-0000000b1970', 'Taco', 20), ('00000000-0000-0000-0000-0000000b4002', '00000000-0000-0000-0000-0000000b1970', 'Agua', 15), ('00000000-0000-0000-0000-0000000b4003', '00000000-0000-0000-0000-0000000b1970', 'Flan', 30), ('00000000-0000-0000-0000-0000000b4004', '00000000-0000-0000-0000-0000000b1971', 'Ajeno', 99);
insert into restaurantes.branch_products (property_id, product_id, price, is_available, agotado_hasta) values
  ('00000000-0000-0000-0000-0000000b3001', '00000000-0000-0000-0000-0000000b4001', 22, true, null), ('00000000-0000-0000-0000-0000000b3001', '00000000-0000-0000-0000-0000000b4002', 16, false, null), ('00000000-0000-0000-0000-0000000b3001', '00000000-0000-0000-0000-0000000b4003', 33, false, current_date + 1), ('00000000-0000-0000-0000-0000000b3004', '00000000-0000-0000-0000-0000000b4004', 99, true, null);
insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type) values
  ('00000000-0000-0000-0000-0000000b1970', '00000000-0000-0000-0000-0000000b2001', 'producto.creado', 'producto'), ('00000000-0000-0000-0000-0000000b1970', '00000000-0000-0000-0000-0000000b2004', 'producto.creado', 'producto'), ('00000000-0000-0000-0000-0000000b1970', '00000000-0000-0000-0000-0000000b2005', 'producto.creado', 'producto'),
  ('00000000-0000-0000-0000-0000000b1971', '00000000-0000-0000-0000-0000000b2003', 'producto.creado', 'producto');

\echo 'A1. la dueña resuelve a las tres personas de su bitácora (ni la suelta ni la ajena) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
select count(*)::int as deberia_ser_3 from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]);
rollback;

\echo 'A2. nombre y correo enmascarado de quien ya no trabaja aquí -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
select count(*)::int as deberia_ser_1 from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]) where relacion = 'anterior' and nombre = 'Persona Anterior' and correo_enmascarado = 'a***@example.com';
rollback;

\echo 'A3. el equipo de la plataforma sale sin nombre ni correo -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
select count(*)::int as deberia_ser_1 from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]) where relacion = 'plataforma' and nombre is null and correo_enmascarado is null;
rollback;

\echo 'A4. staff: cero filas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2002', true);
select count(*)::int as deberia_ser_0 from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]);
rollback;

\echo 'A5. cross-tenant: el dueño de otra organización, cero filas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2003', true);
select count(*)::int as deberia_ser_0 from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]);
rollback;

\echo 'A6. sesión de sistema: cero filas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_0 from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]);
rollback;

\echo 'A7. anon no ejecuta -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from restaurantes.auditoria_actores('00000000-0000-0000-0000-0000000b1970', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2004','00000000-0000-0000-0000-0000000b2005','00000000-0000-0000-0000-0000000b2006','00000000-0000-0000-0000-0000000b2003']::uuid[]);
rollback;

\echo 'B1. el superadmin resuelve nombres con correo enmascarado -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2005', true);
select count(*)::int as deberia_ser_2 from core.superadmin_nombres_personas('00000000-0000-0000-0000-0000000b2005', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2005']::uuid[]) where nombre is not null and correo_enmascarado like '_***@example.com';
rollback;

\echo 'B2. caller-binding falso: cero filas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
select count(*)::int as deberia_ser_0 from core.superadmin_nombres_personas('00000000-0000-0000-0000-0000000b2005', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2005']::uuid[]);
rollback;

\echo 'B3. quien no es superadmin: cero filas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
select count(*)::int as deberia_ser_0 from core.superadmin_nombres_personas('00000000-0000-0000-0000-0000000b2001', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2005']::uuid[]);
rollback;

\echo 'B4. anon no ejecuta -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.superadmin_nombres_personas('00000000-0000-0000-0000-0000000b2005', array['00000000-0000-0000-0000-0000000b2001','00000000-0000-0000-0000-0000000b2005']::uuid[]);
rollback;

\echo 'C1. la dueña ve sus dos sucursales inactivas; solo la que vino del alta se activa desde el panel -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
select count(*)::int as deberia_ser_1 from (
select p.id, p.name,
         exists (select 1 from core.propiedad_alta_log l where l.property_id = p.id and l.accion = 'alta') as del_alta,
         exists (select 1 from restaurantes.branch_products bp where bp.property_id = p.id and bp.is_available) as menu,
         coalesce(case when jsonb_typeof(pol.fila -> 'horario') = 'array' then jsonb_array_length(pol.fila -> 'horario') > 0 end, false) as horario,
         (coalesce((pol.fila ->> 'acepta_domicilio')::boolean, true) = false
           or exists (select 1 from restaurantes.branch_delivery_zone z where z.property_id = p.id)) as zona_de_entrega
  from core.property p
  left join lateral (select to_jsonb(b) as fila from restaurantes.branch_policy b where b.property_id = p.id) pol on true
  where p.organization_id = '00000000-0000-0000-0000-0000000b1970' and p.status = 'inactive'
  order by p.name
) x where x.del_alta and x.id = '00000000-0000-0000-0000-0000000b3002' and not x.menu and not x.horario and not x.zona_de_entrega;
rollback;

\echo 'C2. mismos pasos que la base: sin nada configurado -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
create temp table lista on commit drop as select p.id, p.name,
         exists (select 1 from core.propiedad_alta_log l where l.property_id = p.id and l.accion = 'alta') as del_alta,
         exists (select 1 from restaurantes.branch_products bp where bp.property_id = p.id and bp.is_available) as menu,
         coalesce(case when jsonb_typeof(pol.fila -> 'horario') = 'array' then jsonb_array_length(pol.fila -> 'horario') > 0 end, false) as horario,
         (coalesce((pol.fila ->> 'acepta_domicilio')::boolean, true) = false
           or exists (select 1 from restaurantes.branch_delivery_zone z where z.property_id = p.id)) as zona_de_entrega
  from core.property p
  left join lateral (select to_jsonb(b) as fila from restaurantes.branch_policy b where b.property_id = p.id) pol on true
  where p.organization_id = '00000000-0000-0000-0000-0000000b1970' and p.status = 'inactive'
  order by p.name;
reset role;
select count(*)::int as deberia_ser_0 from lista l
  join lateral core.propiedad_pasos_activacion(l.id) p on true
  where p.hecho <> case p.paso when 'menu' then l.menu when 'horario' then l.horario when 'zona_de_entrega' then l.zona_de_entrega end;
rollback;

\echo 'C3. mismos pasos que la base: con menú, horario y solo para recoger -- OK'
begin;
insert into restaurantes.branch_products (property_id, product_id, price) values ('00000000-0000-0000-0000-0000000b3002', '00000000-0000-0000-0000-0000000b4001', 20);
insert into restaurantes.branch_policy (property_id, organization_id, horario, acepta_domicilio) values ('00000000-0000-0000-0000-0000000b3002', '00000000-0000-0000-0000-0000000b1970', '[{"dias":[1],"abre":"12:00","cierra":"22:00"}]'::jsonb, false), ('00000000-0000-0000-0000-0000000b3003', '00000000-0000-0000-0000-0000000b1970', '[]'::jsonb, true);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
create temp table lista on commit drop as select p.id, p.name,
         exists (select 1 from core.propiedad_alta_log l where l.property_id = p.id and l.accion = 'alta') as del_alta,
         exists (select 1 from restaurantes.branch_products bp where bp.property_id = p.id and bp.is_available) as menu,
         coalesce(case when jsonb_typeof(pol.fila -> 'horario') = 'array' then jsonb_array_length(pol.fila -> 'horario') > 0 end, false) as horario,
         (coalesce((pol.fila ->> 'acepta_domicilio')::boolean, true) = false
           or exists (select 1 from restaurantes.branch_delivery_zone z where z.property_id = p.id)) as zona_de_entrega
  from core.property p
  left join lateral (select to_jsonb(b) as fila from restaurantes.branch_policy b where b.property_id = p.id) pol on true
  where p.organization_id = '00000000-0000-0000-0000-0000000b1970' and p.status = 'inactive'
  order by p.name;
reset role;
select count(*)::int as deberia_ser_0 from lista l
  join lateral core.propiedad_pasos_activacion(l.id) p on true
  where p.hecho <> case p.paso when 'menu' then l.menu when 'horario' then l.horario when 'zona_de_entrega' then l.zona_de_entrega end;
rollback;

\echo 'C4. otra organización no ve nada de esta -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2003', true);
select count(*)::int as deberia_ser_0 from (
select p.id, p.name,
         exists (select 1 from core.propiedad_alta_log l where l.property_id = p.id and l.accion = 'alta') as del_alta,
         exists (select 1 from restaurantes.branch_products bp where bp.property_id = p.id and bp.is_available) as menu,
         coalesce(case when jsonb_typeof(pol.fila -> 'horario') = 'array' then jsonb_array_length(pol.fila -> 'horario') > 0 end, false) as horario,
         (coalesce((pol.fila ->> 'acepta_domicilio')::boolean, true) = false
           or exists (select 1 from restaurantes.branch_delivery_zone z where z.property_id = p.id)) as zona_de_entrega
  from core.property p
  left join lateral (select to_jsonb(b) as fila from restaurantes.branch_policy b where b.property_id = p.id) pol on true
  where p.organization_id = '00000000-0000-0000-0000-0000000b1970' and p.status = 'inactive'
  order by p.name
) x;
rollback;

\echo 'D1. la dueña copia el menú sin pisar lo que ya había -- OK'
begin;
insert into restaurantes.branch_products (property_id, product_id, price) values ('00000000-0000-0000-0000-0000000b3002', '00000000-0000-0000-0000-0000000b4001', 50);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
insert into restaurantes.branch_products (property_id, product_id, price, is_available)
       select d.id, bp.product_id, bp.price, bp.is_available or to_jsonb(bp)->>'agotado_hasta' is not null
       from restaurantes.branch_products bp
       join core.property o on o.id = bp.property_id and o.organization_id = '00000000-0000-0000-0000-0000000b1970'
       join core.property d on d.id = '00000000-0000-0000-0000-0000000b3002' and d.organization_id = '00000000-0000-0000-0000-0000000b1970'
       join restaurantes.products pr on pr.id = bp.product_id and pr.organization_id = '00000000-0000-0000-0000-0000000b1970'
       where bp.property_id = '00000000-0000-0000-0000-0000000b3001'
       on conflict (property_id, product_id) do nothing
       returning product_id as id;
select count(*)::int as deberia_ser_3 from restaurantes.branch_products where property_id = '00000000-0000-0000-0000-0000000b3002' and (product_id, price, is_available) in (('00000000-0000-0000-0000-0000000b4001'::uuid, 50, true), ('00000000-0000-0000-0000-0000000b4002'::uuid, 16, false), ('00000000-0000-0000-0000-0000000b4003'::uuid, 33, true));
rollback;

\echo 'D2. staff no copia: la RLS exige dueño o administrador -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2002', true);
with x as (insert into restaurantes.branch_products (property_id, product_id, price, is_available)
       select d.id, bp.product_id, bp.price, bp.is_available or to_jsonb(bp)->>'agotado_hasta' is not null
       from restaurantes.branch_products bp
       join core.property o on o.id = bp.property_id and o.organization_id = '00000000-0000-0000-0000-0000000b1970'
       join core.property d on d.id = '00000000-0000-0000-0000-0000000b3002' and d.organization_id = '00000000-0000-0000-0000-0000000b1970'
       join restaurantes.products pr on pr.id = bp.product_id and pr.organization_id = '00000000-0000-0000-0000-0000000b1970'
       where bp.property_id = '00000000-0000-0000-0000-0000000b3001'
       on conflict (property_id, product_id) do nothing
       returning product_id as id) select count(*) as should_fail from x;
rollback;

\echo 'D3. cross-tenant: el dueño de otra organización no copia hacia esta -- OK (cero filas)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2003', true);
with x as (insert into restaurantes.branch_products (property_id, product_id, price, is_available)
       select d.id, bp.product_id, bp.price, bp.is_available or to_jsonb(bp)->>'agotado_hasta' is not null
       from restaurantes.branch_products bp
       join core.property o on o.id = bp.property_id and o.organization_id = '00000000-0000-0000-0000-0000000b1971'
       join core.property d on d.id = '00000000-0000-0000-0000-0000000b3002' and d.organization_id = '00000000-0000-0000-0000-0000000b1971'
       join restaurantes.products pr on pr.id = bp.product_id and pr.organization_id = '00000000-0000-0000-0000-0000000b1971'
       where bp.property_id = '00000000-0000-0000-0000-0000000b3004'
       on conflict (property_id, product_id) do nothing
       returning product_id as id) select count(*)::int as deberia_ser_0 from x;
rollback;

\echo 'D4. cross-tenant: tampoco toma el menú de una sucursal ajena -- OK (cero filas)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000b2001', true);
with x as (insert into restaurantes.branch_products (property_id, product_id, price, is_available)
       select d.id, bp.product_id, bp.price, bp.is_available or to_jsonb(bp)->>'agotado_hasta' is not null
       from restaurantes.branch_products bp
       join core.property o on o.id = bp.property_id and o.organization_id = '00000000-0000-0000-0000-0000000b1970'
       join core.property d on d.id = '00000000-0000-0000-0000-0000000b3002' and d.organization_id = '00000000-0000-0000-0000-0000000b1970'
       join restaurantes.products pr on pr.id = bp.product_id and pr.organization_id = '00000000-0000-0000-0000-0000000b1970'
       where bp.property_id = '00000000-0000-0000-0000-0000000b3004'
       on conflict (property_id, product_id) do nothing
       returning product_id as id) select count(*)::int as deberia_ser_0 from x;
rollback;
