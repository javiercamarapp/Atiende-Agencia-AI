-- Verifica, contra Postgres REAL (GRANT + auth.uid() reales, datos sembrados), la migracion
-- packages/db/migrations/0049_superadmin_fichas_agente.sql (fichas de agente y Model Ops de la consola de superadmin,
-- SA-L-09 y SA-L-10): las 3 funciones core.get_fichas_*_for_superadmin que quedan (documentos extraidos de licitaciones
-- y conciliados de despachos se quitaron con sus verticales, migracion 0105).
--
--   A) Cada funcion AGREGA bien sobre datos sembrados (positivo): documentos y requisitos extraidos por el LLM
--      (los invalidados y los extraidos por regla NO cuentan), movimientos conciliados vigentes por origen (un match
--      deshecho no cuenta) y sugerencias, minutos y costo de voz por vertical (segundos / 60 y minutos), serie diaria
--      por rol y costo por rol, proveedor, modelo y carril (lo anterior al rango queda fuera).
--   B) (Fuente ausente de licitaciones/despachos: se retiro con esas funciones, migracion 0105.)
--   C) Rechazo (negativo): staff normal (que ademas tiene datos propios), un uid que no coincide con p_caller_id y la
--      sesion de sistema (auth.uid() null) reciben CERO filas de cada funcion; anon no tiene EXECUTE (error).
--      Cross-tenant: el staff normal no lee directo core.llm_usage_daily ni core.usage_cost_event (permission denied).
--   D) Rangos invalidos (22023).
--
-- Convenciones del gate (scripts/verify-real-postgres-ci/run-gate.mjs): cada escenario es un begin/rollback propio; el
-- alias `should_fail` marca un escenario que debe terminar en ERROR; el alias deberia_ser_N exige que la ultima fila
-- valga N. Sesion de SISTEMA = rol authenticated con request.jwt.claim.sub vacio.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status) values
  ('00000000-0000-0000-0000-0000000f9001', 'restaurantes', 'Fichas R1', 'org-fichas-r1', 'active'),
  ('00000000-0000-0000-0000-0000000f9002', 'licitaciones', 'Fichas L1', 'org-fichas-l1', 'active'),
  ('00000000-0000-0000-0000-0000000f9003', 'despachos', 'Fichas D1', 'org-fichas-d1', 'active'),
  ('00000000-0000-0000-0000-0000000f9004', 'citas', 'Fichas C1', 'org-fichas-c1', 'active')
on conflict do nothing;
insert into core.property (id, organization_id, vertical, name) values
  ('00000000-0000-0000-0000-0000000f9011', '00000000-0000-0000-0000-0000000f9003', 'despachos', 'Cliente D1')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000f9100', 'sa-fichas@example.com', 'Superadmin Fichas', 'seed'),
  ('00000000-0000-0000-0000-0000000f9102', 'staff-fichas@example.com', 'Staff normal Fichas', 'seed')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000f9100') on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000f9102', '00000000-0000-0000-0000-0000000f9001', null, 'owner', 'staff')
on conflict do nothing;

-- Voz: restaurantes 120 s + 3 min = 5 min; citas 60 s = 1 min. El evento de whatsapp no cuenta como voz.
insert into core.usage_cost_event (organization_id, vertical, occurred_at, categoria, proveedor, unidad, cantidad, costo_micro_usd, ref_tipo, ref_id) values
  ('00000000-0000-0000-0000-0000000f9001', 'restaurantes', timestamptz '2026-10-01 10:00:00-06', 'voz', 'eleven', 'segundo', 120, 300000, 'verify', 'fichas-voz-1'),
  ('00000000-0000-0000-0000-0000000f9001', 'restaurantes', timestamptz '2026-10-01 11:00:00-06', 'voz', 'eleven', 'minuto', 3, 450000, 'verify', 'fichas-voz-2'),
  ('00000000-0000-0000-0000-0000000f9004', 'citas', timestamptz '2026-10-01 12:00:00-06', 'voz', 'eleven', 'segundo', 60, 150000, 'verify', 'fichas-voz-3'),
  ('00000000-0000-0000-0000-0000000f9001', 'restaurantes', timestamptz '2026-10-01 13:00:00-06', 'whatsapp', 'meta', 'mensaje', 1, 5000, 'verify', 'fichas-wa-1');

-- Gasto de LLM: dos modelos y dos carriles para whatsapp_agent, un escalado, un extractor y un registro de julio (fuera de rango).
insert into core.llm_usage_daily (organization_id, usage_date, vertical, role, provider_id, model, lane, tokens_in, tokens_out, cost_micro_usd, call_count, fallback_call_count) values
  ('00000000-0000-0000-0000-0000000f9001', '2026-09-30', 'restaurantes', 'restaurantes:whatsapp_agent', 'prov-a', 'm1', 'interactive', 100, 50, 2000000, 4, 1),
  ('00000000-0000-0000-0000-0000000f9001', '2026-10-01', 'restaurantes', 'restaurantes:whatsapp_agent', 'prov-a', 'm1', 'interactive', 20, 10, 1000000, 3, 0),
  ('00000000-0000-0000-0000-0000000f9001', '2026-10-01', 'restaurantes', 'restaurantes:whatsapp_agent', 'prov-b', 'm2', 'batch', 10, 5, 400000, 2, 2),
  ('00000000-0000-0000-0000-0000000f9001', '2026-10-01', 'restaurantes', 'restaurantes:whatsapp_agent_escalated', 'prov-a', 'm1', 'interactive', 7, 3, 500000, 1, 0),
  ('00000000-0000-0000-0000-0000000f9002', '2026-09-10', 'licitaciones', 'licitaciones:requirement_extractor', 'prov-a', 'm1', 'background', 30, 20, 300000, 5, 0),
  ('00000000-0000-0000-0000-0000000f9002', '2026-07-01', 'licitaciones', 'licitaciones:requirement_extractor', 'prov-a', 'm1', 'background', 5, 5, 100000, 1, 0);

