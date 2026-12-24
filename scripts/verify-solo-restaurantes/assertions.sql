-- La base solo sirve a restaurantes -- verificacion contra Postgres REAL con TODAS las migraciones aplicadas. Es la guarda que impide que
-- vuelva otro giro, expresada como LISTA PERMITIDA: (A) los unicos esquemas son los de la plataforma, `core`, `restaurantes` y `mcp_cfdi`, y
-- nada lee un esquema fuera de esa lista; (B) las funciones de core que leen datos del producto existen con su firma, security definer y
-- search_path; (C) corren sin error en la sesion que les toca y solo devuelven restaurantes; un giro desconocido ('otro_giro', valor
-- inventado) recibe una razon honesta o 22023; (D) permisos: anon y un usuario normal rebotan, las de sistema rechazan una sesion real, las
-- internas no son ejecutables por authenticated; (E) la purga diaria de retencion corre completa.
-- Los CHECK de vertical y las cuentas archivadas los cubre scripts/verify-organizaciones-archivadas.
-- Cada escenario corre en su propio `begin; ... rollback;`. Alias `should_fail` = debe terminar en ERROR; alias `..._deberia_ser_N`
-- = el valor esperado (scripts/verify-real-postgres-ci/run-gate.mjs). Datos ficticios.
-- Sesion de sistema del API = `set local role authenticated` SIN claim (auth.uid() nulo). Funciones internas (sin EXECUTE para
-- authenticated) = el dueno, como las invocan otras funciones security definer.
\pset pager off

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000e8a01', 'restaurantes', 'Taqueria Solo R1', 'taqueria-solo-r1')
on conflict do nothing;
insert into core.property (id, organization_id, vertical, name) values
  ('00000000-0000-0000-0000-0000000e8b01', '00000000-0000-0000-0000-0000000e8a01', 'restaurantes', 'Sucursal V1')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000e8c01', 'solo-r-superadmin@example.com', 'Superadmin Solo R', 'seed'),
  ('00000000-0000-0000-0000-0000000e8c02', 'solo-r-normal@example.com', 'Usuario Normal Solo R', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000e8c02', '00000000-0000-0000-0000-0000000e8a01', null, 'owner', 'owner')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000e8c01') on conflict do nothing;
insert into restaurantes.messaging_outbox (id, organization_id, channel, event_type, dedupe_key, payload, status, attempts, last_error_class) values
  ('00000000-0000-0000-0000-0000000e8f01', '00000000-0000-0000-0000-0000000e8a01', 'email', 'aviso', 'solo-r-dead', '{}'::jsonb, 'dead', 5, 'permanent_failure')
on conflict do nothing;

-- ═══ A) lista permitida de esquemas ═══
\echo 'A1. los unicos esquemas que no son de la plataforma ni del sistema son core, restaurantes y mcp_cfdi'
begin;
select count(*) as esquemas_fuera_de_la_lista_deberia_ser_0 from pg_namespace
 where nspname !~ '^pg_' and nspname not in ('information_schema', 'public', 'auth', 'core', 'restaurantes', 'mcp_cfdi');
rollback;

\echo 'A2. ninguna tabla de la publicacion supabase_realtime es de un esquema fuera de la lista'
begin;
select count(*) as tablas_publicadas_fuera_de_la_lista_deberia_ser_0 from pg_publication_tables where schemaname not in ('core', 'restaurantes');
rollback;

\echo 'A3. todo search_path de funcion usa solo esquemas de la lista'
begin;
select count(*) as search_path_fuera_de_la_lista_deberia_ser_0
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join lateral unnest(p.proconfig) c
  cross join lateral regexp_split_to_table(regexp_replace(c, '^search_path=', ''), '\s*,\s*') e
 where n.nspname in ('core', 'restaurantes', 'mcp_cfdi') and c like 'search_path=%'
   and btrim(e, '" ') not in ('', 'core', 'restaurantes', 'mcp_cfdi', 'public', 'extensions', 'pg_catalog', 'pg_temp');
rollback;

