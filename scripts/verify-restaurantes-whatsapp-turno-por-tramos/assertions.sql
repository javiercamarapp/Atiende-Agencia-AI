-- Fixtures + escenarios contra Postgres REAL de packages/domain-restaurantes/migrations/217_whatsapp_turno_por_tramos.sql.
--
--   A. renovar_turno_whatsapp: positivo (el dueno extiende, aunque ya hubiera vencido si nadie lo tomo; nunca acorta) y negativos (otro dueno, otra organizacion con el
--      mismo telefono, ya soltado, duracion fuera de rango).
--   B. Autorizacion: usuario autenticado (auth.uid() no nulo) -> 42501; anon -> 42501; nadie lee ni escribe la tabla de arrendamientos directo.
--   C. reclamar_turnos_whatsapp_huerfanos: con p_todas ya cubre a toda organizacion, pero no toma mensajes de la demo publica ni ecos de la app.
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
  ('00000000-0000-0000-0000-000000021701', 'restaurantes', 'Tramos Org A', 'tramos-a'),
  ('00000000-0000-0000-0000-000000021702', 'restaurantes', 'Tramos Org B', 'tramos-b')
on conflict do nothing;
insert into core.property (id, organization_id, vertical, name, status) values
  ('00000000-0000-0000-0000-000000021711', '00000000-0000-0000-0000-000000021701', 'restaurantes', 'Suc A', 'active')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-000000021731', 'owner-a@tramos.example.com', 'Owner A', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-000000021731', '00000000-0000-0000-0000-000000021701', null, 'owner', 'owner')
on conflict do nothing;

-- El MISMO telefono (hash) tiene un arrendamiento en cada organizacion. El de A ya vencio y nadie lo tomo; el de B vence en 5 min.
insert into restaurantes.whatsapp_conversation_leases (organization_id, phone_hash, owner_message_id, locked_until) values
  ('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#x', now() - interval '1 minute'),
  ('00000000-0000-0000-0000-000000021702', repeat('a', 64), 'm2#y', now() + interval '5 minutes')
on conflict do nothing;

insert into restaurantes.whatsapp_conversations (organization_id, phone, property_id) values
  ('00000000-0000-0000-0000-000000021701', '+5219990000217', '00000000-0000-0000-0000-000000021711')
on conflict do nothing;
insert into restaurantes.whatsapp_inbound_events (message_id, organization_id, phone_hash, status, attempts, claimed_at, last_error_class) values
  ('t217-huerfano', '00000000-0000-0000-0000-000000021701', encode(sha256('+5219990000217'), 'hex'), 'processing', 1, now() - interval '3 minutes', null),
  ('t217-eco', '00000000-0000-0000-0000-000000021701', encode(sha256('+5219990000217'), 'hex'), 'failed', 1, now() - interval '1 minute', 'EcoAppFallo'),
  ('demo-widget:t217', '00000000-0000-0000-0000-000000021701', encode(sha256('+5219990000217'), 'hex'), 'failed', 1, now() - interval '1 minute', 'Error')
on conflict do nothing;

\echo '1. el dueno conserva y extiende su arrendamiento, aunque ya hubiera vencido (nadie lo tomo)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#x', 45)::int as vigente_deberia_ser_1;
rollback;

\echo '2. tras renovar vuelve a estar vigente: otro ya no lo puede tomar'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#x', 45)
        and not restaurantes.claim_whatsapp_conversation('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'otro', 45))::int as nadie_mas_deberia_ser_1;
rollback;

\echo '3. otro dueno no renueva'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#z', 45)::int as otro_dueno_deberia_ser_0;
rollback;

\echo '4. cross-tenant: el dueno de la organizacion A no renueva el del mismo telefono en B'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021702', repeat('a', 64), 'm1#x', 45)::int as otra_organizacion_deberia_ser_0;
rollback;

\echo '5. ya soltado: no se recrea'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select (select 0 from restaurantes.finish_whatsapp_message('00000000-0000-0000-0000-000000021701', 'm1#x', repeat('a', 64), 'processed'))
       + restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#x', 45)::int as soltado_deberia_ser_0;
rollback;

\echo '6. duracion fuera de rango (0, 301 o nula)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021702', repeat('a', 64), 'm2#y', 0)::int
     + restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021702', repeat('a', 64), 'm2#y', 301)::int
     + restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021702', repeat('a', 64), 'm2#y', null)::int as fuera_de_rango_deberia_ser_0;
rollback;

\echo '7. renovar nunca acorta uno que vence despues'
begin;
do $$
begin
  perform restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021702', repeat('a', 64), 'm2#y', 1);
  if (select locked_until from restaurantes.whatsapp_conversation_leases where owner_message_id = 'm2#y') < now() + interval '4 minutes' then
    raise exception 'el arrendamiento se acorto';
  end if;
end $$;
rollback;

\echo '8. un usuario autenticado -> 42501'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000021731', true);
select public.t_esperar_error($q$select restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#x', 45)$q$, '42501');
rollback;

\echo '9. anon -> 42501'
begin;
set local role anon;
select public.t_esperar_error($q$select restaurantes.renovar_turno_whatsapp('00000000-0000-0000-0000-000000021701', repeat('a', 64), 'm1#x', 45)$q$, '42501');
rollback;

\echo '10. la tabla de arrendamientos sigue cerrada tambien para la sesion de sistema'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select public.t_esperar_error($q$select 1 from restaurantes.whatsapp_conversation_leases$q$, '42501');
select public.t_esperar_error($q$update restaurantes.whatsapp_conversation_leases set owner_message_id = 'x'$q$, '42501');
rollback;

\echo '11. el barredor, para todas las organizaciones, toma el huerfano real y deja la demo y el eco'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as solo_el_huerfano_deberia_ser_1 from restaurantes.reclamar_turnos_whatsapp_huerfanos('00000000-0000-0000-0000-000000021701', true, 10) where message_id = 't217-huerfano';
rollback;

\echo '12. ni la demo ni el eco'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select count(*) as excluidos_deberia_ser_0 from restaurantes.reclamar_turnos_whatsapp_huerfanos('00000000-0000-0000-0000-000000021701', true, 10) where message_id <> 't217-huerfano';
rollback;
