-- Migraciones 202 (correo atorado en processing) y 0115 (mensajes sin entregar, recientes primero). Ver README.md.
-- Cada escenario corre en su propio `begin; ... rollback;` y se autoverifica con DO que lanza si algo no cumple.
\set ON_ERROR_STOP off
\pset pager off

insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-00000000c001', 'staff-atorado@example.com', 'Staff', 'seed'),
  ('00000000-0000-0000-0000-00000000c002', 'super-atorado@example.com', 'Super', 'seed')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-00000000c002') on conflict do nothing;
insert into core.organization (id, vertical, name, slug) values ('00000000-0000-0000-0000-00000000c0a1', 'restaurantes', 'Atorado', 'org-atorado') on conflict do nothing;

\echo '=== 1. sin doble envio: el reclamo escribe claimed_at, a los 29 min no se retoma, sent lo limpia y nunca vuelve ==='
begin;
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload) values ('00000000-0000-0000-0000-00000000c0a1', 'email', 't', 'a', '{}');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $$ declare n integer; begin
  select count(*) into n from restaurantes.claim_email_outbox_batch(5) where claimed_at = now() and attempts = 1;
  if n <> 1 then raise exception 'el primer reclamo debio traer 1 fila con claimed_at'; end if;
  select count(*) into n from restaurantes.claim_email_outbox_batch(5);
  if n <> 0 then raise exception 'una fila en curso se reclamo dos veces'; end if;
end $$;
reset role;
update restaurantes.messaging_outbox set claimed_at = now() - interval '29 minutes' where dedupe_key = 'a';
set local role authenticated;
do $$ declare n integer; begin
  select count(*) into n from restaurantes.claim_email_outbox_batch(5);
  if n <> 0 then raise exception 'se retomo antes de 30 min'; end if;
end $$;
reset role;
select set_config('app.id', id::text, true) from restaurantes.messaging_outbox where dedupe_key = 'a';
set local role authenticated;
select restaurantes.complete_email_outbox_job(current_setting('app.id')::uuid, 'sent', null);
reset role;
do $$ begin
  if not exists (select 1 from restaurantes.messaging_outbox where dedupe_key = 'a' and status = 'sent' and claimed_at is null) then raise exception 'sent debe limpiar claimed_at'; end if;
end $$;
set local role authenticated;
do $$ declare n integer; begin
  select count(*) into n from restaurantes.claim_email_outbox_batch(5);
  if n <> 0 then raise exception 'un correo enviado se volvio a reclamar'; end if;
end $$;
rollback;

\echo '=== 2. rescate: a los 31 min se retoma UNA vez; en su intento 5 queda dead sin reenvio; whatsapp no se toca ==='
begin;
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload, status, attempts, claimed_at) values
  ('00000000-0000-0000-0000-00000000c0a1', 'email', 't', 'atorado', '{}', 'processing', 2, now() - interval '31 minutes'),
  ('00000000-0000-0000-0000-00000000c0a1', 'email', 't', 'ultimo', '{}', 'processing', 5, now() - interval '31 minutes'),
  ('00000000-0000-0000-0000-00000000c0a1', 'whatsapp', 't', 'wa', '{}', 'processing', 5, now() - interval '31 minutes');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $$ declare k text; n integer; begin
  select string_agg(dedupe_key || ':' || attempts, ',') into k from restaurantes.claim_email_outbox_batch(5);
  if k is distinct from 'atorado:3' then raise exception 'rescate inesperado: %', k; end if;
  select count(*) into n from restaurantes.claim_email_outbox_batch(5);
  if n <> 0 then raise exception 'el rescatado se reclamo dos veces'; end if;
end $$;
reset role;
do $$ begin
  if not exists (select 1 from restaurantes.messaging_outbox where dedupe_key = 'ultimo' and status = 'dead' and claimed_at is null and last_error_class = 'atorado_en_ultimo_intento') then raise exception 'el de intento 5 debio quedar dead'; end if;
  if not exists (select 1 from restaurantes.messaging_outbox where dedupe_key = 'wa' and status = 'processing') then raise exception 'se toco una fila de whatsapp'; end if;
end $$;
rollback;

