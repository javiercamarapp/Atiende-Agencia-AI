-- Contra Postgres REAL: packages/db/migrations/0123 a 0126.
--   A. Registro: el cupo comun cuenta solo solicitudes con reto, por metodo; un reto sirve una vez.
--   B. Acceso del repartidor: los intentos y codigos pertenecen al dispositivo que los pidio; el encargado quita la pausa.
--   C. Contrato: acortar la vigencia exige a otro superadmin (o, si solo hay uno, espera).
--   D. Demo: cada sesion tiene su telefono y vence.
--   E. Transferencia: subir el total de un pedido verificado lo regresa a revision.
--   F. IA: tope de las cuentas de prueba y cupo reservado para las demas.
-- Convenciones de run-gate.mjs: cada escenario es begin/rollback y debe terminar sin error; t_esperar_error exige el SQLSTATE exacto.
\pset pager off

create or replace function public.t_esperar_error(p_sql text, p_estado text) returns text language plpgsql as $$
declare v text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v = returned_sqlstate;
    if v <> p_estado then raise exception 'se esperaba SQLSTATE %, se obtuvo % (%)', p_estado, v, sqlerrm; end if;
    return 'ok';
  end;
  raise exception 'se esperaba SQLSTATE % y la sentencia no fallo', p_estado;
end $$;
create or replace function public.t_igual(p_real anyelement, p_esperado anyelement) returns text language plpgsql as $$
begin
  if p_real is distinct from p_esperado then raise exception 'se esperaba «%», se obtuvo «%»', p_esperado, p_real; end if;
  return 'ok';
end $$;
create or replace function public.t_hash(p text) returns text language sql immutable as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create or replace function public.t_como(p_user uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true) $$;
create or replace function public.t_registro(p_n int, p_metodo text, p_origen text default null) returns uuid language sql as $$
  select core.registro_autoservicio_solicitar('restaurantes', p_metodo, case when p_metodo = 'correo' then 'r' || p_n || '@example.com' end, 'Fonda', 'Centro', 'Ana Paz', null,
    public.t_hash('tok' || p_n), coalesce(p_origen, public.t_hash('ip' || p_n)), 30, public.t_hash('reto' || p_n)) $$;
create or replace function public.t_pedir(p_disp text, p_ip text default null) returns text language sql as $$
  select core.chofer_login_puede_solicitar_dispositivo('+529991112233', public.t_hash('tel'), public.t_hash(coalesce(p_ip, 'ip-' || p_disp)), public.t_hash(p_disp), 3, 10, 900, 1800) $$;
create or replace function public.t_enmendar(p_fn text, p_caller uuid, p_hasta date) returns text language plpgsql as $$
declare v text;
begin
  execute format('select core.%I($1, $2, $3, $4, 100, 0, 1, 0, 0, 0, 0, 0, $5)::text', p_fn) into v
    using p_caller, '00000000-0000-0000-0000-00000a1d0001'::uuid, (now() at time zone 'America/Mexico_City')::date, p_hasta, 'Motivo de prueba con mas de veinte letras';
  return v;
end $$;
grant execute on all functions in schema public to public;

insert into core.organization (id, vertical, name, slug, status, trial_ends_at) values
  ('00000000-0000-0000-0000-00000a1a0001', 'restaurantes', 'Activa', 'ayp-activa', 'active', null),
  ('00000000-0000-0000-0000-00000a1a0002', 'restaurantes', 'Ajena', 'ayp-ajena', 'active', null),
  ('00000000-0000-0000-0000-00000a1a0003', 'restaurantes', 'Prueba', 'ayp-prueba', 'trial', now() + interval '10 days'),
  ('00000000-0000-0000-0000-00000a1a0004', 'restaurantes', 'Prueba con contrato', 'ayp-prueba-contrato', 'trial', now() + interval '10 days'),
  ('00000000-0000-0000-0000-00000a1a0005', 'restaurantes', 'Prueba con tope', 'ayp-prueba-tope', 'trial', now() + interval '10 days');
insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-00000a1b0001', '00000000-0000-0000-0000-00000a1a0001', 'Uno'),
  ('00000000-0000-0000-0000-00000a1b0002', '00000000-0000-0000-0000-00000a1a0001', 'Dos');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-00000a1c0001', 'ayp-sa1@example.com', 'Superadmin 1', 'seed'),
  ('00000000-0000-0000-0000-00000a1c0002', 'ayp-sa2@example.com', 'Superadmin 2', 'seed'),
  ('00000000-0000-0000-0000-00000a1c0003', 'ayp-owner@example.com', 'Owner', 'seed'),
  ('00000000-0000-0000-0000-00000a1c0004', 'ayp-chofer@example.com', 'Chofer', 'seed'),
  ('00000000-0000-0000-0000-00000a1c0005', 'ayp-ajeno@example.com', 'Owner ajeno', 'seed'),
  ('00000000-0000-0000-0000-00000a1c0006', 'ayp-enc2@example.com', 'Encargado de Dos', 'seed');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-00000a1c0003', '00000000-0000-0000-0000-00000a1a0001', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', array['00000000-0000-0000-0000-00000a1b0001']::uuid[], 'member', 'repartidor'),
  ('00000000-0000-0000-0000-00000a1c0005', '00000000-0000-0000-0000-00000a1a0002', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-00000a1c0006', '00000000-0000-0000-0000-00000a1a0001', array['00000000-0000-0000-0000-00000a1b0002']::uuid[], 'member', 'staff');
delete from core.platform_superadmin;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-00000a1c0001');
insert into core.chofer_login_telefono (user_id, organization_id, telefono_e164) values
  ('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', '+529991112233');
insert into restaurantes.demo_organization (organization_id, seed_version) values ('00000000-0000-0000-0000-00000a1a0002', 'v1');
insert into core.customer_contract_version (id, contract_id, organization_id, version, vigente_desde, vigente_hasta, base_centavos, por_sucursal_centavos,
  sucursales_incluidas, bolsa_minutos, excedente_centavos_minuto, instalacion_centavos, descuento_bp, descuento_fijo_centavos, motivo, created_by) values
  ('00000000-0000-0000-0000-00000a1d0001', '00000000-0000-0000-0000-00000a1d0001', '00000000-0000-0000-0000-00000a1a0001', 1, current_date - 60, null, 100, 0, 1, 0, 0, 0, 0, 0, 'Contrato de prueba para verificar', '00000000-0000-0000-0000-00000a1c0001'),
  ('00000000-0000-0000-0000-00000a1d0004', '00000000-0000-0000-0000-00000a1d0004', '00000000-0000-0000-0000-00000a1a0004', 1, current_date - 60, null, 100, 0, 1, 0, 0, 0, 0, 0, 'Contrato de prueba para verificar', '00000000-0000-0000-0000-00000a1c0001');
insert into core.llm_org_budget (organization_id, monthly_cap_micro_usd) values ('00000000-0000-0000-0000-00000a1a0005', 50000000);
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, items, total, status, source, payment_method, pago_transferencia_estado) values
  ('00000000-0000-0000-0000-00000a1e0001', '00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1b0001', 'Cliente', '9990000000', '[]', 100, 'preparando', 'whatsapp', 'transferencia', 'verificado'),
  ('00000000-0000-0000-0000-00000a1e0002', '00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1b0001', 'Cliente', '9990000000', '[]', 100, 'preparando', 'whatsapp', 'efectivo', null);

\echo '=== A1. una solicitud sin reto en la tabla no gasta el cupo comun ==='
begin;
insert into core.registro_autoservicio_solicitud (vertical, metodo, correo, nombre_negocio, nombre_sucursal, nombre_completo, token_hash, origen_hash, expires_at)
  select 'restaurantes', 'correo', 'x' || g || '@example.com', 'Fonda', 'Centro', 'Ana', t_hash('viejo' || g), t_hash('o' || g), now() + interval '30 min' from generate_series(1, 1200) g;
set local role authenticated; select t_como(null);
select t_registro(1, 'correo') is not null;
rollback;

