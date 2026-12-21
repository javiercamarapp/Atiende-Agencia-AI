-- Retiro de hoteles, despachos, licitaciones y citas (migraciones 0105, 0106 y 0107) -- verificacion contra Postgres REAL con TODAS las
-- migraciones aplicadas. Comprueba: (A) los 4 esquemas ya no existen y nada fuera de ellos los lee; las 4 funciones que solo servian a
-- verticales retiradas ya no existen; el CHECK de core.organization.vertical conserva los valores retirados (filas historicas);
-- (B) las 14 funciones reescritas existen con su misma firma, security definer y search_path; (C) se ejecutan sin error en la sesion
-- que les toca y solo devuelven restaurantes; las verticales retiradas responden con razones honestas o 22023; (D) los permisos siguen
-- igual: anon y un usuario normal rebotan, las de sistema rechazan una sesion real, las internas no son ejecutables por authenticated.
-- Cada escenario corre en su propio `begin; ... rollback;`. Alias `should_fail` = debe terminar en ERROR; alias `..._deberia_ser_N`
-- = el valor esperado (scripts/verify-real-postgres-ci/run-gate.mjs). Datos ficticios.
-- Sesion de sistema del API = `set local role authenticated` SIN claim (auth.uid() nulo). Funciones internas (sin EXECUTE para
-- authenticated) = el dueno, como las invocan otras funciones security definer.
-- La limpieza de datos de la 0106 no se puede ejercitar aqui (el gate aplica las migraciones antes de sembrar): la prueba con datos
-- sembrados ANTES de la 0106 esta en prueba-limpieza-0106.sh (manual, Postgres local).
\pset pager off

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000e8a01', 'restaurantes', 'Taqueria Retiro V1', 'taqueria-retiro-v1'),
  ('00000000-0000-0000-0000-0000000e8a02', 'hoteles', 'Hotel Retiro V2', 'hotel-retiro-v2')
on conflict do nothing;
insert into core.property (id, organization_id, vertical, name) values
  ('00000000-0000-0000-0000-0000000e8b01', '00000000-0000-0000-0000-0000000e8a01', 'restaurantes', 'Sucursal V1'),
  ('00000000-0000-0000-0000-0000000e8b02', '00000000-0000-0000-0000-0000000e8a02', 'hoteles', 'Hotel V2')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000e8c01', 'retiro-v-superadmin@example.com', 'Superadmin Retiro V', 'seed'),
  ('00000000-0000-0000-0000-0000000e8c02', 'retiro-v-normal@example.com', 'Usuario Normal Retiro V', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000e8c02', '00000000-0000-0000-0000-0000000e8a01', null, 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000000e8c02', '00000000-0000-0000-0000-0000000e8a02', null, 'owner', 'owner')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000e8c01') on conflict do nothing;
insert into restaurantes.messaging_outbox (id, organization_id, channel, event_type, dedupe_key, payload, status, attempts, last_error_class) values
  ('00000000-0000-0000-0000-0000000e8f01', '00000000-0000-0000-0000-0000000e8a01', 'email', 'aviso', 'retiro-v-dead', '{}'::jsonb, 'dead', 5, 'permanent_failure')
on conflict do nothing;

-- ═══ A) los esquemas ya no existen y nada los lee ═══
\echo 'A1. los esquemas hoteles, despachos, licitaciones y citas no existen'
begin;
select count(*) as esquemas_retirados_deberia_ser_0 from pg_namespace where nspname in ('hoteles', 'despachos', 'licitaciones', 'citas');
rollback;

\echo 'A2. ninguna funcion lee hoteles.*, despachos.*, licitaciones.* ni citas.* en su cuerpo'
begin;
select count(*) as funciones_que_leen_retiradas_deberia_ser_0
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname not in ('pg_catalog', 'information_schema') and p.prosrc ~* '\m(hoteles|despachos|licitaciones|citas)\.';
rollback;

\echo 'A3. ninguna policy, vista ni search_path de funcion menciona un esquema retirado'
begin;
select (select count(*) from pg_policies where coalesce(qual, '') || coalesce(with_check, '') ~* '\m(hoteles|despachos|licitaciones|citas)\.')
     + (select count(*) from pg_views where definition ~* '\m(hoteles|despachos|licitaciones|citas)\.')
     + (select count(*) from pg_proc p where exists (select 1 from unnest(p.proconfig) c where c ~* '^search_path=.*\m(hoteles|despachos|licitaciones|citas)\M'))
       as menciones_deberia_ser_0;
rollback;

\echo 'A4. las 4 funciones que solo servian a verticales retiradas ya no existen'
begin;
select count(to_regprocedure(f)) as funciones_quitadas_deberia_ser_0 from (values
  ('core.get_fichas_conciliados_for_superadmin(uuid)'),
  ('core.get_fichas_documentos_extraidos_for_superadmin(uuid)'),
  ('core.list_licitaciones_source_runs_for_superadmin(uuid)'),
  ('core.list_licitaciones_source_runs_for_system()')
) v (f);
rollback;

\echo 'A5. el CHECK de core.organization.vertical conserva las verticales retiradas (las 5 organizaciones demo conservadas lo necesitan)'
begin;
insert into core.organization (vertical, name, slug) values ('licitaciones', 'Historica', 'historica-retiro-v');
select count(*) as historica_deberia_ser_1 from core.organization where slug = 'historica-retiro-v';
rollback;

