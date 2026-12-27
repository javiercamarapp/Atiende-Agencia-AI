-- Verifica contra Postgres REAL la migracion packages/db/migrations/0118_whatsapp_plantillas_automaticas.sql.
--   S) solo sistema: staff (dueno) y anon rechazados en cada funcion; tablas sin acceso directo.
--   R) registrar: idempotente, una WABA nunca queda en dos organizaciones, ERROR vuelve a POR_ENVIAR.
--   P) aplicar: solo plantillas conocidas, activa core.whatsapp_plantilla, exige todas las WABA, no pisa una plantilla hecha a mano.
--   M) reactivacion_promo: escribe el nombre solo si estaba vacio y nunca enciende campanas.
--   T) turno de la tarea programada · D) desconexion · A) rastro del superadmin.
-- Convenciones del gate (scripts/verify-real-postgres-ci/run-gate.mjs): cada escenario es un begin/rollback; `should_fail` debe terminar en ERROR;
-- deberia_ser_N exige que la ultima fila valga N. Sesion de SISTEMA = rol authenticated con request.jwt.claim.sub vacio.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000fa000', 'restaurantes', 'Org A plantillas', 'org-pa-a', 'active'),
  ('00000000-0000-0000-0000-0000000fa001', 'restaurantes', 'Org B plantillas', 'org-pa-b', 'active')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000fa100', 'sa-pa@example.com', 'Superadmin PA', 'seed'),
  ('00000000-0000-0000-0000-0000000fa102', 'owner-pa@example.com', 'Owner de A', 'seed'),
  ('00000000-0000-0000-0000-0000000fa103', 'finanzas-pa@example.com', 'Finanzas PA', 'seed')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000fa100'), ('00000000-0000-0000-0000-0000000fa103') on conflict do nothing;
insert into core.cfo_zone_role (staff_user_id, rol, assigned_by, reason) values
  ('00000000-0000-0000-0000-0000000fa103', 'finanzas', '00000000-0000-0000-0000-0000000fa100', 'Fixture: rol de solo lectura para la verificacion.') on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000fa102', '00000000-0000-0000-0000-0000000fa000', null, 'owner', 'staff') on conflict do nothing;

-- Ayudantes SOLO de esta verificacion (invoker: usan la identidad de quien llama).
create or replace function public.pa_registrar(p_org uuid, p_waba text) returns void language sql as $$
  select core.whatsapp_waba_registrar(p_org, p_waba, 'registro_integrado', false,
    '[{"nombre":"pedido_en_camino","evento":"order.en_camino","variables":["sucursal","folio","tiempo"]},{"nombre":"reactivacion_promo","evento":"marketing.reactivacion","variables":["promocion","codigo"]}]'::jsonb)
$$;
create or replace function public.pa_aplicar(p_waba text, p_nombre text, p_estado text, p_motivo text default null) returns bigint language sql as $$
  select count(*) from core.whatsapp_plantillas_aplicar(p_waba, jsonb_build_array(jsonb_build_object('nombre', p_nombre, 'estado', p_estado, 'motivo', p_motivo)))
$$;

\echo 'S1. registrar: el dueno con sesion no la alcanza -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001') as should_fail;
rollback;

\echo 'S2. registrar: anon -- RECHAZADO'
begin;
set local role anon;
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001') as should_fail;
rollback;

\echo 'S3. aplicar: el dueno con sesion no la alcanza -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED') as should_fail;
rollback;

\echo 'S4. aplicar: anon -- RECHAZADO'
begin;
set local role anon;
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED') as should_fail;
rollback;

\echo 'S5. tomar: el dueno con sesion no la alcanza -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select (select count(*) from core.whatsapp_plantillas_tomar_pendientes(5)) as should_fail;
rollback;

\echo 'S6. tomar: anon -- RECHAZADO'
begin;
set local role anon;
select (select count(*) from core.whatsapp_plantillas_tomar_pendientes(5)) as should_fail;
rollback;

\echo 'S7. desconectar: el dueno con sesion no la alcanza -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select core.whatsapp_waba_desconectar('700001') as should_fail;
rollback;

\echo 'S8. desconectar: anon -- RECHAZADO'
begin;
set local role anon;
select core.whatsapp_waba_desconectar('700001') as should_fail;
rollback;

\echo 'S9. estado: el dueno con sesion no la alcanza -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select (select count(*) from core.whatsapp_plantillas_estado('00000000-0000-0000-0000-0000000fa000')) as should_fail;
rollback;

\echo 'S10. estado: anon -- RECHAZADO'
begin;
set local role anon;
select (select count(*) from core.whatsapp_plantillas_estado('00000000-0000-0000-0000-0000000fa000')) as should_fail;
rollback;

\echo 'S11. whatsapp_waba: sin lectura directa (authenticated) -- RECHAZADO'
begin;
set local role authenticated;
select count(*) as should_fail from core.whatsapp_waba;
rollback;

