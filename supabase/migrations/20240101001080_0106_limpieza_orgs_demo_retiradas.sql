-- 0106_limpieza_orgs_demo_retiradas.sql — Retiro de hoteles, despachos, licitaciones y citas, paso 2 de 3: borra los datos de las 5
-- organizaciones demo de verticales retiradas y las deja suspendidas.
--
-- Contexto: decisión de Javier del 21-dic-2026: Atiende es SOLO restaurantes. En producción quedan 5 organizaciones demo de giros
-- retirados: demo-citas, demo-despachos, demo-hoteles, demo-licitaciones y demo-rentas. Decisión: sus filas de core.organization y sus
-- bitácoras de auditoría inmutables (append-only) SE CONSERVAN (no se destruye auditoría); todo lo demás de esas organizaciones en
-- `core` y `restaurantes` se borra. La 0107 borra después los esquemas hoteles/despachos/licitaciones/citas completos.
--
-- Qué hace (idempotente: una segunda corrida no encuentra nada que borrar):
--   1. Identifica las organizaciones por slug Y por vertical retirada a la vez (una organización de restaurantes nunca entra, aunque
--      alguien le pusiera uno de esos slugs); aborta si el conjunto incluyera una organización de restaurantes.
--   2. Borra sus filas de TODA tabla de `core` y `restaurantes` con columna `organization_id`, salvo las que se conservan (abajo). Las
--      tablas hijas sin `organization_id` (por `property_id`, `membership`, etc.) se van por sus llaves foráneas ON DELETE CASCADE. Las
--      tablas se recorren en pasadas: si una falla por una llave foránea que todavía la referencia (23503), se reintenta en la pasada
--      siguiente, ya borrada la tabla hija. Si al final alguna sigue fallando, la migración aborta y no borra nada.
--   3. Las deja en status 'suspended' (el código ya no las lista ni les da acceso; así ninguna ruta las trata como operables).
--
-- Se conservan (no se borra nada de ellas):
--   * core.organization (la fila de cada organización).
--   * Bitácoras inmutables con trigger que bloquea DELETE: core.impersonation_audit_log, core.impersonation_session, core.purge_run_log
--     (las únicas con filas de estas organizaciones en producción al 21-dic-2026: 2, 1 y 156) y, por la misma regla, core.authz_audit_log,
--     core.cfo_access_log, core.cfo_cockpit_log, core.customer_contract_version, core.data_chat_query_log, core.org_admin_action,
--     core.plan_audit_log, core.privacy_notice_acceptance, core.privacy_notice_version, core.superadmin_org_access_log,
--     core.superadmin_security_event, core.whatsapp_meta_evento, restaurantes.audit_log, restaurantes.data_rights_events,
--     restaurantes.voice_tool_audit, restaurantes.cfo_costo_captura, restaurantes.sr_import_lote, restaurantes.sr_resumen_dia,
--     restaurantes.sr_ticket.
--   * core.impersonation_chain_head: es la cabeza de la cadena de hashes de core.impersonation_audit_log; borrarla rompería la
--     verificación de esa cadena para la organización.
--
-- En producción (lectura del 21-dic-2026) esto borra: 5 core.property, 5 core.membership (de una sola cuenta, que conserva sus otras
-- membresías) y 5 core.billing_snapshot_monthly, más en cascada las filas de hoteles/citas/despachos/licitaciones que cuelgan de esas
-- propiedades (de todos modos se van con la 0107). Ninguna fila de restaurantes pertenece a estas organizaciones.
--
-- NO toca datos de los-taquitos-de-pm, grupo-sandritos, demo-restaurantes ni demo-cadena: todo borrado filtra por el conjunto de
-- arriba, que solo contiene organizaciones de verticales retiradas.
--
-- Justificación de seguridad: solo borra filas y cambia un status; no crea ni amplía ningún permiso. Corre como el dueño de la
-- migración (los triggers append-only siguen activos: si una tabla inmutable no estuviera en la lista, el DELETE abortaría la migración
-- en vez de borrar auditoría en silencio).
-- Respaldo ANTES de aplicar (Javier, con su cuenta): pg_dump de los esquemas core y restaurantes (scripts/respaldo/backup.sh).
-- Cómo revertir: restaurar desde ese respaldo las filas de esas 5 organizaciones; el status anterior era 'active'.
-- Verificación: scripts/verify-verticales-retiro/ (Postgres real, en el gate de CI).

