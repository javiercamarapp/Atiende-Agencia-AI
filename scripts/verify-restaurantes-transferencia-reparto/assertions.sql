-- Fixtures + escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de
-- packages/domain-restaurantes/migrations/108_pago_transferencia_y_solicitud_reparto.sql:
--
--   A. Forma de pago y estado del pago: el CHECK admite 'transferencia'; el estado solo cambia por funciones (UPDATE directo de authenticated 42501);
--      el sistema marca pendiente y por_verificar (nunca verificado); solo una persona del equipo con alcance verifica.
--   B. Datos para transferencia: solo el dueno de toda la organizacion los guarda; el equipo y el sistema los leen; nadie toca la tabla directo.
--   C. Solicitud de reparto: solo el sistema encola (una por pedido); el equipo con alcance la lee; otro tenant y anon no.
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
  ('00000000-0000-0000-0000-0000000f1801', 'restaurantes', 'Transferencia Org A', 'transferencia-a'),
  ('00000000-0000-0000-0000-0000000f1802', 'restaurantes', 'Transferencia Org B (ajena)', 'transferencia-b')
on conflict do nothing;

insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000f18a1', '00000000-0000-0000-0000-0000000f1801', 'Marca A1'),
  ('00000000-0000-0000-0000-0000000f18a2', '00000000-0000-0000-0000-0000000f1801', 'Marca A2'),
  ('00000000-0000-0000-0000-0000000f18b1', '00000000-0000-0000-0000-0000000f1802', 'Marca B1')
on conflict do nothing;

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f1811', 'owner-a@transfer.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f1812', 'staff-a1@transfer.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f1813', 'staff-a2@transfer.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000f1814', 'chofer-a1@transfer.example.com', 'Chofer A1', 'seed'),
  ('00000000-0000-0000-0000-0000000f1816', 'admin-a@transfer.example.com', 'Admin A', 'seed'),
  ('00000000-0000-0000-0000-0000000f1817', 'owner-b@transfer.example.com', 'Owner B (ajeno)', 'seed')
on conflict do nothing;

insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f1811', '00000000-0000-0000-0000-0000000f1801', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f1812', '00000000-0000-0000-0000-0000000f1801', array['00000000-0000-0000-0000-0000000f18a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1813', '00000000-0000-0000-0000-0000000f1801', array['00000000-0000-0000-0000-0000000f18a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f1814', '00000000-0000-0000-0000-0000000f1801', array['00000000-0000-0000-0000-0000000f18a1']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-0000000f1816', '00000000-0000-0000-0000-0000000f1801', null, 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000f1817', '00000000-0000-0000-0000-0000000f1802', null, 'owner', 'owner')
on conflict do nothing;

-- t1: transferencia en A1; e1: efectivo en A1; t5: transferencia de la organizacion B (mismo telefono ficticio).
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal, payment_method) values
  ('00000000-0000-0000-0000-0000000f18c1', '00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'Cliente Ficticio', '+52 5500000001', 100, 'pending', '[]', 'whatsapp', 'domicilio', 'transferencia'),
  ('00000000-0000-0000-0000-0000000f18c2', '00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'Cliente Ficticio', '+52 5500000002', 100, 'pending', '[]', 'whatsapp', 'domicilio', 'efectivo'),
  ('00000000-0000-0000-0000-0000000f18c5', '00000000-0000-0000-0000-0000000f1802', '00000000-0000-0000-0000-0000000f18b1', 'Cliente Ajeno', '+52 5500000001', 100, 'pending', '[]', 'whatsapp', 'domicilio', 'transferencia');

\echo '=== A1. el CHECK sigue rechazando formas de pago desconocidas (23514) ==='
begin;
select public.t_esperar_error($q$insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, source, payment_method)
  values ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'X', '5500000009', 1, 'pending', '[]', 'whatsapp', 'cripto')$q$, '23514');
rollback;

