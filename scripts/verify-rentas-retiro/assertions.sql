-- Retiro de la vertical rentas (migraciones 0103 y 0104) -- verificacion contra Postgres REAL con TODAS las migraciones aplicadas.
-- Comprueba: (A) el esquema rentas ya no existe y nada fuera de el lo lee; (B) las 12 funciones de core que lo leian existen con su
-- misma firma, security definer y search_path; (C) se ejecutan sin error en la sesion que les toca (sistema, superadmin, interna) y ya
-- no devuelven nada de 'rentas'; (D) los permisos siguen igual: anon y un usuario normal rebotan, las de sistema rechazan una sesion
-- real; (E) la purga diaria de retencion corre completa para todas las clases del catalogo.
-- Cada escenario corre en su propio `begin; ... rollback;`. Alias `should_fail` = debe terminar en ERROR; alias `..._deberia_ser_N`
-- = el valor esperado (scripts/verify-real-postgres-ci/run-gate.mjs). Datos ficticios.
-- Sesion de sistema del API = `set local role authenticated` SIN claim (auth.uid() nulo). Funciones internas (sin EXECUTE para
-- authenticated) = el dueno, como las invocan otras funciones security definer.
\pset pager off

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-0000000e7a01', 'restaurantes', 'Taqueria Retiro R1', 'taqueria-retiro-r1'),
  ('00000000-0000-0000-0000-0000000e7a02', 'rentas', 'Rentas Retiro RE1', 'rentas-retiro-re1')
on conflict do nothing;
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000000e7c01', 'retiro-superadmin@example.com', 'Superadmin Retiro', 'seed'),
  ('00000000-0000-0000-0000-0000000e7c02', 'retiro-normal@example.com', 'Usuario Normal Retiro', 'seed')
on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000000e7c02', '00000000-0000-0000-0000-0000000e7a01', null, 'owner', 'owner')
on conflict do nothing;
insert into core.platform_superadmin (staff_user_id) values ('00000000-0000-0000-0000-0000000e7c01') on conflict do nothing;

-- ═══ A) el esquema ya no existe y nada lo lee ═══
\echo 'A1. el esquema rentas no existe'
begin;
select count(*) as esquema_rentas_deberia_ser_0 from pg_namespace where nspname = 'rentas';
rollback;

\echo 'A2. ninguna funcion fuera de rentas lee rentas.* en su cuerpo'
begin;
select count(*) as funciones_que_leen_rentas_deberia_ser_0
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname not in ('pg_catalog', 'information_schema') and p.prosrc ~* '\mrentas\.';
rollback;

\echo 'A3. la policy del portal de propietario sobre core.organization ya no existe (la quita la 0104)'
begin;
select count(*) as policy_propietario_deberia_ser_0 from pg_policies
 where schemaname = 'core' and tablename = 'organization' and policyname = 'propietario ve organizaciones donde tiene presencia';
rollback;

\echo 'A4. ninguna policy, vista ni search_path de funcion menciona el esquema rentas'
begin;
select (select count(*) from pg_policies where coalesce(qual, '') ~* '\mrentas\.' or coalesce(with_check, '') ~* '\mrentas\.')
     + (select count(*) from pg_views where definition ~* '\mrentas\.')
     + (select count(*) from pg_proc p where exists (select 1 from unnest(p.proconfig) c where c ~* '^search_path=.*\mrentas\M'))
       as menciones_deberia_ser_0;
rollback;

-- ═══ B) las 12 funciones siguen con su firma, security definer y search_path ═══
\echo 'B1. las 12 funciones existen con la misma firma'
begin;
select count(to_regprocedure(f)) as funciones_deberia_ser_12 from (values
  ('core._arco_union()'),
  ('core._desatascar_outbox_colgados(integer)'),
  ('core._reencolar_mensaje_muerto(uuid, text, uuid)'),
  ('core.count_break_glass_abiertos_for_system(timestamptz, timestamptz)'),
  ('core.get_consola_operaciones_for_superadmin(uuid, date, date)'),
  ('core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid)'),
  ('core.get_outbox_dead_message_for_superadmin(uuid, text, uuid)'),
  ('core.get_outbox_health_for_superadmin(uuid)'),
  ('core.get_outbox_health_for_system(timestamptz, timestamptz)'),
  ('core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer)'),
  ('core.org_conteo_vertical(uuid, text, text, date, date)'),
  ('core.system_run_retention_purge(uuid, text, boolean, integer)')
) v (f);
rollback;

