-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/118_clientes_procedencia.sql (procedencia de clientes, ranking de la cartera y fuentes rappi/uber):
--
--   A. restaurantes.procedencia_desde_notas: el formato exacto de la importacion historica (Grupo y PM), textos recortados, sin clave
--      «Procedencia», partes no reconocibles (null) y anon sin acceso.
--   B. Relleno: idempotente, solo filas en null, cada fila con SU import_notas (otra organizacion no se toca ni se mezcla).
--   C. CHECK customers_procedencia_formato_check: lista vacia, mayusculas, espacios, elementos nulos y mas de 12 => 23514.
--   D. restaurantes.clientes_cartera_v2: filtro por procedencia, segmento del gimnasio, ranking por gasto y por pedidos, marcas de la MISMA
--      organizacion; staff con su organizacion; cross-tenant (cero filas); parametros invalidos 22023; anon 42501.
--   E. orders.source acepta rappi y uber; un valor desconocido sigue rechazado (23514).
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;` con UN solo alias deberia_ser_N (una columna) en su ULTIMA
-- consulta; las comprobaciones previas van con t_esperar_error (SQLSTATE exacto) y t_exigir (ERROR si la condicion no se cumple).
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
  ('00000000-0000-0000-0000-0000000f1801', 'restaurantes', 'Procedencia Org A', 'procedencia-a'),
  ('00000000-0000-0000-0000-0000000f1802', 'restaurantes', 'Procedencia Org B (ajena)', 'procedencia-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000f18a1', '00000000-0000-0000-0000-0000000f1801', 'Salamanca Express'),
  ('00000000-0000-0000-0000-0000000f18a2', '00000000-0000-0000-0000-0000000f1801', 'Sandritos'),
  ('00000000-0000-0000-0000-0000000f18b1', '00000000-0000-0000-0000-0000000f1802', 'Taquitos B')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f1811', 'owner-a@procedencia.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f1812', 'staff-a@procedencia.example.com', 'Staff A', 'seed'),
  ('00000000-0000-0000-0000-0000000f1817', 'owner-b@procedencia.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f1811', '00000000-0000-0000-0000-0000000f1801', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f1812', '00000000-0000-0000-0000-0000000f1801', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1817', '00000000-0000-0000-0000-0000000f1802', null, 'owner', 'owner')
on conflict do nothing;

-- Clientes: c1 gym + WhatsApp Salamanca (3 pedidos en Salamanca, 600), c2 Sandritos + punto de venta (1 pedido en Sandritos, 900 y uno
-- cancelado que no cuenta), c3 sin procedencia reconocible y sin pedidos, c4 procedencia fijada a mano (no la pisa el relleno), cb de la org B
-- con una nota de gimnasio (nunca aparece en A).
insert into restaurantes.customers (id, organization_id, phone, name, order_count, last_order_at, import_notas, procedencia) values
  ('00000000-0000-0000-0000-0000000f18c1', '00000000-0000-0000-0000-0000000f1801', '+52 999 100 0001', 'Uno Gym', 3, now() - interval '2 days',
   'Procedencia: Socios del gym 2026 + WhatsApp Salamanca Express. Pidió en: Salamanca Express (3). Segmento: VIP (10 o más pedidos)', null),
  ('00000000-0000-0000-0000-0000000f18c2', '00000000-0000-0000-0000-0000000f1801', '+52 999 100 0002', 'Dos Sandritos', 1, now() - interval '9 days',
   'Procedencia: WhatsApp Sandrito''s y Dirty Chicken + Clientes a domicilio (punto de venta). Pidió en: Sandrito''s (1)', null),
  ('00000000-0000-0000-0000-0000000f18c3', '00000000-0000-0000-0000-0000000f1801', '+52 999 100 0003', 'Tres Volante', 0, null,
   'Procedencia: Volante en la calle. Segmento: sin pedidos por WhatsApp', null),
  ('00000000-0000-0000-0000-0000000f18c4', '00000000-0000-0000-0000-0000000f1801', '+52 999 100 0004', 'Cuatro Manual', 0, null,
   'Procedencia: Socios del gym 2026', array['manual']),
  ('00000000-0000-0000-0000-0000000f18cb', '00000000-0000-0000-0000-0000000f1802', '+52 999 100 0009', 'Ajeno Gym', 1, now() - interval '1 day',
   'Procedencia: Base de clientes de PM + WhatsApp Taquitos de PM', null)
on conflict do nothing;

insert into restaurantes.orders (organization_id, property_id, customer_id, customer_name, customer_phone, total, status, items, source, canal, order_number, created_at) values
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', '00000000-0000-0000-0000-0000000f18c1', 'Uno Gym', '+52 999 100 0001', 200, 'completado', '[]', 'whatsapp', 'domicilio', 918001, now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', '00000000-0000-0000-0000-0000000f18c1', 'Uno Gym', '+52 999 100 0001', 200, 'completado', '[]', 'whatsapp', 'domicilio', 918002, now() - interval '10 days'),
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', '00000000-0000-0000-0000-0000000f18c1', 'Uno Gym', '+52 999 100 0001', 200, 'entregado', '[]', 'whatsapp', 'domicilio', 918003, now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a2', '00000000-0000-0000-0000-0000000f18c2', 'Dos Sandritos', '+52 999 100 0002', 900, 'completado', '[]', 'voice', 'domicilio', 918004, now() - interval '9 days'),
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a2', '00000000-0000-0000-0000-0000000f18c2', 'Dos Sandritos', '+52 999 100 0002', 5000, 'cancelado', '[]', 'voice', 'domicilio', 918005, now() - interval '8 days'),
  ('00000000-0000-0000-0000-0000000f1802', '00000000-0000-0000-0000-0000000f18b1', '00000000-0000-0000-0000-0000000f18cb', 'Ajeno Gym', '+52 999 100 0009', 99999, 'completado', '[]', 'whatsapp', 'domicilio', 918006, now() - interval '1 day');

-- El mismo relleno que corre la migracion (las filas de arriba se insertaron despues de ella).
update restaurantes.customers c
set procedencia = restaurantes.procedencia_desde_notas(c.import_notas)
where c.procedencia is null and c.import_notas is not null and restaurantes.procedencia_desde_notas(c.import_notas) is not null;

-- ===================================================================================================================================
-- A. Parser
-- ===================================================================================================================================
\echo '=== A1. Grupo: gym + WhatsApp Salamanca Express (corta en «. Pidió en:») ==='
begin;
select (restaurantes.procedencia_desde_notas('Procedencia: Socios del gym 2026 + WhatsApp Salamanca Express. Pidió en: Salamanca Express (3). Segmento: VIP (10 o más pedidos)')
        = array['gym', 'whatsapp_salamanca_express'])::int as grupo_deberia_ser_1;
rollback;

\echo '=== A2. Grupo: apostrofo, punto de venta y contactos del telefono ==='
begin;
select (restaurantes.procedencia_desde_notas('Procedencia: WhatsApp Sandrito''s y Dirty Chicken + Clientes a domicilio (punto de venta) + Contactos del teléfono de Salamanca Express')
        = array['whatsapp_sandritos_y_dirty_chicken', 'punto_de_venta', 'contactos_salamanca_express'])::int as sandritos_deberia_ser_1;
rollback;

\echo '=== A3. PM: base de clientes + WhatsApp Taquitos de PM; texto recortado con «…» ==='
begin;
select public.t_exigir(restaurantes.procedencia_desde_notas('Procedencia: Base de clientes de PM + WhatsApp Taquitos de PM. Segmento: una sola compra')
                       = array['base_clientes', 'whatsapp_taquitos_de_pm'], 'PM completo');
select (restaurantes.procedencia_desde_notas('Correo: x@y.mx. Procedencia: WhatsApp Salamanca Exp…') = array['whatsapp_salamanca_exp'])::int as recortado_deberia_ser_1;
rollback;

\echo '=== A4. rappi/uber/softrestaurant; duplicados fuera ==='
begin;
select (restaurantes.procedencia_desde_notas('Procedencia: Pedidos Rappi + Uber Eats + Soft Restaurant + Rappi Turbo')
        = array['rappi', 'uber', 'softrestaurant'])::int as plataformas_deberia_ser_1;
rollback;

\echo '=== A5. no reconocible, sin clave o null => null ==='
begin;
select public.t_exigir(restaurantes.procedencia_desde_notas('Procedencia: Volante en la calle') is null, 'texto no reconocible => null');
select public.t_exigir(restaurantes.procedencia_desde_notas('Segmento: una sola compra. Favorito: tacos') is null, 'sin clave => null');
select (restaurantes.procedencia_desde_notas(null) is null)::int as null_deberia_ser_1;
rollback;

\echo '=== A6. anon no ejecuta el parser (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$select restaurantes.procedencia_desde_notas('Procedencia: Socios del gym')$$, '42501');
reset role;
select 1 as anon_deberia_ser_1;
rollback;

-- ===================================================================================================================================
-- B. Relleno
-- ===================================================================================================================================
\echo '=== B1. relleno: cada fila con su nota; c3 queda null; c4 (manual) no se pisa ==='
begin;
select public.t_exigir((select procedencia from restaurantes.customers where id = '00000000-0000-0000-0000-0000000f18c1') = array['gym', 'whatsapp_salamanca_express'], 'c1');
select public.t_exigir((select procedencia from restaurantes.customers where id = '00000000-0000-0000-0000-0000000f18c3') is null, 'c3 null');
select public.t_exigir((select procedencia from restaurantes.customers where id = '00000000-0000-0000-0000-0000000f18cb') = array['base_clientes', 'whatsapp_taquitos_de_pm'], 'org B con su nota');
select ((select procedencia from restaurantes.customers where id = '00000000-0000-0000-0000-0000000f18c4') = array['manual'])::int as manual_deberia_ser_1;
rollback;

\echo '=== B2. idempotente: correrlo otra vez no cambia ninguna fila ==='
begin;
with r as (
  update restaurantes.customers c
  set procedencia = restaurantes.procedencia_desde_notas(c.import_notas)
  where c.procedencia is null and c.import_notas is not null and restaurantes.procedencia_desde_notas(c.import_notas) is not null
  returning 1
)
select count(*) as segunda_pasada_deberia_ser_0 from r;
rollback;

-- ===================================================================================================================================
-- C. CHECK de formato
-- ===================================================================================================================================
\echo '=== C1. formatos invalidos => 23514; uno valido entra ==='
begin;
select public.t_esperar_error($$update restaurantes.customers set procedencia = array[]::text[] where id = '00000000-0000-0000-0000-0000000f18c3'$$, '23514');
select public.t_esperar_error($$update restaurantes.customers set procedencia = array['Gym'] where id = '00000000-0000-0000-0000-0000000f18c3'$$, '23514');
select public.t_esperar_error($$update restaurantes.customers set procedencia = array['whatsapp salamanca'] where id = '00000000-0000-0000-0000-0000000f18c3'$$, '23514');
select public.t_esperar_error($$update restaurantes.customers set procedencia = array['gym', null] where id = '00000000-0000-0000-0000-0000000f18c3'$$, '23514');
select public.t_esperar_error($$update restaurantes.customers set procedencia = array['a1','a2','a3','a4','a5','a6','a7','a8','a9','b1','b2','b3','b4'] where id = '00000000-0000-0000-0000-0000000f18c3'$$, '23514');
update restaurantes.customers set procedencia = array['rappi', 'uber'] where id = '00000000-0000-0000-0000-0000000f18c3';
select count(*) as valido_deberia_ser_1 from restaurantes.customers where id = '00000000-0000-0000-0000-0000000f18c3' and procedencia = array['rappi', 'uber'];
rollback;

-- ===================================================================================================================================
-- D. Cartera v2
-- ===================================================================================================================================
\echo '=== D1. owner A filtra por procedencia gym: solo c1 (c4 es manual) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select count(*) as gym_deberia_ser_1 from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_procedencia => 'gym')
where customer_id = '00000000-0000-0000-0000-0000000f18c1';
rollback;

\echo '=== D2. segmento sin_gym: c2, c3 y c4 (sin procedencia o sin gym), nunca el cliente de la org B ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_exigir(not exists (select 1 from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_segmento => 'sin_gym')
                                   where customer_id = '00000000-0000-0000-0000-0000000f18c1'), 'c1 es del gimnasio');
select count(*) as sin_gym_deberia_ser_3 from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_segmento => 'sin_gym');
rollback;

\echo '=== D3. ranking por gasto: c2 (900, el cancelado no suma) antes que c1 (600); marcas de la misma organizacion ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_exigir((select customer_id from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_orden => 'gastado', p_limit => 1))
                       = '00000000-0000-0000-0000-0000000f18c2', 'primero por gasto: c2');
select public.t_exigir((select total_gastado from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_orden => 'gastado')
                        where customer_id = '00000000-0000-0000-0000-0000000f18c2') = 900, 'c2 gasto 900');
select public.t_exigir((select marcas->0->>'nombre' from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801')
                        where customer_id = '00000000-0000-0000-0000-0000000f18c1') = 'Salamanca Express', 'marca de c1');
select (select pedidos_vigentes from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_orden => 'pedidos', p_limit => 1)) as top_pedidos_deberia_ser_3;
rollback;

\echo '=== D4. filtro por sucursal (marca donde pidio): Sandritos => solo c2 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select count(*) as sandritos_deberia_ser_1 from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_property_id => '00000000-0000-0000-0000-0000000f18a2');
rollback;

\echo '=== D5. staff de A ve la cartera de su organizacion ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1812');
select count(*) as staff_deberia_ser_4 from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801');
rollback;

\echo '=== D6. cross-tenant: el owner B con la organizacion de A obtiene cero filas; con la suya, solo su cliente ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1817');
select public.t_exigir((select count(*) from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1802')) = 1, 'B ve solo el suyo');
select count(*) as ajeno_deberia_ser_0 from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801');
rollback;

\echo '=== D7. parametros invalidos 22023 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($$select * from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_procedencia => 'Gym Socios')$$, '22023');
select public.t_esperar_error($$select * from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_segmento => 'todos')$$, '22023');
select public.t_esperar_error($$select * from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_orden => 'nombre')$$, '22023');
select public.t_esperar_error($$select * from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_limit => 500)$$, '22023');
select public.t_esperar_error($$select * from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801', p_offset => -1)$$, '22023');
reset role;
select 1 as invalidos_deberia_ser_1;
rollback;

\echo '=== D8. anon no ejecuta clientes_cartera_v2 (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($$select * from restaurantes.clientes_cartera_v2('00000000-0000-0000-0000-0000000f1801')$$, '42501');
reset role;
select 1 as anon_cartera_deberia_ser_1;
rollback;

-- ===================================================================================================================================
-- E. orders.source
-- ===================================================================================================================================
\echo '=== E1. rappi y uber entran; didi sigue rechazado (23514) ==='
begin;
select public.t_esperar_error($$insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number)
  values ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'X', '+52 999 100 0007', 10, 'pending', '[]', 'didi', 'domicilio', 918097)$$, '23514');
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number) values
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'R', '+52 999 100 0005', 10, 'pending', '[]', 'rappi', 'domicilio', 918098),
  ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'U', '+52 999 100 0006', 10, 'pending', '[]', 'uber', 'domicilio', 918099);
select count(*) as plataformas_deberia_ser_2 from restaurantes.orders where order_number in (918098, 918099);
rollback;
