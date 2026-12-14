-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de packages/domain-restaurantes/migrations/119_reparto_fase1.sql:
--
--   A. Configuracion de reparto: solo owner/admin de toda la organizacion guarda; staff, otro tenant y anon no; valores fuera de rango 22023.
--   B. Repartidores externos: solo owner/admin dan de alta; el equipo los lee; otro tenant ve 0 filas; telefono repetido 23505.
--   C. Asignacion: UN repartidor por pedido; dentro de la ventana de desempate se cambia, pasada la ventana 23505; staff de otra sucursal, chofer,
--      otro tenant y anon 42501; pedido para recoger o repartidor de otra organizacion 22023; liberar deja bitacora.
--   D. Datos del mensaje: sin permiso de la organizacion no salen nombre ni direccion; con permiso si; otra sucursal y otro tenant 42501.
--   E. Avisos de reparto (solo sistema): listo sin repartidor y sin salir; con sesion de usuario 42501.
--   F. Vigilancia del agente: sin canal no hay candidatos ni alarma; con canal y mensajes sin procesar si; estado solo para el equipo.
--   G. Umbrales de escalacion: solo sistema.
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

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000f1901', 'restaurantes', 'Reparto Org A', 'reparto-a'),
  ('00000000-0000-0000-0000-0000000f1902', 'restaurantes', 'Reparto Org B (ajena)', 'reparto-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f1901', 'Sucursal A1'),
  ('00000000-0000-0000-0000-0000000f19a2', '00000000-0000-0000-0000-0000000f1901', 'Sucursal A2'),
  ('00000000-0000-0000-0000-0000000f19b1', '00000000-0000-0000-0000-0000000f1902', 'Sucursal B1')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f1911', 'owner-a@reparto.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f1912', 'staff-a1@reparto.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f1913', 'staff-a2@reparto.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000f1914', 'chofer-a1@reparto.example.com', 'Chofer A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f1917', 'owner-b@reparto.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f1911', '00000000-0000-0000-0000-0000000f1901', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f1912', '00000000-0000-0000-0000-0000000f1901', array['00000000-0000-0000-0000-0000000f19a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1913', '00000000-0000-0000-0000-0000000f1901', array['00000000-0000-0000-0000-0000000f19a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1914', '00000000-0000-0000-0000-0000000f1901', array['00000000-0000-0000-0000-0000000f19a1']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-0000000f1917', '00000000-0000-0000-0000-0000000f1902', null, 'owner', 'owner')
on conflict do nothing;

-- d1: domicilio listo hace 30 min en A1; r1: para recoger en A1; b1: domicilio de la organizacion B (mismo telefono ficticio).
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, customer_address, total, status, items, source, canal, payment_method, paga_con, indicaciones_entrega, listo_at) values
  ('00000000-0000-0000-0000-0000000f19c1', '00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', 'Cliente Ficticio', '+52 5500000001', 'Calle 10 x 5, Col. Centro Ficticio, Merida', 250, 'preparando', '[]', 'whatsapp', 'domicilio', 'efectivo', 500, 'Porton verde', now() - interval '30 minutes'),
  ('00000000-0000-0000-0000-0000000f19c2', '00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', 'Cliente Ficticio', '+52 5500000002', null, 100, 'pending', '[]', 'whatsapp', 'recoger', 'efectivo', null, null, null),
  ('00000000-0000-0000-0000-0000000f19c5', '00000000-0000-0000-0000-0000000f1902', '00000000-0000-0000-0000-0000000f19b1', 'Cliente Ajeno', '+52 5500000001', 'Col. Ajena', 100, 'preparando', '[]', 'whatsapp', 'domicilio', 'efectivo', null, null, now() - interval '30 minutes');

\echo '=== A1. owner guarda la configuracion; staff, otro tenant 42501; fuera de rango 22023 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1911', true);
select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', false, 60, 8, 20, true, 10, 90, 15, 3);
select count(*) as config_deberia_ser_1 from restaurantes.reparto_config where organization_id = '00000000-0000-0000-0000-0000000f1901';
select public.t_esperar_error($q$select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', false, 9999, 8, 20, true, 10, 90, null, null)$q$, '22023');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select public.t_esperar_error($q$select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', true, 60, 8, 20, true, 10, 90, null, null)$q$, '42501');
select count(*) as staff_lee_config_deberia_ser_1 from restaurantes.reparto_config;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1917', true);
select public.t_esperar_error($q$select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', true, 60, 8, 20, true, 10, 90, null, null)$q$, '42501');
select count(*) as otro_tenant_lee_config_deberia_ser_0 from restaurantes.reparto_config;
select public.t_esperar_error($q$insert into restaurantes.reparto_config (organization_id) values ('00000000-0000-0000-0000-0000000f1902')$q$, '42501');
rollback;

\echo '=== A2. anon no ejecuta ni lee nada ==='
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', false, 60, 8, 20, true, 10, 90, null, null)$q$, '42501');
select public.t_esperar_error($q$select * from restaurantes.reparto_config$q$, '42501');
select public.t_esperar_error($q$select * from restaurantes.asignacion_reparto$q$, '42501');
select public.t_esperar_error($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'X', '9990000000')$q$, '42501');
rollback;