\echo 'B2. las 11 security definer lo siguen siendo y con search_path fijo (org_conteo_vertical es invoker, como antes)'
begin;
select count(*) as secdef_con_search_path_deberia_ser_11 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'core' and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
   and p.proname in ('_arco_union', '_desatascar_outbox_colgados', '_reencolar_mensaje_muerto', 'count_break_glass_abiertos_for_system',
                     'get_consola_operaciones_for_superadmin', 'get_operaciones_por_organizacion_for_superadmin',
                     'get_outbox_dead_message_for_superadmin', 'get_outbox_health_for_superadmin', 'get_outbox_health_for_system',
                     'list_outbox_mensajes_muertos_for_superadmin', 'system_run_retention_purge');
rollback;

\echo 'B3. las internas siguen sin EXECUTE para authenticated'
begin;
select count(*) filter (where has_function_privilege('authenticated', f, 'execute')) as internas_ejecutables_deberia_ser_0 from (values
  ('core._arco_union()'::regprocedure), ('core._desatascar_outbox_colgados(integer)'::regprocedure),
  ('core._reencolar_mensaje_muerto(uuid, text, uuid)'::regprocedure), ('core.org_conteo_vertical(uuid, text, text, date, date)'::regprocedure)
) v (f);
rollback;

-- ═══ C) se ejecutan sin error y ya no devuelven nada de rentas ═══
\echo 'C1. _arco_union (interna) corre y no trae filas de rentas'
begin;
select count(*) filter (where vertical = 'rentas') as arco_rentas_deberia_ser_0 from core._arco_union();
rollback;

\echo 'C2. _desatascar_outbox_colgados (interna, sesion de sistema) corre: 1 cola (restaurantes; las demas se retiraron en la 0105)'
begin;
select count(*) as colas_deberia_ser_1 from core._desatascar_outbox_colgados(30) where queue_name <> 'rentas';
rollback;

\echo 'C3. _desatascar_outbox_colgados ya no reporta la cola rentas'
begin;
select count(*) as cola_rentas_deberia_ser_0 from core._desatascar_outbox_colgados(30) where queue_name = 'rentas';
rollback;

\echo 'C4. _reencolar_mensaje_muerto con un intent valido de restaurantes corre (mensaje inexistente: false)'
begin;
insert into core.superadmin_action_intent (id, tipo, payload, resumen, estado, creado_por, vence_en, confirmado_en) values
  ('00000000-0000-0000-0000-0000000e7d01', 'reencolar_mensaje_muerto',
   '{"queue": "restaurantes", "mensajeId": "00000000-0000-0000-0000-0000000e7f01"}', 'Prueba de retiro', 'pending',
   '00000000-0000-0000-0000-0000000e7c01', now() + interval '1 hour', now());
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select (core._reencolar_mensaje_muerto('00000000-0000-0000-0000-0000000e7d01', 'restaurantes', '00000000-0000-0000-0000-0000000e7f01'))::int as reencolado_deberia_ser_0;
rollback;

\echo 'C5. _reencolar_mensaje_muerto con la cola rentas: cola desconocida (22023), no un 42P01'
begin;
insert into core.superadmin_action_intent (id, tipo, payload, resumen, estado, creado_por, vence_en, confirmado_en) values
  ('00000000-0000-0000-0000-0000000e7d02', 'reencolar_mensaje_muerto',
   '{"queue": "rentas", "mensajeId": "00000000-0000-0000-0000-0000000e7f02"}', 'Prueba de retiro', 'pending',
   '00000000-0000-0000-0000-0000000e7c01', now() + interval '1 hour', now());
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
do $$
begin
  perform core._reencolar_mensaje_muerto('00000000-0000-0000-0000-0000000e7d02', 'rentas', '00000000-0000-0000-0000-0000000e7f02');
  raise exception 'no debio llegar aqui';
exception when sqlstate '22023' then
  null;
end $$;
rollback;

\echo 'C6. count_break_glass_abiertos_for_system (sesion de sistema) corre y devuelve 0'
begin;
set local role authenticated;
select core.count_break_glass_abiertos_for_system(now() - interval '1 day', now()) as break_glass_deberia_ser_0;
rollback;