\echo 'A4. toda funcion, policy o vista que lee una tabla con esquema (from/join/update/into x.y) usa un esquema de la lista'
begin;
select count(*) as lecturas_fuera_de_la_lista_deberia_ser_0
  from (select p.prosrc as cuerpo from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'restaurantes', 'mcp_cfdi')
        union all select coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where schemaname in ('core', 'restaurantes', 'mcp_cfdi')
        union all select definition from pg_views where schemaname in ('core', 'restaurantes', 'mcp_cfdi')) f
  cross join lateral regexp_matches(regexp_replace(f.cuerpo, '--[^\n]*|distinct\s+from|extract\s*\([^)]*\)', '', 'gi'), '\m(?:from|join|update|insert into|delete from)\s+([a-z_][a-z0-9_]*)\.[a-z_]', 'gi') m
 where lower(m[1]) not in ('core', 'restaurantes', 'mcp_cfdi', 'auth', 'vault', 'public', 'information_schema', 'pg_catalog', 'supabase_migrations');
rollback;

-- ═══ B) las 14 funciones siguen con su firma, security definer y search_path ═══
\echo 'B1. las 14 funciones reescritas existen con la misma firma'
begin;
select count(to_regprocedure(f)) as funciones_deberia_ser_14 from (values
  ('core._arco_union()'),
  ('core._desatascar_outbox_colgados(integer)'),
  ('core._reencolar_mensaje_muerto(uuid, text, uuid)'),
  ('core.crear_propiedad_interna(uuid, text, text, uuid, text, text)'),
  ('core.get_consola_conversaciones_wa_for_superadmin(uuid)'),
  ('core.get_consola_operaciones_for_superadmin(uuid, date, date)'),
  ('core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid)'),
  ('core.get_outbox_dead_message_for_superadmin(uuid, text, uuid)'),
  ('core.get_outbox_health_for_superadmin(uuid)'),
  ('core.get_outbox_health_for_system(timestamptz, timestamptz)'),
  ('core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer)'),
  ('core.org_conteo_vertical(uuid, text, text, date, date)'),
  ('core.propiedad_pasos_activacion(uuid)'),
  ('core.trial_notice_claim(timestamptz)')
) v (f);
rollback;

\echo 'B2. las 13 security definer lo siguen siendo, con search_path fijo (org_conteo_vertical es invoker, como antes)'
begin;
select count(*) as secdef_con_search_path_deberia_ser_13 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'core' and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
   and p.proname in ('_arco_union', '_desatascar_outbox_colgados', '_reencolar_mensaje_muerto', 'crear_propiedad_interna',
                     'get_consola_conversaciones_wa_for_superadmin', 'get_consola_operaciones_for_superadmin',
                     'get_operaciones_por_organizacion_for_superadmin', 'get_outbox_dead_message_for_superadmin',
                     'get_outbox_health_for_superadmin', 'get_outbox_health_for_system', 'list_outbox_mensajes_muertos_for_superadmin',
                     'propiedad_pasos_activacion', 'trial_notice_claim');
rollback;

\echo 'B3. las internas siguen sin EXECUTE para authenticated ni anon'
begin;
select count(*) filter (where has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute')) as internas_ejecutables_deberia_ser_0 from (values
  ('core._arco_union()'::regprocedure), ('core._desatascar_outbox_colgados(integer)'::regprocedure),
  ('core._reencolar_mensaje_muerto(uuid, text, uuid)'::regprocedure), ('core.crear_propiedad_interna(uuid, text, text, uuid, text, text)'::regprocedure),
  ('core.org_conteo_vertical(uuid, text, text, date, date)'::regprocedure), ('core.propiedad_pasos_activacion(uuid)'::regprocedure)
) v (f);
rollback;

\echo 'B4. ninguna de las de superadmin o sistema es ejecutable por anon'
begin;
select count(*) filter (where has_function_privilege('anon', f, 'execute')) as anon_ejecuta_deberia_ser_0 from (values
  ('core.get_consola_conversaciones_wa_for_superadmin(uuid)'::regprocedure), ('core.get_consola_operaciones_for_superadmin(uuid, date, date)'::regprocedure),
  ('core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid)'::regprocedure),
  ('core.get_outbox_dead_message_for_superadmin(uuid, text, uuid)'::regprocedure), ('core.get_outbox_health_for_superadmin(uuid)'::regprocedure),
  ('core.get_outbox_health_for_system(timestamptz, timestamptz)'::regprocedure), ('core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer)'::regprocedure),
  ('core.trial_notice_claim(timestamptz)'::regprocedure)
) v (f);
rollback;

