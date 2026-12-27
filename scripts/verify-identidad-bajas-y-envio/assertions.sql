-- Fixtures + escenarios contra Postgres REAL de packages/domain-restaurantes/migrations/206 a 209.
--
--   A. 206: solo un superadmin de plataforma asigna el numero de toda la cuenta; un numero de otra organizacion se rechaza; anon no ejecuta.
--   B. 207: la clave de un telefono (misma tabla de casos que packages/domain-restaurantes/tests/phone.spec.ts) y las lecturas que la usan.
--   C. 208: la baja de una organizacion no toca a otra ni a la lista de la plataforma; solo sesion de sistema.
--   D. 209: el pedido que viajaba con uno cancelado queda marcado y avisa; su total no cambia; el equipo quita la marca con alcance.
--
-- Convenciones del gate (run-gate.mjs): cada escenario es `begin; ... rollback;`; los alias con sufijo deberia_ser_N marcan el valor esperado.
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

-- El gate mira el valor de la ultima consulta de cada escenario; las anteriores se comprueban aqui.
create or replace function public.t_igual(p_valor bigint, p_esperado bigint, p_que text) returns void
language plpgsql as $$
begin
  if p_valor is distinct from p_esperado then
    raise exception '%: se esperaba %, se obtuvo %', p_que, p_esperado, p_valor;
  end if;
end $$;

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000f2061', 'restaurantes', 'Identidad Org A', 'identidad-a'),
  ('00000000-0000-0000-0000-0000000f2062', 'restaurantes', 'Identidad Org B', 'identidad-b')
on conflict do nothing;
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-0000000f20a1', '00000000-0000-0000-0000-0000000f2061', 'restaurantes', 'Marca Uno', 'active'),
  ('00000000-0000-0000-0000-0000000f20a2', '00000000-0000-0000-0000-0000000f2061', 'restaurantes', 'Marca Dos', 'active'),
  ('00000000-0000-0000-0000-0000000f20b1', '00000000-0000-0000-0000-0000000f2062', 'restaurantes', 'Suc B', 'active')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f2031', 'owner-a@identidad.example.com', 'Owner A', 'seed'),
  ('00000000-0000-0000-0000-0000000f2032', 'staff-a2@identidad.example.com', 'Staff A2', 'seed'),
  ('00000000-0000-0000-0000-0000000f2033', 'owner-b@identidad.example.com', 'Owner B', 'seed'),
  ('00000000-0000-0000-0000-0000000f2039', 'super@identidad.example.com', 'Super', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f2031', '00000000-0000-0000-0000-0000000f2061', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000f2032', '00000000-0000-0000-0000-0000000f2061', array['00000000-0000-0000-0000-0000000f20a1']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000f2033', '00000000-0000-0000-0000-0000000f2062', null, 'owner', 'owner')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000f2039') on conflict do nothing;

insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values ('00000000-0000-0000-0000-0000000f2062', '900000000002');

insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, customer_address, branch, items, total, source, status) values
  ('00000000-0000-0000-0000-0000000f20c1', '00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20a1', 'Ana', '9841234567', 'Calle 5 #20', 'Marca Uno', '[]', 554, 'whatsapp', 'pending'),
  ('00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20a2', 'Ana', '9841234567', 'Calle 5 #20', 'Marca Dos', '[]', 160, 'whatsapp', 'pending'),
  ('00000000-0000-0000-0000-0000000f20d1', '00000000-0000-0000-0000-0000000f2062', '00000000-0000-0000-0000-0000000f20b1', 'Beto', '+19841234567', 'Calle 9 #1', 'Suc B', '[]', 300, 'whatsapp', 'pending');

\echo '=== A1. 206: el superadmin asigna el numero de la cuenta y queda el rastro ==='
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2039';
select restaurantes.whatsapp_asignar_numero_de_cuenta('00000000-0000-0000-0000-0000000f2039', '00000000-0000-0000-0000-0000000f2061', '900000000001');
reset role;
select public.t_igual((select count(*) from restaurantes.whatsapp_channel_config where organization_id = '00000000-0000-0000-0000-0000000f2061' and phone_number_id = '900000000001'), 1, 'numero_asignado');
select count(*) as rastro_deberia_ser_1 from core.whatsapp_meta_evento where organization_id = '00000000-0000-0000-0000-0000000f2061' and evento = 'numero_asignado' and detalle ->> 'numero_de_cuenta' = 'true';
rollback;

