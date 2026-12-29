-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/116_indicadores_solicitudes_disponibilidad.sql:
--
--   A. Metas de operacion en resumen_settings: owner escribe; staff, otra organizacion y anon no; rango 0-100.
--   B. ops_indicadores: conteos reales; alcance por sucursal del admin acotado; staff, otra organizacion y anon 42501; periodo invalido 22023.
--   C. ops_solicitudes: bitacora de importaciones/cierres/exportaciones con quien y estado; nunca de otra organizacion; solo owner/admin general.
--   D. ops_catalogo_matriz: productos x sucursales de UNA organizacion; staff general lee; acotado, otra organizacion y anon 42501.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;` con UN solo alias deberia_ser_N (una columna) en su ULTIMA consulta;
-- las comprobaciones previas van con t_exigir / t_esperar_error (cualquier ERROR tumba el escenario; t_esperar_error exige el SQLSTATE exacto).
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

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000ea101', 'restaurantes', 'Ops Org A', 'ops-a'),
  ('00000000-0000-0000-0000-0000000ea102', 'restaurantes', 'Ops Org B (ajena)', 'ops-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000ea1a1', '00000000-0000-0000-0000-0000000ea101', 'Sucursal A1'),
  ('00000000-0000-0000-0000-0000000ea1a2', '00000000-0000-0000-0000-0000000ea101', 'Sucursal A2'),
  ('00000000-0000-0000-0000-0000000ea1b1', '00000000-0000-0000-0000-0000000ea102', 'Sucursal B1')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000ea111', 'owner-a@ops.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000ea112', 'admin-a1@ops.example.com', 'Admin A1 acotado', 'seed'),
  ('00000000-0000-0000-0000-0000000ea113', 'staff-a@ops.example.com', 'Staff A general', 'seed'),
  ('00000000-0000-0000-0000-0000000ea114', 'staff-a1@ops.example.com', 'Staff A1 acotado', 'seed'),
  ('00000000-0000-0000-0000-0000000ea115', 'owner-b@ops.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000ea111', '00000000-0000-0000-0000-0000000ea101', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000ea112', '00000000-0000-0000-0000-0000000ea101', array['00000000-0000-0000-0000-0000000ea1a1']::uuid[], 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000ea113', '00000000-0000-0000-0000-0000000ea101', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000ea114', '00000000-0000-0000-0000-0000000ea101', array['00000000-0000-0000-0000-0000000ea1a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000ea115', '00000000-0000-0000-0000-0000000ea102', null, 'owner', 'owner')
on conflict do nothing;

-- Pedidos de hoy. A1: c1 cancelado sin producto, c2 cancelado, c3 entregado tarde con queja, c4 entregado a tiempo, c5 entregado sin promesa,
-- c6 pendiente. A2: c7 cancelado. B1: c8 cancelado sin producto (otra organizacion).
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, order_number,
                                 created_at, listo_at, delivered_at, estimated_delivery_at) values
  ('00000000-0000-0000-0000-0000000ea1c1', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'Uno', '+52 999 100 0001', 100, 'cancelado', '[]', 'whatsapp', 'domicilio', 981601, now() - interval '2 hours', null, null, null),
  ('00000000-0000-0000-0000-0000000ea1c2', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'Dos', '+52 999 100 0002', 100, 'cancelado', '[]', 'whatsapp', 'domicilio', 981602, now() - interval '2 hours', null, null, null),
  ('00000000-0000-0000-0000-0000000ea1c3', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'Tres', '+52 999 100 0003', 100, 'entregado', '[]', 'whatsapp', 'domicilio', 981603, now() - interval '90 minutes', now() - interval '70 minutes', now() - interval '20 minutes', now() - interval '40 minutes'),
  ('00000000-0000-0000-0000-0000000ea1c4', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'Cuatro', '+52 999 100 0004', 100, 'entregado', '[]', 'whatsapp', 'domicilio', 981604, now() - interval '90 minutes', now() - interval '60 minutes', now() - interval '50 minutes', now() - interval '30 minutes'),
  ('00000000-0000-0000-0000-0000000ea1c5', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'Cinco', '+52 999 100 0005', 100, 'entregado', '[]', 'whatsapp', 'domicilio', 981605, now() - interval '90 minutes', null, now() - interval '10 minutes', null),
  ('00000000-0000-0000-0000-0000000ea1c6', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'Seis', '+52 999 100 0006', 100, 'pending', '[]', 'whatsapp', 'domicilio', 981606, now() - interval '5 minutes', null, null, null),
  ('00000000-0000-0000-0000-0000000ea1c7', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a2', 'Siete', '+52 999 100 0007', 100, 'cancelado', '[]', 'whatsapp', 'domicilio', 981607, now() - interval '1 hour', null, null, null),
  ('00000000-0000-0000-0000-0000000ea1c8', '00000000-0000-0000-0000-0000000ea102', '00000000-0000-0000-0000-0000000ea1b1', 'Ocho', '+52 999 100 0008', 100, 'cancelado', '[]', 'whatsapp', 'domicilio', 981608, now() - interval '1 hour', null, null, null);

insert into restaurantes.order_status_events (order_id, organization_id, property_id, from_status, to_status, actor, motivo) values
  ('00000000-0000-0000-0000-0000000ea1c1', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'pending', 'cancelado', 'agente', 'sin_producto'),
  ('00000000-0000-0000-0000-0000000ea1c2', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'pending', 'cancelado', 'agente', 'cliente_desistio'),
  ('00000000-0000-0000-0000-0000000ea1c8', '00000000-0000-0000-0000-0000000ea102', '00000000-0000-0000-0000-0000000ea1b1', 'pending', 'cancelado', 'agente', 'sin_producto');

insert into restaurantes.solicitud_aprobacion (organization_id, property_id, tipo, order_id, detalle) values
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'compensacion', '00000000-0000-0000-0000-0000000ea1c3', '{}');

insert into restaurantes.products (id, organization_id, name, price) values
  ('00000000-0000-0000-0000-0000000ea1e1', '00000000-0000-0000-0000-0000000ea101', 'Tacos al pastor', 25),
  ('00000000-0000-0000-0000-0000000ea1e2', '00000000-0000-0000-0000-0000000ea101', 'Agua de horchata', 20),
  ('00000000-0000-0000-0000-0000000ea1e3', '00000000-0000-0000-0000-0000000ea102', 'Tacos ajenos', 25);

insert into restaurantes.branch_products (property_id, product_id, price, is_available, agotado_hasta) values
  ('00000000-0000-0000-0000-0000000ea1a1', '00000000-0000-0000-0000-0000000ea1e1', 25, true, null),
  ('00000000-0000-0000-0000-0000000ea1a1', '00000000-0000-0000-0000-0000000ea1e2', 20, false, current_date + 2),
  ('00000000-0000-0000-0000-0000000ea1a2', '00000000-0000-0000-0000-0000000ea1e1', 27, true, null),
  ('00000000-0000-0000-0000-0000000ea1b1', '00000000-0000-0000-0000-0000000ea1e3', 25, true, null);

insert into restaurantes.sr_import_lote (id, organization_id, property_id, huella, tipo, nombre_archivo, renglones, aceptados, rechazados, estado) values
  ('00000000-0000-0000-0000-0000000ea1f1', '00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', repeat('a', 64), 'cuentas', 'cuentas.csv', 10, 10, 0, 'reemplazado');

insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues) values
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea111', 'clientes.importados', 'configuracion', null, 'clientes.importacion', null, 'archivo=abc creados=3 actualizados=0 sin_cambios=0 rechazados=2'),
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea111', 'cfo.sr_importado', 'configuracion', '00000000-0000-0000-0000-0000000ea1f1', 'cuentas', null, 'renglones=10;aceptados=10;rechazados=0;dias=1'),
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea111', 'menu.importado', 'producto', '00000000-0000-0000-0000-0000000ea1a1', 'productos', null, '2 productos nuevos'),
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea111', 'historial.exportado', 'exportacion', null, 'formato=xlsx', null, '12 filas'),
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea111', 'producto.precio_actualizado', 'producto', null, 'precio', '20', '25'),
  ('00000000-0000-0000-0000-0000000ea102', '00000000-0000-0000-0000-0000000ea115', 'clientes.importados', 'configuracion', null, 'clientes.importacion', null, 'archivo=zzz creados=9 actualizados=0 sin_cambios=0 rechazados=0');

insert into restaurantes.cierre_reporte (organization_id, property_id, tipo, fecha_inicio, fecha_fin, zona_horaria, datos, generado_por) values
  ('00000000-0000-0000-0000-0000000ea101', '00000000-0000-0000-0000-0000000ea1a1', 'dia', current_date - 1, current_date - 1, 'America/Mexico_City', '{}', 'sistema'),
  ('00000000-0000-0000-0000-0000000ea102', '00000000-0000-0000-0000-0000000ea1b1', 'dia', current_date - 1, current_date - 1, 'America/Mexico_City', '{}', 'sistema');

-- ===================================================================================================================================
-- A. Metas de operacion
-- ===================================================================================================================================
\echo '=== A1. el dueno guarda las metas (y una en null) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea111');
insert into restaurantes.resumen_settings (organization_id, meta_cancelacion_pct, meta_queja_pct, meta_demora_pct, updated_by)
  values ('00000000-0000-0000-0000-0000000ea101', 5.5, 2, null, '00000000-0000-0000-0000-0000000ea111');
update restaurantes.resumen_settings set meta_demora_pct = 10, updated_by = '00000000-0000-0000-0000-0000000ea111', updated_at = now()
  where organization_id = '00000000-0000-0000-0000-0000000ea101';
select count(*) as metas_deberia_ser_1 from restaurantes.resumen_settings
  where organization_id = '00000000-0000-0000-0000-0000000ea101' and meta_cancelacion_pct = 5.5 and meta_queja_pct = 2 and meta_demora_pct = 10;
rollback;

\echo '=== A2. el staff no escribe metas (RLS de 096: 42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea113');
select public.t_esperar_error($q$insert into restaurantes.resumen_settings (organization_id, meta_cancelacion_pct, updated_by)
  values ('00000000-0000-0000-0000-0000000ea101', 5, '00000000-0000-0000-0000-0000000ea113')$q$, '42501');
select count(*) as staff_deberia_ser_0 from restaurantes.resumen_settings where organization_id = '00000000-0000-0000-0000-0000000ea101';
rollback;

\echo '=== A3. el dueno de otra organizacion no toca las metas de A; fuera de 0-100 es 23514 ==='
begin;
insert into restaurantes.resumen_settings (organization_id, meta_cancelacion_pct, updated_by) values ('00000000-0000-0000-0000-0000000ea101', 5, '00000000-0000-0000-0000-0000000ea111');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea115');
update restaurantes.resumen_settings set meta_cancelacion_pct = 99, updated_by = '00000000-0000-0000-0000-0000000ea115' where organization_id = '00000000-0000-0000-0000-0000000ea101';
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_esperar_error($q$update restaurantes.resumen_settings set meta_queja_pct = 150, updated_by = '00000000-0000-0000-0000-0000000ea111' where organization_id = '00000000-0000-0000-0000-0000000ea101'$q$, '23514');
select count(*) as ajeno_deberia_ser_0 from restaurantes.resumen_settings where organization_id = '00000000-0000-0000-0000-0000000ea101' and meta_cancelacion_pct = 99;
rollback;

\echo '=== A4. anon no lee ni escribe metas (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($q$select * from restaurantes.resumen_settings$q$, '42501');
select public.t_esperar_error($q$insert into restaurantes.resumen_settings (organization_id, meta_cancelacion_pct) values ('00000000-0000-0000-0000-0000000ea101', 5)$q$, '42501');
select 1 as anon_rechazado_deberia_ser_1;
rollback;

-- ===================================================================================================================================
-- B. Indicadores
-- ===================================================================================================================================
\echo '=== B1. el dueno ve los conteos reales de su organizacion (sin los de B) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_exigir(
  (r->>'pedidos')::int = 7 and (r->>'cancelados')::int = 3 and (r->>'cancelados_sin_producto')::int = 1 and (r->>'entregados')::int = 3
  and (r->>'entregados_con_queja')::int = 1 and (r->>'entregados_con_promesa')::int = 2 and (r->>'entregados_tarde')::int = 1
  and (r->>'preparacion_muestras')::int = 2 and (r->>'productos_disponibles')::int = 2 and (r->>'productos_agotados')::int = 1
  and (r->>'productos_agotados_hoy')::int = 1, 'conteos del dueno: ' || r::text)
from (select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date + 1) as r) x;
select (restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date + 1)->>'pedidos')::int as pedidos_deberia_ser_7;
rollback;

\echo '=== B2. el admin acotado ve solo su sucursal; pedir otra sucursal es 42501 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea112');
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', array['00000000-0000-0000-0000-0000000ea1a2']::uuid[], current_date - 1, current_date + 1)$q$, '42501');
select (restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date + 1)->>'cancelados')::int as cancelados_a1_deberia_ser_2;
rollback;

\echo '=== B3. staff, otra organizacion y periodo invalido ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea113');
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ea115');
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea102', array['00000000-0000-0000-0000-0000000ea1a1']::uuid[], current_date - 1, current_date)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date, current_date - 1)$q$, '22023');
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 400, current_date)$q$, '22023');
select public.t_como('00000000-0000-0000-0000-0000000ea115');
select (restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea102', null, current_date - 1, current_date + 1)->>'pedidos')::int as pedidos_b_deberia_ser_1;
rollback;

\echo '=== B4. anon no ejecuta ops_indicadores (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date + 1)$q$, '42501');
select 1 as anon_rechazado_deberia_ser_1;
rollback;

\echo '=== B5. nadie ejecuta el helper interno ops_alcance (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_esperar_error($q$select * from restaurantes.ops_alcance('00000000-0000-0000-0000-0000000ea101', array['owner'])$q$, '42501');
select 1 as helper_cerrado_deberia_ser_1;
rollback;

\echo '=== B6. una entrega que ya se cerro sola («completado») sigue contando en queja y demora (227) ==='
begin;
update restaurantes.orders set status = 'completado' where organization_id = '00000000-0000-0000-0000-0000000ea101' and status = 'entregado';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_exigir(
  (r->>'entregados')::int = 3 and (r->>'entregados_con_queja')::int = 1 and (r->>'entregados_con_promesa')::int = 2 and (r->>'entregados_tarde')::int = 1
  and (r->>'cancelados')::int = 3, 'conteos con completados: ' || r::text)
from (select restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000ea101', null, current_date - 1, current_date + 1) as r) x;
select 1 as completados_cuentan_deberia_ser_1;
rollback;

-- ===================================================================================================================================
-- C. Solicitudes
-- ===================================================================================================================================
\echo '=== C1. el dueno ve importaciones, cierres y exportaciones de A con quien y estado (no las de B ni otras acciones) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_exigir((select count(*) from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null)) = 5, 'cinco solicitudes');
select public.t_exigir((select count(*) from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null) where actor_nombre = 'Owner A') = 4, 'quien');
select public.t_exigir((select count(*) from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null) where origen = 'sistema' and tipo = 'cierre' and sucursal = 'Sucursal A1') = 1, 'cierre automatico');
select public.t_exigir((select estado from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', 'importacion_softrestaurant', null, null, null)) = 'reemplazada', 'estado del lote');
select public.t_exigir((select estado from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', 'importacion_clientes', null, null, null)) = 'con_rechazos', 'rechazos');
select count(*) as exportaciones_deberia_ser_1 from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', 'exportacion', current_date - 1, current_date + 1, 50);
rollback;

\echo '=== C2. admin acotado, staff y otra organizacion 42501; tipo invalido 22023 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea112');
select public.t_esperar_error($q$select * from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ea113');
select public.t_esperar_error($q$select * from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ea115');
select public.t_esperar_error($q$select * from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null)$q$, '42501');
select public.t_esperar_error($q$select * from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea102', 'pedidos', null, null, null)$q$, '22023');
select count(*) as solo_propias_deberia_ser_2 from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea102', null, null, null, null);
rollback;

\echo '=== C3. anon no ejecuta ops_solicitudes (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($q$select * from restaurantes.ops_solicitudes('00000000-0000-0000-0000-0000000ea101', null, null, null, null)$q$, '42501');
select 1 as anon_rechazado_deberia_ser_1;
rollback;

-- ===================================================================================================================================
-- D. Matriz de disponibilidad
-- ===================================================================================================================================
\echo '=== D1. el dueno y el staff general ven productos x sucursales de A ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea111');
select public.t_exigir(jsonb_array_length(m->'sucursales') = 2 and jsonb_array_length(m->'productos') = 2 and jsonb_array_length(m->'celdas') = 3, 'matriz del dueno: ' || m::text)
from (select restaurantes.ops_catalogo_matriz('00000000-0000-0000-0000-0000000ea101') as m) x;
select public.t_como('00000000-0000-0000-0000-0000000ea113');
select jsonb_array_length(restaurantes.ops_catalogo_matriz('00000000-0000-0000-0000-0000000ea101')->'celdas') as celdas_deberia_ser_3;
rollback;

\echo '=== D2. staff acotado y otra organizacion 42501; el dueno de B solo ve lo suyo ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ea114');
select public.t_esperar_error($q$select restaurantes.ops_catalogo_matriz('00000000-0000-0000-0000-0000000ea101')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ea115');
select public.t_esperar_error($q$select restaurantes.ops_catalogo_matriz('00000000-0000-0000-0000-0000000ea101')$q$, '42501');
select jsonb_array_length(restaurantes.ops_catalogo_matriz('00000000-0000-0000-0000-0000000ea102')->'productos') as productos_b_deberia_ser_1;
rollback;

\echo '=== D3. anon no ejecuta ops_catalogo_matriz (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.ops_catalogo_matriz('00000000-0000-0000-0000-0000000ea101')$q$, '42501');
select 1 as anon_rechazado_deberia_ser_1;
rollback;
