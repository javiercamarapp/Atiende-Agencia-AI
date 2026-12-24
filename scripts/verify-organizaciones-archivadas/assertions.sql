-- Verifica, contra Postgres REAL, packages/db/migrations/0109_organizaciones_archivadas.sql,
-- packages/db/migrations/0110_lecturas_plataforma_sin_archivadas.sql, 0111, 0112 y
-- packages/domain-restaurantes/migrations/195_crons_sin_organizaciones_archivadas.sql.
--
--   G) 0111 y 0112: cuentas archivadas de otro giro con nombre neutro, CHECK de vertical, funciones sin otros giros y tablero CFO. Se aplican los
--      archivos reales de migracion dentro de la transaccion del escenario.
--   B) Invariante: archivada implica suspendida.
--   P) Cada lectura de plataforma muestra la vigente (1) y no la archivada (0), con los mismos datos sembrados en ambas; al
--      desarchivar vuelve a aparecer (reversible).
--   S) Sesion: la membresia archivada no llega; el resto si.
--   C) Tareas programadas: la archivada no genera trabajo.
--   N) Negativos: staff que no es superadmin, sesion de sistema, uid ajeno y anon.
--
-- Convenciones del gate (scripts/verify-real-postgres-ci/run-gate.mjs): begin/rollback por escenario; deberia_ser_N; should_fail.
\set ON_ERROR_STOP off
\pset pager off

insert into core.organization (id, vertical, name, slug, status, archived_at) values
  ('00000000-0000-0000-0000-0000000c9001', 'restaurantes', 'Vigente 0109', 'vigente-0109', 'active', null),
  ('00000000-0000-0000-0000-0000000c9002', 'restaurantes', 'Archivada 0109', 'archivada-0109', 'suspended', now())
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000c9100', 'sa-0109@example.com', 'Superadmin 0109', 'seed'),
  ('00000000-0000-0000-0000-0000000c9101', 'staff-0109@example.com', 'Staff 0109', 'seed')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000c9100') on conflict do nothing;
insert into core.plan (id, nombre, vertical, asientos_incluidos) values ('plan-0109', 'Plan 0109', 'restaurantes', 1) on conflict do nothing;
insert into core.property (id, organization_id, name, status)
  select ('00000000-0000-0000-0000-0000000c90' || case when o.slug = 'vigente-0109' then '11' else '12' end)::uuid, o.id, 'Sucursal ' || o.slug, 'active'
    from core.organization o where o.slug in ('vigente-0109', 'archivada-0109') on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role)
  select '00000000-0000-0000-0000-0000000c9101', o.id, null, 'owner', 'owner' from core.organization o where o.slug in ('vigente-0109', 'archivada-0109') on conflict do nothing;
insert into restaurantes.branch_detail (property_id, organization_id, slug)
  select p.id, p.organization_id, 'suc-' || right(p.id::text, 2) from core.property p where p.organization_id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002') on conflict do nothing;
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, items, created_at)
  select p.organization_id, p.id, 'Cliente', '+520001090001', 100, 'entregado', '[]'::jsonb, timestamptz '2026-12-10 12:00:00-06' from core.property p where p.organization_id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');
insert into restaurantes.whatsapp_conversations (organization_id, phone, property_id, status, created_at, updated_at)
  select p.organization_id, '+520001090001', p.id, 'completed', timestamptz '2026-12-10 12:00:00-06', timestamptz '2026-12-10 12:00:00-06' from core.property p where p.organization_id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');
insert into restaurantes.repartidor_perfil_privado (organization_id, user_id, licencia_numero, licencia_vigencia)
  select o.id, '00000000-0000-0000-0000-0000000c9101', 'LIC-0109', current_date + 5 from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002') on conflict do nothing;
insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values ('00000000-0000-0000-0000-0000000c9001', '1090001'), ('00000000-0000-0000-0000-0000000c9002', '1090002') on conflict do nothing;
insert into restaurantes.data_rights_requests (organization_id, customer_phone, right_type)
  select o.id, '+520001090001', 'acceso' from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');
insert into core.llm_usage_daily (organization_id, usage_date, vertical, role, provider_id, model, lane, tokens_in, tokens_out, cost_micro_usd, call_count)
  select o.id, date '2026-12-10', 'restaurantes', 'restaurantes:whatsapp_agent', 'prov', 'm1', 'interactive', 10, 5, 1000, 1 from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');
insert into core.organization_plan (organization_id, plan_id) values ('00000000-0000-0000-0000-0000000c9001', 'plan-0109'), ('00000000-0000-0000-0000-0000000c9002', 'plan-0109') on conflict do nothing;
insert into core.plan_assignment_request (organization_id, plan_id, motivo, creado_por)
  select o.id, 'plan-0109', 'Solicitud de prueba de la 0109', '00000000-0000-0000-0000-0000000c9100' from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');