\echo '=== A2. 206: dueño, suplantacion del superadmin, numero ajeno y anon se rechazan ==='
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2031';
select public.t_esperar_error($q$select restaurantes.whatsapp_asignar_numero_de_cuenta('00000000-0000-0000-0000-0000000f2031', '00000000-0000-0000-0000-0000000f2061', '900000000001')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.whatsapp_asignar_numero_de_cuenta('00000000-0000-0000-0000-0000000f2039', '00000000-0000-0000-0000-0000000f2061', '900000000001')$q$, '42501');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2039';
select public.t_esperar_error($q$select restaurantes.whatsapp_asignar_numero_de_cuenta('00000000-0000-0000-0000-0000000f2039', '00000000-0000-0000-0000-0000000f2061', '900000000002')$q$, '23505');
select public.t_esperar_error($q$select restaurantes.whatsapp_asignar_numero_de_cuenta('00000000-0000-0000-0000-0000000f2039', '00000000-0000-0000-0000-0000000f2061', 'abc')$q$, '22023');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.whatsapp_asignar_numero_de_cuenta('00000000-0000-0000-0000-0000000f2039', '00000000-0000-0000-0000-0000000f2061', '900000000001')$q$, '42501');
rollback;

\echo '=== B1. 207: la clave de cada forma del telefono (mismos casos que phone.spec.ts) ==='
begin;
select count(*) as claves_distintas_de_lo_esperado_deberia_ser_0 from (values
  ('9841234567', '9841234567'), ('+529841234567', '9841234567'), ('+5219841234567', '9841234567'), ('5219841234567', '9841234567'), ('0052 984 123 4567', '9841234567'),
  ('044 984 123 4567', '9841234567'), ('01 984 123 4567', '9841234567'), ('+52 044 984 123 4567', '9841234567'), ('+52 01 984 123 4567', '9841234567'), ('0001123456', '0001123456'), ('+520001123456', '0001123456'),
  ('+1 984 123 4567', '+19841234567'), ('001 984 123 4567', '+19841234567'), ('19841234567', '+19841234567'), ('+919841234567', '+919841234567'), ('+45 98 41 23 45', '+4598412345'),
  ('widget-sin-numeros', 'widget-sin-numeros'), ('01', '01')) as t(entrada, esperada)
where restaurantes.clave_telefono(t.entrada) is distinct from t.esperada;
rollback;

\echo '=== B2. 207: el pedido reciente es de quien pregunta, no de quien termina igual ==='
begin;
set local role authenticated;
select public.t_igual((select count(*) from (select restaurantes.sistema_pedido_reciente_por_telefono('00000000-0000-0000-0000-0000000f2061', '9841234567', now() - interval '1 hour') p) x where p is not null), 1, 'mexicano_encuentra_el_suyo');
select public.t_igual((select count(*) from (select restaurantes.sistema_pedido_reciente_por_telefono('00000000-0000-0000-0000-0000000f2061', '+19841234567', now() - interval '1 hour') p) x where p is not null), 0, 'extranjero_no_ve_el_del_mexicano');
select public.t_igual((select count(*) from (select restaurantes.sistema_pedido_reciente_por_telefono('00000000-0000-0000-0000-0000000f2062', '9841234567', now() - interval '1 hour') p) x where p is not null), 0, 'mexicano_no_ve_el_del_extranjero');
select count(*) as extranjero_encuentra_el_suyo_deberia_ser_1 from (select restaurantes.sistema_pedido_reciente_por_telefono('00000000-0000-0000-0000-0000000f2062', '+19841234567', now() - interval '1 hour') p) x where p is not null;
rollback;

\echo '=== B3. 207: el eco de la app y la toma van a la conversacion de ese numero ==='
begin;
insert into restaurantes.whatsapp_conversations (organization_id, phone, property_id) values
  ('00000000-0000-0000-0000-0000000f2061', '+5219841234567', '00000000-0000-0000-0000-0000000f20a1');
set local role authenticated;
select public.t_igual((select count(*) from (select restaurantes.whatsapp_eco_append('00000000-0000-0000-0000-0000000f2061', '+19841234567', '{"wamid":"w1","role":"assistant","content":"x"}'::jsonb) r) x where r = 'sin_conversacion'), 1, 'eco_de_otro_pais_sin_conversacion');
select count(*) as eco_del_mismo_guardado_deberia_ser_1 from (select restaurantes.whatsapp_eco_append('00000000-0000-0000-0000-0000000f2061', '+529841234567', '{"wamid":"w2","role":"assistant","content":"x"}'::jsonb) r) x where r = 'guardado';
rollback;