\echo 'A6. citas.appointments ya no esta en la publicacion supabase_realtime'
begin;
select count(*) as tablas_publicadas_retiradas_deberia_ser_0 from pg_publication_tables where schemaname in ('hoteles', 'despachos', 'licitaciones', 'citas');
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

\echo 'C3. _reencolar_mensaje_muerto con una cola retirada (hoteles): cola desconocida (22023), no un 42P01'
begin;
insert into core.superadmin_action_intent (id, tipo, payload, resumen, estado, creado_por, vence_en, confirmado_en) values
  ('00000000-0000-0000-0000-0000000e8d01', 'reencolar_mensaje_muerto',
   '{"queue": "hoteles", "mensajeId": "00000000-0000-0000-0000-0000000e8f02"}', 'Prueba de retiro', 'pending',
   '00000000-0000-0000-0000-0000000e8c01', now() + interval '1 hour', now());
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
do $$
begin
  perform core._reencolar_mensaje_muerto('00000000-0000-0000-0000-0000000e8d01', 'hoteles', '00000000-0000-0000-0000-0000000e8f02');
  raise exception 'no debio llegar aqui';
exception when sqlstate '22023' then
  null;
end $$;
rollback;

\echo 'C4. _reencolar_mensaje_muerto con un intent valido de restaurantes reencola el mensaje muerto'
begin;
insert into core.superadmin_action_intent (id, tipo, payload, resumen, estado, creado_por, vence_en, confirmado_en) values
  ('00000000-0000-0000-0000-0000000e8d02', 'reencolar_mensaje_muerto',
   '{"queue": "restaurantes", "mensajeId": "00000000-0000-0000-0000-0000000e8f01"}', 'Prueba de retiro', 'pending',
   '00000000-0000-0000-0000-0000000e8c01', now() + interval '1 hour', now());
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select (core._reencolar_mensaje_muerto('00000000-0000-0000-0000-0000000e8d02', 'restaurantes', '00000000-0000-0000-0000-0000000e8f01'))::int as reencolado_deberia_ser_1;
rollback;

\echo 'C5. crear_propiedad_interna para una organizacion de vertical retirada (hoteles): vertical no soportada (22023)'
begin;
do $$
begin
  perform core.crear_propiedad_interna('00000000-0000-0000-0000-0000000e8a02', 'Hotel Nuevo', null, '00000000-0000-0000-0000-0000000e8c02', 'dueno', null);
  raise exception 'no debio llegar aqui';
exception when sqlstate '22023' then
  null;
end $$;
rollback;

\echo 'C6. crear_propiedad_interna para restaurantes sigue creando sucursal con branch_detail'
begin;
select count(*) from core.crear_propiedad_interna('00000000-0000-0000-0000-0000000e8a01', 'Sucursal Nueva Retiro', null, '00000000-0000-0000-0000-0000000e8c02', 'dueno', null);
select count(*) as sucursal_con_detalle_deberia_ser_1 from restaurantes.branch_detail bd join core.property p on p.id = bd.property_id
 where p.organization_id = '00000000-0000-0000-0000-0000000e8a01' and p.name = 'Sucursal Nueva Retiro';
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

\echo 'C9. get_operaciones_por_organizacion_for_superadmin: V1 (restaurantes) aparece; V2 (hoteles, historica) ya no produce fila'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select ((select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000e8c01', '2026-12-01', '2026-12-21', '2026-12-21') where organization_id = '00000000-0000-0000-0000-0000000e8a01' and razon is null) = 1
    and (select count(*) from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000e8c01', '2026-12-01', '2026-12-21', '2026-12-21') where organization_id = '00000000-0000-0000-0000-0000000e8a02' or vertical <> 'restaurantes') = 0)::int as deberia_ser_1;
rollback;

\echo 'C10. get_outbox_dead_message_for_superadmin: ve el mensaje muerto de restaurantes; con una cola retirada, 0 filas sin 42P01'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e8c01', true);
select ((select count(*) from core.get_outbox_dead_message_for_superadmin('00000000-0000-0000-0000-0000000e8c01', 'restaurantes', '00000000-0000-0000-0000-0000000e8f01')) = 1
    and (select count(*) from core.get_outbox_dead_message_for_superadmin('00000000-0000-0000-0000-0000000e8c01', 'citas', '00000000-0000-0000-0000-0000000e8f01')) = 0)::int as deberia_ser_1;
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

\echo 'C15. org_conteo_vertical con verticales retiradas: razones honestas (sin_fuente / sin_whatsapp / no_aplica), nunca un error'
begin;
select count(*) as razones_honestas_deberia_ser_16 from (values ('hoteles'), ('citas'), ('despachos'), ('licitaciones')) v (vertical)
  cross join (values ('operaciones', 'sin_fuente'), ('conversaciones', 'sin_whatsapp'), ('catalogo', 'no_aplica'), ('whatsapp', 'no_aplica')) m (metrica, razon)
  cross join lateral core.org_conteo_vertical('00000000-0000-0000-0000-0000000e8a02', v.vertical, m.metrica, null, null) c
 where c.o_cantidad is null and c.o_razon = m.razon;
rollback;

\echo 'C16. propiedad_pasos_activacion: restaurantes da sus 3 pasos; una propiedad de vertical retirada, ninguno'
begin;
select ((select count(*) from core.propiedad_pasos_activacion('00000000-0000-0000-0000-0000000e8b01')) = 3
    and (select count(*) from core.propiedad_pasos_activacion('00000000-0000-0000-0000-0000000e8b02')) = 0)::int as deberia_ser_1;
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
