-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de packages/domain-restaurantes/migrations/198_captura_de_pedido_por_personal.sql
-- y 199_cfo_origen_de_captura.sql:
--
--   A. pedido_captura_registrar: fija quién, cómo, indicaciones, billete y permiso; el consentimiento queda con la persona que preguntó; idempotente.
--   B. Permiso del cliente: «No» queda registrado y no avisa; una BAJA del cliente gana sobre el «Sí» del personal.
--   C. Rechazos: persona con sesión, anon, repartidor, otra sucursal, otra organización, pedido del agente, pedido ajeno, datos inválidos.
--   D. La huella de captura solo acepta SHA-256.
--   E. 199: Estadísticas separa teléfono y mostrador; un pedido de captura sin canal sigue como `admin`; nadie ejecuta la función base.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;`; los alias con sufijo deberia_ser_N marcan el valor esperado;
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

create or replace function public.t_como(p_uid text) returns void
language sql as $$ select set_config('request.jwt.claim.sub', p_uid, true) $$;

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000e6001', 'restaurantes', 'Captura Org A', 'captura-a'),
  ('00000000-0000-0000-0000-0000000e6002', 'restaurantes', 'Captura Org B (ajena)', 'captura-b')
on conflict do nothing;
insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000e60a1', '00000000-0000-0000-0000-0000000e6001', 'Sucursal A1'), ('00000000-0000-0000-0000-0000000e60a2', '00000000-0000-0000-0000-0000000e6001', 'Sucursal A2'), ('00000000-0000-0000-0000-0000000e60b1', '00000000-0000-0000-0000-0000000e6002', 'Sucursal B1')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000e6011', 'owner-a@captura.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000e6012', 'encargado-a1@captura.example.com', 'Encargado A1', 'seed'),
  ('00000000-0000-0000-0000-0000000e6013', 'cajero-a1@captura.example.com', 'Cajero A1', 'seed'),
  ('00000000-0000-0000-0000-0000000e6014', 'repartidor-a1@captura.example.com', 'Repartidor A1', 'seed'),
  ('00000000-0000-0000-0000-0000000e6015', 'owner-b@captura.example.com', 'Owner B (ajeno)', 'seed'),
  ('00000000-0000-0000-0000-0000000e6016', 'staff-a2@captura.example.com', 'Staff A2', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role, perfil_operativo) values
  ('00000000-0000-0000-0000-0000000e6011', '00000000-0000-0000-0000-0000000e6001', null, 'owner', 'owner', null),
  ('00000000-0000-0000-0000-0000000e6012', '00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a1']::uuid[], 'member', 'staff', 'encargado'),
  ('00000000-0000-0000-0000-0000000e6013', '00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a1']::uuid[], 'member', 'staff', 'cajero'),
  ('00000000-0000-0000-0000-0000000e6014', '00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a1']::uuid[], 'member', 'repartidor', null),
  ('00000000-0000-0000-0000-0000000e6015', '00000000-0000-0000-0000-0000000e6002', null, 'owner', 'owner', null),
  ('00000000-0000-0000-0000-0000000e6016', '00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a2']::uuid[], 'member', 'staff', null)
on conflict do nothing;
insert into restaurantes.branch_detail (property_id, organization_id, slug) values
  ('00000000-0000-0000-0000-0000000e60a1', '00000000-0000-0000-0000-0000000e6001', 'captura-a1'), ('00000000-0000-0000-0000-0000000e60a2', '00000000-0000-0000-0000-0000000e6001', 'captura-a2'), ('00000000-0000-0000-0000-0000000e60b1', '00000000-0000-0000-0000-0000000e6002', 'captura-b1')
on conflict do nothing;
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, payment_method) values
  ('00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60a1', 'Cliente de prueba', '9995550101', 200, 'pending', '[{"id":"x","name":"Taco","price":100,"quantity":2}]', 'admin', 'domicilio', 'efectivo'),
  ('00000000-0000-0000-0000-0000000e60c2', '00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60a1', 'Cliente del agente', '9995550102', 90, 'pending', '[{"id":"x","name":"Taco","price":90,"quantity":1}]', 'whatsapp', 'domicilio', 'tarjeta'),
  ('00000000-0000-0000-0000-0000000e60c3', '00000000-0000-0000-0000-0000000e6002', '00000000-0000-0000-0000-0000000e60b1', 'Cliente ajeno', '9995550103', 90, 'pending', '[{"id":"x","name":"Taco","price":90,"quantity":1}]', 'admin', 'recoger', null)
on conflict do nothing;

\echo '=== A1. el sistema registra la captura: quien, como entro, indicaciones, billete y permiso ==='
begin;
set local role authenticated;
select (restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada') ->> 'aviso_whatsapp')::boolean::int as con_aviso_deberia_ser_1;
reset role;
select (capturado_por = '00000000-0000-0000-0000-0000000e6013' and canal_captura = 'llamada' and aviso_whatsapp and indicaciones_entrega = 'Portón negro' and paga_con = 500 and captura_huella = repeat('a', 64))::int as fila_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000e60c1';
rollback;

\echo '=== A2. el consentimiento queda a nombre de quien lo pregunto (y es la evidencia del primero) ==='
begin;
set local role authenticated;
select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada');
reset role;
select (otorgado and capturado_por = '00000000-0000-0000-0000-0000000e6013' and primer_capturado_por = '00000000-0000-0000-0000-0000000e6013' and order_id = '00000000-0000-0000-0000-0000000e60c1')::int as evidencia_deberia_ser_1 from restaurantes.whatsapp_aviso_consentimiento where organization_id = '00000000-0000-0000-0000-0000000e6001';
rollback;

\echo '=== A3. una segunda captura del mismo pedido no cambia nada ==='
begin;
set local role authenticated;
select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada');
select (restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6012', 'mostrador', repeat('a', 64), null, 500, '+529995550101', false, 'verbal_llamada') ->> 'ya_registrado')::boolean::int as ya_registrado_deberia_ser_1;
reset role;
select (capturado_por = '00000000-0000-0000-0000-0000000e6013' and canal_captura = 'llamada' and aviso_whatsapp)::int as sin_cambio_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000e60c1';
rollback;

\echo '=== A4. el dueño (alcance de toda la organizacion) tambien captura; con tarjeta no se guarda billete ==='
begin;
set local role authenticated;
reset role;
update restaurantes.orders set payment_method = 'tarjeta' where id = '00000000-0000-0000-0000-0000000e60c1';
set local role authenticated;
select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6011', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada');
reset role;
select (capturado_por = '00000000-0000-0000-0000-0000000e6011' and paga_con is null)::int as dueno_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000e60c1';
rollback;

\echo '=== B1. «No» queda registrado: sin avisos ==='
begin;
set local role authenticated;
select (restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', false, 'verbal_llamada') ->> 'aviso_whatsapp')::boolean::int as sin_aviso_deberia_ser_0;
reset role;
select (not otorgado and revocado_por = 'staff')::int as no_registrado_deberia_ser_1 from restaurantes.whatsapp_aviso_consentimiento where organization_id = '00000000-0000-0000-0000-0000000e6001';
rollback;

\echo '=== B2. la BAJA del cliente gana sobre el «Si» del personal ==='
begin;
set local role authenticated;
select restaurantes.registrar_consentimiento_aviso('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60a1', '+529995550101', true, 'mensaje_cliente');
select restaurantes.revocar_consentimiento_aviso('00000000-0000-0000-0000-0000000e6001', '+529995550101');
select ((r ->> 'bloqueado_por_baja')::boolean and not (r ->> 'aviso_whatsapp')::boolean)::int as baja_gana_deberia_ser_1 from (select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada') as r) x;
reset role;
select (revocado_por = 'sistema')::int as sigue_de_baja_deberia_ser_1 from restaurantes.whatsapp_aviso_consentimiento where organization_id = '00000000-0000-0000-0000-0000000e6001';
rollback;

\echo '=== C1. RECHAZADO: una persona con sesion (aunque sea el dueño) no la ejecuta -> 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e6011');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '42501');
rollback;

\echo '=== C2. RECHAZADO: anon -> 42501 ==='
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '42501');
rollback;

\echo '=== C3. RECHAZADO: a nombre de un repartidor -> 42501 ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6014', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '42501');
rollback;

\echo '=== C4. RECHAZADO: a nombre de alguien de otra sucursal -> 42501 ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6016', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '42501');
rollback;

\echo '=== C5. RECHAZADO: a nombre de alguien de otra organizacion -> 42501 ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6015', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '42501');
rollback;

\echo '=== C6. RECHAZADO: pedido de otra organizacion -> P0404 (igual que uno inexistente) ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c3', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, 'P0404');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60ff', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, 'P0404');
rollback;

\echo '=== C7. RECHAZADO: un pedido del agente no se reetiqueta -> 22023 ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c2', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '22023');
rollback;

\echo '=== C8. RECHAZADO: datos invalidos -> 22023 ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'web', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '22023');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', 'abc', 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '22023');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', -1, '+529995550101', true, 'verbal_llamada')$q$, '22023');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', null, 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'verbal_llamada')$q$, '22023');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', null, 'verbal_llamada')$q$, '22023');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '999', true, 'verbal_llamada')$q$, '22023');
select public.t_esperar_error($q$select restaurantes.pedido_captura_registrar('00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60c1', '00000000-0000-0000-0000-0000000e6013', 'llamada', repeat('a', 64), 'Portón negro', 500, '+529995550101', true, 'inventada')$q$, '22023');
rollback;

\echo '=== D1. captura_huella solo acepta un SHA-256 -> 23514 ==='
begin;
select public.t_esperar_error($q$update restaurantes.orders set captura_huella = 'x' where id = '00000000-0000-0000-0000-0000000e60c1'$q$, '23514');
rollback;

\echo '=== E1. Estadisticas separa telefono, mostrador y WhatsApp a mano; sin canal sigue como admin ==='
begin;
reset role;
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal_captura, created_at) select '00000000-0000-0000-0000-0000000e6001', '00000000-0000-0000-0000-0000000e60a2', 'C', '9995550199', 50, 'entregado', '[{"id":"x","name":"T","price":50,"quantity":1}]', 'admin', c, '2026-03-10 18:00+00' from unnest(array['llamada', 'mostrador', 'whatsapp_manual', null]) c;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e6011');
select count(*) as origenes_deberia_ser_4 from restaurantes.cfo_ventas_diarias('00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a2']::uuid[], '2026-03-10', '2026-03-10', 50) where source in ('llamada', 'mostrador', 'whatsapp_manual', 'admin') and pedidos = 1;
rollback;

\echo '=== E2. nadie ejecuta la base comun de Estadisticas directamente -> 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e6011');
select public.t_esperar_error($q$select count(*) from restaurantes.cfo_pedidos_base('00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a1']::uuid[], '2026-03-10', '2026-03-10')$q$, '42501');
rollback;

\echo '=== E3. RECHAZADO: el dueño de otra organizacion no ve estas ventas -> 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000e6015');
select public.t_esperar_error($q$select count(*) from restaurantes.cfo_ventas_diarias('00000000-0000-0000-0000-0000000e6001', array['00000000-0000-0000-0000-0000000e60a2']::uuid[], '2026-03-10', '2026-03-10', 50)$q$, '42501');
rollback;