\echo 'C7. get_consola_operaciones_for_superadmin (superadmin) corre: 1 vertical (restaurantes; las demas se retiraron en la 0105), ninguna fila de rentas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(distinct vertical) as verticales_deberia_ser_1 from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000e7c01', '2026-12-01', '2026-12-14') where vertical <> 'rentas';
rollback;

\echo 'C8. get_consola_operaciones_for_superadmin ya no emite filas de rentas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as filas_rentas_deberia_ser_0 from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000e7c01', '2026-12-01', '2026-12-14') where vertical = 'rentas';
rollback;

\echo 'C9. get_operaciones_por_organizacion_for_superadmin (superadmin) corre: R1 aparece y se lee de verdad (sin razon)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as r1_deberia_ser_1 from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000e7c01', '2026-12-01', '2026-12-14', '2026-12-14')
 where organization_id = '00000000-0000-0000-0000-0000000e7a01' and razon is null;
rollback;

\echo 'C10. get_operaciones_por_organizacion_for_superadmin: la organizacion rentas ya no produce fila'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as filas_rentas_deberia_ser_0 from core.get_operaciones_por_organizacion_for_superadmin('00000000-0000-0000-0000-0000000e7c01', '2026-12-01', '2026-12-14', '2026-12-14')
 where vertical = 'rentas' or organization_id = '00000000-0000-0000-0000-0000000e7a02';
rollback;

\echo 'C11. get_outbox_dead_message_for_superadmin corre con la cola rentas (0 filas, sin 42P01)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as filas_deberia_ser_0 from core.get_outbox_dead_message_for_superadmin('00000000-0000-0000-0000-0000000e7c01', 'rentas', '00000000-0000-0000-0000-0000000e7f03');
rollback;

\echo 'C12. get_outbox_health_for_superadmin corre: 1 cola (restaurantes, 0105)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as colas_deberia_ser_1 from core.get_outbox_health_for_superadmin('00000000-0000-0000-0000-0000000e7c01');
rollback;

\echo 'C13. get_outbox_health_for_superadmin ya no lista la cola rentas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as cola_rentas_deberia_ser_0 from core.get_outbox_health_for_superadmin('00000000-0000-0000-0000-0000000e7c01') where queue_name = 'rentas';
rollback;

\echo 'C14. get_outbox_health_for_system (sesion de sistema) corre: 1 cola (restaurantes, 0105), ninguna rentas'
begin;
set local role authenticated;
select count(*) filter (where queue_name <> 'rentas') as colas_deberia_ser_1 from core.get_outbox_health_for_system(now() - interval '1 day', now());
rollback;

\echo 'C15. list_outbox_mensajes_muertos_for_superadmin corre (sin mensajes muertos: 0 filas)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as muertos_deberia_ser_0 from core.list_outbox_mensajes_muertos_for_superadmin('00000000-0000-0000-0000-0000000e7c01', 20);
rollback;

\echo 'C16. org_conteo_vertical (interna) corre para las 6 verticales x 4 metricas sin caer a fuente_no_migrada'
begin;
select count(*) filter (where c.o_razon = 'fuente_no_migrada') as fuente_no_migrada_deberia_ser_0
  from (values ('restaurantes'), ('hoteles'), ('citas'), ('despachos'), ('licitaciones'), ('rentas')) v (vertical)
  cross join (values ('operaciones'), ('conversaciones'), ('catalogo'), ('whatsapp')) m (metrica)
  cross join lateral core.org_conteo_vertical('00000000-0000-0000-0000-0000000e7a01', v.vertical, m.metrica, null, null) c;
rollback;

\echo 'C17. org_conteo_vertical con rentas: operaciones -> sin_fuente y catalogo -> no_aplica (razon honesta, no un error)'
begin;
select count(*) as razones_honestas_deberia_ser_2 from (
  select o_razon from core.org_conteo_vertical('00000000-0000-0000-0000-0000000e7a02', 'rentas', 'operaciones', null, null) where o_razon = 'sin_fuente'
  union all
  select o_razon from core.org_conteo_vertical('00000000-0000-0000-0000-0000000e7a02', 'rentas', 'catalogo', null, null) where o_razon = 'no_aplica'
) s;
rollback;

-- ═══ D) permisos sin cambios ═══
\echo 'D1. anon no puede ejecutar una funcion de superadmin'
begin;
set local role anon;
select count(*) as should_fail from core.get_outbox_health_for_superadmin('00000000-0000-0000-0000-0000000e7c01');
rollback;