\echo '=== A2. el cupo de un metodo agotado no cierra el otro ==='
begin;
insert into core.registro_autoservicio_solicitud (vertical, metodo, correo, nombre_negocio, nombre_sucursal, nombre_completo, token_hash, origen_hash, expires_at, reto_hash)
  select 'restaurantes', 'google', null, 'Fonda', 'Centro', 'Ana', t_hash('g' || g), t_hash('o' || g), now() + interval '30 min', t_hash('r' || g) from generate_series(1, 1000) g;
set local role authenticated; select t_como(null);
select t_esperar_error($q$select t_registro(2, 'google')$q$, '54000');
select t_registro(3, 'correo') is not null;
rollback;

\echo '=== A3. un reto se usa una vez ==='
begin;
set local role authenticated; select t_como(null);
select t_registro(4, 'correo');
select t_esperar_error($q$select t_registro(4, 'correo')$q$, '55000');
rollback;

\echo '=== A4. sin reto, con sesion de persona o como anon: rechazado ==='
begin;
set local role authenticated; select t_como(null);
select t_esperar_error($q$select core.registro_autoservicio_solicitar('restaurantes','google',null,'Fonda','Centro','Ana Paz',null,t_hash('a'),t_hash('b'),30,null)$q$, '22023');
select t_como('00000000-0000-0000-0000-00000a1c0003');
select t_esperar_error($q$select t_registro(5, 'google')$q$, '42501');
set local role anon;
select t_esperar_error($q$select t_registro(5, 'google')$q$, '42501');
rollback;

\echo '=== A5. el tope por origen sigue igual ==='
begin;
set local role authenticated; select t_como(null);
select t_registro(100 + g, 'correo', t_hash('misma')) from generate_series(1, 10) g;
select t_esperar_error($q$select t_registro(120, 'correo', t_hash('misma'))$q$, '54000');
rollback;

\echo '=== B1. otro dispositivo que agota sus intentos no pausa al que ya entro antes ==='
begin;
insert into core.chofer_login_evento (tipo, telefono_hash, dispositivo_hash) values ('verificacion_ok', t_hash('tel'), t_hash('suyo'));
insert into core.chofer_login_evento (tipo, telefono_hash, dispositivo_hash) select 'solicitud', t_hash('tel'), t_hash('otro' || g) from generate_series(1, 20) g;
insert into core.chofer_login_evento (tipo, telefono_hash, dispositivo_hash) select 'codigo_agotado', t_hash('tel'), t_hash('otro' || g) from generate_series(1, 20) g;
set local role authenticated; select t_como(null);
select t_igual(t_pedir('nuevo'), 'limitado');
select t_igual(t_pedir('suyo'), 'ok');
rollback;

\echo '=== B2. con pocos intentos ajenos, un dispositivo nuevo tampoco queda pausado ==='
begin;
insert into core.chofer_login_evento (tipo, telefono_hash, dispositivo_hash) select t, t_hash('tel'), t_hash('otro') from unnest(array['solicitud', 'solicitud', 'solicitud', 'codigo_agotado', 'codigo_agotado']) t;
set local role authenticated; select t_como(null);
select t_igual(t_pedir('otro'), 'limitado');
select t_igual(t_pedir('nuevo'), 'ok');
rollback;

\echo '=== B3. el propio dispositivo si se pausa tras dos codigos agotados ==='
begin;
insert into core.chofer_login_evento (tipo, telefono_hash, dispositivo_hash) select 'codigo_agotado', t_hash('tel'), t_hash('yo') from generate_series(1, 2);
set local role authenticated; select t_como(null);
select t_igual(t_pedir('yo'), 'bloqueado');
rollback;

\echo '=== B4. un numero con cuenta y uno sin cuenta reciben la misma secuencia ==='
begin;
set local role authenticated; select t_como(null);
select t_igual(array_agg(t_pedir('d' || g) order by g), array_agg(core.chofer_login_puede_solicitar_dispositivo('+529990000001', t_hash('sin'), t_hash('i' || g), t_hash('e' || g), 3, 10, 900, 1800) order by g)) from generate_series(1, 9) g;
rollback;