-- ═══ C) se ejecutan sin error y solo devuelven restaurantes ═══
\echo 'C1. _arco_union (interna) corre y solo trae restaurantes'
begin;
insert into restaurantes.data_rights_requests (organization_id, customer_phone, right_type, channel, status) values
  ('00000000-0000-0000-0000-0000000e8a01', '+520000000881', 'acceso', 'whatsapp', 'pendiente_confirmacion');
select (count(*) = 1 and count(*) filter (where vertical <> 'restaurantes') = 0)::int as arco_solo_restaurantes_deberia_ser_1 from core._arco_union()
 where organization_id = '00000000-0000-0000-0000-0000000e8a01';
rollback;

\echo 'C2. _desatascar_outbox_colgados (interna, sesion de sistema) corre: solo la cola restaurantes'
begin;
select (count(*) = 1 and bool_and(queue_name = 'restaurantes'))::int as solo_restaurantes_deberia_ser_1 from core._desatascar_outbox_colgados(30);
rollback;

\echo 'C3. _reencolar_mensaje_muerto con una cola que no existe: cola desconocida (22023), no un 42P01'
begin;
insert into core.superadmin_action_intent (id, tipo, payload, resumen, estado, creado_por, vence_en, confirmado_en) values
  ('00000000-0000-0000-0000-0000000e8d01', 'reencolar_mensaje_muerto',
   '{"queue": "otro_giro", "mensajeId": "00000000-0000-0000-0000-0000000e8f02"}', 'Prueba solo restaurantes', 'pending',
   '00000000-0000-0000-0000-0000000e8c01', now() + interval '1 hour', now());
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
do $$
begin
  perform core._reencolar_mensaje_muerto('00000000-0000-0000-0000-0000000e8d01', 'otro_giro', '00000000-0000-0000-0000-0000000e8f02');
  raise exception 'no debio llegar aqui';
exception when sqlstate '22023' then
  null;
end $$;
rollback;

\echo 'C4. _reencolar_mensaje_muerto con un intent valido de restaurantes reencola el mensaje muerto'
begin;
insert into core.superadmin_action_intent (id, tipo, payload, resumen, estado, creado_por, vence_en, confirmado_en) values
  ('00000000-0000-0000-0000-0000000e8d02', 'reencolar_mensaje_muerto',
   '{"queue": "restaurantes", "mensajeId": "00000000-0000-0000-0000-0000000e8f01"}', 'Prueba solo restaurantes', 'pending',
   '00000000-0000-0000-0000-0000000e8c01', now() + interval '1 hour', now());
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select (core._reencolar_mensaje_muerto('00000000-0000-0000-0000-0000000e8d02', 'restaurantes', '00000000-0000-0000-0000-0000000e8f01'))::int as reencolado_deberia_ser_1;
rollback;

\echo 'C5. crear_propiedad_interna para una organizacion de otro giro: vertical no soportada (22023)'
begin;
alter table core.organization drop constraint organization_vertical_check;
update core.organization set vertical = 'otro_giro' where id = '00000000-0000-0000-0000-0000000e8a01';
do $$
begin
  perform core.crear_propiedad_interna('00000000-0000-0000-0000-0000000e8a01', 'Sede Nueva', null, '00000000-0000-0000-0000-0000000e8c02', 'dueno', null);
  raise exception 'no debio llegar aqui';
exception when sqlstate '22023' then
  null;
end $$;
rollback;

\echo 'C6. crear_propiedad_interna para restaurantes sigue creando sucursal con branch_detail'
begin;
select count(*) from core.crear_propiedad_interna('00000000-0000-0000-0000-0000000e8a01', 'Sucursal Nueva Solo R', null, '00000000-0000-0000-0000-0000000e8c02', 'dueno', null);
select count(*) as sucursal_con_detalle_deberia_ser_1 from restaurantes.branch_detail bd join core.property p on p.id = bd.property_id
 where p.organization_id = '00000000-0000-0000-0000-0000000e8a01' and p.name = 'Sucursal Nueva Solo R';
rollback;