\echo '=== 3. el mantenimiento diario tambien rescata el correo atorado ==='
begin;
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload, status, attempts, claimed_at) values
  ('00000000-0000-0000-0000-00000000c0a1', 'email', 't', 'mant', '{}', 'processing', 1, now() - interval '2 hours');
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
do $$ declare n bigint; begin
  select filas_movidas into n from core.desatascar_outbox_colgados_for_system(30) where queue_name = 'restaurantes';
  if n <> 1 then raise exception 'el mantenimiento movio % filas', n; end if;
  if (select count(*) from restaurantes.claim_email_outbox_batch(5)) <> 1 then raise exception 'tras el mantenimiento debio reclamarse'; end if;
end $$;
rollback;

\echo '=== 4. espera creciente 60/120/240/480 s y despues del quinto fallo no se reclama mas ==='
begin;
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload) values ('00000000-0000-0000-0000-00000000c0a1', 'email', 't', 'b', '{}');
do $$ declare j uuid; i integer; s integer; n integer; begin
  perform set_config('request.jwt.claim.sub', '', true);
  for i in 1..5 loop
    select id into j from restaurantes.claim_email_outbox_batch(1);
    if j is null then raise exception 'intento % no reclamo', i; end if;
    perform restaurantes.complete_email_outbox_job(j, 'failed', 'x');
    select extract(epoch from next_attempt_at - now())::integer into s from restaurantes.messaging_outbox where id = j and claimed_at is null;
    if s is distinct from 60 * (2 ^ (i - 1))::integer then raise exception 'espera % s en el intento %', s, i; end if;
    select count(*) into n from restaurantes.claim_email_outbox_batch(1);
    if n <> 0 then raise exception 'no respeto la espera en el intento %', i; end if;
    update restaurantes.messaging_outbox set next_attempt_at = now() where id = j;
  end loop;
  select count(*) into n from restaurantes.claim_email_outbox_batch(1);
  if n <> 0 then raise exception 'reclamo un sexto intento'; end if;
end $$;
rollback;

\echo '=== 5. lista: con 120 viejos delante, los 3 recientes salen primero y el tope sigue en 100 ==='
begin;
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload, status, created_at)
select '00000000-0000-0000-0000-00000000c0a1', 'whatsapp', 't', 'm' || i, '{}', 'dead', case when i <= 120 then now() - interval '30 days' - i * interval '1 minute' else now() - (124 - i) * interval '1 minute' end from generate_series(1, 123) i;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000c002', true);
do $$ declare n integer; f timestamptz[]; begin
  select count(*), array_agg(created_at) into n, f from core.list_outbox_mensajes_muertos_for_superadmin('00000000-0000-0000-0000-00000000c002', 500);
  if n <> 100 then raise exception 'tope: %', n; end if;
  if f[1] <> now() - interval '1 minute' or f[3] <> now() - interval '3 minutes' or f[4] > now() - interval '29 days' then raise exception 'orden inesperado: % % %', f[1], f[3], f[4]; end if;
  if (select count(*) from core.list_outbox_mensajes_muertos_for_superadmin('00000000-0000-0000-0000-00000000c001', 100)) <> 0 then raise exception 'respondio a otro id'; end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000c001', true);
  if (select count(*) from core.list_outbox_mensajes_muertos_for_superadmin('00000000-0000-0000-0000-00000000c001', 100)) <> 0 then raise exception 'respondio a staff normal'; end if;
end $$;
rollback;

\echo '=== 6. permisos: staff y anon rechazados (42501); EXECUTE solo authenticated y, en correo, service_role ==='
begin;
do $$ declare q text; r text; begin
  foreach q in array array['select * from restaurantes.claim_email_outbox_batch(1)', 'select restaurantes.complete_email_outbox_job(gen_random_uuid(), ''sent'', null)'] loop
    foreach r in array array['authenticated', 'anon'] loop
      perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000c001', true);
      execute format('set local role %I', r);
      begin
        execute q;
        raise exception 'PASO % como %', q, r using errcode = 'P0001';
      exception when insufficient_privilege then null;
      end;
      reset role;
    end loop;
  end loop;
  if has_function_privilege('anon', 'core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer)', 'execute')
     or not has_function_privilege('authenticated', 'core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer)', 'execute')
     or not has_function_privilege('service_role', 'restaurantes.claim_email_outbox_batch(integer)', 'execute') then raise exception 'EXECUTE inesperado'; end if;
end $$;
rollback;
