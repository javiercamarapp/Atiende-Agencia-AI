-- Verificacion contra Postgres REAL de packages/domain-restaurantes/migrations/218_comanda_pos_sin_transaccion.sql: dueno y vencimiento del envio de una comanda, y revision
-- humana (nunca reenvio) de los que quedan en duda. Convenciones del gate (scripts/verify-real-postgres-ci/run-gate.mjs): `should_fail` = debe terminar en ERROR; `deberia_ser_N` =
-- el ultimo valor impreso debe ser N.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug) values ('00000000-0000-0000-0000-0000000f1a00', 'restaurantes', 'Org (comanda sin transaccion)', 'org-comanda-218') on conflict do nothing;
insert into core.property (id, organization_id, vertical, name) values ('00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f1a00', 'restaurantes', 'Sucursal') on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values ('00000000-0000-0000-0000-0000000f2a01', 'owner-218@example.com', 'Owner', 'seed') on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values ('00000000-0000-0000-0000-0000000f2a01', '00000000-0000-0000-0000-0000000f1a00', null, 'owner', 'owner') on conflict do nothing;
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source) values ('00000000-0000-0000-0000-0000000f3a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', 'Cliente', '9990000001', 100, 'pending', '[]'::jsonb, 'voice') on conflict do nothing;

\echo '--- 1. reclamar pone dueno y vencimiento, y cuenta el intento ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'pendiente', 'activo', '{}'::jsonb);
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'activo') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_reclamar_envio(null, 10, 120) where estado = 'enviada' and intentos = 1 and reclamo_token is not null and reclamo_vence_en = now() + interval '120 seconds';
rollback;

\echo '--- 2. NEGATIVO: una comanda en vuelo no se reclama otra vez, ni pedida por id ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'activo') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_reclamar_envio('00000000-0000-0000-0000-0000000f4a01', 1, 120);
rollback;

\echo '--- 3. NEGATIVO: una comanda VENCIDA tampoco se reclama (seria reenviarla a ciegas) ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '5 minutes', '00000000-0000-0000-0000-0000000f5a01', now() - interval '1 second');
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'activo') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_reclamar_envio('00000000-0000-0000-0000-0000000f4a01', 1, 120);
rollback;

\echo '--- 4. NEGATIVO: con la bandera apagada no se reclama ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'pendiente', 'activo', '{}'::jsonb);
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'apagado') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_reclamar_envio(null, 10, 120);
rollback;

\echo '--- 5. NEGATIVO: sin fila de bandera no se reclama ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'pendiente', 'activo', '{}'::jsonb);
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_reclamar_envio(null, 10, 120);
rollback;

\echo '--- 6. el dueno cierra su intento con el folio y suelta el reclamo ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'confirmada', 'T1-1', null, null);
reset role;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_outbox where estado = 'confirmada' and folio = 'T1-1' and reclamo_token is null and reclamo_vence_en is null;
rollback;

\echo '--- 7. NEGATIVO: otro dueno no puede cerrar el intento ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a02', 'confirmada', 'T1-1', null, null)::int as deberia_ser_0;
rollback;

\echo '--- 8. NEGATIVO: y no cambia nada ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a02', 'fallida', null, 'x', now());
reset role;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_outbox where estado = 'enviada' and reclamo_token = '00000000-0000-0000-0000-0000000f5a01';
rollback;

\echo '--- 9. NEGATIVO: sin dueno se rechaza ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', null, 'confirmada', 'T1-1', null, null) as should_fail;
rollback;

\echo '--- 10. NEGATIVO: confirmada sin folio se rechaza ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'confirmada', ' ', null, null) as should_fail;
rollback;

\echo '--- 11. NEGATIVO: fallida sin proximo intento se rechaza ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'fallida', null, 'x', null) as should_fail;
rollback;

\echo '--- 12. NEGATIVO: estado destino fuera de la maquina de estados ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'capturada_manual', null, null, null) as should_fail;
rollback;

\echo '--- 13. un envio vencido pasa a revision humana y se devuelve para avisar ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '5 minutes', '00000000-0000-0000-0000-0000000f5a01', now() - interval '1 second');
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'activo') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_vencer_envios() where estado = 'captura_manual' and ultimo_error = 'por_confirmar:sin_respuesta' and folio is null;
rollback;

\echo '--- 14. tambien con la bandera apagada: un envio en duda no se queda escondido ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '5 minutes', '00000000-0000-0000-0000-0000000f5a01', now() - interval '1 second');
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'apagado') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_vencer_envios();
rollback;

\echo '--- 15. NEGATIVO: un envio vigente no se toca ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_vencer_envios();
rollback;

\echo '--- 16. una comanda que reclamo el codigo anterior (sin vencimiento) vence a los 120 s ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '121 seconds');
set local role authenticated;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_vencer_envios();
rollback;

