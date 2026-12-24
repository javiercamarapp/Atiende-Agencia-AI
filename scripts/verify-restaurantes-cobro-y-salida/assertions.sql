-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/196_transferencia_no_llego_y_cobro_del_pedido.sql y de las marcas listo/salió (ver README.md).
--
-- Datos 100 % ficticios. Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;`; los alias con sufijo deberia_ser_N marcan
-- el valor esperado; t_esperar_error exige el SQLSTATE exacto.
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
  ('00000000-0000-0000-0000-0000000f9601', 'restaurantes', 'Cobro Org A', 'cobro-a'),
  ('00000000-0000-0000-0000-0000000f9602', 'restaurantes', 'Cobro Org B (ajena)', 'cobro-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000f96a1', '00000000-0000-0000-0000-0000000f9601', 'Marca A1'),
  ('00000000-0000-0000-0000-0000000f96a2', '00000000-0000-0000-0000-0000000f9601', 'Marca A2'),
  ('00000000-0000-0000-0000-0000000f96b1', '00000000-0000-0000-0000-0000000f9602', 'Marca B1')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f9611', 'owner-a@cobro.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f9612', 'staff-a1@cobro.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f9613', 'staff-a2@cobro.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000f9614', 'chofer-a1@cobro.example.com', 'Chofer A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f9616', 'admin-a@cobro.example.com', 'Admin A', 'seed'),
  ('00000000-0000-0000-0000-0000000f9617', 'owner-b@cobro.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f9611', '00000000-0000-0000-0000-0000000f9601', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f9612', '00000000-0000-0000-0000-0000000f9601', array['00000000-0000-0000-0000-0000000f96a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f9613', '00000000-0000-0000-0000-0000000f9601', array['00000000-0000-0000-0000-0000000f96a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f9614', '00000000-0000-0000-0000-0000000f9601', array['00000000-0000-0000-0000-0000000f96a1']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-0000000f9616', '00000000-0000-0000-0000-0000000f9601', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000f9617', '00000000-0000-0000-0000-0000000f9602', null, 'owner', 'owner')
on conflict do nothing;

-- t1: transferencia en A1; e1: efectivo en A1; t5: transferencia de la organizacion B (mismo telefono ficticio).
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, payment_method) values
  ('00000000-0000-0000-0000-0000000f96c1', '00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96a1', 'Cliente Ficticio', '+52 5500000001', 100, 'pending', '[]', 'whatsapp', 'domicilio', 'transferencia'),
  ('00000000-0000-0000-0000-0000000f96c2', '00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96a1', 'Cliente Ficticio', '+52 5500000002', 100, 'pending', '[]', 'whatsapp', 'domicilio', 'efectivo'),
  ('00000000-0000-0000-0000-0000000f96c5', '00000000-0000-0000-0000-0000000f9602', '00000000-0000-0000-0000-0000000f96b1', 'Cliente Ajeno', '+52 5500000001', 100, 'pending', '[]', 'whatsapp', 'domicilio', 'transferencia');

\echo '=== A1. el staff con alcance marca que no llegó; devuelve el estado anterior; repetirlo no cambia nada; después se puede verificar ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select (restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1') = 'pendiente')::int as anterior_deberia_ser_1;
select (restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1') = 'no_llego')::int as repetido_deberia_ser_1;
reset role;
select (pago_transferencia_estado = 'no_llego')::int as marcado_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c1';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select (restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1') = 'no_llego')::int as verificada_despues_deberia_ser_1;
select (restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1') = 'verificado')::int as correccion_deberia_ser_1;
rollback;

\echo '=== A2. no la marcan: sistema, staff de otra sucursal, repartidor, dueño de otro tenant (42501); pedido sin transferencia 22023 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f9613');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f9614');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f9617');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9602', '00000000-0000-0000-0000-0000000f96c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f9611');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c5')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2')$q$, '22023');
rollback;

\echo '=== A3. el UPDATE directo a no_llego sigue rechazado (42501) y el CHECK rechaza valores desconocidos (23514) ==='
begin;
select public.t_esperar_error($q$update restaurantes.orders set pago_transferencia_estado = 'perdida' where id = '00000000-0000-0000-0000-0000000f96c1'$q$, '23514');
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9611');
select public.t_esperar_error($q$update restaurantes.orders set pago_transferencia_estado = 'no_llego' where id = '00000000-0000-0000-0000-0000000f96c1'$q$, '42501');
rollback;

\echo '=== A4. el cliente vuelve a decir que ya transfirió: de no_llego regresa a por_verificar; el pedido de otra organización no se toca ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f9602', '00000000-0000-0000-0000-0000000f96c5');
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f9601', '5500000001', null)->>'order_id' = '00000000-0000-0000-0000-0000000f96c1')::int as avisado_deberia_ser_1;
select (restaurantes.sistema_pago_transferencia_reciente('00000000-0000-0000-0000-0000000f9601', '5500000001', null) = 'por_verificar')::int as por_verificar_deberia_ser_1;
reset role;
select (pago_transferencia_estado = 'pendiente')::int as ajeno_intacto_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c5';
rollback;

\echo '=== A5. una transferencia verificada no regresa a por_verificar por un aviso del cliente ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f9601', '5500000001', null) is null)::int as sin_cambio_deberia_ser_1;
rollback;

\echo '=== B1. el sistema guarda «paga con» e indicaciones; un segundo intento no los pisa; en transferencia solo las indicaciones ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', 500, 'Portón verde, tocar timbre'))::int as guardado_deberia_ser_1;
select (restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', 900, 'Otra cosa'))::int as repetido_deberia_ser_0;
select (restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1', 500, 'Casa azul'))::int as transferencia_deberia_ser_1;
reset role;
select (paga_con = 500 and indicaciones_entrega = 'Portón verde, tocar timbre')::int as columnas_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
select (paga_con is null and indicaciones_entrega = 'Casa azul')::int as sin_paga_con_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c1';
rollback;

\echo '=== B2. texto largo se recorta a 240; sin datos no guarda nada; monto fuera de rango 22023; pedido de otra organización no se toca ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', null, repeat('a', 400)))::int as recortado_deberia_ser_1;
select (restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1', null, '   '))::int as vacio_deberia_ser_0;
select (restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c5', null, 'X'))::int as ajeno_deberia_ser_0;
select public.t_esperar_error($q$select restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', -1, null)$q$, '22023');
select public.t_esperar_error($q$select restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', 100001, null)$q$, '22023');
reset role;
select (char_length(indicaciones_entrega) = 240)::int as largo_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
rollback;

\echo '=== B3. una persona no usa la función del sistema (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9611');
select public.t_esperar_error($q$select restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', 500, null)$q$, '42501');
rollback;

\echo '=== B4. anon no ejecuta ninguna función nueva (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', 500, null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f9601', '5500000001', null)$q$, '42501');
rollback;

\echo '=== B5. el mensaje al grupo de repartidores recibe el cambio y las indicaciones, y el estado real de la transferencia ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select restaurantes.sistema_pedido_cobro_registrar('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2', 500, 'Portón verde');
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select restaurantes.pago_transferencia_no_llego('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c1');
select (paga_con = 500 and referencia = 'Portón verde')::int as cobro_deberia_ser_1 from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96a1', '00000000-0000-0000-0000-0000000f96c2');
select (pago_transferencia_estado = 'no_llego')::int as estado_deberia_ser_1 from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96a1', '00000000-0000-0000-0000-0000000f96c1');
rollback;

\echo '=== C1. «Listo» a domicilio: el estado sigue preparando, guarda listo_at y a los 8 minutos avisa que no tiene repartidor; al salir deja de avisar ==='
begin;
update restaurantes.orders set status = 'preparando', created_at = now() - interval '20 minutes' where id = '00000000-0000-0000-0000-0000000f96c2';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select (restaurantes.marcar_listo('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2')->>'resultado' = 'listo')::int as listo_deberia_ser_1;
select (status = 'preparando' and listo_at is not null and salio_at is null)::int as sin_cambio_visible_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as aun_no_deberia_ser_0 from restaurantes.reparto_avisos_candidatos(now() + interval '2 minutes') where order_id = '00000000-0000-0000-0000-0000000f96c2';
select count(*)::int as sin_repartidor_deberia_ser_1 from restaurantes.reparto_avisos_candidatos(now() + interval '9 minutes') where order_id = '00000000-0000-0000-0000-0000000f96c2' and tipo = 'restaurantes.reparto.sin_repartidor';
select count(*)::int as no_ha_salido_deberia_ser_1 from restaurantes.reparto_avisos_candidatos(now() + interval '25 minutes') where order_id = '00000000-0000-0000-0000-0000000f96c2' and tipo = 'restaurantes.reparto.no_salio';
select public.t_como('00000000-0000-0000-0000-0000000f9612');
update restaurantes.orders set status = 'en_camino', delivered_at = case when 'en_camino' = 'entregado' then now() else delivered_at end, listo_at = case when 'en_camino' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'en_camino' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'en_camino' = 'en_camino' then now() when 'en_camino' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c2' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'preparando';
select (status = 'en_camino' and salio_at is not null)::int as salio_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
select set_config('request.jwt.claim.sub', '', true);
select count(*)::int as ya_no_avisa_deberia_ser_0 from restaurantes.reparto_avisos_candidatos(now() + interval '25 minutes') where order_id = '00000000-0000-0000-0000-0000000f96c2';
rollback;

\echo '=== C2. tiempo de preparación y de entrega reciben dato ==='
begin;
update restaurantes.orders set status = 'preparando', created_at = now() - interval '20 minutes' where id = '00000000-0000-0000-0000-0000000f96c2';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9612');
select restaurantes.marcar_listo('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2');
update restaurantes.orders set status = 'en_camino', delivered_at = case when 'en_camino' = 'entregado' then now() else delivered_at end, listo_at = case when 'en_camino' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'en_camino' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'en_camino' = 'en_camino' then now() when 'en_camino' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c2' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'preparando';
reset role;
update restaurantes.orders set salio_at = now() - interval '12 minutes' where id = '00000000-0000-0000-0000-0000000f96c2';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9612');
update restaurantes.orders set status = 'entregado', delivered_at = case when 'entregado' = 'entregado' then now() else delivered_at end, listo_at = case when 'entregado' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'entregado' = 'preparando' and 'en_camino' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'entregado' = 'en_camino' then now() when 'entregado' = 'preparando' and 'en_camino' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c2' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'en_camino';
select public.t_como('00000000-0000-0000-0000-0000000f9611');
select ((restaurantes.ops_indicadores('00000000-0000-0000-0000-0000000f9601', null, (now() - interval '2 days')::date, (now() + interval '1 day')::date)->>'preparacion_min_promedio')::numeric = 20.0)::int as preparacion_deberia_ser_1;
select ((restaurantes.mapas_resumen_en_vivo('00000000-0000-0000-0000-0000000f9601', null)->>'tiempo_promedio_entrega_min')::numeric = 12.0)::int as entrega_deberia_ser_1;
rollback;

\echo '=== C3. para recoger: listo_para_recoger fija listo_at; al volver a cocina las marcas se limpian; la segunda salida cuenta desde esa salida ==='
begin;
update restaurantes.orders set status = 'preparando', canal = 'recoger' where id = '00000000-0000-0000-0000-0000000f96c1';
update restaurantes.orders set status = 'en_camino', listo_at = now() - interval '1 hour', salio_at = now() - interval '50 minutes' where id = '00000000-0000-0000-0000-0000000f96c2';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9612');
update restaurantes.orders set status = 'listo_para_recoger', delivered_at = case when 'listo_para_recoger' = 'entregado' then now() else delivered_at end, listo_at = case when 'listo_para_recoger' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'listo_para_recoger' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'listo_para_recoger' = 'en_camino' then now() when 'listo_para_recoger' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c1' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'preparando';
select (listo_at is not null)::int as listo_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c1';
update restaurantes.orders set status = 'problema', delivered_at = case when 'problema' = 'entregado' then now() else delivered_at end, listo_at = case when 'problema' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'problema' = 'preparando' and 'en_camino' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'problema' = 'en_camino' then now() when 'problema' = 'preparando' and 'en_camino' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c2' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'en_camino';
select (listo_at is not null and salio_at is not null)::int as problema_conserva_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
update restaurantes.orders set status = 'preparando', delivered_at = case when 'preparando' = 'entregado' then now() else delivered_at end, listo_at = case when 'preparando' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'preparando' = 'preparando' and 'problema' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'preparando' = 'en_camino' then now() when 'preparando' = 'preparando' and 'problema' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c2' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'problema';
select (listo_at is null and salio_at is null)::int as limpias_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
rollback;

\echo '=== C4. el repartidor marca en camino su propio pedido y queda la hora de salida; «Listo» no lo marca un repartidor ni otra sucursal (42501) ==='
begin;
update restaurantes.orders set status = 'preparando', created_at = now() - interval '20 minutes' where id = '00000000-0000-0000-0000-0000000f96c2';
update restaurantes.orders set assigned_repartidor_id = '00000000-0000-0000-0000-0000000f9614' where id = '00000000-0000-0000-0000-0000000f96c2';
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f9614');
select public.t_esperar_error($q$select restaurantes.marcar_listo('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2')$q$, '42501');
update restaurantes.orders set status = 'en_camino', delivered_at = case when 'en_camino' = 'entregado' then now() else delivered_at end, listo_at = case when 'en_camino' = 'listo_para_recoger' then coalesce(listo_at, now()) when 'en_camino' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else listo_at end,
  salio_at = case when 'en_camino' = 'en_camino' then now() when 'en_camino' = 'preparando' and 'preparando' in ('problema', 'no_recogido') then null else salio_at end where id = '00000000-0000-0000-0000-0000000f96c2' and organization_id = '00000000-0000-0000-0000-0000000f9601' and status = 'preparando';
select (salio_at is not null)::int as salio_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f96c2';
select public.t_como('00000000-0000-0000-0000-0000000f9613');
select public.t_esperar_error($q$select restaurantes.marcar_listo('00000000-0000-0000-0000-0000000f9601', '00000000-0000-0000-0000-0000000f96c2')$q$, '42501');
rollback;