\echo '=== B. repartidores externos: alta por owner, lectura del equipo, otro tenant 0, telefono repetido 23505 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1911', true);
select (restaurantes.reparto_guardar_repartidor_externo('00000000-0000-0000-0000-0000000f1901', null, 'Pedro Ficticio', '999 000 0001', 'Pegaso', true) is not null)::int as alta_deberia_ser_1;
select public.t_esperar_error($q$select restaurantes.reparto_guardar_repartidor_externo('00000000-0000-0000-0000-0000000f1901', null, 'Otro', '9990000001', null, true)$q$, '23505');
select public.t_esperar_error($q$select restaurantes.reparto_guardar_repartidor_externo('00000000-0000-0000-0000-0000000f1901', null, '', '12', null, true)$q$, '22023');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1913', true);
select count(*) as staff_otra_sucursal_lee_lista_deberia_ser_1 from restaurantes.repartidor_externo;
select public.t_esperar_error($q$select restaurantes.reparto_guardar_repartidor_externo('00000000-0000-0000-0000-0000000f1901', null, 'X', '9990000002', null, true)$q$, '42501');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1917', true);
select count(*) as otro_tenant_lee_lista_deberia_ser_0 from restaurantes.repartidor_externo;
rollback;

\echo '=== C1. un repartidor por pedido: asignar, cambiar dentro de la ventana, 23505 pasada la ventana, liberar ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select (resultado = 'asignado')::int as asignado_deberia_ser_1 from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'Juan Ficticio', '9990000010');
select (resultado = 'sin_cambio')::int as idempotente_deberia_ser_1 from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'Juan Ficticio', '9990000010');
select (resultado = 'reasignado')::int as reasignado_deberia_ser_1 from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'Luis Ficticio', '9990000011');
select count(*) as una_sola_asignacion_deberia_ser_1 from restaurantes.asignacion_reparto where order_id = '00000000-0000-0000-0000-0000000f19c1';
reset role;
update restaurantes.asignacion_reparto set desempate_hasta = now() - interval '1 second' where order_id = '00000000-0000-0000-0000-0000000f19c1';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'Tercero', '9990000012')$q$, '23505');
select public.t_esperar_error($q$update restaurantes.asignacion_reparto set nombre = 'X'$q$, '42501');
select restaurantes.reparto_liberar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1')::int as liberado_deberia_ser_1;
reset role;
select count(*) as bitacora_deberia_ser_3 from restaurantes.audit_log where entity_id = '00000000-0000-0000-0000-0000000f19c1' and action like 'reparto.%';
rollback;

\echo '=== C2. negativos de asignacion: otra sucursal, chofer, otro tenant 42501; recoger y repartidor ajeno 22023 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1913', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'X', '9990000010')$q$, '42501');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1914', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'X', '9990000010')$q$, '42501');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1917', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'X', '9990000010')$q$, '42501');
select (restaurantes.reparto_guardar_repartidor_externo('00000000-0000-0000-0000-0000000f1902', null, 'Ajeno', '9990000099', null, true) is not null)::int as alta_b_deberia_ser_1;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c2', null, 'X', '9990000010')$q$, '22023');
select public.t_esperar_error(format($q$select * from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', %L, null, null)$q$,
  (select id from restaurantes.repartidor_externo where telefono = '9990000099' limit 1)), '22023');
select count(*) as staff_a1_no_ve_ajeno_deberia_ser_0 from restaurantes.repartidor_externo where telefono = '9990000099';
rollback;

\echo '=== C3. la asignacion de A1 no la ve staff de A2 ni otro tenant ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select count(*) as asignado_deberia_ser_1 from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'Juan Ficticio', '9990000010');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1913', true);
select count(*) as otra_sucursal_deberia_ser_0 from restaurantes.asignacion_reparto;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1917', true);
select count(*) as otro_tenant_deberia_ser_0 from restaurantes.asignacion_reparto;
rollback;

\echo '=== D. datos del mensaje: sin permiso nombre/direccion nulos; con permiso si; otra sucursal y otro tenant 42501 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select (cliente_nombre is null and cliente_direccion is null and colonia = 'Centro Ficticio' and referencia = 'Porton verde' and marca = 'Reparto Org A')::int as solo_colonia_deberia_ser_1
  from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1911', true);