insert into core.customer_contract_version (id, contract_id, organization_id, version, vigente_desde, base_centavos, por_sucursal_centavos, sucursales_incluidas, bolsa_minutos, excedente_centavos_minuto, instalacion_centavos, descuento_bp, descuento_fijo_centavos, motivo, created_by)
  select o.id, o.id, o.id, 1, date '2026-12-01', 100, 0, 1, 0, 0, 0, 0, 0, 'Contrato de prueba de la 0109', '00000000-0000-0000-0000-0000000c9100' from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');
insert into core.billing_snapshot_monthly (organization_id, mes, vertical, org_status, sucursales_activas, mrr_razon)
  select o.id, date '2026-11-01', 'restaurantes', 'active', 1, 'sin_plan' from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002') on conflict do nothing;
insert into core.purge_run_log (organization_id, data_class, status)
  select o.id, (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok' from core.organization o where o.id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002');

-- Bloque G: los escenarios dejan la base como antes de la 0112 (sin el CHECK) y aplican los archivos REALES de migracion con \i (ruta desde la
-- raiz del repositorio, que es donde corre el gate). 'otro_giro' es un valor inventado: representa cualquier giro que no sea restaurantes.

\echo 'G1. 0112: las archivadas de otro giro quedan con nombre, slug y vertical neutros; la sucursal las sigue; siguen archivadas y suspendidas -- OK'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
select ((select array_agg(o.name || '|' || o.slug || '|' || o.vertical || '|' || o.status order by o.slug) from core.organization o
          where o.id in ('00000000-0000-0000-0000-0000000c9021', '00000000-0000-0000-0000-0000000c9022') and o.archived_at is not null)
        = array['Cuenta retirada 1|retirada-1|restaurantes|suspended', 'Cuenta retirada 2|retirada-2|restaurantes|suspended']
  and (select p.vertical from core.property p where p.id = '00000000-0000-0000-0000-0000000c9023') = 'restaurantes'
  and (select count(*) from core.organization o where o.slug in ('vigente-0109', 'archivada-0109') and o.name in ('Vigente 0109', 'Archivada 0109')) = 2
  and (select count(*) from core.purge_run_log l where l.organization_id = '00000000-0000-0000-0000-0000000c9021') = 1)::int as deberia_ser_1;
rollback;

\echo 'G2. 0112: idempotente (la segunda corrida no cambia nada) y salta un slug retirada-N ya ocupado -- OK'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
insert into core.organization (vertical, name, slug, status) values ('restaurantes', 'Ocupada', 'retirada-1', 'active');
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
select ((select array_agg(o.name || '|' || o.slug order by o.slug) from core.organization o where o.slug like 'retirada-%')
        = array['Ocupada|retirada-1', 'Cuenta retirada 2|retirada-2', 'Cuenta retirada 3|retirada-3'])::int as deberia_ser_1;
rollback;

\echo 'G3. 0112: guardia, una cuenta de otro giro SIN archivar detiene la migracion -- RECHAZADO'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9022';
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
select 1 as should_fail;
rollback;

\echo 'G4. 0112: no toca ninguna fila de la bitacora con cadena de hash y la cadena continua despues -- OK'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
insert into core.impersonation_session (id, actor_user_id, actor_email, organization_id, reason, started_at, expires_at) values
  ('00000000-0000-0000-0000-0000000c9024', '00000000-0000-0000-0000-0000000c9100', 'sa-0109@example.com', '00000000-0000-0000-0000-0000000c9021', 'Sesion de prueba de la 0112 con motivo largo.', now() - interval '5 minutes', now() + interval '10 minutes');
insert into core.impersonation_audit_log (session_id, event_type, actor_user_id, actor_email, organization_id, reason) values
  ('00000000-0000-0000-0000-0000000c9024', 'start', '00000000-0000-0000-0000-0000000c9100', 'sa-0109@example.com', '00000000-0000-0000-0000-0000000c9021', 'Sesion de prueba de la 0112 con motivo largo.');
create temporary table antes_0112 on commit drop as select l.* from core.impersonation_audit_log l;
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
insert into core.impersonation_audit_log (session_id, event_type, actor_user_id, actor_email, organization_id) values
  ('00000000-0000-0000-0000-0000000c9024', 'end', '00000000-0000-0000-0000-0000000c9100', 'sa-0109@example.com', '00000000-0000-0000-0000-0000000c9021');
