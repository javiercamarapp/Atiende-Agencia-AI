-- Fixtures + escenarios contra Postgres REAL (GRANT + auth.uid() reales) de packages/db/migrations/0114_correo_destinatarios.sql.
--
--   A. Positivo: la sesión de sistema (rol authenticated SIN auth.uid()) recibe a owner/admin de la organización, según preferencia, sucursal y roles.
--   B. Aislamiento: nunca personas de otra organización; demo y archivada, cero.
--   C. Conteo de la última hora por persona y escalera que ya cubre una conversación.
--   D. Autorización: persona autenticada -> 42501; anon -> 42501; parámetros inválidos -> 22023.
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

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-000000114001', 'restaurantes', 'Correo Dest A', 'correo-dest-a'),
  ('00000000-0000-0000-0000-000000114002', 'restaurantes', 'Correo Dest B', 'correo-dest-b'),
  ('00000000-0000-0000-0000-000000114003', 'restaurantes', 'Correo Dest Demo', 'correo-dest-demo'),
  ('00000000-0000-0000-0000-000000114004', 'restaurantes', 'Correo Dest Archivada', 'correo-dest-arch');
insert into core.property (id, organization_id, name) values
  ('00000000-0000-0000-0000-000000114011', '00000000-0000-0000-0000-000000114001', 'Centro'),
  ('00000000-0000-0000-0000-000000114012', '00000000-0000-0000-0000-000000114001', 'Norte');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-000000114021', 'Duena.A@correodest.example.com', 'Dueña A', 'seed'),
  ('00000000-0000-0000-0000-000000114022', 'admin-norte@correodest.example.com', 'Admin Norte', 'seed'),
  ('00000000-0000-0000-0000-000000114023', 'personal-a@correodest.example.com', 'Personal A', 'seed'),
  ('00000000-0000-0000-0000-000000114024', 'duena-b@correodest.example.com', 'Dueña B', 'seed');
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000114021', '00000000-0000-0000-0000-000000114001', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000114022', '00000000-0000-0000-0000-000000114001', array['00000000-0000-0000-0000-000000114012'::uuid], 'admin', 'admin'),
  ('00000000-0000-0000-0000-000000114023', '00000000-0000-0000-0000-000000114001', null, 'member', 'staff'),
  ('00000000-0000-0000-0000-000000114024', '00000000-0000-0000-0000-000000114002', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000114024', '00000000-0000-0000-0000-000000114003', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-000000114024', '00000000-0000-0000-0000-000000114004', null, 'owner', 'owner');
insert into restaurantes.demo_organization (organization_id, seed_version) values ('00000000-0000-0000-0000-000000114003', 'prueba');
update core.organization set status = 'suspended', archived_at = now() where id = '00000000-0000-0000-0000-000000114004';

-- Escalera: A la tiene encendida. h1 tiene un aviso abierto del mismo teléfono; h2 no; h3 solo uno de posible baja (no cubre).
insert into restaurantes.agent_runtime_settings (organization_id, cerebro_v2, avisos_correo_escalera) values ('00000000-0000-0000-0000-000000114001', true, true)
on conflict (organization_id) do update set cerebro_v2 = excluded.cerebro_v2, avisos_correo_escalera = excluded.avisos_correo_escalera;
insert into restaurantes.whatsapp_conversations (id, organization_id, phone) values
  ('00000000-0000-0000-0000-000000114031', '00000000-0000-0000-0000-000000114001', '5219990001141'),
  ('00000000-0000-0000-0000-000000114032', '00000000-0000-0000-0000-000000114001', '5219990001142'),
  ('00000000-0000-0000-0000-000000114033', '00000000-0000-0000-0000-000000114001', '5219990001143');
insert into restaurantes.conversation_handoff (id, organization_id, property_id, canal, conversation_id, estado, solicitado_por) values
  ('00000000-0000-0000-0000-000000114041', '00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114011', 'whatsapp', '00000000-0000-0000-0000-000000114031', 'pendiente', 'agente'),
  ('00000000-0000-0000-0000-000000114042', '00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114011', 'whatsapp', '00000000-0000-0000-0000-000000114032', 'pendiente', 'agente'),
  ('00000000-0000-0000-0000-000000114043', '00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114011', 'whatsapp', '00000000-0000-0000-0000-000000114033', 'pendiente', 'agente');
insert into restaurantes.callback_requests (organization_id, customer_name, customer_phone, reason, message, source, resolved) values
  ('00000000-0000-0000-0000-000000114001', 'Cliente', '+52 1 999 000 1141', 'escalada:queja', 'frio', 'whatsapp', false),
  ('00000000-0000-0000-0000-000000114001', 'Cliente', '+5219990001143', 'escalada:cancelacion', '[posible baja: duda] ya no', 'whatsapp', false);

\echo '=== A1. Sin sucursal: owner y admin, sin el personal ==='
begin;
set local role authenticated;
select count(*) as a1_deberia_ser_2 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar', 'restaurantes.correo.avisos_urgentes']);
rollback;

\echo '=== A2. Sucursal Centro: el admin que solo tiene Norte no recibe; la dueña sí ==='
begin;
set local role authenticated;
select count(*) as a2_total_deberia_ser_1 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar'], '00000000-0000-0000-0000-000000114011');
rollback;
begin;
set local role authenticated;
select count(*) as a2_norte_deberia_ser_2 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar'], '00000000-0000-0000-0000-000000114012');
rollback;

\echo '=== A3. Con roles de vertical entra el personal ==='
begin;
set local role authenticated;
select count(*) as a3_deberia_ser_3 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.callback.pendiente'], null, array['staff']);
rollback;

