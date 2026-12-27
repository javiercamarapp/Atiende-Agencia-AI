-- Escenarios contra Postgres REAL (RLS + GRANT + auth.uid() reales) de packages/domain-restaurantes/migrations/220_seguimiento_del_cliente.sql.
--   A. crear, estado y revocar: solo el equipo con alcance a la sucursal del pedido; repartidor, otra sucursal, otra organizacion, sistema y anon no.
--   B. lectura publica: solo sistema; null identico para inexistente, vencido, revocado, entregado, cancelado y cuenta suspendida.
--   C. privacidad: la posicion y el nombre del repartidor solo con ESTE pedido en camino; claves cerradas, sin telefono, direccion ni apellidos.
-- Convenciones del gate: ver scripts/verify-mapas/assertions.sql (un alias deberia_ser_N en la ultima consulta de cada escenario).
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
grant execute on function public.t_como(text) to authenticated, anon;

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000ed801', 'restaurantes', 'Seguimiento A', 'seguimiento-a'), ('00000000-0000-0000-0000-0000000ed802', 'restaurantes', 'Seguimiento B', 'seguimiento-b') on conflict do nothing;
insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000ed8a1', '00000000-0000-0000-0000-0000000ed801', 'Sucursal A1'), ('00000000-0000-0000-0000-0000000ed8a2', '00000000-0000-0000-0000-0000000ed801', 'Sucursal A2'), ('00000000-0000-0000-0000-0000000ed8b1', '00000000-0000-0000-0000-0000000ed802', 'Sucursal B1') on conflict do nothing;
insert into restaurantes.branch_detail (property_id, organization_id, slug, lat, lng) values ('00000000-0000-0000-0000-0000000ed8a1', '00000000-0000-0000-0000-0000000ed801', 'seguimiento-a1', 20.97, -89.62) on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000ed811', 'owner-a@seguimiento.example.com', 'Owner A', 'seed'), ('00000000-0000-0000-0000-0000000ed812', 'staff-a1@seguimiento.example.com', 'Staff A1', 'seed'),
  ('00000000-0000-0000-0000-0000000ed813', 'staff-a2@seguimiento.example.com', 'Staff A2', 'seed'), ('00000000-0000-0000-0000-0000000ed814', 'chofer@seguimiento.example.com', 'Ramiro Apellido Secreto', 'seed'),
  ('00000000-0000-0000-0000-0000000ed817', 'owner-b@seguimiento.example.com', 'Owner B', 'seed'), ('00000000-0000-0000-0000-0000000ed818', 'chofer2@seguimiento.example.com', 'Otro Chofer', 'seed') on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000ed811', '00000000-0000-0000-0000-0000000ed801', null, 'owner', 'owner'), ('00000000-0000-0000-0000-0000000ed812', '00000000-0000-0000-0000-0000000ed801', array['00000000-0000-0000-0000-0000000ed8a1']::uuid[], 'member', 'staff'), ('00000000-0000-0000-0000-0000000ed813', '00000000-0000-0000-0000-0000000ed801', array['00000000-0000-0000-0000-0000000ed8a2']::uuid[], 'member', 'staff'),
  ('00000000-0000-0000-0000-0000000ed814', '00000000-0000-0000-0000-0000000ed801', array['00000000-0000-0000-0000-0000000ed8a1']::uuid[], 'member', 'repartidor'), ('00000000-0000-0000-0000-0000000ed818', '00000000-0000-0000-0000-0000000ed801', array['00000000-0000-0000-0000-0000000ed8a1']::uuid[], 'member', 'repartidor'), ('00000000-0000-0000-0000-0000000ed817', '00000000-0000-0000-0000-0000000ed802', null, 'owner', 'owner') on conflict do nothing;