select ((select count(*) from (select * from antes_0112 except select * from core.impersonation_audit_log) x) = 0
  and (select l.prev_hash from core.impersonation_audit_log l where l.session_id = '00000000-0000-0000-0000-0000000c9024' and l.event_type = 'end')
    = (select a.hash from antes_0112 a where a.session_id = '00000000-0000-0000-0000-0000000c9024')
  and (select l.hash = encode(sha256(convert_to('<genesis>|' || l.session_id || '|' || l.event_type || '|' || l.actor_user_id || '|' || coalesce(l.actor_email, '') || '|' || l.organization_id
         || '|' || coalesce(l.reason, '') || '|' || l.detail::text || '|' || l.occurred_at::text, 'UTF8')), 'hex')
       from core.impersonation_audit_log l where l.session_id = '00000000-0000-0000-0000-0000000c9024' and l.event_type = 'start'))::int as deberia_ser_1;
rollback;

\echo 'G5. 0112: con una fila historica de otro giro en la bitacora del chat, la conserva intacta y su CHECK queda NOT VALID; los demas se validan -- OK'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
alter table core.data_chat_query_log drop constraint data_chat_query_log_vertical_check;
insert into core.data_chat_query_log (organization_id, user_id, vertical, outcome) values ('00000000-0000-0000-0000-0000000c9021', '00000000-0000-0000-0000-0000000c9101', 'otro_giro', 'ok');
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
select ((select count(*) from core.data_chat_query_log l where l.vertical = 'otro_giro') = 1
  and (select array_agg(c.conrelid::regclass::text) from pg_constraint c where c.connamespace = 'core'::regnamespace and c.conname like '%\_vertical\_check' and not c.convalidated)
      = array['core.data_chat_query_log'])::int as deberia_ser_1;
rollback;

\echo 'G6. 0112: aun NOT VALID, la bitacora del chat rechaza filas nuevas de otro giro -- RECHAZADO'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
alter table core.data_chat_query_log drop constraint data_chat_query_log_vertical_check;
insert into core.data_chat_query_log (organization_id, user_id, vertical, outcome) values ('00000000-0000-0000-0000-0000000c9021', '00000000-0000-0000-0000-0000000c9101', 'otro_giro', 'ok');
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
do $x$
begin
  insert into core.data_chat_query_log (organization_id, user_id, vertical, outcome) values ('00000000-0000-0000-0000-0000000c9021', '00000000-0000-0000-0000-0000000c9101', 'otro_giro', 'ok');
  raise exception 'acepto una fila nueva de otro giro';
exception when check_violation then null;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'G7. los 13 CHECK de vertical admiten exactamente los valores vigentes y estan validados -- OK'
begin;
select count(*) as deberia_ser_13
  from (values ('organization', '{restaurantes}'), ('property', '{restaurantes}'), ('prospecto', '{restaurantes}'), ('usage_cost_event', '{restaurantes}'),
    ('plan', '{restaurantes}'), ('billing_snapshot_monthly', '{restaurantes}'), ('cerebro_taxonomia', '{restaurantes}'), ('onboarding_evento', '{restaurantes}'),
    ('llm_usage_daily', '{restaurantes,superadmin,plataforma,reportes}'), ('data_chat_conversation', '{restaurantes,plataforma}'),
    ('data_chat_query_log', '{restaurantes,plataforma}'), ('data_chat_feedback', '{restaurantes,plataforma}'), ('copiloto_pin', '{restaurantes,plataforma}')) as e(tabla, valores)
  join pg_constraint c on c.conrelid = ('core.' || e.tabla)::regclass and c.conname = e.tabla || '_vertical_check' and c.convalidated
   and pg_get_constraintdef(c.oid) = format('CHECK ((vertical = ANY (%L::text[])))', e.valores);
rollback;

\echo 'G8. una organizacion de otro giro no se puede crear -- RECHAZADO'
begin;
insert into core.organization (vertical, name, slug, status) values ('otro_giro', 'Otro', 'otro-giro-0112', 'trial') returning 1 as should_fail;
rollback;