\echo 'C7. get_consola_conversaciones_wa_for_superadmin (superadmin): una sola fila, restaurantes'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select (count(*) = 1 and bool_and(vertical = 'restaurantes'))::int as solo_restaurantes_deberia_ser_1 from core.get_consola_conversaciones_wa_for_superadmin('00000000-0000-0000-0000-0000000e8c01');
rollback;

\echo 'C8. get_consola_operaciones_for_superadmin (superadmin): solo restaurantes'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select count(*) filter (where vertical <> 'restaurantes') as otras_verticales_deberia_ser_0 from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000e8c01', '2026-12-01', '2026-12-21');
rollback;

\echo 'C9. get_operaciones_por_organizacion_for_superadmin: V1 aparece y ninguna fila es de otro giro'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select ((select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000e8c01', '2026-12-01', '2026-12-21', '2026-12-21') where organization_id = '00000000-0000-0000-0000-0000000e8a01' and razon is null) = 1
    and (select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000e8c01', '2026-12-01', '2026-12-21', '2026-12-21') where vertical <> 'restaurantes') = 0)::int as deberia_ser_1;
rollback;

\echo 'C10. get_outbox_dead_message_for_superadmin: ve el mensaje muerto de restaurantes; con una cola que no existe, 0 filas sin 42P01'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select ((select count(*) from core.get_outbox_dead_message_for_superadmin('00000000-0000-0000-0000-0000000e8c01', 'restaurantes', '00000000-0000-0000-0000-0000000e8f01')) = 1
    and (select count(*) from core.get_outbox_dead_message_for_superadmin('00000000-0000-0000-0000-0000000e8c01', 'otro_giro', '00000000-0000-0000-0000-0000000e8f01')) = 0)::int as deberia_ser_1;
rollback;

\echo 'C11. get_outbox_health_for_superadmin: una sola cola, restaurantes, con el muerto contado'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select (count(*) = 1 and bool_and(queue_name = 'restaurantes' and dead_count >= 1))::int as deberia_ser_1 from core.get_outbox_health_for_superadmin('00000000-0000-0000-0000-0000000e8c01');
rollback;

\echo 'C12. get_outbox_health_for_system (sesion de sistema): una sola cola, restaurantes, con sent_hoy medible (no null)'
begin;
set local role authenticated;
select (count(*) = 1 and bool_and(queue_name = 'restaurantes' and sent_hoy is not null))::int as deberia_ser_1 from core.get_outbox_health_for_system(now() - interval '1 day', now());
rollback;

\echo 'C13. list_outbox_mensajes_muertos_for_superadmin: solo restaurantes'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select (count(*) >= 1 and bool_and(queue_name = 'restaurantes'))::int as deberia_ser_1 from core.list_outbox_mensajes_muertos_for_superadmin('00000000-0000-0000-0000-0000000e8c01', 20);
rollback;

\echo 'C14. org_conteo_vertical: restaurantes se lee de verdad en las 4 metricas; nada cae a fuente_no_migrada'
begin;
select count(*) filter (where c.o_razon is not null) as razones_restaurantes_deberia_ser_0
  from (values ('operaciones'), ('conversaciones'), ('catalogo'), ('whatsapp')) m (metrica)
  cross join lateral core.org_conteo_vertical('00000000-0000-0000-0000-0000000e8a01', 'restaurantes', m.metrica, null, null) c;
rollback;

\echo 'C15. org_conteo_vertical con otro giro: razones honestas (sin_fuente / sin_whatsapp / no_aplica), nunca un error'
begin;
select count(*) as razones_honestas_deberia_ser_4 from (values ('operaciones', 'sin_fuente'), ('conversaciones', 'sin_whatsapp'), ('catalogo', 'no_aplica'), ('whatsapp', 'no_aplica')) m (metrica, razon)
  cross join lateral core.org_conteo_vertical('00000000-0000-0000-0000-0000000e8a01', 'otro_giro', m.metrica, null, null) c
 where c.o_cantidad is null and c.o_razon = m.razon;
rollback;

\echo 'C16. propiedad_pasos_activacion: una sucursal de restaurante da sus 3 pasos'
begin;
select count(*) as pasos_deberia_ser_3 from core.propiedad_pasos_activacion('00000000-0000-0000-0000-0000000e8b01');
rollback;

\echo 'C17. trial_notice_claim (sesion de sistema) corre sin error'
begin;
set local role authenticated;
select count(*) from core.trial_notice_claim(now());
rollback;

-- ═══ D) permisos sin cambios ═══
\echo 'D1. anon no puede ejecutar una funcion de superadmin'
begin;
set local role anon;
select count(*) as should_fail from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000e8c01', '2026-12-01', '2026-12-21');
rollback;

\echo 'D2. un usuario normal (no superadmin) no ve la salud del outbox: 0 filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
select count(*) as filas_deberia_ser_0 from core.get_outbox_health_for_superadmin('00000000-0000-0000-0000-0000000e8c02');
rollback;

\echo 'D3. cross-tenant/caller-binding: un usuario normal no se hace pasar por el superadmin (p_caller_id ajeno): 0 filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
select count(*) as filas_deberia_ser_0 from core.list_outbox_mensajes_muertos_for_superadmin('00000000-0000-0000-0000-0000000e8c01', 20);
rollback;

\echo 'D4. get_outbox_health_for_system rechaza una sesion real (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select count(*) as should_fail from core.get_outbox_health_for_system(now() - interval '1 day', now());
rollback;

\echo 'D5. trial_notice_claim rechaza una sesion real (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
select count(*) as should_fail from core.trial_notice_claim(now());
rollback;

\echo 'D6. un usuario normal no puede ejecutar una funcion interna (crear_propiedad_interna)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
select count(*) as should_fail from core.crear_propiedad_interna('00000000-0000-0000-0000-0000000e8a01', 'Atajo', null, '00000000-0000-0000-0000-0000000e8c02', 'dueno', null);
rollback;

-- ═══ E) la purga diaria de retencion corre completa ═══
-- `authenticated` no lee core.retention_class directo (el API la recorre por funciones): la lista de clases se toma como dueno.
\echo 'E1. system_run_retention_purge corre para TODAS las clases del catalogo, sin error, y deja una fila por clase en core.purge_run_log'
begin;
select count(*) from core.retention_class k cross join lateral core.system_run_retention_purge('00000000-0000-0000-0000-0000000e8a01', k.data_class, false, 500) r;
select ((select count(*) from core.purge_run_log l where l.organization_id = '00000000-0000-0000-0000-0000000e8a01') = (select count(*) from core.retention_class)
    and (select count(*) from core.purge_run_log l where l.organization_id = '00000000-0000-0000-0000-0000000e8a01' and l.status not in ('ok', 'sin_ejecutor')) = 0)::int as deberia_ser_1;
rollback;

\echo 'E2. las dos clases de restaurantes purgan de verdad (ok) en la sesion de sistema'
begin;
set local role authenticated;
select count(*) filter (where r.out_status = 'ok') as purgas_ok_deberia_ser_2
  from (values ('restaurantes_whatsapp_conversaciones'), ('restaurantes_voz_transcripciones')) v (data_class)
  cross join lateral core.system_run_retention_purge('00000000-0000-0000-0000-0000000e8a01', v.data_class, false, 500) r;
rollback;

\echo 'E3. system_run_retention_purge rechaza una sesion real (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select count(*) as should_fail from core.system_run_retention_purge('00000000-0000-0000-0000-0000000e8a01', 'restaurantes_whatsapp_conversaciones', true, 10);
rollback;

\echo 'E4. count_break_glass_abiertos_for_system rechaza una sesion real (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
select core.count_break_glass_abiertos_for_system(now() - interval '1 day', now()) as should_fail;
rollback;

-- ═══ F) catalogos sin otros giros ═══ ('otro_giro' es un valor inventado; F2 a F4 aplican el archivo REAL de la 0112 con \i)
\echo 'F1. tras migrar, agentes y clases de retencion solo son de restaurantes o de la plataforma, y siguen los vigentes'
begin;
select ((select count(*) from core.agent_definition where vertical not in ('restaurantes', 'plataforma')) = 0
    and (select array_agg(id order by id) from core.agent_definition) = array['restaurantes:data_chat', 'restaurantes:whatsapp_agent', 'superadmin:copiloto']
    and (select array_agg(data_class order by data_class) from core.retention_class) = array['plataforma_agent_run', 'restaurantes_voz_transcripciones', 'restaurantes_whatsapp_conversaciones'])::int as deberia_ser_1;