\echo '=== B5. pedir y equivocarse desde otro dispositivo no toca el codigo del repartidor ==='
begin;
set local role authenticated; select t_como(null);
select core.chofer_login_emitir('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', t_hash('c1'), repeat('a', 32), 300, t_hash('suyo'));
select core.chofer_login_emitir('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', t_hash('c2'), repeat('b', 32), 300, t_hash('otro'));
select count(*) from generate_series(1, 7) g, lateral core.chofer_login_reservar_intento('+529991112233', t_hash('otro')) r;
select t_igual((select count(*)::int from core.chofer_login_reservar_intento('+529991112233', t_hash('tercero'))), 0);
select t_igual((select r.code_hash || r.intentos from core.chofer_login_reservar_intento('+529991112233', t_hash('suyo')) r), t_hash('c1') || '1');
rollback;

\echo '=== B6. las funciones anteriores siguen sirviendo y no ven codigos con dispositivo ==='
begin;
set local role authenticated; select t_como(null);
select core.chofer_login_emitir('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', t_hash('c1'), repeat('a', 32), 300, t_hash('suyo'));
select t_igual((select count(*)::int from core.chofer_login_reservar_intento('+529991112233')), 0);
select core.chofer_login_emitir('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', t_hash('c3'), repeat('a', 32), 300);
select t_igual((select r.code_hash from core.chofer_login_reservar_intento('+529991112233') r), t_hash('c3'));
rollback;

\echo '=== B7. la pausa se ve y la quita quien gestiona al repartidor; nadie mas ==='
begin;
insert into core.chofer_login_evento (tipo, telefono_hash, dispositivo_hash) select 'solicitud', t_hash('tel'), t_hash('otro' || g) from generate_series(1, 20) g;
set local role authenticated; select t_como(null);
select t_igual(t_pedir('nuevo'), 'limitado');
select t_esperar_error($q$select core.chofer_login_levantar_pausa('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1c0004')$q$, '42501');
select t_como('00000000-0000-0000-0000-00000a1c0005');
select t_esperar_error($q$select core.chofer_login_levantar_pausa('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1c0004')$q$, 'P0001');
select t_esperar_error($q$select * from core.chofer_login_pausas('00000000-0000-0000-0000-00000a1a0001')$q$, 'P0001');
select t_como('00000000-0000-0000-0000-00000a1c0004');
select t_esperar_error($q$select core.chofer_login_levantar_pausa('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1c0004')$q$, 'P0001');
select t_como('00000000-0000-0000-0000-00000a1c0006');
select t_esperar_error($q$select core.chofer_login_levantar_pausa('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1c0004')$q$, 'P0001');
select t_como('00000000-0000-0000-0000-00000a1c0003');
select t_igual((select count(*)::int from core.chofer_login_pausas('00000000-0000-0000-0000-00000a1a0001')), 1);
select t_igual(core.chofer_login_levantar_pausa('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1c0004'), true);
select t_igual((select count(*)::int from core.chofer_login_pausas('00000000-0000-0000-0000-00000a1a0001')), 0);
reset role;
-- now() es fijo dentro de la transaccion: los eventos previos quedan antes del momento en que se quito la pausa.
update core.chofer_login_evento set created_at = created_at - interval '1 second';
set local role authenticated; select t_como(null);
select t_igual(t_pedir('nuevo'), 'ok');
rollback;

\echo '=== B8. las funciones de sistema rechazan una sesion de persona y a anon ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0003');
select t_esperar_error($q$select t_pedir('x')$q$, '42501');
select t_esperar_error($q$select * from core.chofer_login_reservar_intento('+529991112233', t_hash('x'))$q$, '42501');
select t_esperar_error($q$select core.chofer_login_emitir('00000000-0000-0000-0000-00000a1c0004', '00000000-0000-0000-0000-00000a1a0001', t_hash('c'), repeat('a', 32), 300, t_hash('x'))$q$, '42501');
select t_esperar_error($q$select core.chofer_login_registrar_evento('solicitud', t_hash('x'), null, null, null, null)$q$, '42501');
set local role anon;
select t_esperar_error($q$select core.chofer_login_levantar_pausa('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1c0004')$q$, '42501');
rollback;