\echo 'G9. el alta de un restaurante sigue funcionando: solicitud del superadmin, organizacion, sucursal con su vertical e invitacion del dueno -- OK'
begin;
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-0000000c9031', 'restaurantes', 'Nuevo', 'nuevo-0112', 'trial');
insert into core.property (organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9031', 'Centro', 'active');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select (((core.request_org_admin_action('00000000-0000-0000-0000-0000000c9100', 'alta', null, '{"vertical":"restaurantes","name":"Otro Nuevo","slug":"otro-nuevo-0112"}', 'Alta de prueba de la migracion 0112')).estado = 'pending')
  and exists (select 1 from core.superadmin_invite_staff('00000000-0000-0000-0000-0000000c9100', '00000000-0000-0000-0000-0000000c9031', 'dueno-0112@example.com', 'owner', null, repeat('a', 64), 'Invitacion de prueba de la 0112') i where i.platform_role = 'owner')
  and (select o.vertical from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100') o where o.slug = 'nuevo-0112') = 'restaurantes')::int as deberia_ser_1;
rollback;

\echo 'G10. las funciones de plataforma rechazan un giro distinto con 22023 -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
do $x$
declare n integer := 0;
begin
  begin perform core.request_org_admin_action('00000000-0000-0000-0000-0000000c9100', 'alta', null, '{"vertical":"otro_giro","name":"Otro","slug":"otro-0112"}', 'Alta de prueba de la migracion 0112'); exception when invalid_parameter_value then n := n + 1; end;
  begin perform core.superadmin_upsert_plan('00000000-0000-0000-0000-0000000c9100', 'plan-otro-0112', 'Plan otro', 'otro_giro', null, null, 0, true); exception when invalid_parameter_value then n := n + 1; end;
  begin perform core.save_cerebro_taxonomia_for_superadmin('00000000-0000-0000-0000-0000000c9100', 'otro_giro', '{}', null, null); exception when invalid_parameter_value then n := n + 1; end;
  begin perform core.superadmin_invite_staff('00000000-0000-0000-0000-0000000c9100', '00000000-0000-0000-0000-0000000c9001', 'x-0112@example.com', 'rol_de_otro_giro', null, repeat('b', 64), 'Invitacion de prueba de la 0112'); exception when invalid_parameter_value then n := n + 1; end;
  if n <> 4 then raise exception 'solo % de 4 rechazaron', n; end if;
end;
$x$;
select 1 as deberia_ser_1;
rollback;

\echo 'G11. tablero CFO: la archivada no aparece aunque su slug no empiece con demo- y la vigente si -- OK'
begin;
select ((select array_agg(distinct f.organization_slug) from core.cfo_org_rows(date '2026-12-01') f where f.organization_slug in ('vigente-0109', 'archivada-0109')) = array['vigente-0109']
  and (select array_agg(distinct f.organization_id) from core.cfo_uso_rows('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-01') f
        where f.organization_id in ('00000000-0000-0000-0000-0000000c9001', '00000000-0000-0000-0000-0000000c9002')) = array['00000000-0000-0000-0000-0000000c9001'::uuid])::int as deberia_ser_1;
rollback;

\echo 'G12. 0111 seguida de la 0112: borra la archivada sin bitacora, sus planes y taxonomias de otro giro; conserva la que tiene bitacora (ya neutra) y todo lo de restaurantes -- OK'
begin;
alter table core.organization drop constraint organization_vertical_check;
alter table core.property drop constraint property_vertical_check;
insert into core.organization (id, vertical, name, slug, status, archived_at, created_at) values
  ('00000000-0000-0000-0000-0000000c9021', 'otro_giro', 'Demo otro giro A', 'demo-otro-a', 'suspended', now(), timestamptz '2026-01-01'),
  ('00000000-0000-0000-0000-0000000c9022', 'otro_giro', 'Demo otro giro B', 'demo-otro-b', 'suspended', now(), timestamptz '2026-01-02');
insert into core.property (id, organization_id, name, status) values ('00000000-0000-0000-0000-0000000c9023', '00000000-0000-0000-0000-0000000c9021', 'Sede', 'active');
insert into core.purge_run_log (organization_id, data_class, status)
  select '00000000-0000-0000-0000-0000000c9021', (select min(k.data_class) from core.retention_class k where k.vertical = 'restaurantes'), 'ok';
alter table core.plan drop constraint plan_vertical_check;
alter table core.cerebro_taxonomia drop constraint cerebro_taxonomia_vertical_check;
insert into core.plan (id, nombre, vertical, asientos_incluidos) values ('plan-otro-giro', 'Plan otro', 'otro_giro', 1);
insert into core.cerebro_taxonomia (vertical, version, subtipos, rangos_tamano, senales, icp, objeciones, mensajes_base, contexto)
  select 'otro_giro', 1, t.subtipos, t.rangos_tamano, t.senales, t.icp, t.objeciones, t.mensajes_base, t.contexto from core.cerebro_taxonomia t where t.vertical = 'restaurantes' limit 1;
\i supabase/migrations/20240101001140_0111_borrar_cuentas_y_planes_de_otras_verticales.sql
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
select ((select count(*) from core.organization o where o.id = '00000000-0000-0000-0000-0000000c9022') = 0
  and (select o.slug from core.organization o where o.id = '00000000-0000-0000-0000-0000000c9021') = 'retirada-1'
  and (select count(*) from core.organization o where o.slug in ('vigente-0109', 'archivada-0109')) = 2
  and (select count(*) from core.plan where vertical <> 'restaurantes') = 0 and exists (select 1 from core.plan where id = 'plan-0109')
  and (select count(*) from core.cerebro_taxonomia where vertical <> 'restaurantes') = 0 and exists (select 1 from core.cerebro_taxonomia))::int as deberia_ser_1;
rollback;

\echo 'G13. ensure_demo_access_for_superadmin ya no existe; el tope de sucursales es 50 y el conteo de accesos de emergencia es 0 -- OK'
begin;
select ((select count(*) from pg_proc p where p.pronamespace = 'core'::regnamespace and p.proname = 'ensure_demo_access_for_superadmin') = 0
  and core.propiedad_tope_por_organizacion('restaurantes') = 50
  and core.count_break_glass_abiertos_for_system(now() - interval '1 day', now()) = 0)::int as deberia_ser_1;
rollback;

\echo 'G14. las 10 funciones redefinidas conservan sus permisos: 6 con security definer y EXECUTE para authenticated, 4 internas sin EXECUTE; ninguna para anon -- OK'
begin;
select ((select count(*) from pg_proc p where p.pronamespace = 'core'::regnamespace and p.prosecdef and p.proconfig::text like '%search_path=%'
          and not has_function_privilege('anon', p.oid, 'EXECUTE') and has_function_privilege('authenticated', p.oid, 'EXECUTE')
          and p.proname in ('copiloto_pin_create', 'count_break_glass_abiertos_for_system', 'request_org_admin_action', 'save_cerebro_taxonomia_for_superadmin', 'superadmin_invite_staff', 'superadmin_upsert_plan')) = 6
  and (select count(*) from pg_proc p where p.pronamespace = 'core'::regnamespace and p.proconfig::text like '%search_path=%'
          and not has_function_privilege('anon', p.oid, 'EXECUTE') and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
          and p.proname in ('org_onboarding_pasos', 'propiedad_tope_por_organizacion', 'cfo_org_rows', 'cfo_uso_rows')) = 4)::int as deberia_ser_1;
rollback;

\echo 'B1. una archivada no se puede reactivar sin desarchivarla -- RECHAZADO'
begin;
update core.organization set status = 'active' where id = '00000000-0000-0000-0000-0000000c9002' returning id as should_fail;
rollback;

\echo 'B2. no se puede archivar una vigente sin suspenderla -- RECHAZADO'
begin;
update core.organization set archived_at = now() where id = '00000000-0000-0000-0000-0000000c9001' returning id as should_fail;
rollback;

\echo 'B3. el staff no puede escribir archived_at -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9101', true);
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002' returning id as should_fail;
rollback;

\echo 'P1a. list_all_organizations: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P1b. list_all_organizations: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P2a. count_staff_by_organization: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.count_staff_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.count_staff_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P2b. count_staff_by_organization: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.count_staff_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.count_staff_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P3a. cost_margin_report: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_cost_margin_report_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_cost_margin_report_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P3b. cost_margin_report: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_cost_margin_report_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_cost_margin_report_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P4a. operaciones_por_organizacion: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P4b. operaciones_por_organizacion: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P5a. orgs_metricas: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_orgs_metricas_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_orgs_metricas_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P5b. orgs_metricas: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_orgs_metricas_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_orgs_metricas_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-24') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P6a. orgs_onboarding_resumen: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_orgs_onboarding_resumen_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_orgs_onboarding_resumen_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P6b. orgs_onboarding_resumen: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_orgs_onboarding_resumen_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_orgs_onboarding_resumen_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P7a. llm_usage_by_organization: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P7b. llm_usage_by_organization: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P8a. llm_usage_by_org_role_month: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_llm_usage_by_org_role_month_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_llm_usage_by_org_role_month_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P8b. llm_usage_by_org_role_month: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.get_llm_usage_by_org_role_month_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.get_llm_usage_by_org_role_month_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P9a. organization_billing: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_organization_billing_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_organization_billing_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P9b. organization_billing: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_organization_billing_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_organization_billing_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P10a. billing_snapshots: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_billing_snapshots_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-11-01', date '2026-11-30') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_billing_snapshots_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-11-01', date '2026-11-30') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P10b. billing_snapshots: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_billing_snapshots_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-11-01', date '2026-11-30') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_billing_snapshots_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-11-01', date '2026-11-30') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P11a. message_usage: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.superadmin_list_message_usage('00000000-0000-0000-0000-0000000c9100', 500) x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.superadmin_list_message_usage('00000000-0000-0000-0000-0000000c9100', 500) x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P11b. message_usage: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.superadmin_list_message_usage('00000000-0000-0000-0000-0000000c9100', 500) x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.superadmin_list_message_usage('00000000-0000-0000-0000-0000000c9100', 500) x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P12a. customer_contracts: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P12b. customer_contracts: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P13a. plan_assignments: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_plan_assignments_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_plan_assignments_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P13b. plan_assignments: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.list_plan_assignments_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.list_plan_assignments_for_superadmin('00000000-0000-0000-0000-0000000c9100') x where x.organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P14a. platform_list_arco_requests: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.platform_list_arco_requests('00000000-0000-0000-0000-0000000c9100', false, false, 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.platform_list_arco_requests('00000000-0000-0000-0000-0000000c9100', false, false, 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P14b. platform_list_arco_requests: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.platform_list_arco_requests('00000000-0000-0000-0000-0000000c9100', false, false, 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.platform_list_arco_requests('00000000-0000-0000-0000-0000000c9100', false, false, 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P15a. platform_privacy_overview: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.platform_privacy_overview('00000000-0000-0000-0000-0000000c9100', 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.platform_privacy_overview('00000000-0000-0000-0000-0000000c9100', 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P15b. platform_privacy_overview: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.platform_privacy_overview('00000000-0000-0000-0000-0000000c9100', 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.platform_privacy_overview('00000000-0000-0000-0000-0000000c9100', 200, 0) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P16a. platform_list_purge_runs: muestra la vigente y no la archivada -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.platform_list_purge_runs('00000000-0000-0000-0000-0000000c9100', 200, null) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.platform_list_purge_runs('00000000-0000-0000-0000-0000000c9100', 200, null) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9002') = 0)::int as deberia_ser_1;
rollback;

\echo 'P16b. platform_list_purge_runs: desarchivada vuelve a aparecer -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select count(*) from core.platform_list_purge_runs('00000000-0000-0000-0000-0000000c9100', 200, null) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9001') = 1 and (select count(*) from core.platform_list_purge_runs('00000000-0000-0000-0000-0000000c9100', 200, null) x where x.out_organization_id = '00000000-0000-0000-0000-0000000c9002') = 1)::int as deberia_ser_1;
rollback;

\echo 'P12c. customer_contracts con el id de la archivada tampoco la devuelve -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select count(*) as deberia_ser_0 from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9100', '00000000-0000-0000-0000-0000000c9002');
rollback;

\echo 'T1a. consola_organizaciones: el total cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select sum(total) from core.get_consola_organizaciones_for_superadmin('00000000-0000-0000-0000-0000000c9100')) = 1)::int as deberia_ser_1;
rollback;

\echo 'T1b. consola_organizaciones: desarchivada vuelve a contar -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select sum(total) from core.get_consola_organizaciones_for_superadmin('00000000-0000-0000-0000-0000000c9100')) = 2)::int as deberia_ser_1;
rollback;

\echo 'T2a. consola_alcance sucursales: el total cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select sucursales_activas from core.get_consola_alcance_for_superadmin('00000000-0000-0000-0000-0000000c9100')) = 1)::int as deberia_ser_1;
rollback;

\echo 'T2b. consola_alcance sucursales: desarchivada vuelve a contar -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select sucursales_activas from core.get_consola_alcance_for_superadmin('00000000-0000-0000-0000-0000000c9100')) = 2)::int as deberia_ser_1;
rollback;

\echo 'T3a. consola_conversaciones_wa: el total cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select total from core.get_consola_conversaciones_wa_for_superadmin('00000000-0000-0000-0000-0000000c9100')) = 1)::int as deberia_ser_1;
rollback;

\echo 'T3b. consola_conversaciones_wa: desarchivada vuelve a contar -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select total from core.get_consola_conversaciones_wa_for_superadmin('00000000-0000-0000-0000-0000000c9100')) = 2)::int as deberia_ser_1;
rollback;

\echo 'T4a. consola_operaciones: el total cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select cantidad from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-10', date '2026-12-10') where dia is not null) = 1)::int as deberia_ser_1;
rollback;

\echo 'T4b. consola_operaciones: desarchivada vuelve a contar -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select cantidad from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-10', date '2026-12-10') where dia is not null) = 2)::int as deberia_ser_1;
rollback;