rollback;

\echo 'F2. la 0112 borra la clase sin referencias (con su politica) y conserva como interna la que cita la bitacora, sin tocar la bitacora; dos corridas dan lo mismo'
begin;
insert into core.agent_definition (id, nombre, vertical, canal, disparador, modelo_rol, estado) values ('otro_giro:data_chat', 'Agente de otro giro', 'otro_giro', 'panel', 'Pregunta de prueba', 'otro_giro:data_chat', 'vivo');
insert into core.agent_run (agente, vertical, disparo, estado, iniciado_en, terminado_en) values ('otro_giro:data_chat', 'otro_giro', 'manual', 'ok', now(), now());
insert into core.retention_class (data_class, vertical, description, default_days, min_days, max_days, executor) values
  ('otro_giro_libre', 'otro_giro', 'Clase de prueba sin referencias', 30, 0, 365, 'plataforma'),
  ('otro_giro_citada', 'otro_giro', 'Clase de prueba citada por la bitacora', 30, 0, 365, 'plataforma');
insert into core.retention_policy (organization_id, data_class, retention_days) values ('00000000-0000-0000-0000-0000000e8a01', 'otro_giro_libre', 60), ('00000000-0000-0000-0000-0000000e8a01', 'restaurantes_voz_transcripciones', 45);
insert into core.purge_run_log (organization_id, data_class, status) values ('00000000-0000-0000-0000-0000000e8a01', 'otro_giro_citada', 'ok');
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
select (not exists (select 1 from core.agent_definition where vertical = 'otro_giro')
    and (select count(*) from core.agent_run where agente = 'otro_giro:data_chat') = 1
    and not exists (select 1 from core.retention_class where data_class = 'otro_giro_libre')
    and (select vertical || '/' || executor from core.retention_class where data_class = 'otro_giro_citada') = 'plataforma/vertical'
    and (select array_agg(data_class) from core.retention_policy where organization_id = '00000000-0000-0000-0000-0000000e8a01') = array['restaurantes_voz_transcripciones']
    and (select count(*) from core.purge_run_log where data_class = 'otro_giro_citada') = 1)::int as deberia_ser_1;