\echo '=== C1. la enmienda directa que acorta se rechaza; la que solo cambia condiciones o alarga sigue igual ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
select t_esperar_error($q$select t_enmendar('superadmin_amend_contract', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)$q$, '55006');
select core.superadmin_amend_contract('00000000-0000-0000-0000-00000a1c0001', '00000000-0000-0000-0000-00000a1d0001', (now() at time zone 'America/Mexico_City')::date, null, 200, 0, 1, 0, 0, 0, 0, 0, 'Cambio de precio acordado con el cliente');
rollback;

\echo '=== C2. con dos superadmins: quien pide no aprueba; el otro si, y entonces suspender ya no ve contrato ==='
begin;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-00000a1c0002');
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
create temp table t_req on commit drop as select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)::uuid as id;
select t_igual((select requiere_segunda_persona from core.list_contract_end_requests_for_superadmin('00000000-0000-0000-0000-00000a1c0001')), true);
select t_esperar_error(format('select * from core.superadmin_resolve_contract_end(%L, %L, %L)', '00000000-0000-0000-0000-00000a1c0001', id, 'aprobar'), '42501') from t_req;
select t_como('00000000-0000-0000-0000-00000a1c0002');
select t_igual((select r.estado || r.version from t_req, core.superadmin_resolve_contract_end('00000000-0000-0000-0000-00000a1c0002', id, 'aprobar') r), 'executed2');
select t_esperar_error(format('select * from core.superadmin_resolve_contract_end(%L, %L, %L)', '00000000-0000-0000-0000-00000a1c0002', id, 'aprobar'), '55006') from t_req;
rollback;

\echo '=== C3. con uno solo: espera 24 horas y despues la aplica el mismo ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
create temp table t_req on commit drop as select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)::uuid as id;
select t_esperar_error(format('select * from core.superadmin_resolve_contract_end(%L, %L, %L)', '00000000-0000-0000-0000-00000a1c0001', id, 'aprobar'), '55006') from t_req;
reset role;
update core.contract_end_request set disponible_en = now();
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
select t_igual((select r.estado from t_req, core.superadmin_resolve_contract_end('00000000-0000-0000-0000-00000a1c0001', id, 'aprobar') r), 'executed');
rollback;

\echo '=== C4. si llega un segundo superadmin durante la espera, ya se necesita ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
create temp table t_req on commit drop as select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)::uuid as id;
reset role;
update core.contract_end_request set disponible_en = now();
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-00000a1c0002');
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
select t_esperar_error(format('select * from core.superadmin_resolve_contract_end(%L, %L, %L)', '00000000-0000-0000-0000-00000a1c0001', id, 'aprobar'), '42501') from t_req;
rollback;

\echo '=== C5. un superadmin de finanzas ni cuenta como segundo ni aprueba ==='
begin;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-00000a1c0002');
insert into core.cfo_zone_role (staff_user_id, rol, reason) values ('00000000-0000-0000-0000-00000a1c0002', 'finanzas', 'Solo lectura de cifras de la plataforma');
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
create temp table t_req on commit drop as select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)::uuid as id;
select t_igual((select requiere_segunda_persona from core.list_contract_end_requests_for_superadmin('00000000-0000-0000-0000-00000a1c0001')), false);
select t_como('00000000-0000-0000-0000-00000a1c0002');
select t_esperar_error(format('select * from core.superadmin_resolve_contract_end(%L, %L, %L)', '00000000-0000-0000-0000-00000a1c0002', id, 'aprobar'), '42501') from t_req;
rollback;

