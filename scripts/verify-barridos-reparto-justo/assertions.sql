-- Verifica, contra Postgres REAL (RLS + GRANT + auth.uid() reales), packages/domain-restaurantes 215: los barridos de sistema reparten su tope entre organizaciones,
-- una conversacion no crece sin limite y la colonia del mensaje al grupo de repartidores no arrastra la calle. Convenciones: scripts/verify-real-postgres-ci/README.md.
-- Sesion de sistema = authenticated sin claim. Organizacion A = mucho volumen; organizacion B = un solo caso.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000002150a1', 'restaurantes', 'Cuenta A', 'barridos-a', 'active'),
  ('00000000-0000-0000-0000-0000002150b1', 'restaurantes', 'Cuenta B', 'barridos-b', 'active');
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-000000215011', '00000000-0000-0000-0000-0000002150a1', 'restaurantes', 'Sucursal A', 'active'),
  ('00000000-0000-0000-0000-000000215021', '00000000-0000-0000-0000-0000002150b1', 'restaurantes', 'Sucursal B', 'active');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-000000215101', 'duena-215@example.com', 'duena', 'seed'),
  ('00000000-0000-0000-0000-000000215102', 'duenob-215@example.com', 'duenob', 'seed');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000215101', '00000000-0000-0000-0000-0000002150a1', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000215102', '00000000-0000-0000-0000-0000002150b1', null, 'owner', 'owner');

-- A: 700 pedidos atrasados y listos sin salir. B: uno, el ultimo en llegar.
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, customer_address, canal, total, items, status, created_at, estimated_delivery_at, listo_at)
select '00000000-0000-0000-0000-0000002150a1', '00000000-0000-0000-0000-000000215011', 'Cliente', '+5299921500' || lpad(n::text, 2, '0'), 'Calle 1', 'domicilio', 100, '[]'::jsonb, 'preparando',
       now() - interval '2 hours', now() - interval '1 hour', now() - interval '1 hour'
  from generate_series(1, 700) n;
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, customer_address, canal, total, items, status, created_at, estimated_delivery_at, listo_at) values
  ('00000000-0000-0000-0000-000000215201', '00000000-0000-0000-0000-0000002150b1', '00000000-0000-0000-0000-000000215021', 'Rosa', '+529992150001', 'Col. Centro calle 60 123 entre 45 y 47', 'domicilio', 100, '[]'::jsonb, 'preparando',
   now() - interval '2 hours', now() - interval '1 hour', now() - interval '1 hour');

-- A: 60 tomas recien atendidas (no vencen). B: una vencida, mas nueva que todas las de A.
insert into restaurantes.whatsapp_conversations (id, organization_id, property_id, phone, messages)
select ('00000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-0000-0000-0000002150a1', '00000000-0000-0000-0000-000000215011', '+52999300' || lpad(n::text, 4, '0'), '[{"role":"user","content":"hola"}]'::jsonb
  from generate_series(1, 60) n;
insert into restaurantes.whatsapp_conversations (id, organization_id, property_id, phone, messages) values
  ('00000000-0000-0000-0002-000000000999', '00000000-0000-0000-0000-0000002150b1', '00000000-0000-0000-0000-000000215021', '+529993009999', '[{"role":"user","content":"hola"}]'::jsonb);
insert into restaurantes.conversation_handoff (organization_id, property_id, canal, conversation_id, estado, solicitado_por, tomada_at, tomada_por, ultima_humana_at)
select '00000000-0000-0000-0000-0000002150a1', '00000000-0000-0000-0000-000000215011', 'whatsapp', ('00000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid, 'tomada', 'staff', now() - interval '5 hours', '00000000-0000-0000-0000-000000215101', now()
  from generate_series(1, 60) n;
insert into restaurantes.conversation_handoff (organization_id, property_id, canal, conversation_id, estado, solicitado_por, tomada_at, tomada_por, ultima_humana_at) values
  ('00000000-0000-0000-0000-0000002150b1', '00000000-0000-0000-0000-000000215021', 'whatsapp', '00000000-0000-0000-0002-000000000999', 'tomada', 'staff', now() - interval '1 hour', '00000000-0000-0000-0000-000000215102', now() - interval '1 hour');

\echo '1. alertas de pedidos: el de B entra aunque A tenga 700, y el tope sigue en 500 -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.avisos_operativos_candidatos(now()));
  if v is distinct from 500 then raise exception 'esperado 500, salio %', v; end if;
end $v$;
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.avisos_operativos_candidatos(now()) where order_id = '00000000-0000-0000-0000-000000215201' and tipo = 'restaurantes.pedido.entrega_tardia');
  if v is distinct from 1 then raise exception 'esperado 1, salio %', v; end if;
end $v$;
rollback;

\echo '2. avisos de reparto: los dos de B entran y el tope sigue en 500 -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.reparto_avisos_candidatos(now()));
  if v is distinct from 500 then raise exception 'esperado 500, salio %', v; end if;
end $v$;
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.reparto_avisos_candidatos(now()) where organization_id = '00000000-0000-0000-0000-0000002150b1' and order_id = '00000000-0000-0000-0000-000000215201' and minutos between 59 and 61);
  if v is distinct from 2 then raise exception 'esperado 2, salio %', v; end if;
end $v$;
rollback;