\echo 'T5a. consola_resueltas_sin_humano: el total cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select total from core.get_consola_resueltas_sin_humano_for_superadmin('00000000-0000-0000-0000-0000000c9100', timestamptz '2026-12-10 00:00:00-06', timestamptz '2026-12-11 00:00:00-06')) = 1)::int as deberia_ser_1;
rollback;

\echo 'T5b. consola_resueltas_sin_humano: desarchivada vuelve a contar -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select total from core.get_consola_resueltas_sin_humano_for_superadmin('00000000-0000-0000-0000-0000000c9100', timestamptz '2026-12-10 00:00:00-06', timestamptz '2026-12-11 00:00:00-06')) = 2)::int as deberia_ser_1;
rollback;

\echo 'T6a. list_plans (organizaciones por plan): el total cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select organizaciones from core.list_plans_for_superadmin('00000000-0000-0000-0000-0000000c9100') where id = 'plan-0109') = 1)::int as deberia_ser_1;
rollback;

\echo 'T6b. list_plans (organizaciones por plan): desarchivada vuelve a contar -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select ((select organizaciones from core.list_plans_for_superadmin('00000000-0000-0000-0000-0000000c9100') where id = 'plan-0109') = 2)::int as deberia_ser_1;
rollback;

\echo 'T7a. facturacion_agregado: sin suscripcion cuenta solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select ((select sin_suscripcion_total from core.get_facturacion_agregado_for_system(now() - interval '1 day', now())) = 1)::int as deberia_ser_1;
rollback;