\echo '=== B4. 207: la baja de mercadotecnia encuentra al cliente guardado con 10 digitos, no al de otro pais ==='
begin;
insert into restaurantes.customers (id, organization_id, phone, name) values
  ('00000000-0000-0000-0000-0000000f20e1', '00000000-0000-0000-0000-0000000f2061', '9841234567', 'Ana'),
  ('00000000-0000-0000-0000-0000000f20e2', '00000000-0000-0000-0000-0000000f2061', '+19841234567', 'Ann');
insert into restaurantes.marketing_consentimiento (organization_id, customer_id, canal, estado, fuente, version_aviso, otorgado_at) values
  ('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20e1', 'whatsapp', 'otorgado', 'panel', 'v1', now()),
  ('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20e2', 'whatsapp', 'otorgado', 'panel', 'v1', now());
set local role authenticated;
select public.t_igual(restaurantes.marketing_revocar_por_telefono('00000000-0000-0000-0000-0000000f2061', '+5219841234567'), 1, 'revocados');
reset role;
select count(*) as el_de_otro_pais_sigue_otorgado_deberia_ser_1 from restaurantes.marketing_consentimiento where customer_id = '00000000-0000-0000-0000-0000000f20e2' and estado = 'otorgado';
rollback;

\echo '=== B5. 207: clave_telefono no es ejecutable por la API directamente ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select restaurantes.clave_telefono('9841234567')$q$, '42501');
rollback;

\echo '=== C1. 208: la baja de una organizacion no toca a otra ni a la lista de la plataforma ==='
begin;
set local role authenticated;
select core.registrar_supresion('telefono', repeat('b', 64), 'baja', 'whatsapp.restaurantes', '00000000-0000-0000-0000-0000000f2062');
select public.t_igual((select count(*) from (select restaurantes.baja_organizacion_registrar('00000000-0000-0000-0000-0000000f2061', repeat('a', 64), 'whatsapp.restaurantes') r) x where r), 1, 'baja_nueva');
select public.t_igual((select count(*) from (select restaurantes.baja_organizacion_registrar('00000000-0000-0000-0000-0000000f2061', repeat('a', 64), 'whatsapp.restaurantes') r) x where r), 0, 'repetida');
select public.t_igual((select count(*) from (select restaurantes.baja_organizacion_vigente('00000000-0000-0000-0000-0000000f2061', repeat('a', 64)) r) x where r), 1, 'vigente_en_la_suya');
select public.t_igual((select count(*) from (select restaurantes.baja_organizacion_vigente('00000000-0000-0000-0000-0000000f2062', repeat('a', 64)) r) x where r), 0, 'vigente_en_otra');
select public.t_igual((select count(*) from (select core.esta_suprimido('telefono', repeat('a', 64)) r) x where r), 0, 'en_la_plataforma');
select public.t_igual((select count(*) from (select restaurantes.baja_organizacion_quitar('00000000-0000-0000-0000-0000000f2062', repeat('a', 64)) r) x where r), 0, 'otra_no_la_quita');
select public.t_igual((select count(*) from (select restaurantes.baja_organizacion_quitar('00000000-0000-0000-0000-0000000f2062', repeat('b', 64)) r) x where r), 0, 'no_quita_la_de_plataforma');
select public.t_igual((select count(*) from (select core.esta_suprimido('telefono', repeat('b', 64)) r) x where r), 1, 'la_de_plataforma_sigue');
select count(*) as la_suya_se_quita_deberia_ser_1 from (select restaurantes.baja_organizacion_quitar('00000000-0000-0000-0000-0000000f2061', repeat('a', 64)) r) x where r;
rollback;

\echo '=== C2. 208: solo la sesion de sistema; la tabla no se lee ni se escribe directo; anon no ejecuta ==='
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2031';
select public.t_esperar_error($q$select restaurantes.baja_organizacion_registrar('00000000-0000-0000-0000-0000000f2061', repeat('a', 64), 'x')$q$, '42501');
select public.t_esperar_error($q$select restaurantes.baja_organizacion_quitar('00000000-0000-0000-0000-0000000f2061', repeat('a', 64))$q$, '42501');
select public.t_esperar_error($q$select restaurantes.baja_organizacion_vigente('00000000-0000-0000-0000-0000000f2061', repeat('a', 64))$q$, '42501');
select public.t_esperar_error($q$select * from restaurantes.supresion_organizacion$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.baja_organizacion_vigente('00000000-0000-0000-0000-0000000f2061', repeat('a', 64))$q$, '42501');
rollback;

