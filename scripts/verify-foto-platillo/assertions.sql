-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/domain-restaurantes 223: solo dueño o administrador de toda la cuenta sube la foto de un
-- platillo suyo; se sirve solo la vigente; nadie toca la tabla por fuera. Convenciones: scripts/verify-real-postgres-ci/README.md.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000223a1', 'restaurantes', 'Cuenta A', 'foto-a', 'active'),
  ('00000000-0000-0000-0000-0000000223b1', 'restaurantes', 'Cuenta B', 'foto-b', 'active');
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-000000223011', '00000000-0000-0000-0000-0000000223a1', 'restaurantes', 'Sucursal 1', 'active');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-000000223101', 'duena-223@example.com', 'duena', 'seed'),
  ('00000000-0000-0000-0000-000000223103', 'adminsuc-223@example.com', 'adminsuc', 'seed'),
  ('00000000-0000-0000-0000-000000223104', 'staff-223@example.com', 'staff', 'seed'),
  ('00000000-0000-0000-0000-000000223105', 'duenob-223@example.com', 'duenob', 'seed');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000223101', '00000000-0000-0000-0000-0000000223a1', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000223103', '00000000-0000-0000-0000-0000000223a1', array['00000000-0000-0000-0000-000000223011']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000223104', '00000000-0000-0000-0000-0000000223a1', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-000000223105', '00000000-0000-0000-0000-0000000223b1', null, 'owner', 'owner');
insert into restaurantes.products (id, organization_id, name, price) values
  ('00000000-0000-0000-0000-000000223201', '00000000-0000-0000-0000-0000000223a1', 'Tacos', 95),
  ('00000000-0000-0000-0000-000000223202', '00000000-0000-0000-0000-0000000223b1', 'Tortas', 80);


\echo '1. la dueña sube la foto: queda en el platillo y se puede leer sin sesion de nadie -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64')) is not null as guardada;
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as deberia_ser_1 from restaurantes.products p, lateral restaurantes.foto_producto_publica(split_part(p.image_url, '/', 5)::uuid) f where p.id = '00000000-0000-0000-0000-000000223201' and f.content_type = 'image/jpeg';
rollback;

\echo '2. al quitarla del platillo deja de servirse, y el historial se conserva -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64')) is not null as guardada;
select set_config('foto.url', (select image_url from restaurantes.products where id = '00000000-0000-0000-0000-000000223201'), true);
update restaurantes.products set image_url = null where id = '00000000-0000-0000-0000-000000223201';
select count(*)::int as deberia_ser_0 from restaurantes.foto_producto_publica(split_part(current_setting('foto.url'), '/', 5)::uuid);
reset role;
select count(*)::int as deberia_ser_1 from restaurantes.product_photo;
rollback;

\echo '3. un administrador de una sola sucursal no cambia el catalogo de la cuenta -- debe FALLAR (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223103', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '4. el personal de caja no sube fotos -- debe FALLAR (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223104', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '5. la dueña de otra cuenta no entra a esta -- debe FALLAR (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223105', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '6. con su propia cuenta tampoco alcanza un platillo ajeno -- debe FALLAR (P0002)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223202', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '7. sin persona (sesion de sistema) no se sube nada -- debe FALLAR (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '8. un archivo que dice ser PNG y no lo es -- debe FALLAR (22023)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/png', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '9. un SVG no entra aunque se declare como tal -- debe FALLAR (22023)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/svg+xml', 640, encode(convert_to('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'UTF8'), 'base64'));
rollback;

\echo '10. la tabla no se lee directo ni con sesion de la dueña -- debe FALLAR (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select count(*) from restaurantes.product_photo;
rollback;

\echo '11. la tabla no se escribe directo -- debe FALLAR (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
insert into restaurantes.product_photo (organization_id, product_id, content_type, lado, content) values ('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/png', 640, decode(repeat('00', 100), 'hex'));
rollback;

\echo '12. anon no ejecuta la lectura -- debe FALLAR (42501)'
begin;
set local role anon;
select * from restaurantes.foto_producto_publica('00000000-0000-0000-0000-000000223999');
rollback;

\echo '13. anon no ejecuta la escritura -- debe FALLAR (42501)'
begin;
set local role anon;
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/png', 640, 'AAAA');
rollback;

\echo '14. una cuenta que ya llego a su tope de fotos no guarda otra, aunque sea de un platillo nuevo -- debe FALLAR (54000)'
begin;
insert into restaurantes.product_photo (organization_id, product_id, content_type, lado, content)
  select '00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, decode(repeat('00', 400000), 'hex') from generate_series(1, 394);
insert into restaurantes.products (id, organization_id, name, price) values ('00000000-0000-0000-0000-000000223203', '00000000-0000-0000-0000-0000000223a1', 'Sopes', 60);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223101', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223203', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64'));
rollback;

\echo '15. el tope de una cuenta no detiene a otra -- OK'
begin;
insert into restaurantes.product_photo (organization_id, product_id, content_type, lado, content)
  select '00000000-0000-0000-0000-0000000223a1', '00000000-0000-0000-0000-000000223201', 'image/jpeg', 640, decode(repeat('00', 400000), 'hex') from generate_series(1, 394);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000223105', true);
select restaurantes.guardar_foto_producto('00000000-0000-0000-0000-0000000223b1', '00000000-0000-0000-0000-000000223202', 'image/jpeg', 640, encode(decode('ffd8ff', 'hex') || decode(repeat('00', 200), 'hex'), 'base64')) is not null as guardada;
rollback;

-- Resultado esperado: los escenarios 3/4/5/6/7/8/9/10/11/12/13/14 deben terminar en ERROR; los demás, sin error.