\echo 'S1. la membresia archivada no llega a la sesion y la vigente si -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select ((select array_agg(m.slug) from core.find_memberships_by_user_id('00000000-0000-0000-0000-0000000c9101') m) = array['vigente-0109'])::int as deberia_ser_1;
rollback;

\echo 'S2. desarchivada vuelve a la sesion -- OK'
begin;
update core.organization set archived_at = null where id = '00000000-0000-0000-0000-0000000c9002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as deberia_ser_2 from core.find_memberships_by_user_id('00000000-0000-0000-0000-0000000c9101');
rollback;

\echo 'S5. resolucion por slug (consulta de findOrganizationBySlug): la archivada no se resuelve y la vigente si -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select ((select array_agg(o.slug) from core.organization o where o.slug in ('vigente-0109', 'archivada-0109') and o.vertical = 'restaurantes' and (to_jsonb(o) ->> 'archived_at') is null) = array['vigente-0109'])::int as deberia_ser_1;
rollback;

\echo 'C1. cierre del dia: solo la sucursal vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select ((select array_agg(x.organization_id) from restaurantes.cierre_sucursales_sistema() x) = array['00000000-0000-0000-0000-0000000c9001'::uuid])::int as deberia_ser_1;
rollback;

\echo 'C2. licencias por vencer: solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select ((select array_agg(x.organization_id) from restaurantes.licencias_por_vencer_sistema(30) x) = array['00000000-0000-0000-0000-0000000c9001'::uuid])::int as deberia_ser_1;
rollback;