\echo '=== C6. fin anterior a hoy, no acorta, otra pendiente y solicitud vencida ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
select t_esperar_error($q$select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', null)$q$, '22023');
select t_esperar_error($q$select core.superadmin_request_contract_end('00000000-0000-0000-0000-00000a1c0001', '00000000-0000-0000-0000-00000a1d0001', current_date - 10, current_date - 5, 100, 0, 1, 0, 0, 0, 0, 0, 'Motivo de prueba con mas de veinte letras')$q$, '22023');
create temp table t_req on commit drop as select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)::uuid as id;
select t_esperar_error($q$select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 6)$q$, '55006');
reset role;
update core.contract_end_request set vence_en = now(), disponible_en = now();
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
select t_igual((select r.estado from t_req, core.superadmin_resolve_contract_end('00000000-0000-0000-0000-00000a1c0001', id, 'aprobar') r), 'expired');
rollback;

\echo '=== C7. quien no es superadmin, suplantar y anon: rechazados; la tabla no se lee directo ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0003');
select t_esperar_error($q$select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0003', current_date + 5)$q$, '42501');
select t_esperar_error($q$select t_enmendar('superadmin_request_contract_end', '00000000-0000-0000-0000-00000a1c0001', current_date + 5)$q$, '42501');
select t_igual((select count(*)::int from core.list_contract_end_requests_for_superadmin('00000000-0000-0000-0000-00000a1c0003')), 0);
select t_esperar_error($q$select * from core.contract_end_request$q$, '42501');
select t_esperar_error($q$select core.contract_amend_interno('00000000-0000-0000-0000-00000a1c0003', '00000000-0000-0000-0000-00000a1d0001', current_date, current_date, 1, 0, 0, 0, 0, 0, 0, 0, 'Motivo de prueba con mas de veinte letras', true)$q$, '42501');
set local role anon;
select t_esperar_error($q$select * from core.list_contract_end_requests_for_superadmin('00000000-0000-0000-0000-00000a1c0001')$q$, '42501');
rollback;

\echo '=== D1. la misma sesion conserva su telefono y 300 sesiones reciben 300 distintos ==='
begin;
set local role authenticated; select t_como(null);
select t_igual(restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('s1')), restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('s1')));
select t_igual(count(distinct restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('z' || g)))::int, 300) from generate_series(1, 300) g;
rollback;

\echo '=== D2. vencida, la sesion empieza con otro telefono y el que tiene rastro no se reasigna ==='
begin;
set local role authenticated; select t_como(null);
create temp table t_tel on commit drop as select restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('s1')) as tel;
reset role;
insert into restaurantes.whatsapp_conversations (organization_id, phone) select '00000000-0000-0000-0000-00000a1a0002', tel from t_tel;
update restaurantes.demo_widget_sesion set usada_en = now() - interval '25 hours';
set local role authenticated; select t_como(null);
select t_igual((select tel <> restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('s1')) from t_tel), true);
rollback;

\echo '=== D3. organizacion que no es demo, persona con sesion, anon y lectura directa: rechazados ==='
begin;
set local role authenticated; select t_como(null);
select t_esperar_error($q$select restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0001', t_hash('s'))$q$, '42501');
select t_esperar_error($q$select * from restaurantes.demo_widget_sesion$q$, '42501');
select t_como('00000000-0000-0000-0000-00000a1c0005');
select t_esperar_error($q$select restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('s'))$q$, '42501');
set local role anon;
select t_esperar_error($q$select restaurantes.demo_widget_telefono('00000000-0000-0000-0000-00000a1a0002', t_hash('s'))$q$, '42501');
rollback;

\echo '=== E1. subir el total de un pedido verificado lo regresa a pendiente; una persona lo verifica otra vez ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0003');
update restaurantes.orders set total = total + 50 where id = '00000000-0000-0000-0000-00000a1e0001';
select t_igual((select pago_transferencia_estado from restaurantes.orders where id = '00000000-0000-0000-0000-00000a1e0001'), 'pendiente');
select restaurantes.pago_transferencia_verificar('00000000-0000-0000-0000-00000a1a0001', '00000000-0000-0000-0000-00000a1e0001');
select t_igual((select pago_transferencia_estado from restaurantes.orders where id = '00000000-0000-0000-0000-00000a1e0001'), 'verificado');
rollback;

