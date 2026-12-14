-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/115_tarifa_envio_distancia.sql (costo de envio por distancia):
--
--   T. Tarifa en branch_detail: owner y admin con alcance la escriben; admin acotado a otra sucursal, staff, repartidor y otra organizacion no
--      (0 filas: la policy de 065 filtra); anon 42501; CHECK de no negativos, tarifa completa y km maximo >= km incluidos (23514).
--   L. Lluvia (lluvia_cambiar + branch_lluvia): owner/admin/staff con alcance la cambian y queda quien/cuando; staff de otra sucursal, repartidor,
--      otra organizacion, sesion de sistema y anon 42501; nadie escribe la tabla directo; lectura para el sistema y el equipo con alcance.
--   O. Envio del pedido (sistema_pedido_envio_registrar + trigger): solo el sistema, una sola vez, dentro de su organizacion; un usuario no lo
--      registra ni lo cambia con UPDATE directo (42501); montos invalidos 22023; anon 42501.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;` con UN solo alias deberia_ser_N (una columna) en su ULTIMA consulta;
-- las comprobaciones previas van con t_esperar_error (SQLSTATE exacto) y t_exigir (ERROR si la condicion no se cumple).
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
  ('00000000-0000-0000-0000-0000000f1501', 'restaurantes', 'Envio Org A', 'envio-a'),
  ('00000000-0000-0000-0000-0000000f1502', 'restaurantes', 'Envio Org B (ajena)', 'envio-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000f15a1', '00000000-0000-0000-0000-0000000f1501', 'Sucursal A1'),
  ('00000000-0000-0000-0000-0000000f15a2', '00000000-0000-0000-0000-0000000f1501', 'Sucursal A2'),
  ('00000000-0000-0000-0000-0000000f15b1', '00000000-0000-0000-0000-0000000f1502', 'Sucursal B1')
on conflict do nothing;

insert into restaurantes.branch_detail (property_id, organization_id, slug, lat, lng) values
  ('00000000-0000-0000-0000-0000000f15a1', '00000000-0000-0000-0000-0000000f1501', 'envio-a1', 20.97, -89.62),
  ('00000000-0000-0000-0000-0000000f15a2', '00000000-0000-0000-0000-0000000f1501', 'envio-a2', 20.99, -89.60),
  ('00000000-0000-0000-0000-0000000f15b1', '00000000-0000-0000-0000-0000000f1502', 'envio-b1', 20.95, -89.65)
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f1511', 'owner-a@envio.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f1512', 'admin-a1@envio.example.com', 'Admin A1 acotado', 'seed'),
  ('00000000-0000-0000-0000-0000000f1513', 'staff-a1@envio.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f1514', 'staff-a2@envio.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000f1515', 'chofer-a1@envio.example.com', 'Chofer A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f1516', 'owner-b@envio.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f1511', '00000000-0000-0000-0000-0000000f1501', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f1512', '00000000-0000-0000-0000-0000000f1501', array['00000000-0000-0000-0000-0000000f15a1']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000f1513', '00000000-0000-0000-0000-0000000f1501', array['00000000-0000-0000-0000-0000000f15a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1514', '00000000-0000-0000-0000-0000000f1501', array['00000000-0000-0000-0000-0000000f15a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1515', '00000000-0000-0000-0000-0000000f1501', array['00000000-0000-0000-0000-0000000f15a1']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-0000000f1516', '00000000-0000-0000-0000-0000000f1502', null, 'owner', 'owner')
on conflict do nothing;

insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number) values
  ('00000000-0000-0000-0000-0000000f15c1', '00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', 'Cliente Uno', '+52 999 111 0001', 247, 'pending', '[]', 'whatsapp', 'domicilio', 991501),
  ('00000000-0000-0000-0000-0000000f15c2', '00000000-0000-0000-0000-0000000f1502', '00000000-0000-0000-0000-0000000f15b1', 'Cliente Ajeno', '+52 999 222 0002', 140, 'pending', '[]', 'whatsapp', 'domicilio', 991502);

-- ===================================================================================================================================
-- T. Tarifa de envio en branch_detail
-- ===================================================================================================================================
\echo '=== T1. el owner guarda la tarifa del tabulador (40 hasta 4 km, +7 por km, +10 con lluvia, maximo 10 km) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1511');
with u as (
  update restaurantes.branch_detail
     set envio_base = 40, envio_km_incluidos = 4, envio_precio_km_adicional = 7, envio_recargo_lluvia = 10, envio_km_maximo = 10
   where property_id = '00000000-0000-0000-0000-0000000f15a1'
  returning 1
)
select count(*) as owner_deberia_ser_1 from u;
rollback;

\echo '=== T2. el admin acotado a A1 guarda la de A1; la de A2 no la toca (0 filas) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1512');
with u as (update restaurantes.branch_detail set envio_base = 40, envio_km_incluidos = 4, envio_precio_km_adicional = 7 where property_id = '00000000-0000-0000-0000-0000000f15a1' returning 1)
select public.t_exigir((select count(*) from u) = 1, 'el admin guarda la tarifa de su sucursal');
with u as (update restaurantes.branch_detail set envio_base = 40, envio_km_incluidos = 4, envio_precio_km_adicional = 7 where property_id = '00000000-0000-0000-0000-0000000f15a2' returning 1)
select count(*) as admin_otra_sucursal_deberia_ser_0 from u;
rollback;

\echo '=== T3. staff y repartidor no escriben la tarifa (0 filas) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1513');
with u as (update restaurantes.branch_detail set envio_base = 1, envio_km_incluidos = 1, envio_precio_km_adicional = 1 where property_id = '00000000-0000-0000-0000-0000000f15a1' returning 1)
select public.t_exigir((select count(*) from u) = 0, 'el staff no escribe la tarifa');
select public.t_como('00000000-0000-0000-0000-0000000f1515');
with u as (update restaurantes.branch_detail set envio_base = 1, envio_km_incluidos = 1, envio_precio_km_adicional = 1 where property_id = '00000000-0000-0000-0000-0000000f15a1' returning 1)
select count(*) as repartidor_deberia_ser_0 from u;
rollback;

\echo '=== T4. el owner de otra organizacion no escribe la tarifa de A (0 filas) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1516');
with u as (update restaurantes.branch_detail set envio_base = 1, envio_km_incluidos = 1, envio_precio_km_adicional = 1 where property_id = '00000000-0000-0000-0000-0000000f15a1' returning 1)
select count(*) as otra_org_deberia_ser_0 from u;
rollback;

\echo '=== T5. anon no escribe la tarifa (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$update restaurantes.branch_detail set envio_base = 1, envio_km_incluidos = 1, envio_precio_km_adicional = 1 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '42501');
reset role;
select count(*) as sin_tarifa_deberia_ser_0 from restaurantes.branch_detail where envio_base is not null;
rollback;

\echo '=== T6. CHECK: negativos, tarifa incompleta, recargo sin tarifa y km maximo menor que los incluidos (23514) ==='
begin;
select public.t_esperar_error($$update restaurantes.branch_detail set envio_base = -1, envio_km_incluidos = 4, envio_precio_km_adicional = 7 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '23514');
select public.t_esperar_error($$update restaurantes.branch_detail set envio_base = 40, envio_km_incluidos = 4, envio_precio_km_adicional = -7 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '23514');
select public.t_esperar_error($$update restaurantes.branch_detail set envio_base = 40, envio_km_incluidos = 4 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '23514');
select public.t_esperar_error($$update restaurantes.branch_detail set envio_recargo_lluvia = 10 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '23514');
select public.t_esperar_error($$update restaurantes.branch_detail set envio_base = 40, envio_km_incluidos = 4, envio_precio_km_adicional = 7, envio_km_maximo = 3 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '23514');
select public.t_esperar_error($$update restaurantes.branch_detail set envio_base = 40, envio_km_incluidos = 4, envio_precio_km_adicional = 7, envio_recargo_lluvia = -10 where property_id = '00000000-0000-0000-0000-0000000f15a1'$$, '23514');
with u as (update restaurantes.branch_detail set envio_base = 0, envio_km_incluidos = 0, envio_precio_km_adicional = 0 where property_id = '00000000-0000-0000-0000-0000000f15a1' returning 1)
select count(*) as tarifa_en_cero_valida_deberia_ser_1 from u;
rollback;

-- ===================================================================================================================================
-- L. Interruptor de lluvia
-- ===================================================================================================================================
\echo '=== L1. el staff con alcance prende la lluvia de su sucursal; queda quien y cuando ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1513');
select public.t_exigir((restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true) ->> 'lloviendo')::boolean, 'la lluvia queda prendida');
reset role;
select count(*) as lluvia_con_autor_deberia_ser_1 from restaurantes.branch_lluvia
 where property_id = '00000000-0000-0000-0000-0000000f15a1' and lloviendo and cambiado_por = '00000000-0000-0000-0000-0000000f1513' and cambiado_at is not null;
rollback;

\echo '=== L2. owner y admin acotado la cambian; apagar la deja en false con el nuevo autor ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1511');
select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a2', true);
select public.t_como('00000000-0000-0000-0000-0000000f1512');
select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true);
select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', false);
reset role;
select public.t_exigir((select lloviendo from restaurantes.branch_lluvia where property_id = '00000000-0000-0000-0000-0000000f15a2'), 'el owner prendio A2');
select count(*) as apagada_por_admin_deberia_ser_1 from restaurantes.branch_lluvia
 where property_id = '00000000-0000-0000-0000-0000000f15a1' and not lloviendo and cambiado_por = '00000000-0000-0000-0000-0000000f1512';
rollback;

\echo '=== L3. staff de otra sucursal, repartidor, admin acotado fuera de su sucursal y otra organizacion: 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1514');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1515');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1512');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a2', true)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1516');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true)$$, '42501');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1502', '00000000-0000-0000-0000-0000000f15a1', true)$$, '42501');
reset role;
select count(*) as sin_cambios_deberia_ser_0 from restaurantes.branch_lluvia;
rollback;

\echo '=== L4. la sesion de sistema no cambia la lluvia; un valor nulo es 22023 ==='
begin;
set local role authenticated;
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1511');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', null)$$, '22023');
reset role;
select count(*) as sistema_sin_lluvia_deberia_ser_0 from restaurantes.branch_lluvia;
rollback;

\echo '=== L5. nadie escribe branch_lluvia directo (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1511');
select public.t_esperar_error($$insert into restaurantes.branch_lluvia (property_id, organization_id, lloviendo, cambiado_por) values ('00000000-0000-0000-0000-0000000f15a1', '00000000-0000-0000-0000-0000000f1501', true, '00000000-0000-0000-0000-0000000f1516')$$, '42501');
select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true);
select public.t_esperar_error($$update restaurantes.branch_lluvia set cambiado_por = '00000000-0000-0000-0000-0000000f1516'$$, '42501');
select public.t_esperar_error($$delete from restaurantes.branch_lluvia$$, '42501');
reset role;
select count(*) as autor_intacto_deberia_ser_1 from restaurantes.branch_lluvia where cambiado_por = '00000000-0000-0000-0000-0000000f1511';
rollback;

\echo '=== L6. lectura: el sistema y el staff con alcance la ven; staff de otra sucursal y otra organizacion no (0 filas) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1511');
select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true);
select public.t_como('');
select public.t_exigir((select count(*) from restaurantes.branch_lluvia) = 1, 'el sistema lee la lluvia');
select public.t_como('00000000-0000-0000-0000-0000000f1513');
select public.t_exigir((select count(*) from restaurantes.branch_lluvia) = 1, 'el staff con alcance la lee');
select public.t_como('00000000-0000-0000-0000-0000000f1516');
select public.t_exigir((select count(*) from restaurantes.branch_lluvia) = 0, 'otra organizacion no la lee');
select public.t_como('00000000-0000-0000-0000-0000000f1514');
select count(*) as staff_otra_sucursal_deberia_ser_0 from restaurantes.branch_lluvia;
rollback;

\echo '=== L7. anon no lee la lluvia ni ejecuta lluvia_cambiar (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$select count(*) from restaurantes.branch_lluvia$$, '42501');
select public.t_esperar_error($$select restaurantes.lluvia_cambiar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15a1', true)$$, '42501');
reset role;
select count(*) as anon_sin_cambios_deberia_ser_0 from restaurantes.branch_lluvia;
rollback;

-- ===================================================================================================================================
-- O. Envio guardado en el pedido
-- ===================================================================================================================================
\echo '=== O1. el sistema registra el envio una sola vez (47 a 4.6 km sin lluvia); el segundo intento no lo pisa ==='
begin;
set local role authenticated;
select public.t_exigir(restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', 47, 4.6, false), 'primer registro');
select public.t_exigir(not restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', 99, 9.9, true), 'el segundo no pisa');
reset role;
select count(*) as envio_guardado_deberia_ser_1 from restaurantes.orders
 where id = '00000000-0000-0000-0000-0000000f15c1' and cargo_envio = 47 and envio_distancia_km = 4.6 and envio_con_lluvia = false;
rollback;

\echo '=== O2. otra organizacion: el sistema con la organizacion B no encuentra el pedido de A (false) ==='
begin;
set local role authenticated;
select public.t_exigir(not restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1502', '00000000-0000-0000-0000-0000000f15c1', 47, 4.6, false), 'el pedido ajeno no existe');
reset role;
select count(*) as pedido_ajeno_sin_envio_deberia_ser_0 from restaurantes.orders where cargo_envio is not null;
rollback;

\echo '=== O3. un usuario (owner, staff) no registra el envio (42501) ni lo cambia con UPDATE directo (42501 del trigger) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1511');
select public.t_esperar_error($$select restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', 47, 4.6, false)$$, '42501');
select public.t_esperar_error($$update restaurantes.orders set cargo_envio = 0 where id = '00000000-0000-0000-0000-0000000f15c1'$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1513');
select public.t_esperar_error($$update restaurantes.orders set envio_con_lluvia = true where id = '00000000-0000-0000-0000-0000000f15c1'$$, '42501');
reset role;
select count(*) as sin_envio_deberia_ser_0 from restaurantes.orders where cargo_envio is not null or envio_distancia_km is not null or envio_con_lluvia is not null;
rollback;

\echo '=== O4. montos invalidos 22023; el CHECK de la tabla rechaza un cargo negativo (23514) ==='
begin;
set local role authenticated;
select public.t_esperar_error($$select restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', -1, 4.6, false)$$, '22023');
select public.t_esperar_error($$select restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', 47, null, false)$$, '22023');
select public.t_esperar_error($$select restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', 47, 4.6, null)$$, '22023');
reset role;
select public.t_esperar_error($$update restaurantes.orders set cargo_envio = -5 where id = '00000000-0000-0000-0000-0000000f15c1'$$, '23514');
select count(*) as sin_envio_invalido_deberia_ser_0 from restaurantes.orders where cargo_envio is not null;
rollback;

\echo '=== O5. anon no ejecuta sistema_pedido_envio_registrar (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$select restaurantes.sistema_pedido_envio_registrar('00000000-0000-0000-0000-0000000f1501', '00000000-0000-0000-0000-0000000f15c1', 47, 4.6, false)$$, '42501');
reset role;
select count(*) as anon_sin_envio_deberia_ser_0 from restaurantes.orders where cargo_envio is not null;
rollback;

\echo ''
\echo '==> fin: cada escenario termina en su deberia_ser_N; cualquier ERROR antes de esa consulta es una falla.'