\echo '=== D1. 209: al cancelar el pedido que pago el viaje, el otro queda marcado, se avisa y su total no cambia ==='
begin;
set local role authenticated;
select public.t_igual((select count(*) from (select restaurantes.sistema_pedido_envio_compartir('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f20c1') r) x where r), 1, 'ligado');
select public.t_igual((select count(*) from (select restaurantes.sistema_pedido_envio_compartir('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f20c1') r) x where r), 0, 'segunda_vez');
reset role;
select public.t_igual((select count(*) from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f20c2' and envio_por_revisar_at is null), 1, 'sin_marca_antes');
update restaurantes.orders set status = 'cancelado' where id = '00000000-0000-0000-0000-0000000f20c1';
select public.t_igual((select count(*) from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f20c2' and envio_por_revisar_at is not null and total = 160 and status = 'pending'), 1, 'marcado_con_su_total');
select public.t_igual((select count(*) from core.notification where tipo = 'restaurantes.pedido.envio_por_revisar' and staff_user_id = '00000000-0000-0000-0000-0000000f2031' and entidad_id = '00000000-0000-0000-0000-0000000f20c2'), 1, 'aviso_al_dueno');
select public.t_igual((select count(*) from core.notification where tipo = 'restaurantes.pedido.envio_por_revisar' and staff_user_id = '00000000-0000-0000-0000-0000000f2032'), 0, 'aviso_a_quien_no_atiende_esa_sucursal');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2032';
select public.t_esperar_error($q$select restaurantes.pedido_envio_revisado('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2')$q$, '42501');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2033';
select public.t_esperar_error($q$select restaurantes.pedido_envio_revisado('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2')$q$, '42501');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2031';
select public.t_igual((select count(*) from (select restaurantes.pedido_envio_revisado('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2') r) x where r), 1, 'revisado');
reset role;
select count(*) as sin_marca_despues_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f20c2' and envio_por_revisar_at is null and total = 160;
rollback;

\echo '=== D2. 209: si el que pago ya estaba cancelado al ligarlo, tambien queda marcado; otro cambio de estado no marca ==='
begin;
update restaurantes.orders set status = 'cancelado' where id = '00000000-0000-0000-0000-0000000f20c1';
set local role authenticated;
select restaurantes.sistema_pedido_envio_compartir('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f20c1');
reset role;
select count(*) as marcado_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f20c2' and envio_por_revisar_at is not null;
rollback;
begin;
set local role authenticated;
select restaurantes.sistema_pedido_envio_compartir('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f20c1');
reset role;
update restaurantes.orders set status = 'preparando' where id = '00000000-0000-0000-0000-0000000f20c1';
select count(*) as sin_cancelar_no_marca_deberia_ser_1 from restaurantes.orders where id = '00000000-0000-0000-0000-0000000f20c2' and envio_por_revisar_at is null;
rollback;

\echo '=== D3. 209: no se liga con un pedido de otra organizacion; nadie cambia la marca directo; usuario y anon no ejecutan ==='
begin;
set local role authenticated;
select count(*) as pedido_ajeno_deberia_ser_0 from (select restaurantes.sistema_pedido_envio_compartir('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f20d1') r) x where r;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2031';
select public.t_esperar_error($q$select restaurantes.sistema_pedido_envio_compartir('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2', '00000000-0000-0000-0000-0000000f20c1')$q$, '42501');
select public.t_esperar_error($q$update restaurantes.orders set envio_por_revisar_at = now() where id = '00000000-0000-0000-0000-0000000f20c2'$q$, '42501');
select public.t_esperar_error($q$update restaurantes.orders set envio_compartido_con = '00000000-0000-0000-0000-0000000f20c1' where id = '00000000-0000-0000-0000-0000000f20c2'$q$, '42501');
select public.t_esperar_error($q$select restaurantes.envio_por_revisar_marcar('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c1')$q$, '42501');
reset role;
set local role anon;
select public.t_esperar_error($q$select restaurantes.pedido_envio_revisado('00000000-0000-0000-0000-0000000f2061', '00000000-0000-0000-0000-0000000f20c2')$q$, '42501');
rollback;