\echo 'S12. whatsapp_waba: sin lectura directa (service_role) -- RECHAZADO'
begin;
set local role service_role;
select count(*) as should_fail from core.whatsapp_waba;
rollback;

\echo 'S13. whatsapp_waba: sin lectura directa (anon) -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.whatsapp_waba;
rollback;

\echo 'S14. whatsapp_plantilla_waba: sin lectura directa (authenticated) -- RECHAZADO'
begin;
set local role authenticated;
select count(*) as should_fail from core.whatsapp_plantilla_waba;
rollback;

\echo 'S15. whatsapp_plantilla_waba: sin lectura directa (service_role) -- RECHAZADO'
begin;
set local role service_role;
select count(*) as should_fail from core.whatsapp_plantilla_waba;
rollback;

\echo 'S16. whatsapp_plantilla_waba: sin lectura directa (anon) -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.whatsapp_plantilla_waba;
rollback;

\echo 'S17. recalcular es interna: ni la sesion de sistema la alcanza -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select core.whatsapp_plantillas_recalcular('00000000-0000-0000-0000-0000000fa000', array['pedido_en_camino']) as should_fail;
rollback;

\echo 'R1. registrar dos veces: 2 plantillas en borrador, sin duplicar -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
reset role;
select (select count(*) from core.whatsapp_plantilla where organization_id = '00000000-0000-0000-0000-0000000fa000' and estado = 'borrador' and creado_por is null)::int as deberia_ser_2;
rollback;

\echo 'R2. la WABA de A no se puede registrar en B -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa001', '700001') as should_fail;
rollback;

\echo 'R3. waba_id con letras -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', 'abc') as should_fail;
rollback;

\echo 'R4. reconectar vuelve a intentar las que Meta no acepto y conserva las aprobadas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select public.pa_aplicar('700001', 'reactivacion_promo', 'ERROR', 'META_100');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
reset role;
select (select count(*) from core.whatsapp_plantilla_waba where waba_id = '700001' and ((nombre = 'pedido_en_camino' and estado = 'APPROVED') or (nombre = 'reactivacion_promo' and estado = 'POR_ENVIAR' and motivo is null)))::int as deberia_ser_2;
rollback;

\echo 'P1. APPROVED activa la plantilla sola (la lee el despachador) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'PENDING');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa000', 'pedido_en_camino')::int as deberia_ser_1;
rollback;

\echo 'P2. PAUSED deja de usarse -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select public.pa_aplicar('700001', 'pedido_en_camino', 'PAUSED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa000', 'pedido_en_camino')::int as deberia_ser_0;
rollback;

\echo 'P3. repetir el mismo estado no reporta cambios (webhook reenviado) -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'REJECTED', 'INVALID_FORMAT');
select public.pa_aplicar('700001', 'pedido_en_camino', 'REJECTED', 'INVALID_FORMAT') as deberia_ser_0;
rollback;

\echo 'P4. una plantilla que no es del catalogo o una WABA desconocida no crea nada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'otra_plantilla', 'APPROVED') + public.pa_aplicar('799999', 'pedido_en_camino', 'APPROVED') as deberia_ser_0;
rollback;

\echo 'P5. con dos WABA, aprobada en una sola no basta -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700002');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa000', 'pedido_en_camino')::int as deberia_ser_0;
rollback;

\echo 'P6. con dos WABA, aprobada en ambas se activa -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700002');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select public.pa_aplicar('700002', 'pedido_en_camino', 'APPROVED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa000', 'pedido_en_camino')::int as deberia_ser_1;
rollback;

\echo 'P7. la aprobacion de A no activa nada en B -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa001', '700003');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa001', 'pedido_en_camino')::int as deberia_ser_0;
rollback;

\echo 'P8. un evento atendido con otra plantilla hecha a mano no se pisa -- OK'
begin;
insert into core.whatsapp_plantilla (organization_id, vertical, evento, nombre, estado) values ('00000000-0000-0000-0000-0000000fa000', 'restaurantes', 'order.en_camino', 'mi_plantilla', 'aprobada');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'REJECTED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa000', 'mi_plantilla')::int as deberia_ser_1;
rollback;

\echo 'P9. un estado inventado -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'LISTO') as should_fail;
rollback;

\echo 'P10. el motivo es un codigo, no texto libre -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'REJECTED', 'texto libre') as should_fail;
rollback;

\echo 'M1. reactivacion_promo aprobada: queda su nombre y las campanas siguen apagadas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'reactivacion_promo', 'APPROVED');
reset role;
select (select count(*) from restaurantes.marketing_config where organization_id = '00000000-0000-0000-0000-0000000fa000' and plantilla_nombre = 'reactivacion_promo' and not activo and tarifa_centavos is null)::int as deberia_ser_1;
rollback;