-- c1 en camino con el chofer; c2 en cocina con el MISMO chofer; c3 entregado; c4 para recoger; c5 de la organizacion B.
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, customer_address, total, status, items, source, canal, assigned_repartidor_id, order_number, salio_at, destino_lat, destino_lng, destino_fuente, destino_at) values
  ('00000000-0000-0000-0000-0000000ed8c1', '00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8a1', 'Clienta Privada', '+52 999 123 4567', 'Calle Privada 123', 150, 'en_camino', '[]', 'whatsapp', 'domicilio', '00000000-0000-0000-0000-0000000ed814', 988601, now() - interval '9 minutes', 20.98123456, -89.61123456, 'cliente_ubicacion', now()),
  ('00000000-0000-0000-0000-0000000ed8c2', '00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8a1', 'Cliente Dos', '+52 999 222 0002', 'Calle Dos', 80, 'preparando', '[]', 'whatsapp', 'domicilio', '00000000-0000-0000-0000-0000000ed814', 988602, null, null, null, null, null),
  ('00000000-0000-0000-0000-0000000ed8c3', '00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8a1', 'Cliente Tres', '+52 999 333 0003', 'Calle Tres', 80, 'entregado', '[]', 'whatsapp', 'domicilio', '00000000-0000-0000-0000-0000000ed814', 988603, null, null, null, null, null),
  ('00000000-0000-0000-0000-0000000ed8c4', '00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8a1', 'Cliente Cuatro', '+52 999 444 0004', null, 80, 'preparando', '[]', 'whatsapp', 'recoger', null, 988604, null, null, null, null, null),
  ('00000000-0000-0000-0000-0000000ed8c5', '00000000-0000-0000-0000-0000000ed802', '00000000-0000-0000-0000-0000000ed8b1', 'Cliente Cinco', '+52 999 555 0005', 'Calle Cinco', 80, 'en_camino', '[]', 'whatsapp', 'domicilio', null, 988605, null, null, null, null, null);
insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, order_id, lat, lng, recorded_at) values
  ('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8a1', '00000000-0000-0000-0000-0000000ed814', '00000000-0000-0000-0000-0000000ed8c1', 20.975, -89.615, now() - interval '30 seconds');

\echo '=== A1. el encargado de la sucursal crea un enlace; queda la huella y un renglon de bitacora ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed812');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
select public.t_exigir((restaurantes.seguimiento_estado('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')->>'vigentes')::int = 1, 'un vigente');
reset role;
select count(*) as bitacora_deberia_ser_1 from restaurantes.audit_log where entity_id = '00000000-0000-0000-0000-0000000ed8c1' and action = 'pedido.seguimiento_creado' and despues !~ '[0-9a-f]{20}';
rollback;

\echo '=== A2. staff de otra sucursal, repartidor, dueno ajeno y sistema: 42501; un pedido ajeno por la propia organizacion: P0002 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed813');
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ed814');
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ed817');
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed802', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))$$, 'P0002');
select public.t_como('');
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))$$, '42501');
reset role;
select count(*) as sin_enlaces_deberia_ser_0 from restaurantes.seguimiento_enlace where order_id = '00000000-0000-0000-0000-0000000ed8c1';
rollback;

\echo '=== A3. estado y revocar exigen el mismo alcance ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed813');
select public.t_esperar_error($$select restaurantes.seguimiento_estado('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_revocar('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ed814');
select public.t_esperar_error($$select restaurantes.seguimiento_estado('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_revocar('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select (restaurantes.seguimiento_estado('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')->>'vigentes')::int as vigentes_deberia_ser_0;
rollback;

\echo '=== A4. entregado y para recoger no llevan enlace; huella mal formada 22023 ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c3', repeat('a', 64))->>'resultado' = 'no_aplica', 'entregado');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c4', repeat('a', 64))->>'resultado' = 'no_aplica', 'recoger');
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', 'codigo-en-claro')$$, '22023');
reset role;
select count(*) as nada_deberia_ser_0 from restaurantes.seguimiento_enlace;
rollback;

\echo '=== A5. tope de 10 enlaces vigentes por pedido ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir((select count(*) from generate_series(1, 10) i where restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', lpad(i::text, 64, '0'))->>'resultado' = 'creado') = 10, 'diez');
select (restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('b', 64))->>'resultado' = 'tope')::int as tope_deberia_ser_1;
rollback;