\echo '--- 17. y no antes ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '60 seconds');
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_vencer_envios();
rollback;

\echo '--- 18. NEGATIVO: el dueno que llega tarde ya no puede cerrar ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '5 minutes', '00000000-0000-0000-0000-0000000f5a01', now() - interval '1 second');
set local role authenticated;
select count(*) from restaurantes.pos_comanda_vencer_envios();
select restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'confirmada', 'T1-1', null, null)::int as deberia_ser_0;
rollback;

\echo '--- 19. la funcion del codigo anterior tampoco reenvia un envio vencido ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '5 minutes', '00000000-0000-0000-0000-0000000f5a01', now() - interval '1 second');
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'activo') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_0 from restaurantes.pos_comanda_reclamar(null, 10, 120);
rollback;

\echo '--- 20. la funcion del codigo anterior sigue tomando las pendientes ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'pendiente', 'activo', '{}'::jsonb);
insert into restaurantes.softrestaurant_config (organization_id, modo) values ('00000000-0000-0000-0000-0000000f1a00', 'activo') on conflict (organization_id) do update set modo = excluded.modo;
set local role authenticated;
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_reclamar(null, 10, 120) where estado = 'enviada';
rollback;

\echo '--- 21. el staff puede capturar a mano una comanda por confirmar ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now() - interval '5 minutes', '00000000-0000-0000-0000-0000000f5a01', now() - interval '1 second');
set local role authenticated;
select count(*) from restaurantes.pos_comanda_vencer_envios();
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
select count(*)::int as deberia_ser_1 from restaurantes.pos_comanda_marcar_capturada('00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f4a01', 'ya estaba en el punto de venta') where estado = 'capturada_manual';
rollback;

\echo '--- 22. NEGATIVO: una persona, aunque sea owner, no puede usar pos_comanda_reclamar_envio ---'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
select 1 as should_fail from restaurantes.pos_comanda_reclamar_envio(null, 10, 120);
rollback;

\echo '--- 23. ANON: sin EXECUTE sobre pos_comanda_reclamar_envio ---'
begin;
set local role anon;
select 1 as should_fail from restaurantes.pos_comanda_reclamar_envio(null, 10, 120);
rollback;

\echo '--- 24. NEGATIVO: una persona, aunque sea owner, no puede usar pos_comanda_cerrar_envio ---'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
select 1 as should_fail from restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'confirmada', 'T1-1', null, null);
rollback;

\echo '--- 25. ANON: sin EXECUTE sobre pos_comanda_cerrar_envio ---'
begin;
set local role anon;
select 1 as should_fail from restaurantes.pos_comanda_cerrar_envio('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f5a01', 'confirmada', 'T1-1', null, null);
rollback;

\echo '--- 26. NEGATIVO: una persona, aunque sea owner, no puede usar pos_comanda_vencer_envios ---'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
select 1 as should_fail from restaurantes.pos_comanda_vencer_envios();
rollback;

\echo '--- 27. ANON: sin EXECUTE sobre pos_comanda_vencer_envios ---'
begin;
set local role anon;
select 1 as should_fail from restaurantes.pos_comanda_vencer_envios();
rollback;

\echo '--- 28. NEGATIVO: una persona, aunque sea owner, no puede usar pos_comanda_reclamar ---'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
select 1 as should_fail from restaurantes.pos_comanda_reclamar(null, 10, 120);
rollback;

\echo '--- 29. ANON: sin EXECUTE sobre pos_comanda_reclamar ---'
begin;
set local role anon;
select 1 as should_fail from restaurantes.pos_comanda_reclamar(null, 10, 120);
rollback;

\echo '--- 30. NEGATIVO: el panel no puede leer el dueno del reclamo ---'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
select reclamo_token as should_fail from restaurantes.pos_comanda_outbox;
rollback;

\echo '--- 31. NEGATIVO: ni escribirlo ---'
begin;
insert into restaurantes.pos_comanda_outbox (id, organization_id, property_id, order_id, idempotency_key, estado, modo, payload, reclamada_en, reclamo_token, reclamo_vence_en) values ('00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f1a00', '00000000-0000-0000-0000-0000000f1a01', '00000000-0000-0000-0000-0000000f3a01', 'llave', 'enviada', 'activo', '{}'::jsonb, now(), '00000000-0000-0000-0000-0000000f5a01', now() + interval '1 minute');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f2a01', true);
update restaurantes.pos_comanda_outbox set reclamo_token = null returning 1 as should_fail;
rollback;

\echo '--- 32. NEGATIVO: limite y vencimiento acotados ---'
begin;
set local role authenticated;
select 1 as should_fail from restaurantes.pos_comanda_reclamar_envio(null, 201, 120);
rollback;