do $$
declare
  v_orgs uuid[];
  v_conservar text[] := array[
    'core.organization', 'core.impersonation_chain_head',
    'core.impersonation_audit_log', 'core.impersonation_session', 'core.purge_run_log',
    'core.authz_audit_log', 'core.cfo_access_log', 'core.cfo_cockpit_log', 'core.customer_contract_version',
    'core.data_chat_query_log', 'core.org_admin_action', 'core.plan_audit_log', 'core.privacy_notice_acceptance',
    'core.privacy_notice_version', 'core.superadmin_org_access_log', 'core.superadmin_security_event', 'core.whatsapp_meta_evento',
    'restaurantes.audit_log', 'restaurantes.data_rights_events', 'restaurantes.voice_tool_audit', 'restaurantes.cfo_costo_captura',
    'restaurantes.sr_import_lote', 'restaurantes.sr_resumen_dia', 'restaurantes.sr_ticket'
  ];
  v_pendientes text[];
  v_fallidas text[];
  v_tabla text;
  v_pasada integer := 0;
  v_ultimo_error text;
begin
  select coalesce(array_agg(o.id), '{}') into v_orgs
    from core.organization o
   where o.slug in ('demo-citas', 'demo-despachos', 'demo-hoteles', 'demo-licitaciones', 'demo-rentas')
     and o.vertical in ('citas', 'despachos', 'hoteles', 'licitaciones', 'rentas');

  if exists (select 1 from core.organization o where o.id = any(v_orgs) and o.vertical = 'restaurantes') then
    raise exception '0106: el conjunto a limpiar incluye una organizacion de restaurantes' using errcode = '55000';
  end if;
  if cardinality(v_orgs) = 0 then
    return;
  end if;

  select coalesce(array_agg(format('%I.%I', c.table_schema, c.table_name) order by c.table_schema, c.table_name), '{}')
    into v_pendientes
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
   where c.table_schema in ('core', 'restaurantes')
     and c.column_name = 'organization_id'
     and c.data_type = 'uuid'
     and (c.table_schema || '.' || c.table_name) <> all (v_conservar);

  while cardinality(v_pendientes) > 0 loop
    v_pasada := v_pasada + 1;
    v_fallidas := '{}';
    foreach v_tabla in array v_pendientes loop
      begin
        execute format('delete from %s where organization_id = any($1)', v_tabla) using v_orgs;
      exception when foreign_key_violation then
        v_fallidas := v_fallidas || v_tabla;
        v_ultimo_error := sqlerrm;
      end;
    end loop;
    if cardinality(v_fallidas) = cardinality(v_pendientes) or v_pasada >= 10 then
      raise exception '0106: no se pudieron limpiar estas tablas por llaves foraneas: % (ultimo error: %)', v_fallidas, v_ultimo_error
        using errcode = '23503';
    end if;
    v_pendientes := v_fallidas;
  end loop;

  update core.organization o set status = 'suspended' where o.id = any(v_orgs) and o.status <> 'suspended';
end;
$$;

-- Latidos de las tareas programadas de las verticales retiradas (26 en produccion el 21-dic-2026): sus rutas ya no existen y el
-- panel de Salud las marcaria como caidas para siempre. Los latidos de restaurantes y de core no se tocan.
delete from core.cron_heartbeat where cron_name ~ '^/internal/(citas|despachos|hoteles|licitaciones|rentas)/';
