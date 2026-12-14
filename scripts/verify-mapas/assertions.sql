-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/112_mapas_rastreo_busqueda.sql (mapas, rastreo y buscador global):
--
--   A. pedido_destino_fijar: sistema y gestor con alcance escriben; una fuente menos precisa no pisa a una mas precisa; coordenadas y fuente
--      invalidas 22023; staff de otra sucursal y repartidor 42501; otro tenant no ve el pedido; anon 42501.
--   B. repartidor_ubicacion: el repartidor con pedido asignado o en turno registra la suya; el tope de 10 s responde `muy_frecuente`; sin turno
--      ni pedido, con pedido ajeno o en sucursal fuera de su alcance 42501; suplantar user_id 42501; staff lee solo su sucursal; append-only;
--      anon sin acceso.
--   C. repartidor_ubicacion_purgar: solo sistema; borra lo de mas de 7 dias.
--   D-H. Lecturas del panel (en vivo, resumen, linea de tiempo, mapa de calor, buscador): alcance por sucursal, cross-tenant, repartidor y anon.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;` con UN solo alias deberia_ser_N (una columna) en su ULTIMA consulta: el gate
-- corre el bloque hasta esa consulta y compara su valor; las comprobaciones previas van con t_esperar_error (cualquier ERROR tumba el escenario);
-- t_esperar_error exige el SQLSTATE exacto.
\set ON_ERROR_STOP off
\pset pager off

create or replace function public.t_esperar_error(p_sql text, p_estado text) returns void
language plpgsql as $$
declare
  v text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v = returned_sqlstate;
    if v <> p_estado then
      raise exception 'se esperaba SQLSTATE %, se obtuvo % (%)', p_estado, v, sqlerrm;
    end if;
    return;
  end;
  raise exception 'se esperaba SQLSTATE % y la sentencia no fallo', p_estado;
end $$;

-- Comprobacion intermedia: si la condicion no es verdadera, ERROR (y el gate marca el escenario como fallido).
create or replace function public.t_exigir(p_ok boolean, p_que text) returns void
language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'comprobacion fallida: %', p_que;
  end if;
end $$;

create or replace function public.t_como(p_uid text) returns void
language sql as $$ select set_config('request.jwt.claim.sub', p_uid, true) $$;

grant execute on function public.t_esperar_error(text, text) to authenticated, anon;
grant execute on function public.t_exigir(boolean, text) to authenticated, anon;
grant execute on function public.t_como(text) to authenticated, anon;

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000e9801', 'restaurantes', 'Mapas Org A', 'mapas-a'),
  ('00000000-0000-0000-0000-0000000e9802', 'restaurantes', 'Mapas Org B (ajena)', 'mapas-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9801', 'Sucursal A1'),
  ('00000000-0000-0000-0000-0000000e98a2', '00000000-0000-0000-0000-0000000e9801', 'Sucursal A2'),
  ('00000000-0000-0000-0000-0000000e98b1', '00000000-0000-0000-0000-0000000e9802', 'Sucursal B1')
on conflict do nothing;

insert into restaurantes.branch_detail (property_id, organization_id, slug, lat, lng) values
  ('00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9801', 'mapas-a1', 20.97, -89.62)
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000e9811', 'owner-a@mapas.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000e9812', 'staff-a1@mapas.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000e9813', 'staff-a2@mapas.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000e9814', 'chofer-a1@mapas.example.com', 'Chofer A1', 'seed'),
  ('00000000-0000-0000-0000-0000000e9815', 'chofer-libre@mapas.example.com', 'Chofer sin turno', 'seed'),
  ('00000000-0000-0000-0000-0000000e9816', 'admin-a1@mapas.example.com', 'Admin A1 acotado', 'seed'),
  ('00000000-0000-0000-0000-0000000e9817', 'owner-b@mapas.example.com', 'Owner B (ajeno)', 'seed'),
  ('00000000-0000-0000-0000-0000000e9818', 'chofer-turno@mapas.example.com', 'Chofer en turno', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000e9811', '00000000-0000-0000-0000-0000000e9801', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000e9812', '00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000e9813', '00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000e9814', '00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a1']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-0000000e9815', '00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a1']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-0000000e9816', '00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a1']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000e9817', '00000000-0000-0000-0000-0000000e9802', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000e9818', '00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a1']::uuid[], 'member', 'repartidor')
on conflict do nothing;

insert into restaurantes.repartidor_perfil (organization_id, user_id, disponibilidad) values
  ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e9818', 'disponible'),
  ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e9815', 'fuera_de_turno')
on conflict do nothing;

-- c1: en camino en A1 con el chofer A1; c2: pendiente en A1; c3: entregado hoy en A1 con destino; c4: en camino en A2; c5: de la organizacion B.
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, assigned_repartidor_id, order_number) values
  ('00000000-0000-0000-0000-0000000e98c1', '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', 'Maria Lopez', '+52 999 123 4567', 150, 'en_camino', '[]', 'whatsapp', 'domicilio', '00000000-0000-0000-0000-0000000e9814', 987601),
  ('00000000-0000-0000-0000-0000000e98c2', '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', 'Pedro Paz', '+52 999 222 0002', 80, 'pending', '[]', 'whatsapp', 'domicilio', null, 987602),
  ('00000000-0000-0000-0000-0000000e98c4', '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a2', 'Ana Segunda', '+52 999 444 0004', 90, 'en_camino', '[]', 'whatsapp', 'domicilio', null, 987604),
  ('00000000-0000-0000-0000-0000000e98c5', '00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98b1', 'Maria Ajena', '+52 999 000 4567', 70, 'en_camino', '[]', 'whatsapp', 'domicilio', null, 987605);
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number,
                                 created_at, salio_at, delivered_at, destino_lat, destino_lng, destino_fuente, destino_at) values
  ('00000000-0000-0000-0000-0000000e98c3', '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', 'Luis Tres', '+52 999 333 0003', 200, 'entregado', '[]', 'whatsapp', 'domicilio', 987603,
   now() - interval '50 minutes', now() - interval '20 minutes', now(), 20.9812, -89.6234, 'cliente_ubicacion', now());

insert into restaurantes.customers (id, organization_id, phone, name, order_count) values
  ('00000000-0000-0000-0000-0000000e98d1', '00000000-0000-0000-0000-0000000e9801', '+52 999 123 4567', 'Maria Lopez', 3),
  ('00000000-0000-0000-0000-0000000e98d2', '00000000-0000-0000-0000-0000000e9802', '+52 999 000 4567', 'Maria Ajena', 1)
on conflict do nothing;

insert into restaurantes.products (organization_id, name, price) values
  ('00000000-0000-0000-0000-0000000e9801', 'Tacos al pastor', 25),
  ('00000000-0000-0000-0000-0000000e9802', 'Tacos ajenos', 25);

-- ===================================================================================================================================
-- A. Destino del pedido
-- ===================================================================================================================================
\echo '=== A1. el sistema fija el destino desde el centro de la colonia ==='
begin;
set local role authenticated;
select public.t_exigir(restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.99, -89.61, 'zona_centroide'), 'el sistema fija el destino');
reset role;
select count(*) as zona_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000e98c1' and destino_fuente = 'zona_centroide' and destino_at is not null;
rollback;

\echo '=== A2. un pin sube la fuente; despues el centro de la colonia NO la baja ==='
begin;
set local role authenticated;
select public.t_exigir(restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'cliente_ubicacion'), 'el pin se fija');
select public.t_exigir(not restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.99, -89.61, 'zona_centroide'), 'la colonia no pisa el pin');
reset role;
select count(*) as sigue_pin_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000e98c1' and destino_fuente = 'cliente_ubicacion' and destino_lat = 20.98;
rollback;

\echo '=== A3. staff con alcance a A1 lo fija; staff de A2 y el repartidor 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9813');
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'direccion_geocodificada')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'direccion_geocodificada')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'direccion_geocodificada')::int as staff_a1_deberia_ser_1;
rollback;

\echo '=== A4. cross-tenant: el owner B con SU organizacion no encuentra el pedido de A (false); con la de A, 42501; el pedido queda sin destino ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_exigir(not restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'cliente_ubicacion'), 'el pedido ajeno no se encuentra');
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'cliente_ubicacion')$$, '42501');
reset role;
select count(*) as sin_destino_deberia_ser_0 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000e98c1' and destino_fuente is not null;
rollback;

\echo '=== A5. coordenadas o fuente invalidas 22023; el CHECK de la tabla rechaza un punto sin fuente (23514) ==='
begin;
set local role authenticated;
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 0, 0, 'cliente_ubicacion')$$, '22023');
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 95, 10, 'cliente_ubicacion')$$, '22023');
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.9, -89.6, 'inventada')$$, '22023');
reset role;
select public.t_esperar_error($$update restaurantes.orders set destino_lat = 20.9, destino_lng = -89.6 where id = '00000000-0000-0000-0000-0000000e98c1'$$, '23514');
rollback;

\echo '=== A6. anon no ejecuta pedido_destino_fijar (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'cliente_ubicacion')$$, '42501');
rollback;

-- ===================================================================================================================================
-- B. Ubicacion del repartidor
-- ===================================================================================================================================
\echo '=== B1. el chofer con pedido asignado registra su ubicacion; el segundo ping en menos de 10 s es muy_frecuente y no se guarda ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_exigir(restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e98c1', 20.975, -89.615, 12, 90, 8, now()) = 'registrada', 'primer ping registrado');
select public.t_exigir(restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 20.976, -89.616, null, null, null, null) = 'muy_frecuente', 'segundo ping frenado');
select count(*) as propia_deberia_ser_1 from restaurantes.repartidor_ubicacion;
rollback;

\echo '=== B2. el chofer fuera de turno sin pedido 42501; el chofer EN TURNO sin pedido registra ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9815');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 20.975, -89.615, null, null, null, null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9818');
select (restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 20.975, -89.615, null, null, null, null) = 'registrada')::int as en_turno_deberia_ser_1;
rollback;

\echo '=== B3. pedido de otro chofer, sucursal fuera de su alcance y organizacion ajena: 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9818');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e98c1', 20.975, -89.615, null, null, null, null)$$, '42501');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a2', null, 20.975, -89.615, null, null, null, null)$$, '42501');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98b1', null, 20.975, -89.615, null, null, null, null)$$, '42501');
rollback;

\echo '=== B4. el staff no registra ubicacion; nadie suplanta el user_id ni escribe received_at con un INSERT directo (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 20.975, -89.615, null, null, null, null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9818');
select public.t_esperar_error($$insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, lat, lng, recorded_at) values ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9814', 20.9, -89.6, now())$$, '42501');
select public.t_esperar_error($$insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, lat, lng, recorded_at, received_at) values ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9818', 20.9, -89.6, now(), now())$$, '42501');
rollback;

\echo '=== B5. punto 0,0 y ping de hace 20 min rechazados por CHECK (23514) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9818');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 0, 0, null, null, null, null)$$, '23514');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 20.9, -89.6, null, null, null, now() - interval '20 minutes')$$, '23514');
rollback;

\echo '=== B6. lectura: staff A2, owner B y otro chofer no ven el ping de A1; append-only; staff A1 si lo ve ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e98c1', 20.975, -89.615, null, null, null, null);
select public.t_esperar_error($$update restaurantes.repartidor_ubicacion set lat = 1$$, '42501');
select public.t_esperar_error($$delete from restaurantes.repartidor_ubicacion$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9813');
select public.t_exigir((select count(*) from restaurantes.repartidor_ubicacion) = 0, 'staff A2 no ve A1');
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_exigir((select count(*) from restaurantes.repartidor_ubicacion) = 0, 'owner B no ve A');
select public.t_como('00000000-0000-0000-0000-0000000e9818');
select public.t_exigir((select count(*) from restaurantes.repartidor_ubicacion) = 0, 'otro chofer no ve el ping ajeno');
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select count(*) as staff_a1_deberia_ser_1 from restaurantes.repartidor_ubicacion;
rollback;

\echo '=== B7. anon no lee, no inserta ni registra (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$select count(*) from restaurantes.repartidor_ubicacion$$, '42501');
select public.t_esperar_error($$insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, lat, lng, recorded_at) values ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9814', 20.9, -89.6, now())$$, '42501');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', null, 20.975, -89.615, null, null, null, null)$$, '42501');
rollback;

-- ===================================================================================================================================
-- C. Purga
-- ===================================================================================================================================
\echo '=== C1. un usuario y anon 42501; el sistema purga en lotes lo de mas de 7 dias y conserva lo reciente ==='
begin;
insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, lat, lng, recorded_at, received_at) values
  ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9814', 20.9, -89.6, now() - interval '8 days', now() - interval '8 days'),
  ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9814', 20.9, -89.6, now() - interval '9 days', now() - interval '9 days'),
  ('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e9814', 20.9, -89.6, now() - interval '1 day', now() - interval '1 day');
set local role anon;
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_purgar(100)$$, '42501');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_purgar(100)$$, '42501');
select public.t_como('');
select public.t_esperar_error($$select restaurantes.repartidor_ubicacion_purgar(0)$$, '22023');
select public.t_exigir(restaurantes.repartidor_ubicacion_purgar(1) = 1, 'primer lote de 1');
select public.t_exigir(restaurantes.repartidor_ubicacion_purgar(100) = 1, 'segundo lote con el resto');
reset role;
select count(*) as queda_reciente_deberia_ser_1 from restaurantes.repartidor_ubicacion;
rollback;

-- ===================================================================================================================================
-- D. Operacion en vivo
-- ===================================================================================================================================
\echo '=== D1. el owner ve en A1 los pedidos abiertos (c1, c2), el destino y al chofer con ubicacion reciente ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select restaurantes.repartidor_ubicacion_registrar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', '00000000-0000-0000-0000-0000000e98c1', 20.975, -89.615, null, null, null, null);
select public.t_como('');
select restaurantes.pedido_destino_fijar('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c1', 20.98, -89.62, 'cliente_ubicacion');
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select (jsonb_array_length(v->'pedidos') = 2
        and (select count(*) from jsonb_array_elements(v->'pedidos') p where p->'destino'->>'fuente' = 'cliente_ubicacion'
               and p->'repartidor'->>'estado_ubicacion' = 'reciente' and p->'repartidor'->'ubicacion'->>'lat' = '20.975') = 1
        and (select count(*) from jsonb_array_elements(v->'pedidos') p where p->'destino' = 'null'::jsonb and p->'repartidor' = 'null'::jsonb) = 1
        and jsonb_array_length(v->'repartidores') = 1 and v->'sucursal'->>'lat' = '20.97')::int as en_vivo_deberia_ser_1
from (select restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1') v) x;
rollback;

\echo '=== D2. chofer asignado SIN ubicacion aparece como sin_ubicacion (nunca un punto inventado) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select count(*) as sin_ubicacion_deberia_ser_1
from jsonb_array_elements(restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')->'repartidores') r
where r->>'estado_ubicacion' = 'sin_ubicacion' and r->'ubicacion' = 'null'::jsonb;
rollback;

\echo '=== D3. staff A2 sobre A1, repartidor, owner B y anon: 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9813');
select public.t_esperar_error($$select restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_esperar_error($$select restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_esperar_error($$select restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
select public.t_esperar_error($$select restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
set local role anon;
select public.t_esperar_error($$select restaurantes.mapas_operacion_en_vivo('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
rollback;

-- ===================================================================================================================================
-- E. Resumen en vivo
-- ===================================================================================================================================
\echo '=== E1. owner, cuenta: A1+A2; en camino 2, pendientes 1, entregados hoy 1, venta entregada 20000 c, en camino 24000 c, 20 min ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select ((r->>'pedidos_en_camino')::int = 2 and (r->>'pedidos_pendientes')::int = 1 and (r->>'entregados_hoy')::int = 1
        and (r->>'venta_entregada_hoy_centavos')::bigint = 20000 and (r->>'venta_en_camino_centavos')::bigint = 24000
        and (r->>'tiempo_promedio_entrega_min')::numeric = 20.0 and (r->>'tiempo_promedio_total_min')::numeric = 50.0
        and r->>'alcance' = 'cuenta' and jsonb_array_length(r->'sucursales') = 2
        and jsonb_array_length(r->'repartidores_en_ruta') = 1 and r->'repartidores_en_ruta'->0->'antiguedad_s' = 'null'::jsonb)::int as resumen_deberia_ser_1
from (select restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000e9801', null) r) x;
rollback;

\echo '=== E2. sin entregas: promedio null (no 0 inventado); staff A1 en cuenta solo ve A1 ==='
begin;
update restaurantes.orders set delivered_at = null, status = 'en_camino' where id = '00000000-0000-0000-0000-0000000e98c3';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select (r->'tiempo_promedio_entrega_min' = 'null'::jsonb and r->'tiempo_promedio_total_min' = 'null'::jsonb and (r->>'entregados_hoy')::int = 0
        and jsonb_array_length(r->'sucursales') = 1 and r->'sucursales'->>0 = '00000000-0000-0000-0000-0000000e98a1'
        and (r->>'pedidos_en_camino')::int = 2)::int as sin_entregas_deberia_ser_1
from (select restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000e9801', null) r) x;
rollback;

\echo '=== E3. sucursal fuera de alcance, repartidor, owner B y anon: 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select public.t_esperar_error($$select restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000e9801', array['00000000-0000-0000-0000-0000000e98a2']::uuid[])$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_esperar_error($$select restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000e9801', null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_esperar_error($$select restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000e9802', array['00000000-0000-0000-0000-0000000e98a1']::uuid[])$$, '42501');
set local role anon;
select public.t_esperar_error($$select restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000e9801', null)$$, '42501');
rollback;

-- ===================================================================================================================================
-- F. Linea de tiempo
-- ===================================================================================================================================
\echo '=== F1. ajenos: owner B (null con su organizacion, 42501 con la de A), staff A2 y anon 42501; el owner ve marcas y eventos (staff con nombre, sistema sin nombre) ==='
begin;
-- El evento null -> entregado (actor sistema) lo escribio el trigger de la 050 al insertar el pedido del fixture.
insert into restaurantes.order_status_events (order_id, organization_id, property_id, from_status, to_status, actor, at) values
  ('00000000-0000-0000-0000-0000000e98c3', '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', 'pending', 'en_camino', 'staff:00000000-0000-0000-0000-0000000e9812', now() - interval '20 minutes');
set local role anon;
select public.t_esperar_error($$select restaurantes.mapas_linea_tiempo_pedido('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c3')$$, '42501');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_exigir(restaurantes.mapas_linea_tiempo_pedido('00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98c3') is null, 'pedido ajeno = null');
select public.t_esperar_error($$select restaurantes.mapas_linea_tiempo_pedido('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c3')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9813');
select public.t_esperar_error($$select restaurantes.mapas_linea_tiempo_pedido('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c3')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select (t->>'salio_at' is not null and t->>'delivered_at' is not null and jsonb_array_length(t->'eventos') = 2
        and t->'destino'->>'fuente' = 'cliente_ubicacion' and t->'origen'->>'lat' = '20.97'
        and (select count(*) from jsonb_array_elements(t->'eventos') e where e->>'actor' = 'staff' and e->>'actor_nombre' = 'Staff A1') = 1
        and (select count(*) from jsonb_array_elements(t->'eventos') e where e->>'actor' = 'sistema' and e->>'a' = 'entregado' and e->'actor_nombre' = 'null'::jsonb) = 1
       )::int as linea_deberia_ser_1
from (select restaurantes.mapas_linea_tiempo_pedido('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98c3') t) x;
rollback;

-- ===================================================================================================================================
-- G. Mapa de calor
-- ===================================================================================================================================
\echo '=== G1. owner B no ve A (0 celdas con su organizacion, 42501 con la de A); el owner ve una celda con 1 entrega redondeada a 3 decimales ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_exigir((select count(*) from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9802', now() - interval '1 day', now() + interval '1 minute', 3, null)) = 0, 'owner B sin celdas');
select public.t_esperar_error($$select * from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '1 day', now(), 3, null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select (count(*) = 1 and sum(entregas) = 1 and min(lat) = 20.981 and min(lng) = -89.623)::int as celda_deberia_ser_1
from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '1 day', now() + interval '1 minute', 3, null);
rollback;

\echo '=== G2. rango de mas de 366 dias y precision invalida 22023; repartidor y anon 42501; staff A2 no cuenta las entregas de A1 ==='
begin;
set local role anon;
select public.t_esperar_error($$select * from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '1 day', now(), 3, null)$$, '42501');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_esperar_error($$select * from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '1 day', now(), 3, null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9813');
select public.t_esperar_error($$select * from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '400 days', now(), 3, null)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '1 day', now(), 5, null)$$, '22023');
select count(*) as staff_a2_deberia_ser_0 from restaurantes.mapas_calor_entregas('00000000-0000-0000-0000-0000000e9801', now() - interval '1 day', now() + interval '1 minute', 3, null);
rollback;

-- ===================================================================================================================================
-- H. Buscador global
-- ===================================================================================================================================
\echo '=== H1. ultimos 4 digitos: el cliente de A con telefono ENMASCARADO, nunca el de B ni el telefono completo ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select (jsonb_array_length(b->'clientes') = 1 and b->'clientes'->0->>'telefono' = '********4567' and b->'clientes'->0->>'nombre' = 'Maria Lopez'
        and position('999' in b::text) = 0)::int as enmascarado_deberia_ser_1
from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', '4567', 8) b) x;
rollback;

\echo '=== H2. por nombre: cliente, pedido y producto; numero de pedido exacto ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select public.t_exigir((select jsonb_array_length(b->'clientes') = 1 and jsonb_array_length(b->'pedidos') = 1 from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'maria', 8) b) x), 'cliente y pedido por nombre');
select public.t_exigir((select jsonb_array_length(b->'productos') = 1 from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'pastor', 8) b) x), 'producto por nombre');
select (b->'pedidos'->0->>'numero' = '987604')::int as numero_deberia_ser_1 from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', '987604', 8) b) x;
rollback;

\echo '=== H3. q corta 22023; un comodin no devuelve todo; staff A1 no encuentra el pedido de A2 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select public.t_esperar_error($$select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'a', 8)$$, '22023');
select public.t_exigir((select jsonb_array_length(b->'clientes') + jsonb_array_length(b->'pedidos') + jsonb_array_length(b->'productos') = 0 from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', '%%', 8) b) x), 'el comodin no devuelve todo');
select jsonb_array_length(b->'pedidos') as pedido_a2_deberia_ser_0 from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'Ana Segunda', 8) b) x;
rollback;

\echo '=== H4. owner B con la organizacion de A, repartidor y anon: 42501; con la suya solo ve lo suyo ==='
begin;
set local role anon;
select public.t_esperar_error($$select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'maria', 8)$$, '42501');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_esperar_error($$select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'maria', 8)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_esperar_error($$select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9801', 'maria', 8)$$, '42501');
select (jsonb_array_length(b->'clientes') = 1 and b->'clientes'->0->>'nombre' = 'Maria Ajena')::int as solo_los_suyos_deberia_ser_1
from (select restaurantes.mapas_buscar('00000000-0000-0000-0000-0000000e9802', 'maria', 8) b) x;
rollback;

-- ===================================================================================================================================
-- I. Link de Maps guardado en el domicilio del cliente
-- ===================================================================================================================================
\echo '=== I1. el owner B, el repartidor y anon no leen el link del domicilio; el sistema y el owner si ==='
begin;
insert into restaurantes.customer_addresses (customer_id, address, is_default, maps_url) values
  ('00000000-0000-0000-0000-0000000e98d1', 'Calle 60 #500, Centro', true, 'https://www.google.com/maps?q=20.9671,-89.6237');
set local role anon;
select public.t_esperar_error($$select restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98d1', null)$$, '42501');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_exigir(restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98d1', null) is null, 'owner B no lo lee');
select public.t_exigir(restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98d1', null) is null, 'cliente de A con la organizacion B: null');
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_exigir(restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98d1', null) is null, 'el repartidor no lo lee');
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select public.t_exigir(restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98d1', null) like 'https://%', 'el owner lo lee');
select public.t_como('');
select public.t_exigir(restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98d1', 'Otra calle') is null, 'otro domicilio: null');
select (restaurantes.pedido_destino_maps_url_guardado('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98d1', 'Calle 60 #500, Centro') like 'https://%')::int as sistema_deberia_ser_1;
rollback;

-- ===================================================================================================================================
-- J. Carga de cocina (114): abiertos ahora + p90 historico de pedidos abiertos a la vez en la misma hora local
-- ===================================================================================================================================
\echo '=== J1. sin historial suficiente (< 12 instantes; c3 cuenta solo hoy): capacidad null (no se inventa); abiertos = pendientes/preparando de A1 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9812');
select (r->'capacidad_p90' = 'null'::jsonb and (r->>'abiertos')::int = 1 and (r->>'muestras')::int < 12)::int as sin_historial_deberia_ser_1
from (select restaurantes.mapas_carga_cocina('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1') r) x;
rollback;

\echo '=== J2. con 8 semanas de historial en esta hora (2 pedidos a la vez): p90 = 2; cancelados y programados no cuentan ==='
begin;
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number, created_at, listo_at)
select '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', 'Hist', '+52 999 555 0000', 100, 'completado', '[]', 'whatsapp', 'domicilio',
       988000 + (d * 10) + k, date_trunc('hour', now()) - (d || ' days')::interval + interval '1 minute', date_trunc('hour', now()) - (d || ' days')::interval + interval '50 minutes'
from generate_series(1, 20) d, generate_series(1, 2) k;
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number, created_at, listo_at)
select '00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1', 'Cancelado', '+52 999 555 0001', 100, 'cancelado', '[]', 'whatsapp', 'domicilio',
       989000 + d, date_trunc('hour', now()) - (d || ' days')::interval + interval '2 minutes', date_trunc('hour', now()) - (d || ' days')::interval + interval '55 minutes'
from generate_series(1, 20) d;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9811');
select ((r->>'capacidad_p90')::numeric = 2 and (r->>'muestras')::int >= 12)::int as p90_deberia_ser_1
from (select restaurantes.mapas_carga_cocina('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1') r) x;
rollback;

\echo '=== J3. staff de otra sucursal, repartidor, owner B y anon: 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e9813');
select public.t_esperar_error($$select restaurantes.mapas_carga_cocina('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9814');
select public.t_esperar_error($$select restaurantes.mapas_carga_cocina('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000e9817');
select public.t_esperar_error($$select restaurantes.mapas_carga_cocina('00000000-0000-0000-0000-0000000e9802', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
set local role anon;
select public.t_esperar_error($$select restaurantes.mapas_carga_cocina('00000000-0000-0000-0000-0000000e9801', '00000000-0000-0000-0000-0000000e98a1')$$, '42501');
select 0 as anon_deberia_ser_0;
rollback;
