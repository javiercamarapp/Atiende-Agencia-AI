-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/117_cobros_plataformas_y_propuestas.sql:
--
--   A. plataforma_liquidacion_importar + RLS de lote/renglon: owner y admin con alcance importan; idempotencia por huella; llaves de cliente y
--      codigos con arroba 22023; staff, admin sin alcance, otra organizacion y anon 42501; lectura solo de gestores con alcance; reemplazo del
--      periodo; sin DML directo.
--   B. cobros_leer: owner ve sumas por metodo, cierres y liquidaciones; staff, otra organizacion y anon 42501.
--   C. agente_propuestas_detectar: solo sistema; agotado sugerido y aviso de retraso con datos reales; idempotente; fechas especiales sin puente;
--      diferencia de conciliacion contra SoftRestaurant.
--   D. RLS de agente_propuesta y agente_propuesta_decidir: staff ve y decide solo operativas de su sucursal; aprobar un agotado lo marca; aprobar
--      un aviso NO envia (envio no_disponible); decidir dos veces 55000; nivel C 55000; otra organizacion, otra sucursal y anon 42501.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;` con UN solo alias deberia_ser_N (una columna) en su ULTIMA consulta.
\set ON_ERROR_STOP off
\pset pager off

-- Hora de las corridas del detector: los detectores pesados (promocion, fechas, conciliacion) corren en los primeros 5 minutos de cada hora UTC;
-- para que los conteos no dependan de cuando corre el CI, las corridas «de ahora» se desplazan fuera de esa ventana (se suman 6 minutos).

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
  ('00000000-0000-0000-0000-0000000c1701', 'restaurantes', 'Cobros Org A', 'cobros-a'),
  ('00000000-0000-0000-0000-0000000c1702', 'restaurantes', 'Cobros Org B (ajena)', 'cobros-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000c17a1', '00000000-0000-0000-0000-0000000c1701', 'Sucursal A1'),
  ('00000000-0000-0000-0000-0000000c17a2', '00000000-0000-0000-0000-0000000c1701', 'Sucursal A2'),
  ('00000000-0000-0000-0000-0000000c17b1', '00000000-0000-0000-0000-0000000c1702', 'Sucursal B1')
on conflict do nothing;

insert into restaurantes.branch_detail (property_id, organization_id, slug, lat, lng) values
  ('00000000-0000-0000-0000-0000000c17a1', '00000000-0000-0000-0000-0000000c1701', 'cobros-a1', 20.97, -89.62),
  ('00000000-0000-0000-0000-0000000c17a2', '00000000-0000-0000-0000-0000000c1701', 'cobros-a2', 20.98, -89.61),
  ('00000000-0000-0000-0000-0000000c17b1', '00000000-0000-0000-0000-0000000c1702', 'cobros-b1', 20.99, -89.60)
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000c1711', 'owner-a@cobros.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000c1712', 'staff-a1@cobros.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000c1713', 'staff-a2@cobros.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000c1716', 'admin-a1@cobros.example.com', 'Admin A1 acotado', 'seed'),
  ('00000000-0000-0000-0000-0000000c1717', 'owner-b@cobros.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000c1711', '00000000-0000-0000-0000-0000000c1701', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000c1712', '00000000-0000-0000-0000-0000000c1701', array['00000000-0000-0000-0000-0000000c17a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000c1713', '00000000-0000-0000-0000-0000000c1701', array['00000000-0000-0000-0000-0000000c17a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000c1716', '00000000-0000-0000-0000-0000000c1701', array['00000000-0000-0000-0000-0000000c17a1']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000c1717', '00000000-0000-0000-0000-0000000c1702', null, 'owner', 'owner')
on conflict do nothing;

insert into restaurantes.products (id, organization_id, name, price) values
  ('00000000-0000-0000-0000-0000000c17f1', '00000000-0000-0000-0000-0000000c1701', 'Cochinita', 90)
on conflict do nothing;
insert into restaurantes.branch_products (property_id, product_id, price, is_available) values
  ('00000000-0000-0000-0000-0000000c17a1', '00000000-0000-0000-0000-0000000c17f1', 90, true)
on conflict do nothing;

-- Pedidos de A1: una venta en efectivo, dos cancelados por falta de cochinita (motivo en la bitacora de estados), uno en camino 30 min tarde.
-- Uno de B1 tarde (no debe cruzarse con A).
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, payment_method, order_number) values
  ('00000000-0000-0000-0000-0000000c17c1', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'Cliente Uno', '+52 999 100 0001', 150, 'entregado',
   '[{"id":"00000000-0000-0000-0000-0000000c17f1","name":"Cochinita","price":90,"quantity":1},{"id":"x","name":"Agua","price":60,"quantity":1}]', 'whatsapp', 'domicilio', 'efectivo', 917701),
  ('00000000-0000-0000-0000-0000000c17c2', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'Cliente Dos', '+52 999 100 0002', 90, 'cancelado',
   '[{"id":"00000000-0000-0000-0000-0000000c17f1","name":"Cochinita","price":90,"quantity":1}]', 'whatsapp', 'domicilio', 'efectivo', 917702),
  ('00000000-0000-0000-0000-0000000c17c3', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'Cliente Tres', '+52 999 100 0003', 90, 'cancelado',
   '[{"id":"00000000-0000-0000-0000-0000000c17f1","name":"Cochinita","price":90,"quantity":1}]', 'voice', 'domicilio', 'tarjeta', 917703);
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, payment_method, order_number, estimated_delivery_at) values
  ('00000000-0000-0000-0000-0000000c17c4', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'Cliente Cuatro', '+52 999 100 0004', 120, 'en_camino', '[]', 'whatsapp', 'domicilio', 'efectivo', 917704, now() - interval '30 minutes'),
  ('00000000-0000-0000-0000-0000000c17c5', '00000000-0000-0000-0000-0000000c1702', '00000000-0000-0000-0000-0000000c17b1', 'Cliente Ajeno', '+52 999 100 0005', 120, 'en_camino', '[]', 'whatsapp', 'domicilio', 'efectivo', 917705, now() - interval '30 minutes');
insert into restaurantes.order_status_events (order_id, organization_id, property_id, from_status, to_status, actor, motivo) values
  ('00000000-0000-0000-0000-0000000c17c2', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'pending', 'cancelado', 'sistema', 'sin_producto'),
  ('00000000-0000-0000-0000-0000000c17c3', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'pending', 'cancelado', 'sistema', 'sin_producto');

-- Puente de A2 que cubre el 14 de febrero de 2027 (escenario de fechas especiales).
insert into restaurantes.branch_hours_exception (organization_id, property_id, fecha_desde, fecha_hasta, horario, motivo) values
  ('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a2', '2027-02-14', '2027-02-14', '[]', 'San Valentin');

-- ===================================================================================================================================
-- A. Liquidaciones de plataformas
-- ===================================================================================================================================
\echo '=== A1. el owner importa una liquidacion de Rappi para A1 (lote + renglones + bitacora) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'rappi-semana.csv', repeat('a', 64),
  jsonb_build_array(jsonb_build_object('pedido_externo', 'RP-1001', 'fecha', (current_date - 2)::text, 'bruto_centavos', 30000, 'comision_centavos', 6000, 'ajustes_centavos', 0, 'neto_centavos', 24000),
                    jsonb_build_object('fecha', (current_date - 1)::text, 'bruto_centavos', 20000, 'neto_centavos', 16000)))), 'primer import crea el lote');
select public.t_exigir((select count(*) from restaurantes.plataforma_liquidacion_renglon where organization_id = '00000000-0000-0000-0000-0000000c1701') = 2, 'dos renglones visibles para el owner');
reset role;
select public.t_exigir((select count(*) from restaurantes.audit_log where action = 'cobros.liquidacion_importada' and organization_id = '00000000-0000-0000-0000-0000000c1701') = 1, 'bitacora escrita');
select count(*) as lotes_deberia_ser_1 from restaurantes.plataforma_liquidacion_lote where organization_id = '00000000-0000-0000-0000-0000000c1701' and neto_centavos = 40000 and filas = 2;
rollback;

\echo '=== A2. la misma huella devuelve el lote existente (creado = false, sin duplicar) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1716');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'didi', 'didi.csv', repeat('b', 64),
  jsonb_build_array(jsonb_build_object('fecha', current_date::text, 'bruto_centavos', 1000, 'neto_centavos', 800)))), 'el admin acotado importa en su sucursal');
select (select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'didi', 'didi.csv', repeat('b', 64),
  jsonb_build_array(jsonb_build_object('fecha', current_date::text, 'bruto_centavos', 1000, 'neto_centavos', 800))))::int as repetido_deberia_ser_0;
rollback;

\echo '=== A3. llaves de cliente, codigo con arroba, plataforma y fecha invalidas: 22023 y nada escrito ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('c', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90,"cliente_nombre":"Ana"}]'::jsonb)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('c', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90,"pedido_externo":"ana@correo.mx"}]'::jsonb)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'ifood', 'x.csv', repeat('c', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('c', 64),
  '[{"fecha":"2026-02-30","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('c', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":"100","neto_centavos":90}]'::jsonb)$$, '22023');
reset role;
select count(*) as nada_escrito_deberia_ser_0 from restaurantes.plataforma_liquidacion_lote where organization_id = '00000000-0000-0000-0000-0000000c1701';
rollback;

\echo '=== A4. staff, admin sin alcance, otra organizacion y anon no importan (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1712');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('d', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1716');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a2', 'rappi', 'x.csv', repeat('d', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1717');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('d', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '42501');
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1702', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('d', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($$select * from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'x.csv', repeat('d', 64),
  '[{"fecha":"2026-12-01","bruto_centavos":100,"neto_centavos":90}]'::jsonb)$$, '42501');
select public.t_esperar_error($$select count(*) from restaurantes.plataforma_liquidacion_lote$$, '42501');
reset role;
select count(*) as nada_escrito_deberia_ser_0 from restaurantes.plataforma_liquidacion_lote;
rollback;

\echo '=== A5. RLS: el staff de A1 y el owner de B no ven los lotes de A; sin DML directo ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'uber_eats', 'uber.csv', repeat('e', 64),
  jsonb_build_array(jsonb_build_object('fecha', current_date::text, 'bruto_centavos', 5000, 'neto_centavos', 4000)))), 'owner importa');
select public.t_esperar_error($$insert into restaurantes.plataforma_liquidacion_renglon (lote_id, organization_id, property_id, plataforma, fecha, bruto_centavos, neto_centavos)
  select id, organization_id, property_id, 'uber_eats', current_date, 1, 1 from restaurantes.plataforma_liquidacion_lote limit 1$$, '42501');
select public.t_esperar_error($$update restaurantes.plataforma_liquidacion_lote set neto_centavos = 0$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1717');
select public.t_exigir((select count(*) from restaurantes.plataforma_liquidacion_lote) = 0, 'el owner de B no ve los lotes de A');
select public.t_como('00000000-0000-0000-0000-0000000c1712');
select (select count(*) from restaurantes.plataforma_liquidacion_lote) + (select count(*) from restaurantes.plataforma_liquidacion_renglon) as staff_deberia_ser_0;
rollback;

\echo '=== A6. un segundo archivo del mismo periodo reemplaza (marca) los renglones previos de esa plataforma y sucursal ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'v1.csv', repeat('1', 64),
  jsonb_build_array(jsonb_build_object('fecha', (current_date - 1)::text, 'bruto_centavos', 100, 'neto_centavos', 90)))), 'v1');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'v2.csv', repeat('2', 64),
  jsonb_build_array(jsonb_build_object('fecha', (current_date - 1)::text, 'bruto_centavos', 300, 'neto_centavos', 250)))), 'v2');
select public.t_exigir((select count(*) from restaurantes.plataforma_liquidacion_renglon where estado = 'reemplazado') = 1, 'v1 queda reemplazado');
select count(*) as vigentes_deberia_ser_1 from restaurantes.plataforma_liquidacion_renglon where estado = 'vigente';
rollback;

-- ===================================================================================================================================
-- B. Lectura de cobros
-- ===================================================================================================================================
\echo '=== B1. el owner lee cobros por metodo (150 entregado + 120 en camino en efectivo; los cancelados y la tarjeta cancelada no cuentan) y las liquidaciones ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'r.csv', repeat('3', 64),
  jsonb_build_array(jsonb_build_object('fecha', (current_date - 1)::text, 'bruto_centavos', 7000, 'neto_centavos', 5000)))), 'liquidacion');
select public.t_exigir(jsonb_array_length(restaurantes.cobros_leer('00000000-0000-0000-0000-0000000c1701', null, current_date - 3, current_date + 1) -> 'plataformas') = 1, 'una liquidacion en el rango');
select (select sum((m ->> 'cobrado_centavos')::bigint) from jsonb_array_elements(restaurantes.cobros_leer('00000000-0000-0000-0000-0000000c1701', null, current_date - 3, current_date + 1) -> 'metodos') m
         where m ->> 'metodo' = 'efectivo') as efectivo_deberia_ser_27000;
rollback;

\echo '=== B2. staff, otra organizacion, admin con sucursal ajena y anon: 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1712');
select public.t_esperar_error($$select restaurantes.cobros_leer('00000000-0000-0000-0000-0000000c1701', null, current_date - 3, current_date)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1717');
select public.t_esperar_error($$select restaurantes.cobros_leer('00000000-0000-0000-0000-0000000c1701', null, current_date - 3, current_date)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1716');
select public.t_esperar_error($$select restaurantes.cobros_leer('00000000-0000-0000-0000-0000000c1701', array['00000000-0000-0000-0000-0000000c17a2']::uuid[], current_date - 3, current_date)$$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($$select restaurantes.cobros_leer('00000000-0000-0000-0000-0000000c1701', null, current_date - 3, current_date)$$, '42501');
reset role;
select 0 as fin_deberia_ser_0;
rollback;

-- ===================================================================================================================================
-- C. Detectores
-- ===================================================================================================================================
\echo '=== C1. un usuario no corre los detectores (42501); anon tampoco ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_esperar_error($$select * from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end)$$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($$select * from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end)$$, '42501');
reset role;
select count(*) as nada_deberia_ser_0 from restaurantes.agente_propuesta;
rollback;

\echo '=== C2. el sistema propone agotar la cochinita en A1 y avisar el retraso; una segunda corrida no duplica ==='
begin;
set local role authenticated;
select public.t_exigir((select count(*) from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end) where organization_id = '00000000-0000-0000-0000-0000000c1701') = 2, 'dos propuestas nuevas en A');
select public.t_exigir((select count(*) from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end) where organization_id = '00000000-0000-0000-0000-0000000c1701') = 0, 'la segunda corrida no inserta');
reset role;
select public.t_exigir((select count(*) from restaurantes.agente_propuesta where tipo = 'aviso_retraso' and organization_id = '00000000-0000-0000-0000-0000000c1702') = 1, 'B tiene su propio aviso');
select public.t_exigir((select payload ->> 'borrador' from restaurantes.agente_propuesta where tipo = 'aviso_retraso' and organization_id = '00000000-0000-0000-0000-0000000c1701') not like '%Cliente%', 'el borrador no lleva el nombre del cliente');
select count(*) as agotado_deberia_ser_1 from restaurantes.agente_propuesta
 where tipo = 'agotado' and organization_id = '00000000-0000-0000-0000-0000000c1701' and property_id = '00000000-0000-0000-0000-0000000c17a1'
   and payload ->> 'product_id' = '00000000-0000-0000-0000-0000000c17f1';
rollback;

\echo '=== C3. fechas especiales: A1 recibe San Valentin; A2 (con puente cargado ese dia) no ==='
begin;
set local role authenticated;
select count(*) from restaurantes.agente_propuestas_detectar(timestamptz '2027-02-08 15:01:00+00');
reset role;
select public.t_exigir((select count(*) from restaurantes.agente_propuesta where tipo = 'fecha_especial' and property_id = '00000000-0000-0000-0000-0000000c17a2') = 0, 'A2 tiene puente');
select count(*) as san_valentin_deberia_ser_1 from restaurantes.agente_propuesta
 where tipo = 'fecha_especial' and property_id = '00000000-0000-0000-0000-0000000c17a1' and payload ->> 'fecha' = '2027-02-14';
rollback;

\echo '=== C4. diferencia de conciliacion: liquidacion 500 MXN contra SoftRestaurant plataforma 100 MXN el mismo dia ==='
begin;
insert into restaurantes.sr_import_lote (id, organization_id, property_id, huella, tipo, nombre_archivo, renglones, aceptados, rechazados) values
  ('00000000-0000-0000-0000-0000000c17e1', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', repeat('f', 64), 'resumen_servicio', 'sr.xlsx', 1, 1, 0);
insert into restaurantes.sr_resumen_dia (lote_id, organization_id, property_id, dia_negocio, tipo_servicio, forma_pago, tickets, bruta_centavos, descuento_centavos,
                                         cancelado_centavos, propina_centavos, neta_centavos) values
  ('00000000-0000-0000-0000-0000000c17e1', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', current_date - 3, 'domicilio', 'plataforma', 2, 10000, 0, 0, 0, 10000);
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_exigir((select creado from restaurantes.plataforma_liquidacion_importar('00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'rappi', 'conc.csv', repeat('4', 64),
  jsonb_build_array(jsonb_build_object('fecha', (current_date - 3)::text, 'bruto_centavos', 50000, 'neto_centavos', 40000)))), 'liquidacion del dia');
select set_config('request.jwt.claim.sub', '', true);
select count(*) from restaurantes.agente_propuestas_detectar(date_trunc('hour', now()) + interval '1 minute');
reset role;
select (payload ->> 'diferencia_centavos')::bigint as diferencia_deberia_ser_40000 from restaurantes.agente_propuesta where tipo = 'diferencia_conciliacion';
rollback;

-- ===================================================================================================================================
-- D. Lectura y decision de propuestas
-- ===================================================================================================================================
\echo '=== D1. RLS: el staff de A1 ve las operativas de A1; staff de A2 y el owner de B no ven nada; el staff no ve fechas especiales ==='
begin;
set local role authenticated;
select count(*) from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end);
select count(*) from restaurantes.agente_propuestas_detectar(timestamptz '2027-02-08 15:01:00+00');
select public.t_como('00000000-0000-0000-0000-0000000c1713');
select public.t_exigir((select count(*) from restaurantes.agente_propuesta) = 0, 'staff de A2 no ve las de A1');
select public.t_como('00000000-0000-0000-0000-0000000c1717');
select public.t_exigir((select count(*) from restaurantes.agente_propuesta where organization_id = '00000000-0000-0000-0000-0000000c1701') = 0, 'owner B no ve las de A');
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_exigir((select count(*) from restaurantes.agente_propuesta where tipo = 'fecha_especial') >= 1, 'el owner ve las fechas especiales');
select public.t_esperar_error($$update restaurantes.agente_propuesta set estado = 'aprobada'$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1712');
select public.t_exigir((select count(*) from restaurantes.agente_propuesta where tipo = 'fecha_especial') = 0, 'el staff no ve fechas especiales');
select count(*) as staff_a1_deberia_ser_2 from restaurantes.agente_propuesta;
-- La foto del agotado, como la lee PostgresPropuestasRepository.listar: por id del producto y dentro de la organizacion.
select count(*) as agotado_con_producto_deberia_ser_1 from restaurantes.agente_propuesta
 where tipo = 'agotado' and exists (select p.image_url from restaurantes.products p where p.id::text = agente_propuesta.payload->>'product_id' and p.organization_id = agente_propuesta.organization_id);
rollback;

\echo '=== D2. el staff de A1 aprueba el agotado (se marca agotado hasta manana) y el aviso (NO se envia); decidir dos veces 55000 ==='
begin;
set local role authenticated;
select count(*) from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end);
select public.t_como('00000000-0000-0000-0000-0000000c1712');
select public.t_exigir((select estado from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  (select id from restaurantes.agente_propuesta where tipo = 'agotado'), 'aprobar', null)) = 'aplicada', 'agotado aplicado');
select public.t_exigir((select resultado ->> 'envio' from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  (select id from restaurantes.agente_propuesta where tipo = 'aviso_retraso'), 'aprobar', 'llamar al cliente')) = 'no_disponible', 'el aviso no se envia');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  (select id from restaurantes.agente_propuesta where tipo = 'agotado'), 'rechazar', null)$$, '55000');
reset role;
select public.t_exigir((select count(*) from restaurantes.audit_log where action like 'automatizacion.propuesta_%' and organization_id = '00000000-0000-0000-0000-0000000c1701') = 2, 'dos bitacoras');
select (not is_available)::int as agotada_deberia_ser_1 from restaurantes.branch_products
 where property_id = '00000000-0000-0000-0000-0000000c17a1' and product_id = '00000000-0000-0000-0000-0000000c17f1';
rollback;

\echo '=== D3. staff de otra sucursal, owner de otra organizacion y anon no deciden (42501); decision invalida 22023; nivel C 55000 ==='
begin;
set local role authenticated;
select count(*) from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end);
reset role;
insert into restaurantes.agente_propuesta (id, organization_id, property_id, tipo, nivel, clave, titulo, vence_at) values
  ('00000000-0000-0000-0000-0000000c17d9', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'diferencia_conciliacion', 'C', 'prueba-c', 'Mueve dinero', now() + interval '1 day');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1713');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  (select id from restaurantes.agente_propuesta where tipo = 'agotado' and organization_id = '00000000-0000-0000-0000-0000000c1701'), 'aprobar', null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1717');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1702',
  '00000000-0000-0000-0000-0000000c17d9', 'aprobar', null)$$, '42501');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  '00000000-0000-0000-0000-0000000c17d9', 'aprobar', null)$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  '00000000-0000-0000-0000-0000000c17d9', 'borrar', null)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  '00000000-0000-0000-0000-0000000c17d9', 'aprobar', null)$$, '55000');
reset role;
set local role anon;
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  '00000000-0000-0000-0000-0000000c17d9', 'aprobar', null)$$, '42501');
select public.t_esperar_error($$select count(*) from restaurantes.agente_propuesta$$, '42501');
reset role;
select count(*) as nada_decidido_deberia_ser_0 from restaurantes.agente_propuesta where decidida_at is not null;
rollback;

\echo '=== D4. una propuesta vencida no se puede aprobar (55000) y el detector la marca vencida ==='
begin;
insert into restaurantes.agente_propuesta (id, organization_id, property_id, tipo, nivel, clave, titulo, propuesta_at, vence_at) values
  ('00000000-0000-0000-0000-0000000c17d8', '00000000-0000-0000-0000-0000000c1701', '00000000-0000-0000-0000-0000000c17a1', 'aviso_retraso', 'A', 'vieja', 'Vieja',
   now() - interval '2 hours', now() - interval '1 hour');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000c1711');
select public.t_esperar_error($$select * from restaurantes.agente_propuesta_decidir('00000000-0000-0000-0000-0000000c1701',
  '00000000-0000-0000-0000-0000000c17d8', 'aprobar', null)$$, '55000');
select set_config('request.jwt.claim.sub', '', true);
select count(*) from restaurantes.agente_propuestas_detectar(now() + case when extract(minute from now() at time zone 'UTC') < 5 then interval '6 minutes' else interval '0 minutes' end);
reset role;
select count(*) as vencida_deberia_ser_1 from restaurantes.agente_propuesta where id = '00000000-0000-0000-0000-0000000c17d8' and estado = 'vencida';
rollback;