\echo '=== A6. la tabla no se lee ni se escribe con el rol de la aplicacion; anon no ejecuta nada ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_esperar_error($$select * from restaurantes.seguimiento_enlace$$, '42501');
select public.t_esperar_error($$insert into restaurantes.seguimiento_enlace (organization_id, order_id, huella, vence_at) values ('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64), now() + interval '1 hour')$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_pedido_del_equipo('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
set local role anon;
select public.t_esperar_error($$select restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_publico(repeat('a', 64))$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_estado('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
select public.t_esperar_error($$select restaurantes.seguimiento_revocar('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1')$$, '42501');
select 0 as anon_deberia_ser_0;
rollback;

\echo '=== B1. un usuario con sesion no usa la lectura publica (42501); el sistema si ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
select public.t_esperar_error($$select restaurantes.seguimiento_publico(repeat('a', 64))$$, '42501');
select public.t_como('');
select (restaurantes.seguimiento_publico(repeat('a', 64))->>'paso' = 'en_camino')::int as en_camino_deberia_ser_1;
rollback;

\echo '=== B2. inexistente, revocado y vencido responden exactamente lo mismo: null ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
select public.t_exigir(restaurantes.seguimiento_revocar('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1') = 1, 'revoca');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('b', 64))->>'resultado' = 'creado', 'otro');
reset role;
update restaurantes.seguimiento_enlace set created_at = now() - interval '7 hours', vence_at = now() - interval '1 hour' where huella = repeat('b', 64);
set local role authenticated;
select public.t_como('');
select ((restaurantes.seguimiento_publico(repeat('f', 64))) is not null)::int + ((restaurantes.seguimiento_publico(repeat('a', 64))) is not null)::int + ((restaurantes.seguimiento_publico(repeat('b', 64))) is not null)::int as todos_null_deberia_ser_0;
rollback;

\echo '=== B3. al entregar, cancelar o suspender la cuenta el enlace deja de responder ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
reset role;
update restaurantes.orders set status = 'entregado' where id = '00000000-0000-0000-0000-0000000ed8c1';
set local role authenticated;
select public.t_como('');
select public.t_exigir(restaurantes.seguimiento_publico(repeat('a', 64)) is null, 'entregado');
reset role;
update restaurantes.orders set status = 'cancelado' where id = '00000000-0000-0000-0000-0000000ed8c1';
set local role authenticated;
select public.t_como('');
select public.t_exigir(restaurantes.seguimiento_publico(repeat('a', 64)) is null, 'cancelado');
reset role;
update restaurantes.orders set status = 'en_camino' where id = '00000000-0000-0000-0000-0000000ed8c1';
update core.organization set status = 'suspended' where id = '00000000-0000-0000-0000-0000000ed801';
set local role authenticated;
select public.t_como('');
select ((restaurantes.seguimiento_publico(repeat('a', 64))) is not null)::int as suspendida_deberia_ser_0;
rollback;

\echo '=== B4. vence a mas tardar a las 6 horas (CHECK) ==='
begin;
select public.t_esperar_error($$insert into restaurantes.seguimiento_enlace (organization_id, order_id, huella, vence_at) values ('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64), now() + interval '7 hours')$$, '23514');
select 0 as ninguno_deberia_ser_0;
rollback;

\echo '=== C1. en camino: nombre de pila y posicion; claves cerradas; nada de telefono, direccion, apellidos ni otros pedidos ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
select public.t_como('');
select public.t_exigir(restaurantes.seguimiento_publico(repeat('a', 64))->'repartidor'->>'nombre' = 'Ramiro', 'nombre de pila');
select public.t_exigir((restaurantes.seguimiento_publico(repeat('a', 64))->'repartidor'->'ubicacion'->>'lat')::numeric = 20.975, 'posicion');
select public.t_exigir(restaurantes.seguimiento_publico(repeat('a', 64))->'destino' = '{"lat": 20.9812, "lng": -89.6112, "aproximado": false}'::jsonb, 'destino redondeado');
select public.t_exigir((select string_agg(k, ',' order by k) from jsonb_object_keys(restaurantes.seguimiento_publico(repeat('a', 64))) k) = 'con_problema,destino,interno,llegada_estimada_at,paso,recibido_at,repartidor,restaurante,salio_at,sucursal,sucursal_nombre,vence_at,viaje_directo', 'claves cerradas');
select (restaurantes.seguimiento_publico(repeat('a', 64))::text ~* 'secreto|privada|123 4567|988601|988602|00000000-0000-0000-0000-0000000ed814')::int as filtra_deberia_ser_0;
rollback;

\echo '=== C2. el MISMO repartidor comparte ubicacion, pero este pedido sigue en cocina: ni nombre ni posicion ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c2', repeat('c', 64))->>'resultado' = 'creado', 'se crea');
select public.t_como('');
select ((restaurantes.seguimiento_publico(repeat('c', 64))->>'paso') <> 'preparando' or (restaurantes.seguimiento_publico(repeat('c', 64))->'repartidor') <> 'null'::jsonb)::int as sin_repartidor_deberia_ser_0;
rollback;

\echo '=== C3. un ping anterior a la salida o de hace mas de 10 minutos no se muestra ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
reset role;
update restaurantes.orders set salio_at = now() where id = '00000000-0000-0000-0000-0000000ed8c1';
set local role authenticated;
select public.t_como('');
select public.t_exigir(restaurantes.seguimiento_publico(repeat('a', 64))->'repartidor'->'ubicacion' = 'null'::jsonb, 'antes de salir');
reset role;
update restaurantes.orders set salio_at = now() - interval '40 minutes' where id = '00000000-0000-0000-0000-0000000ed8c1';
update restaurantes.repartidor_ubicacion set recorded_at = now() - interval '11 minutes', received_at = now() - interval '11 minutes' where user_id = '00000000-0000-0000-0000-0000000ed814';
set local role authenticated;
select public.t_como('');
select (restaurantes.seguimiento_publico(repeat('a', 64))->'repartidor'->'ubicacion' <> 'null'::jsonb)::int as vieja_deberia_ser_0;
rollback;

\echo '=== C4. un pedido con problema no expone al repartidor ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
reset role;
update restaurantes.orders set status = 'problema' where id = '00000000-0000-0000-0000-0000000ed8c1';
set local role authenticated;
select public.t_como('');
select public.t_exigir((restaurantes.seguimiento_publico(repeat('a', 64))->>'con_problema')::boolean, 'dice el problema');
select (restaurantes.seguimiento_publico(repeat('a', 64))->'repartidor' <> 'null'::jsonb)::int as problema_deberia_ser_0;
rollback;

\echo '=== C5. es_demo solo con la marca de la organizacion ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
select public.t_como('');
select public.t_exigir(not (restaurantes.seguimiento_publico(repeat('a', 64))->'interno'->>'es_demo')::boolean, 'sin marca');
reset role;
insert into restaurantes.demo_organization (organization_id, seed_version) values ('00000000-0000-0000-0000-0000000ed801', 'verify');
set local role authenticated;
select public.t_como('');
select (restaurantes.seguimiento_publico(repeat('a', 64))->'interno'->>'es_demo')::boolean::int as con_marca_deberia_ser_1;
rollback;

\echo '=== C6. con otra entrega en el mismo viaje solo se sabe que no es directo ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed811');
select public.t_exigir(restaurantes.seguimiento_crear('00000000-0000-0000-0000-0000000ed801', '00000000-0000-0000-0000-0000000ed8c1', repeat('a', 64))->>'resultado' = 'creado', 'se crea');
select public.t_como('');
select public.t_exigir((restaurantes.seguimiento_publico(repeat('a', 64))->>'viaje_directo')::boolean, 'directo');
reset role;
update restaurantes.orders set status = 'en_camino' where id = '00000000-0000-0000-0000-0000000ed8c2';
set local role authenticated;
select public.t_como('');
select (restaurantes.seguimiento_publico(repeat('a', 64))->>'viaje_directo')::boolean::int as directo_deberia_ser_0;
rollback;

-- D. Consultas que la API corre con la sesion de la persona (PostgresMapasRepository): paradasRepartidor y pedidosDeDemostracion.
\echo '=== D1. el repartidor lee sus paradas abiertas con destino y sucursal; otro repartidor, ninguna ==='
begin;
set local role authenticated;
select public.t_como('00000000-0000-0000-0000-0000000ed814');
select public.t_exigir((select count(*) from restaurantes.orders o left join restaurantes.branch_detail bd on bd.property_id = o.property_id
  where o.organization_id = '00000000-0000-0000-0000-0000000ed801' and o.assigned_repartidor_id = '00000000-0000-0000-0000-0000000ed814'
    and o.status in ('preparando', 'listo_para_recoger', 'en_camino') and coalesce(o.canal, 'domicilio') = 'domicilio' and bd.lat = 20.97) = 2, 'sus dos paradas');
select public.t_como('00000000-0000-0000-0000-0000000ed817');
select count(*) as ajenas_deberia_ser_0 from restaurantes.orders o where o.assigned_repartidor_id = '00000000-0000-0000-0000-0000000ed814';
rollback;

\echo '=== D2. pedidos de demostracion: solo con la marca Y telefono del rango ficticio ==='
begin;
update restaurantes.orders set customer_phone = '+520001000012' where id = '00000000-0000-0000-0000-0000000ed8c3';
create temp view t_demo as select o.id from restaurantes.orders o join restaurantes.demo_organization d on d.organization_id = o.organization_id
  where o.organization_id = '00000000-0000-0000-0000-0000000ed801' and o.property_id = '00000000-0000-0000-0000-0000000ed8a1' and coalesce(o.canal, 'domicilio') = 'domicilio'
    and left(right(regexp_replace(o.customer_phone, '[^0-9]', '', 'g'), 10), 4) = any (array['0001', '0009']);
select public.t_exigir((select count(*) from t_demo) = 0, 'cuenta real: ninguno');
insert into restaurantes.demo_organization (organization_id, seed_version) values ('00000000-0000-0000-0000-0000000ed801', 'verify');
select count(*) as solo_el_ficticio_deberia_ser_1 from t_demo;
rollback;