\echo '=== A2. el sistema marca pendiente el pedido con transferencia; el de efectivo no aplica (null) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1') = 'pendiente')::int as pendiente_deberia_ser_1;
select (restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c2') is null)::int as efectivo_deberia_ser_1;
rollback;

\echo '=== A3. cross-tenant: marcar el pedido de B con la organizacion A no lo toca (null) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c5') is null)::int as ajeno_deberia_ser_1;
reset role;
select (pago_transferencia_estado is null)::int as intacto_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f18c5';
rollback;

\echo '=== A4. «ya transferi»: el pedido pendiente pasa a por_verificar con su hora; solo el de ESA organizacion ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1');
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1802', '00000000-0000-0000-0000-0000000f18c5');
select (restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f1801', '5500000001', null)->>'order_id' = '00000000-0000-0000-0000-0000000f18c1')::int as avisado_deberia_ser_1;
select (restaurantes.sistema_pago_transferencia_reciente('00000000-0000-0000-0000-0000000f1801', '5500000001', null) = 'por_verificar')::int as por_verificar_deberia_ser_1;
reset role;
select (pago_transferencia_estado = 'por_verificar' and pago_transferencia_aviso_at is not null)::int as columnas_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f18c1';
select (pago_transferencia_estado = 'pendiente')::int as ajeno_sigue_pendiente_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f18c5';
rollback;

\echo '=== A5. sin pedido con transferencia pendiente, el aviso no marca nada (null) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f1801', '5500000002', null) is null)::int as nada_deberia_ser_1;
rollback;

\echo '=== A6. una persona NO usa las funciones de sistema (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f1801', '5500000001', null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_reciente('00000000-0000-0000-0000-0000000f1801', '5500000001', null)$q$, '42501');
rollback;

\echo '=== A7. el UPDATE directo del estado (permitido por 007 para otras columnas) se rechaza: ni staff ni owner marcan verificado asi (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($q$update restaurantes.orders set pago_transferencia_estado = 'verificado' where id = '00000000-0000-0000-0000-0000000f18c1'$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1812');
select public.t_esperar_error($q$update restaurantes.orders set pago_transferencia_aviso_at = now() where id = '00000000-0000-0000-0000-0000000f18c1'$q$, '42501');
rollback;

\echo '=== A8. el staff con alcance a la sucursal verifica; devuelve el estado anterior; queda verificado ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1');
select public.t_como('00000000-0000-0000-0000-0000000f1812');
select (restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1') = 'pendiente')::int as anterior_deberia_ser_1;
reset role;
select (pago_transferencia_estado = 'verificado')::int as verificado_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f18c1';
rollback;

\echo '=== A9. no verifican: staff de otra sucursal, chofer, owner de otro tenant ni la sesion de sistema (42501); pedido sin transferencia 22023 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1813');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1814');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1817');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1802', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c2')$q$, '22023');
rollback;

\echo '=== A10. anon no ejecuta ninguna funcion del pago (42501) ==='
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_marcar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_avisar('00000000-0000-0000-0000-0000000f1801', '5500000001', null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_pago_transferencia_reciente('00000000-0000-0000-0000-0000000f1801', '5500000001', null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1')$q$, '42501');
rollback;

\echo '=== B1. el owner guarda datos de cuenta y de una marca; el sistema y el staff los leen por alcance exacto ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'Banco Ficticio, cuenta de prueba');
select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', 'Banco Ficticio, marca A1');
select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'Banco Ficticio, cuenta actualizada');
select public.t_como('00000000-0000-0000-0000-0000000f1812');
select (restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1') = 'Banco Ficticio, marca A1')::int as marca_deberia_ser_1;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', null) = 'Banco Ficticio, cuenta actualizada')::int as cuenta_deberia_ser_1;
select (restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a2') is null)::int as otra_marca_sin_fila_deberia_ser_1;
reset role;
select count(*)::int as filas_deberia_ser_2 from restaurantes.datos_transferencia where organization_id = '00000000-0000-0000-0000-0000000f1801';
rollback;

\echo '=== B2. texto vacio borra la fila ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'Banco Ficticio');
select (restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, '   ') is null)::int as borrado_deberia_ser_1;
select (restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', null) is null)::int as sin_datos_deberia_ser_1;
rollback;

\echo '=== B3. no guardan: admin, staff, chofer, sistema, owner de otro tenant (42501); marca de otra organizacion (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1816');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'X')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1812');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'X')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1814');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'X')$q$, '42501');
select set_config('request.jwt.claim.sub', '', true);
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'X')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1817');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'X')$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18b1', 'X')$q$, '42501');
rollback;