-- ═══ A) Positivos con datos sembrados ═══

\echo 'A3. voz por vertical: restaurantes 5 min (120 s + 3 min), citas 1 min; el evento de whatsapp no es voz'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9100', true);
select ((select count(*) from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9100')) = 2 and (select minutos_voz = 5 and costo_micro_usd = 750000 and eventos = 2 from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9100') where vertical = 'restaurantes') and (select minutos_voz = 1 and costo_micro_usd = 150000 and eventos = 1 from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9100') where vertical = 'citas'))::int as deberia_ser_1;
rollback;

\echo 'A4. serie diaria por rol: 30-sep y 1-oct; el 1-oct suma los dos modelos de whatsapp_agent y separa el escalado'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9100', true);
select ((select count(*) from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01')) = 3 and (select llamadas = 4 and costo_micro_usd = 2000000 and fallbacks = 1 from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01') where dia = date '2026-09-30' and role = 'restaurantes:whatsapp_agent') and (select llamadas = 5 and costo_micro_usd = 1400000 and fallbacks = 2 from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01') where dia = date '2026-10-01' and role = 'restaurantes:whatsapp_agent') and (select llamadas = 1 and costo_micro_usd = 500000 and fallbacks = 0 from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01') where dia = date '2026-10-01' and role = 'restaurantes:whatsapp_agent_escalated'))::int as deberia_ser_1;
rollback;

\echo 'A5. costo por modelo y carril del 1-sep al 1-oct: 4 grupos (julio queda fuera), el de mayor costo primero'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9100', true);
select ((select count(*) from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01')) = 4 and (select costo_micro_usd from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01') limit 1) = 3000000 and (select llamadas = 7 and fallbacks = 1 and tokens_in = 120 and tokens_out = 60 and lane = 'interactive' from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01') where role = 'restaurantes:whatsapp_agent' and model = 'm1') and (select llamadas = 2 and fallbacks = 2 and lane = 'batch' and provider_id = 'prov-b' from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01') where model = 'm2') and (select llamadas = 5 and lane = 'background' from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01') where role = 'licitaciones:requirement_extractor'))::int as deberia_ser_1;
rollback;



-- ═══ C) Rechazo: staff normal, uid que no coincide, sesion de sistema y anon ═══

\echo 'C3a. voz por vertical: staff normal (con datos propios) recibe CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as deberia_ser_0 from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9102');
rollback;

\echo 'C3b. voz por vertical: caller-binding, p_caller_id de un superadmin pero auth.uid() de OTRO -> CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as deberia_ser_0 from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9100');
rollback;

\echo 'C3c. voz por vertical: sesion de sistema (auth.uid() null) -> CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as deberia_ser_0 from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9100');
rollback;

\echo 'C3d. voz por vertical: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.get_fichas_voz_por_vertical_for_superadmin('00000000-0000-0000-0000-0000000f9100');
rollback;

\echo 'C4a. serie diaria: staff normal (con datos propios) recibe CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as deberia_ser_0 from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9102', date '2026-09-30', date '2026-10-01');
rollback;

\echo 'C4b. serie diaria: caller-binding, p_caller_id de un superadmin pero auth.uid() de OTRO -> CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as deberia_ser_0 from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01');
rollback;

\echo 'C4c. serie diaria: sesion de sistema (auth.uid() null) -> CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as deberia_ser_0 from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01');
rollback;

\echo 'C4d. serie diaria: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-30', date '2026-10-01');
rollback;

\echo 'C5a. modelos por rol: staff normal (con datos propios) recibe CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as deberia_ser_0 from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9102', date '2026-09-01', date '2026-10-01');
rollback;

\echo 'C5b. modelos por rol: caller-binding, p_caller_id de un superadmin pero auth.uid() de OTRO -> CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as deberia_ser_0 from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01');
rollback;

\echo 'C5c. modelos por rol: sesion de sistema (auth.uid() null) -> CERO filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as deberia_ser_0 from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01');
rollback;

\echo 'C5d. modelos por rol: anon no tiene EXECUTE -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-09-01', date '2026-10-01');
rollback;

\echo 'C6a. cross-tenant: el staff normal no lee directo core.llm_usage_daily -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as should_fail from core.llm_usage_daily;
rollback;

\echo 'C6b. cross-tenant: el staff normal no lee directo core.usage_cost_event -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9102', true);
select count(*) as should_fail from core.usage_cost_event;
rollback;

-- ═══ D) Rangos invalidos (22023) ═══

\echo 'D1. serie diaria: rango de mas de 400 dias -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9100', true);
select count(*) as should_fail from core.get_fichas_actividad_diaria_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2024-01-01', date '2026-10-01');
rollback;

\echo 'D2. costo por modelo: rango invertido -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000f9100', true);
select count(*) as should_fail from core.get_fichas_modelos_por_rol_for_superadmin('00000000-0000-0000-0000-0000000f9100', date '2026-10-02', date '2026-10-01');
rollback;