\echo 'C3. propuestas por fecha especial: solo la vigente -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select ((select array_agg(distinct x.organization_id) from restaurantes.agente_propuestas_detectar(timestamptz '2026-12-20 12:01:00Z') x where x.tipo = 'fecha_especial') = array['00000000-0000-0000-0000-0000000c9001'::uuid])::int as deberia_ser_1;
rollback;

\echo 'C4. las cinco tareas programadas conservan el filtro de archivadas (voz y silencio se comprueban por su definicion) -- OK'
begin;
select ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'restaurantes' and p.proname in ('cierre_sucursales_sistema', 'licencias_por_vencer_sistema', 'whatsapp_silencio_candidatos', 'voz_alertas_evaluar_sistema', 'agente_propuestas_detectar') and p.prosrc like '%archived_at is not null%') = 5)::int as deberia_ser_1;
rollback;

\echo 'C5. restaurantes.whatsapp_silencio_candidatos() sigue corriendo en la sesion de sistema -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as deberia_ser_0 from restaurantes.whatsapp_silencio_candidatos();
rollback;

\echo 'C6. restaurantes.voz_alertas_evaluar_sistema() sigue corriendo en la sesion de sistema -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as deberia_ser_0 from restaurantes.voz_alertas_evaluar_sistema();
rollback;

\echo 'N1. un staff que no es superadmin recibe cero filas aunque pase el id del superadmin -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9101', true);
select ((select count(*) from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.count_staff_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.get_cost_margin_report_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01')) + (select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31', date '2026-12-24')) + (select count(*) from core.get_orgs_metricas_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-24')) + (select count(*) from core.get_orgs_onboarding_resumen_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31')) + (select count(*) from core.get_llm_usage_by_org_role_month_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-12-01', date '2026-12-31')) + (select count(*) from core.list_organization_billing_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.list_billing_snapshots_for_superadmin('00000000-0000-0000-0000-0000000c9100', date '2026-11-01', date '2026-11-30')) + (select count(*) from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.list_plan_assignments_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.platform_list_arco_requests('00000000-0000-0000-0000-0000000c9100', false, false, 200, 0)) + (select count(*) from core.platform_privacy_overview('00000000-0000-0000-0000-0000000c9100', 200, 0)) + (select count(*) from core.platform_list_purge_runs('00000000-0000-0000-0000-0000000c9100', 200, null)) + (select count(*) from core.get_consola_organizaciones_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.get_consola_alcance_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.get_consola_conversaciones_wa_for_superadmin('00000000-0000-0000-0000-0000000c9100')) + (select count(*) from core.list_plans_for_superadmin('00000000-0000-0000-0000-0000000c9100')))::int as deberia_ser_0;
rollback;

\echo 'N2. un staff que no es superadmin con su propio id tambien recibe cero filas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9101', true);
select ((select count(*) from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.count_staff_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.get_cost_margin_report_for_superadmin('00000000-0000-0000-0000-0000000c9101', date '2026-12-01')) + (select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000c9101', date '2026-12-01', date '2026-12-31', date '2026-12-24')) + (select count(*) from core.get_orgs_metricas_for_superadmin('00000000-0000-0000-0000-0000000c9101', date '2026-12-24')) + (select count(*) from core.get_orgs_onboarding_resumen_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.list_llm_usage_by_organization_for_superadmin('00000000-0000-0000-0000-0000000c9101', date '2026-12-01', date '2026-12-31')) + (select count(*) from core.get_llm_usage_by_org_role_month_for_superadmin('00000000-0000-0000-0000-0000000c9101', date '2026-12-01', date '2026-12-31')) + (select count(*) from core.list_organization_billing_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.list_billing_snapshots_for_superadmin('00000000-0000-0000-0000-0000000c9101', date '2026-11-01', date '2026-11-30')) + (select count(*) from core.list_customer_contracts_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.list_plan_assignments_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.platform_list_arco_requests('00000000-0000-0000-0000-0000000c9101', false, false, 200, 0)) + (select count(*) from core.platform_privacy_overview('00000000-0000-0000-0000-0000000c9101', 200, 0)) + (select count(*) from core.platform_list_purge_runs('00000000-0000-0000-0000-0000000c9101', 200, null)) + (select count(*) from core.get_consola_organizaciones_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.get_consola_alcance_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.get_consola_conversaciones_wa_for_superadmin('00000000-0000-0000-0000-0000000c9101')) + (select count(*) from core.list_plans_for_superadmin('00000000-0000-0000-0000-0000000c9101')))::int as deberia_ser_0;
rollback;

\echo 'N3. superadmin_list_message_usage rechaza a un staff que no es superadmin -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9101', true);
select count(*) as should_fail from core.superadmin_list_message_usage('00000000-0000-0000-0000-0000000c9101', 10);
rollback;

\echo 'N4. find_memberships_by_user_id rechaza a un usuario con sesion -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9101', true);
select count(*) as should_fail from core.find_memberships_by_user_id('00000000-0000-0000-0000-0000000c9101');
rollback;