\echo '=== E2. bajar o no cambiar el total, y otras formas de pago, no se tocan; la guarda sigue ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0003');
update restaurantes.orders set total = total - 10 where id = '00000000-0000-0000-0000-00000a1e0001';
update restaurantes.orders set total = total where id = '00000000-0000-0000-0000-00000a1e0001';
select t_igual((select pago_transferencia_estado from restaurantes.orders where id = '00000000-0000-0000-0000-00000a1e0001'), 'verificado');
update restaurantes.orders set total = total + 50 where id = '00000000-0000-0000-0000-00000a1e0002';
select t_igual((select pago_transferencia_estado from restaurantes.orders where id = '00000000-0000-0000-0000-00000a1e0002'), null::text);
select t_esperar_error($q$update restaurantes.orders set pago_transferencia_estado = 'no_llego' where id = '00000000-0000-0000-0000-00000a1e0001'$q$, '42501');
rollback;

\echo '=== F1. la cuenta de prueba topa en 10 USD; la activa, la de contrato y la de tope propio no cambian ==='
begin;
set local role authenticated; select t_como(null);
select t_igual((select org_cap_micro_usd from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0003', 'p1', 9000000, 'restaurantes:x')), 10000000::bigint);
select t_esperar_error($q$select * from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0003', 'p2', 2000000, 'restaurantes:x')$q$, 'P0001');
select t_igual((select org_cap_micro_usd from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0001', 'a1', 20000000, 'restaurantes:x')), 100000000::bigint);
select t_igual((select org_cap_micro_usd from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0004', 'c1', 20000000, 'restaurantes:x')), 100000000::bigint);
select t_igual((select org_cap_micro_usd from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0005', 't1', 20000000, 'restaurantes:x')), 50000000::bigint);
rollback;

\echo '=== F2. las pruebas sumadas no pasan del 30 % de la plataforma y las demas siguen reservando ==='
begin;
update core.llm_platform_budget set monthly_cap_micro_usd = 100000000;
insert into core.organization (id, vertical, name, slug, status) select ('00000000-0000-0000-0000-00000a1f000' || g)::uuid, 'restaurantes', 'P' || g, 'ayp-p' || g, 'trial' from generate_series(1, 4) g;
set local role authenticated; select t_como(null);
select count(*) from generate_series(1, 3) g, lateral core.reserve_llm_monthly_budget(('00000000-0000-0000-0000-00000a1f000' || g)::uuid, 'x' || g, 10000000, 'restaurantes:x') r;
select t_esperar_error($q$select * from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1f0004', 'x4', 10000, 'restaurantes:x')$q$, 'P0001');
select t_igual((select platform_total_micro_usd from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0001', 'a2', 60000000, 'restaurantes:x')), 90000000::bigint);
select t_igual((select platform_total_micro_usd from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0005', 't2', 5000000, 'restaurantes:x')), 95000000::bigint);
rollback;

\echo '=== F3. el reporte de superadmin muestra el tope que de verdad aplica; una persona no reserva ni lee las funciones internas ==='
begin;
set local role authenticated; select t_como('00000000-0000-0000-0000-00000a1c0001');
select t_igual((select monthly_cap_micro_usd from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-00000a1c0001', current_date, current_date) where organization_id = '00000000-0000-0000-0000-00000a1a0003'), 10000000::bigint);
select t_igual((select monthly_cap_micro_usd from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-00000a1c0001', current_date, current_date) where organization_id = '00000000-0000-0000-0000-00000a1a0001'), 100000000::bigint);
select t_esperar_error($q$select * from core.reserve_llm_monthly_budget('00000000-0000-0000-0000-00000a1a0003', 'z', 1, 'restaurantes:x')$q$, '42501');
select t_esperar_error($q$select core.llm_org_es_prueba('00000000-0000-0000-0000-00000a1a0003')$q$, '42501');
select t_como('00000000-0000-0000-0000-00000a1c0003');
select t_igual((select count(*)::int from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-00000a1c0003', current_date, current_date)), 0);
rollback;