\echo '=== A4. La dueña apaga el CANAL con la función real del panel: queda solo el admin, y el otro canal sigue ==='
insert into core.notification_preference (organization_id, user_id, tipo, enabled) values
  ('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114022', 'restaurantes.plan.mensajes_80', false);
begin;
do $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000114021', true);
  perform core.set_notification_preference('00000000-0000-0000-0000-000000114001', null, 'restaurantes.correo.avisos_urgentes', false, true);
  perform set_config('request.jwt.claim.sub', '', true);
  if (select array_agg(email) from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar', 'restaurantes.correo.avisos_urgentes'])) is distinct from array['admin-norte@correodest.example.com'] then
    raise exception 'A4: con el canal apagado solo debia quedar el admin';
  end if;
  if (select count(*) from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.cierre.dia_listo', 'restaurantes.correo.resumen_dia'])) <> 2 then
    raise exception 'A4: el canal del resumen no debia cambiar';
  end if;
end $$;
rollback;

\echo '=== A5. Apagado por TIPO de evento: el admin no recibe ese, sí los demás ==='
begin;
set local role authenticated;
select count(*) as a5_deberia_ser_1 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.plan.mensajes_80', 'restaurantes.correo.avisos_urgentes']);
rollback;

\echo '=== B1. Aislamiento: en A nunca sale la dueña de B ==='
begin;
set local role authenticated;
select count(*) as b1_deberia_ser_0 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar'], null, array['staff', 'owner', 'admin']) where email like 'duena-b%';
rollback;

\echo '=== B2. Demo y archivada: cero ==='
begin;
set local role authenticated;
select count(*) as b2_demo_deberia_ser_0 from core.correo_destinatarios('00000000-0000-0000-0000-000000114003', array['restaurantes.handoff.sin_tomar']);
rollback;
begin;
set local role authenticated;
select count(*) as b2_archivada_deberia_ser_0 from core.correo_destinatarios('00000000-0000-0000-0000-000000114004', array['restaurantes.handoff.sin_tomar']);
rollback;

\echo '=== C1. Conteo: solo correos de aviso, de esa persona y de la última hora ==='
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload, created_at)
select '00000000-0000-0000-0000-000000114001', x.canal, x.evento, x.pre || ':' || left(encode(sha256(convert_to(x.correo, 'UTF8')), 'hex'), 16), '{}'::jsonb, now() - x.hace
from (values
  ('email', 'aviso.duenio', 'aviso-duenio:a', 'duena.a@correodest.example.com', interval '5 minutes'),
  ('email', 'resumen.dia', 'resumen-dia:b', 'duena.a@correodest.example.com', interval '50 minutes'),
  ('email', 'aviso.duenio', 'aviso-duenio:c', 'duena.a@correodest.example.com', interval '2 hours'),
  ('email', 'order.created.email', 'otro:d', 'duena.a@correodest.example.com', interval '5 minutes'),
  ('email', 'aviso.duenio', 'aviso-duenio:e', 'admin-norte@correodest.example.com', interval '5 minutes')
) as x(canal, evento, pre, correo, hace);
begin;
set local role authenticated;
select correos_ultima_hora as c1_duena_deberia_ser_2 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar']) where email = 'Duena.A@correodest.example.com';
rollback;
begin;
set local role authenticated;
select correos_ultima_hora as c1_admin_deberia_ser_1 from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar']) where email = 'admin-norte@correodest.example.com';
rollback;

\echo '=== C2. Escalera: cubre la conversación con aviso abierto; no la que no tiene, ni la de posible baja, ni otra organización ==='
begin;
set local role authenticated;
select core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114041')::int as c2_cubierta_deberia_ser_1;
rollback;
begin;
set local role authenticated;
select core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114042')::int as c2_sin_aviso_deberia_ser_0;
rollback;
begin;
set local role authenticated;
select core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114043')::int as c2_posible_baja_deberia_ser_0;
rollback;
begin;
set local role authenticated;
select core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114002', '00000000-0000-0000-0000-000000114041')::int as c2_otra_org_deberia_ser_0;
rollback;
begin;
update restaurantes.agent_runtime_settings set avisos_correo_escalera = false where organization_id = '00000000-0000-0000-0000-000000114001';
do $$
begin
  if core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114041') then
    raise exception 'C2: con la escalera apagada no debe cubrir nada';
  end if;
end $$;
rollback;

\echo '=== D1. RECHAZADO: una persona autenticada, aunque sea la dueña -> 42501 ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000114021', true);
select public.t_esperar_error($q$select * from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar'])$q$, '42501');
select public.t_esperar_error($q$select core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114041')$q$, '42501');
rollback;

\echo '=== D2. RECHAZADO: anon -> 42501 ==='
begin;
set local role anon;
select public.t_esperar_error($q$select * from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array['restaurantes.handoff.sin_tomar'])$q$, '42501');
select public.t_esperar_error($q$select core.correo_handoff_ya_escalado('00000000-0000-0000-0000-000000114001', '00000000-0000-0000-0000-000000114041')$q$, '42501');
rollback;

\echo '=== D3. RECHAZADO: parámetros inválidos -> 22023 ==='
begin;
set local role authenticated;
select public.t_esperar_error($q$select * from core.correo_destinatarios(null, array['a.b'])$q$, '22023');
select public.t_esperar_error($q$select * from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', array[]::text[])$q$, '22023');
select public.t_esperar_error($q$select * from core.correo_destinatarios('00000000-0000-0000-0000-000000114001', null)$q$, '22023');
rollback;