\echo 'N6. las tareas programadas rechazan a un usuario con sesion -- RECHAZADO'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9101', true);
select count(*) as should_fail from restaurantes.cierre_sucursales_sistema();
rollback;

\echo 'N7. cross-tenant: el staff solo ve sus organizaciones; un superadmin sin membresia no ve filas directas -- OK'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000c9100', true);
select count(*) as deberia_ser_0 from core.organization;
rollback;

\echo 'N8. anon no lee core.organization -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.organization;
rollback;

\echo 'N9. las 29 funciones redefinidas: security definer, search_path fijo, sin EXECUTE para anon y con EXECUTE para authenticated -- OK'
begin;
select count(*) as deberia_ser_29 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('core', 'restaurantes') and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
   and not has_function_privilege('anon', p.oid, 'EXECUTE') and has_function_privilege('authenticated', p.oid, 'EXECUTE')
   and p.prosrc like '%archived_at%' and p.proname in (
   'find_memberships_by_user_id',
   'list_all_organizations_for_superadmin',
   'count_staff_by_organization_for_superadmin',
   'get_consola_organizaciones_for_superadmin',
   'get_consola_alcance_for_superadmin',
   'get_consola_conversaciones_wa_for_superadmin',
   'get_consola_operaciones_for_superadmin',
   'get_consola_resueltas_sin_humano_for_superadmin',
   'get_cost_margin_report_for_superadmin',
   'get_operaciones_por_organizacion_for_superadmin',
   'get_orgs_metricas_for_superadmin',
   'get_orgs_onboarding_resumen_for_superadmin',
   'list_llm_usage_by_organization_for_superadmin',
   'get_llm_usage_by_org_role_month_for_superadmin',
   'list_organization_billing_for_superadmin',
   'list_billing_snapshots_for_superadmin',
   'superadmin_list_message_usage',
   'list_customer_contracts_for_superadmin',
   'list_plan_assignments_for_superadmin',
   'list_plans_for_superadmin',
   'platform_list_arco_requests',
   'platform_privacy_overview',
   'platform_list_purge_runs',
   'get_facturacion_agregado_for_system',
   'cierre_sucursales_sistema',
   'licencias_por_vencer_sistema',
   'whatsapp_silencio_candidatos',
   'voz_alertas_evaluar_sistema',
   'agente_propuestas_detectar');
rollback;

\echo 'N10. anon no tiene EXECUTE: core.list_all_organizations_for_superadmin -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.list_all_organizations_for_superadmin('00000000-0000-0000-0000-0000000c9100');
rollback;

\echo 'N11. anon no tiene EXECUTE: core.find_memberships_by_user_id -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from core.find_memberships_by_user_id('00000000-0000-0000-0000-0000000c9101');
rollback;

\echo 'N12. anon no tiene EXECUTE: restaurantes.cierre_sucursales_sistema -- RECHAZADO'
begin;
set local role anon;
select count(*) as should_fail from restaurantes.cierre_sucursales_sistema();
rollback;