\echo '3. tomas: solo regresa la vencida de B, aunque A tenga 60 abiertas mas antiguas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.handoffs_devolver_vencidos(now(), 50) where conversation_id = '00000000-0000-0000-0002-000000000999');
  if v is distinct from 1 then raise exception 'esperado 1, salio %', v; end if;
end $v$;
reset role;
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.conversation_handoff where organization_id = '00000000-0000-0000-0000-0000002150a1' and estado = 'tomada');
  if v is distinct from 60 then raise exception 'esperado 60, salio %', v; end if;
end $v$;
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.conversation_handoff where organization_id = '00000000-0000-0000-0000-0000002150b1' and estado = 'tomada');
  if v is distinct from 0 then raise exception 'esperado 0, salio %', v; end if;
end $v$;
rollback;

\echo '4. propuestas de retraso: B recibe la suya en la primera pasada; en la segunda A avanza con las que faltaban, sin repetir -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.agente_propuestas_detectar(date_trunc('hour', now()) + interval '30 minutes') where organization_id = '00000000-0000-0000-0000-0000002150b1' and tipo = 'aviso_retraso');
  if v is distinct from 1 then raise exception 'esperado 1, salio %', v; end if;
end $v$;
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.agente_propuestas_detectar(date_trunc('hour', now()) + interval '30 minutes') where tipo = 'aviso_retraso');
  if v is distinct from 201 then raise exception 'esperado 201, salio %', v; end if;
end $v$;
do $v$ declare v integer; begin
  v := (select count(*)::int  from restaurantes.agente_propuestas_detectar(date_trunc('hour', now()) + interval '30 minutes') where tipo = 'aviso_retraso');
  if v is distinct from 0 then raise exception 'esperado 0, salio %', v; end if;
end $v$;
rollback;

\echo '5. la conversacion conserva los ultimos 2,000 mensajes, en orden -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $v$ declare v integer; begin
  v := (select count(*)::int  from (select restaurantes.whatsapp_append_turn('00000000-0000-0000-0000-0000002150a1', '+529993000001', (select jsonb_agg(jsonb_build_object('role', 'user', 'content', n::text) order by n) from generate_series(1, 1999) n)) as m) x where jsonb_array_length(m) = 2000 and m -> 0 ->> 'content' = 'hola');
  if v is distinct from 1 then raise exception 'esperado 1, salio %', v; end if;
end $v$;
do $v$ declare v integer; begin
  v := (select count(*)::int  from (select restaurantes.whatsapp_append_turn('00000000-0000-0000-0000-0000002150a1', '+529993000001', '[{"role":"user","content":"a"},{"role":"assistant","content":"b"}]'::jsonb) as m) x where jsonb_array_length(m) = 2000 and m -> 0 ->> 'content' = '2' and m -> -2 ->> 'content' = 'a' and m -> -1 ->> 'content' = 'b');
  if v is distinct from 1 then raise exception 'esperado 1, salio %', v; end if;
end $v$;
rollback;

\echo '6. sin datos completos sale la colonia, nunca la calle ni el nombre -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000215102', true);
select count(*)::int as deberia_ser_1 from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000002150b1', '00000000-0000-0000-0000-000000215021', '00000000-0000-0000-0000-000000215201') where colonia = 'Centro' and cliente_direccion is null and cliente_nombre is null;
rollback;

\echo '7. la colonia deducida del texto se corta antes del domicilio y ante la duda queda vacia -- OK'
begin;
select count(*)::int as deberia_ser_0 from (values
  ('Colonia García Ginerés, calle 5', 'García Ginerés'), ('Calle 5 #20 Col. Itzimná C.P. 97100', 'Itzimná'), ('col Las Américas 123 x 45', 'Las Américas'),
  ('Colonia 5 de Febrero', null), ('Calle 60 123', null), ('', null), (null, null), ('Colonia Centro casa azul', 'Centro')
) t(direccion, esperada) where restaurantes.colonia_sin_domicilio(direccion) is distinct from esperada;
rollback;

\echo '8. otra organizacion no lee el mensaje de un pedido ajeno -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000215101', true);
select count(*) as should_fail from restaurantes.reparto_datos_mensaje('00000000-0000-0000-0000-0000002150b1', '00000000-0000-0000-0000-000000215021', '00000000-0000-0000-0000-000000215201');
rollback;

\echo '9. una persona con sesion no corre los barridos de sistema -- ERROR'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000215101', true);
select count(*) as should_fail from restaurantes.handoffs_devolver_vencidos(now(), 50);
rollback;

\echo '10. anon no ejecuta ninguna de las seis -- OK'
begin;
select count(*)::int as deberia_ser_0 from (values
  ('restaurantes.avisos_operativos_candidatos(timestamptz)'), ('restaurantes.reparto_avisos_candidatos(timestamptz)'), ('restaurantes.handoffs_devolver_vencidos(timestamptz, integer)'),
  ('restaurantes.agente_propuestas_detectar(timestamptz)'), ('restaurantes.whatsapp_append_turn(uuid, text, jsonb, text, uuid, uuid)'), ('restaurantes.reparto_datos_mensaje(uuid, uuid, uuid)'),
  ('restaurantes.colonia_sin_domicilio(text)')
) f(firma) where has_function_privilege('anon', f.firma, 'execute');
rollback;

\echo '11. colonia_sin_domicilio es interna -- ERROR'
begin;
set local role authenticated;
select restaurantes.colonia_sin_domicilio('Colonia Centro') as should_fail;
rollback;

\echo 'Los escenarios 8/9/11 deben terminar en ERROR.'