\echo 'D2. un usuario normal (no superadmin) no ve la salud del outbox: 0 filas'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c02', true);
select count(*) as filas_deberia_ser_0 from core.get_outbox_health_for_superadmin('00000000-0000-0000-0000-0000000e7c02');
rollback;

\echo 'D3. un usuario normal no puede hacerse pasar por el superadmin (p_caller_id ajeno): 0 filas en la consola'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c02', true);
select count(*) as filas_deberia_ser_0 from core.get_consola_operaciones_for_superadmin('00000000-0000-0000-0000-0000000e7c01', '2026-12-01', '2026-12-14');
rollback;

\echo 'D4. system_run_retention_purge rechaza una sesion real (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c01', true);
select count(*) as should_fail from core.system_run_retention_purge('00000000-0000-0000-0000-0000000e7a01', 'restaurantes_whatsapp_conversaciones', true, 10);
rollback;

\echo 'D5. count_break_glass_abiertos_for_system rechaza una sesion real (42501)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c02', true);
select core.count_break_glass_abiertos_for_system(now() - interval '1 day', now()) as should_fail;
rollback;

\echo 'D6. un usuario normal no puede ejecutar una funcion interna (_arco_union)'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000e7c02', true);
select count(*) as should_fail from core._arco_union();
rollback;

-- ═══ E) la purga diaria de retencion corre completa ═══
-- `authenticated` no lee core.retention_class directo (el API la recorre por funciones): E0 fija, como dueno, que el catalogo
-- son exactamente estas 6 clases, y E1/E4 las recorren todas en la sesion de sistema.
\echo 'E0. el catalogo de retencion son exactamente las 6 clases que recorren E1 y E4'
begin;
select count(*) as clases_fuera_de_la_lista_deberia_ser_0 from core.retention_class
 where data_class not in ('restaurantes_whatsapp_conversaciones', 'restaurantes_voz_transcripciones', 'hoteles_identidad_documento',
                          'plataforma_agent_run', 'rentas_huesped_pii', 'rentas_acceso_instrucciones');
rollback;

\echo 'E1. system_run_retention_purge (sesion de sistema) corre para TODAS las clases del catalogo, sin error'
begin;
set local role authenticated;
select count(*) filter (where r.out_status in ('ok', 'sin_ejecutor')) as clases_con_corrida_deberia_ser_6
  from (values ('restaurantes_whatsapp_conversaciones'), ('restaurantes_voz_transcripciones'), ('hoteles_identidad_documento'),
        ('plataforma_agent_run'), ('rentas_huesped_pii'), ('rentas_acceso_instrucciones')) v (data_class)
  cross join lateral core.system_run_retention_purge('00000000-0000-0000-0000-0000000e7a01', v.data_class, false, 500) r;
rollback;

\echo 'E2. las dos clases de restaurantes purgan de verdad (ok)'
begin;
set local role authenticated;
select count(*) filter (where r.out_status = 'ok') as purgas_ok_deberia_ser_2
  from (values ('restaurantes_whatsapp_conversaciones'), ('restaurantes_voz_transcripciones')) v (data_class)
  cross join lateral core.system_run_retention_purge('00000000-0000-0000-0000-0000000e7a01', v.data_class, false, 500) r;
rollback;

\echo 'E3. una clase rentas_* ya no tiene ejecutor: sin_ejecutor, sin tocar nada y sin 42P01'
begin;
set local role authenticated;
select count(*) as sin_ejecutor_deberia_ser_1 from core.system_run_retention_purge('00000000-0000-0000-0000-0000000e7a02', 'rentas_huesped_pii', false, 500) r
 where r.out_status = 'sin_ejecutor' and r.out_rows_affected = 0;
rollback;

\echo 'E4. cada corrida queda en core.purge_run_log (una por clase)'
begin;
set local role authenticated;
select count(*) from (values ('restaurantes_whatsapp_conversaciones'), ('restaurantes_voz_transcripciones'), ('hoteles_identidad_documento'),
        ('plataforma_agent_run'), ('rentas_huesped_pii'), ('rentas_acceso_instrucciones')) v (data_class)
  cross join lateral core.system_run_retention_purge('00000000-0000-0000-0000-0000000e7a01', v.data_class, true, 10) r;
reset role;
select count(*) as corridas_en_log_deberia_ser_6 from core.purge_run_log where organization_id = '00000000-0000-0000-0000-0000000e7a01';
rollback;