rollback;

\echo 'F3. la clase conservada no se lista al dueno, no se programa y la purga responde sin_ejecutor'
begin;
insert into core.retention_class (data_class, vertical, description, default_days, min_days, max_days, executor) values ('otro_giro_citada', 'otro_giro', 'Clase de prueba citada por la bitacora', 30, 0, 365, 'plataforma');
insert into core.purge_run_log (organization_id, data_class, status) values ('00000000-0000-0000-0000-0000000e8a01', 'otro_giro_citada', 'ok');
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
create temp table _f3 (n integer) on commit drop;
grant all on _f3 to authenticated;
set local role authenticated;
insert into _f3 select count(*) from core.system_list_purge_targets(null, 500, null) where out_data_class = 'otro_giro_citada';
insert into _f3 select count(*) from core.system_run_retention_purge('00000000-0000-0000-0000-0000000e8a01', 'otro_giro_citada', false, 500) where out_status <> 'sin_ejecutor' or out_rows_affected <> 0;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
insert into _f3 select abs(count(*) - 2) + count(*) filter (where out_vertical <> 'restaurantes') from core.org_list_retention_policies('00000000-0000-0000-0000-0000000e8a01');
select (count(*) = 3 and sum(n) = 0)::int as deberia_ser_1 from _f3;
rollback;

\echo 'F4. el dueno no puede fijar politica sobre la clase conservada (22023)'
begin;
insert into core.retention_class (data_class, vertical, description, default_days, min_days, max_days, executor) values ('otro_giro_citada', 'otro_giro', 'Clase de prueba citada por la bitacora', 30, 0, 365, 'plataforma');
insert into core.purge_run_log (organization_id, data_class, status) values ('00000000-0000-0000-0000-0000000e8a01', 'otro_giro_citada', 'ok');
\i supabase/migrations/20240101001150_0112_core_solo_restaurantes.sql
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c02', true);
select core.org_set_retention_policy('00000000-0000-0000-0000-0000000e8a01', 'otro_giro_citada', 30) as should_fail;
rollback;
