-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/108_pos_orderhub_xpedidos.sql (POS Xetux por OrderHub · Xpedidos):
--
--   A. Configuracion por sucursal: solo owner/admin con acceso a la sucursal la lee y la guarda; la lectura de staff nunca trae el sobre del
--      token ni la llave completa; no se activa sin token; el sobre solo lo devuelve la funcion de sistema; nadie lee ni escribe la tabla directo.
--   B. Mapeo de catalogo: lo guarda owner/admin, lo ve el staff de la sucursal, una importacion no pisa una fila manual, un producto de otra
--      organizacion se rechaza; la lectura de sistema solo trae lo emparejado.
--   C. Bitacora de envios: solo sistema escribe (y solo de un pedido de esa organizacion y sucursal); el staff de la sucursal lee; ajenos no.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;`; los alias con sufijo deberia_ser_N marcan el valor esperado;
-- t_esperar_error exige el SQLSTATE exacto. El sobre de las pruebas es un relleno con la forma del sobre, no un secreto.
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
  ('00000000-0000-0000-0000-0000000f0801', 'restaurantes', 'OrderHub Org A', 'orderhub-a'),
  ('00000000-0000-0000-0000-0000000f0802', 'restaurantes', 'OrderHub Org B (ajena)', 'orderhub-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f0801', 'Sucursal A1'),
  ('00000000-0000-0000-0000-0000000f08a2', '00000000-0000-0000-0000-0000000f0801', 'Sucursal A2'),
  ('00000000-0000-0000-0000-0000000f08b1', '00000000-0000-0000-0000-0000000f0802', 'Sucursal B1')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f0811', 'owner-a@orderhub.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f0812', 'staff-a1@orderhub.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f0813', 'admin-a2@orderhub.example.com', 'Admin A2 acotado', 'seed'),
  ('00000000-0000-0000-0000-0000000f0817', 'owner-b@orderhub.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f0811', '00000000-0000-0000-0000-0000000f0801', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f0812', '00000000-0000-0000-0000-0000000f0801', array['00000000-0000-0000-0000-0000000f08a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f0813', '00000000-0000-0000-0000-0000000f0801', array['00000000-0000-0000-0000-0000000f08a2']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000f0817', '00000000-0000-0000-0000-0000000f0802', null, 'owner', 'owner')
on conflict do nothing;

insert into restaurantes.products (id, organization_id, name, price) values
  ('00000000-0000-0000-0000-0000000f08d1', '00000000-0000-0000-0000-0000000f0801', 'Taco al pastor', 25),
  ('00000000-0000-0000-0000-0000000f08d2', '00000000-0000-0000-0000-0000000f0801', 'Agua de horchata', 30),
  ('00000000-0000-0000-0000-0000000f08d9', '00000000-0000-0000-0000-0000000f0802', 'Producto ajeno', 10);

insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source) values
  ('00000000-0000-0000-0000-0000000f08c1', '00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'Cliente Uno', '5500000001', 100, 'pending', '[]', 'voice'),
  ('00000000-0000-0000-0000-0000000f08c9', '00000000-0000-0000-0000-0000000f0802', '00000000-0000-0000-0000-0000000f08b1', 'Cliente Ajeno', '5500000005', 100, 'pending', '[]', 'voice');

\echo '=== A1. sin fila: el owner lee null (apagado por omision) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select (restaurantes.pos_orderhub_sucursal_leer('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1') is null)::int as sin_config_deberia_ser_1;
rollback;

\echo '=== A2. el owner guarda la configuracion apagada y la lectura no trae ni el sobre ni la llave completa ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select (c->>'branch_code' = 'MX00025' and (c->>'tiene_token')::boolean and not (c->>'activa')::boolean and c->>'key_xpedidos_terminacion' = '0001'
        and not (c ? 'token_cifrado') and not (c ? 'key_xpedidos') and position('v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA' in c::text) = 0)::int as config_deberia_ser_1
from (select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false) as c) x;
rollback;

\echo '=== A3. no se puede activar sin token (23514) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', null, 9, 3, true)$q$, '23514');
rollback;

\echo '=== A4. con token si se activa, y guardar sin sobre nuevo conserva el anterior ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, true);
select ((c->>'activa')::boolean and (c->>'tiene_token')::boolean)::int as conserva_token_deberia_ser_1
from (select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', null, 9, 3, true) as c) x;
rollback;

\echo '=== A5. branch_code con caracteres fuera del formato: 23514 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX 00025/..', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '23514');
rollback;

\echo '=== A6. staff, admin de otra sucursal, otro tenant, sistema y anon no leen ni guardan (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0812');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_leer('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f0813');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f0817');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0802', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_leer('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
select public.t_como('');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_sucursal_leer('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
rollback;

\echo '=== A7. el admin acotado a A2 si configura A2 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0813');
select ((restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a2', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, false))->>'branch_code' = 'MX00025')::int as admin_acotado_deberia_ser_1;
rollback;

\echo '=== A8. el sobre solo lo devuelve la lectura de sistema; un usuario autenticado y anon reciben 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select restaurantes.pos_orderhub_sucursal_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', 'MX00025', 'llave-de-prueba-0001', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA', 9, 3, true);
select public.t_esperar_error($q$select * from restaurantes.pos_orderhub_sucursal_para_sistema('00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select * from restaurantes.pos_orderhub_sucursal_para_sistema('00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
reset role;
set local role authenticated;
select public.t_como('');
select count(*)::int as sistema_deberia_ser_1 from restaurantes.pos_orderhub_sucursal_para_sistema('00000000-0000-0000-0000-0000000f08a1') s where s.token_cifrado = 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA' and s.activa;
rollback;

\echo '=== A9. nadie lee ni escribe la tabla de configuracion directo (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$select count(*) from restaurantes.pos_orderhub_sucursal$q$, '42501');
select public.t_esperar_error($q$insert into restaurantes.pos_orderhub_sucursal (property_id, organization_id) values ('00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f0801')$q$, '42501');
select public.t_esperar_error($q$update restaurantes.pos_orderhub_sucursal set activa = true$q$, '42501');
select public.t_esperar_error($q$delete from restaurantes.pos_orderhub_sucursal$q$, '42501');
rollback;

\echo '=== B1. el owner importa: un emparejado y uno por revisar; el staff de la sucursal los ve; la lectura de sistema solo trae el emparejado ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1001,"pos_nombre":"Taco pastor"},{"product_id":"00000000-0000-0000-0000-0000000f08d2","variante":"","pos_item_id":null,"pos_nombre":""},{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"tortilla:harina","pos_item_id":1002,"pos_nombre":"Taco pastor harina"}]'::jsonb, 'importado');
select public.t_como('00000000-0000-0000-0000-0000000f0812');
select count(*)::int as staff_ve_deberia_ser_3 from restaurantes.pos_orderhub_mapa where property_id = '00000000-0000-0000-0000-0000000f08a1';
select public.t_como('');
select count(*)::int as sistema_deberia_ser_2 from restaurantes.pos_orderhub_mapa_para_sistema('00000000-0000-0000-0000-0000000f08a1');
rollback;

\echo '=== B2. una importacion no pisa una fila manual; una manual si pisa una importada ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1001,"pos_nombre":"Taco pastor"}]'::jsonb, 'importado');
select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":2002,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual');
select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":3003,"pos_nombre":"Taco pastor"}]'::jsonb, 'importado');
select count(*)::int as manual_gana_deberia_ser_1 from restaurantes.pos_orderhub_mapa where property_id = '00000000-0000-0000-0000-0000000f08a1' and product_id = '00000000-0000-0000-0000-0000000f08d1' and pos_item_id = 2002 and origen = 'manual';
rollback;

\echo '=== B3. producto de otra organizacion, origen invalido, staff, otro tenant, sistema y anon: rechazados ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d9","variante":"","pos_item_id":1,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1,"pos_nombre":"Taco pastor"}]'::jsonb, 'otro')$q$, '22023');
select public.t_como('00000000-0000-0000-0000-0000000f0812');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f0817');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual')$q$, '42501');
select public.t_como('');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual')$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual')$q$, '42501');
select public.t_esperar_error($q$select count(*) from restaurantes.pos_orderhub_mapa$q$, '42501');
rollback;

\echo '=== B4. el mapeo no se ve desde otra sucursal ni desde otro tenant, ni se escribe directo ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select restaurantes.pos_orderhub_mapa_guardar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '[{"product_id":"00000000-0000-0000-0000-0000000f08d1","variante":"","pos_item_id":1001,"pos_nombre":"Taco pastor"}]'::jsonb, 'manual');
select public.t_como('00000000-0000-0000-0000-0000000f0813');
select count(*)::int as otra_sucursal_deberia_ser_0 from restaurantes.pos_orderhub_mapa;
select public.t_como('00000000-0000-0000-0000-0000000f0817');
select count(*)::int as otro_tenant_deberia_ser_0 from restaurantes.pos_orderhub_mapa;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$update restaurantes.pos_orderhub_mapa set pos_item_id = 1$q$, '42501');
select public.t_esperar_error($q$select * from restaurantes.pos_orderhub_mapa_para_sistema('00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
rollback;

\echo '=== C1. el sistema registra un envio y el staff de la sucursal lo lee; otra sucursal y otro tenant no ==='
begin;
set local role authenticated;
select public.t_como('');
select restaurantes.pos_orderhub_envio_registrar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f08c1', 'aceptado', 200, 'log-de-prueba', '12345', null);
select public.t_como('00000000-0000-0000-0000-0000000f0812');
select count(*)::int as staff_lee_deberia_ser_1 from restaurantes.pos_orderhub_envio where order_id = '00000000-0000-0000-0000-0000000f08c1' and log_id = 'log-de-prueba';
select public.t_como('00000000-0000-0000-0000-0000000f0813');
select count(*)::int as otra_sucursal_deberia_ser_0 from restaurantes.pos_orderhub_envio;
select public.t_como('00000000-0000-0000-0000-0000000f0817');
select count(*)::int as otro_tenant_deberia_ser_0 from restaurantes.pos_orderhub_envio;
rollback;

\echo '=== C2. un usuario no registra envios; el sistema no registra el pedido de otra organizacion o sucursal; anon nada; sin escritura directa ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_envio_registrar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f08c1', 'aceptado', 200, 'log-de-prueba', '12345', null)$q$, '42501');
select public.t_esperar_error($q$insert into restaurantes.pos_orderhub_envio (organization_id, property_id, order_id, estado) values ('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f08c1', 'aceptado')$q$, '42501');
select public.t_como('');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_envio_registrar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f08c9', 'aceptado', 200, 'log-de-prueba', '12345', null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_envio_registrar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a2', '00000000-0000-0000-0000-0000000f08c1', 'aceptado', 200, 'log-de-prueba', '12345', null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_envio_registrar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f08c1', 'inventado', 200, null, null, null)$q$, '23514');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.pos_orderhub_envio_registrar('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1', '00000000-0000-0000-0000-0000000f08c1', 'aceptado', 200, 'log-de-prueba', '12345', null)$q$, '42501');
select public.t_esperar_error($q$select count(*) from restaurantes.pos_orderhub_envio$q$, '42501');
rollback;

\echo '=== D1. la guarda interna no es invocable por authenticated ni anon ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f0811');
select public.t_esperar_error($q$select restaurantes.pos_orderhub_exigir_admin('00000000-0000-0000-0000-0000000f0801', '00000000-0000-0000-0000-0000000f08a1')$q$, '42501');
rollback;