\echo 'M2. si el dueno ya eligio otra, se respeta -- OK'
begin;
insert into restaurantes.marketing_config (organization_id, plantilla_nombre) values ('00000000-0000-0000-0000-0000000fa000', 'la_mia');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'reactivacion_promo', 'APPROVED');
reset role;
select (select count(*) from restaurantes.marketing_config where organization_id = '00000000-0000-0000-0000-0000000fa000' and plantilla_nombre = 'la_mia')::int as deberia_ser_1;
rollback;

\echo 'M3. sin aprobar no escribe nada en marketing -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'reactivacion_promo', 'PENDING');
reset role;
select (select count(*) from restaurantes.marketing_config where organization_id = '00000000-0000-0000-0000-0000000fa000')::int as deberia_ser_0;
rollback;

\echo 'T1. con algo pendiente toma turno una sola vez -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select ((select count(*) from core.whatsapp_plantillas_tomar_pendientes(5)) * 10 + (select count(*) from core.whatsapp_plantillas_tomar_pendientes(5)));
select count(*) as deberia_ser_0 from core.whatsapp_plantillas_tomar_pendientes(5);
rollback;

\echo 'T2. sin nada pendiente no consulta la cuenta -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select public.pa_aplicar('700001', 'reactivacion_promo', 'REJECTED');
select count(*) as deberia_ser_0 from core.whatsapp_plantillas_tomar_pendientes(5);
rollback;

\echo 'T3. toma la cuenta pendiente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select count(*) as deberia_ser_1 from core.whatsapp_plantillas_tomar_pendientes(5);
rollback;

\echo 'D1. desconectar avisa una sola vez y deja de consultarse -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select core.whatsapp_waba_desconectar('700001');
select ((core.whatsapp_waba_desconectar('700001') is not null)::int + (select count(*) from core.whatsapp_plantillas_tomar_pendientes(5))) as deberia_ser_0;
rollback;

\echo 'D2. una WABA desconectada deja de contar para aprobar -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700001');
select public.pa_registrar('00000000-0000-0000-0000-0000000fa000', '700002');
select core.whatsapp_waba_desconectar('700002');
select public.pa_aplicar('700001', 'pedido_en_camino', 'APPROVED');
select core.whatsapp_plantilla_aprobada('00000000-0000-0000-0000-0000000fa000', 'pedido_en_camino')::int as deberia_ser_1;
rollback;

\echo 'A1. superadmin deja rastro -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa100', true);
select core.whatsapp_plantillas_registrar_accion('00000000-0000-0000-0000-0000000fa100', '00000000-0000-0000-0000-0000000fa000', 'plantillas_enviadas');
reset role;
select (select count(*) from core.whatsapp_meta_evento where organization_id = '00000000-0000-0000-0000-0000000fa000' and evento = 'plantillas_enviadas' and actor_user_id = '00000000-0000-0000-0000-0000000fa100')::int as deberia_ser_1;
rollback;

\echo 'A2. el dueno -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select core.whatsapp_plantillas_registrar_accion('00000000-0000-0000-0000-0000000fa102', '00000000-0000-0000-0000-0000000fa000', 'plantillas_enviadas') as should_fail;
rollback;

\echo 'A3. rol finanzas (solo lectura) -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa103', true);
select core.whatsapp_plantillas_registrar_accion('00000000-0000-0000-0000-0000000fa103', '00000000-0000-0000-0000-0000000fa000', 'plantillas_enviadas') as should_fail;
rollback;

\echo 'A4. caller-binding roto -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa102', true);
select core.whatsapp_plantillas_registrar_accion('00000000-0000-0000-0000-0000000fa100', '00000000-0000-0000-0000-0000000fa000', 'plantillas_enviadas') as should_fail;
rollback;

\echo 'A5. evento fuera de la lista -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000fa100', true);
select core.whatsapp_plantillas_registrar_accion('00000000-0000-0000-0000-0000000fa100', '00000000-0000-0000-0000-0000000fa000', 'numero_asignado') as should_fail;
rollback;

\echo 'A6. anon -- RECHAZADO'
begin;
set local role anon;
select core.whatsapp_plantillas_registrar_accion('00000000-0000-0000-0000-0000000fa100', '00000000-0000-0000-0000-0000000fa000', 'plantillas_enviadas') as should_fail;
rollback;

\echo 'Z1. todas las funciones nuevas fijan search_path -- OK'
begin;
select count(*) as deberia_ser_0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname in ('whatsapp_plantillas_recalcular','whatsapp_waba_registrar','whatsapp_plantillas_aplicar','whatsapp_plantillas_tomar_pendientes','whatsapp_waba_desconectar','whatsapp_plantillas_estado','whatsapp_plantillas_registrar_accion') and (not p.prosecdef or p.proconfig is null);
rollback;