\echo '=== B4. no leen: chofer y owner de otro tenant (42501); anon no ejecuta nada (42501); nadie toca la tabla directo (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1814');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', null)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1817');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', null)$q$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($q$select * from restaurantes.datos_transferencia$q$, '42501');
select public.t_esperar_error($q$insert into restaurantes.datos_transferencia (organization_id, texto) values ('00000000-0000-0000-0000-0000000f1801', 'X')$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.datos_transferencia_leer('00000000-0000-0000-0000-0000000f1801', null)$q$, '42501');
select public.t_esperar_error($q$select restaurantes.datos_transferencia_guardar('00000000-0000-0000-0000-0000000f1801', null, 'X')$q$, '42501');
rollback;

\echo '=== C1. el sistema encola una solicitud por pedido (la segunda no duplica); un pedido de otra organizacion no se encola ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1', 'no_disponible', 'no disponible aun', 'Colonia Ficticia, folio 1', '1', 'Colonia Ficticia')::int as encolada_deberia_ser_1;
select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1', 'no_disponible', 'no disponible aun', 'Colonia Ficticia, folio 1', '1', 'Colonia Ficticia')::int as duplicada_deberia_ser_0;
select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c5', 'no_disponible', 'x', 'x', '5', 'x')::int as ajena_deberia_ser_0;
select public.t_esperar_error($q$select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c2', 'tomada', 'x', 'x', '2', 'x')$q$, '22023');
rollback;

\echo '=== C2. la ve el staff con alcance a su sucursal y el owner; staff de otra sucursal y owner de otro tenant no (0 filas) ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1', 'no_disponible', 'no disponible aun', 'Colonia Ficticia, folio 1', '1', 'Colonia Ficticia');
select public.t_como('00000000-0000-0000-0000-0000000f1812');
select count(*)::int as staff_a1_deberia_ser_1 from restaurantes.solicitud_reparto;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select count(*)::int as owner_deberia_ser_1 from restaurantes.solicitud_reparto;
select public.t_como('00000000-0000-0000-0000-0000000f1813');
select count(*)::int as staff_a2_deberia_ser_0 from restaurantes.solicitud_reparto;
select public.t_como('00000000-0000-0000-0000-0000000f1814');
select count(*)::int as chofer_deberia_ser_0 from restaurantes.solicitud_reparto;
select public.t_como('00000000-0000-0000-0000-0000000f1817');
select count(*)::int as ajeno_deberia_ser_0 from restaurantes.solicitud_reparto;
rollback;

\echo '=== C3. una persona no encola ni escribe la tabla directo (42501); anon no lee ni ejecuta (42501) ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000f1811');
select public.t_esperar_error($q$select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1', 'no_disponible', 'x', 'x', '1', 'x')$q$, '42501');
select public.t_esperar_error($q$insert into restaurantes.solicitud_reparto (organization_id, property_id, order_id, estado, mensaje) values ('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18a1', '00000000-0000-0000-0000-0000000f18c2', 'pendiente', 'x')$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select * from restaurantes.solicitud_reparto$q$, '42501');
select public.t_esperar_error($q$select restaurantes.sistema_encolar_solicitud_reparto('00000000-0000-0000-0000-0000000f1801', '00000000-0000-0000-0000-0000000f18c1', 'no_disponible', 'x', 'x', '1', 'x')$q$, '42501');
rollback;