select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', true, 60, 8, 20, true, 10, 90, null, null);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select (cliente_nombre = 'Cliente Ficticio' and cliente_direccion is not null)::int as datos_completos_deberia_ser_1
  from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1913', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1')$q$, '42501');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1917', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1')$q$, '42501');
select count(*) as pedido_ajeno_por_su_org_deberia_ser_0 from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000000f1902', '00000000-0000-0000-0000-0000000f19b1', '00000000-0000-0000-0000-0000000f19c1');
rollback;

\echo '=== E. avisos de reparto: solo sistema; listo sin repartidor y sin salir; con asignacion ya no es sin_repartidor ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as sin_repartidor_a_deberia_ser_1 from restaurantes.reparto_avisos_candidatos(now()) where tipo = 'restaurantes.reparto.sin_repartidor' and organization_id = '00000000-0000-0000-0000-0000000f1901';
select count(*) as no_salio_a_deberia_ser_1 from restaurantes.reparto_avisos_candidatos(now()) where tipo = 'restaurantes.reparto.no_salio' and organization_id = '00000000-0000-0000-0000-0000000f1901';
select count(*) as recoger_nunca_deberia_ser_0 from restaurantes.reparto_avisos_candidatos(now()) where order_id = '00000000-0000-0000-0000-0000000f19c2';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1912', true);
select public.t_esperar_error($q$select * from restaurantes.reparto_avisos_candidatos(now())$q$, '42501');
select count(*) as asignado_deberia_ser_1 from restaurantes.reparto_asignar('00000000-0000-0000-0000-0000000f1901', '00000000-0000-0000-0000-0000000f19a1', '00000000-0000-0000-0000-0000000f19c1', null, 'Juan Ficticio', '9990000010');
select set_config('request.jwt.claim.sub', '', true);
select count(*) as ya_con_repartidor_deberia_ser_0 from restaurantes.reparto_avisos_candidatos(now()) where tipo = 'restaurantes.reparto.sin_repartidor' and order_id = '00000000-0000-0000-0000-0000000f19c1';
rollback;

\echo '=== F. vigilancia: sin canal ni candidatos ni alarma; con canal y mensajes sin procesar si; estado solo para el equipo ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as sin_canal_deberia_ser_0 from restaurantes.agente_vigilancia_candidatos(now()) where organization_id = '00000000-0000-0000-0000-0000000f1901';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1913', true);
select (not canal_conectado)::int as sin_canal_estado_deberia_ser_1 from restaurantes.agente_vigilancia_estado('00000000-0000-0000-0000-0000000f1901');
reset role;
insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values ('00000000-0000-0000-0000-0000000f1901', 'pnid-reparto-ficticio');
insert into restaurantes.whatsapp_inbound_events (message_id, organization_id, phone_hash, status, claimed_at)
  values ('wamid.reparto.ficticio.1', '00000000-0000-0000-0000-0000000f1901', repeat('a', 64), 'failed', now() - interval '30 minutes');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as sin_respuesta_deberia_ser_1 from restaurantes.agente_vigilancia_candidatos(now()) where tipo = 'restaurantes.agente.sin_respuesta' and organization_id = '00000000-0000-0000-0000-0000000f1901';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1913', true);
select (canal_conectado and pendientes_atrasados = 1)::int as estado_con_canal_deberia_ser_1 from restaurantes.agente_vigilancia_estado('00000000-0000-0000-0000-0000000f1901');
select public.t_esperar_error($q$select * from restaurantes.agente_vigilancia_candidatos(now())$q$, '42501');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1914', true);
select public.t_esperar_error($q$select * from restaurantes.agente_vigilancia_estado('00000000-0000-0000-0000-0000000f1901')$q$, '42501');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1917', true);
select public.t_esperar_error($q$select * from restaurantes.agente_vigilancia_estado('00000000-0000-0000-0000-0000000f1901')$q$, '42501');
rollback;

\echo '=== G. umbrales de escalacion: solo sistema ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f1911', true);
select restaurantes.reparto_guardar_config('00000000-0000-0000-0000-0000000f1901', false, 60, 8, 20, true, 10, 90, 15, 3);
select public.t_esperar_error($q$select * from restaurantes.reparto_umbrales_escalacion('00000000-0000-0000-0000-0000000f1901')$q$, '42501');
select set_config('request.jwt.claim.sub', '', true);
select (escalar_tras_min = 15 and escalar_tras_intentos = 3)::int as umbrales_deberia_ser_1 from restaurantes.reparto_umbrales_escalacion('00000000-0000-0000-0000-0000000f1901');
select count(*) as otra_org_sin_fila_deberia_ser_0 from restaurantes.reparto_umbrales_escalacion('00000000-0000-0000-0000-0000000f1902');
rollback;
