-- 0111_borrar_cuentas_y_planes_de_otras_verticales.sql — Atiende es solo para restaurantes: borra lo que quedaba de otros giros en core.
--
-- Contexto: decision de Javier del 24-dic-2026, confirmada como borrado permanente. Respaldo previo de las filas fuera del repositorio.
--
-- Que hace (idempotente):
--   1. Borra las taxonomias de venta y los planes de otros giros. Ninguna cuenta los usa: si alguna los usara, la llave foranea aborta.
--   2. Borra las organizaciones archivadas de otros giros que no tienen ninguna bitacora. Las que si la tienen se conservan archivadas: su
--      evidencia de accesos, acciones y purgas es inmutable y no se toca.
--
-- Justificacion de seguridad: no crea permisos ni policies y no desactiva ningun trigger ni proteccion de bitacoras. Guardia: aborta si alguna
-- de las cuentas por borrar no esta archivada o tiene sucursales o membresias.
-- Compatibilidad: el codigo anterior y el nuevo funcionan igual con o sin ella.

do $borrar$
declare
  v_ids uuid[];
begin
  delete from core.cerebro_taxonomia where vertical not in ('restaurantes', 'plataforma');
  delete from core.plan where vertical <> 'restaurantes';

  select coalesce(array_agg(o.id), '{}') into v_ids
    from core.organization o
   where o.archived_at is not null and o.vertical <> 'restaurantes'
     and not exists (select 1 from core.purge_run_log x where x.organization_id = o.id)
     and not exists (select 1 from core.impersonation_audit_log x where x.organization_id = o.id)
     and not exists (select 1 from core.impersonation_session x where x.organization_id = o.id)
     and not exists (select 1 from core.org_admin_action x where x.organization_id = o.id)
     and not exists (select 1 from core.data_chat_query_log x where x.organization_id = o.id)
     and not exists (select 1 from core.superadmin_security_event x where x.organization_id = o.id);

  if exists (select 1 from core.property p where p.organization_id = any (v_ids))
     or exists (select 1 from core.membership m where m.organization_id = any (v_ids)) then
    raise exception '0111: una cuenta por borrar tiene sucursales o membresias' using errcode = '55000';
  end if;
  delete from core.organization where id = any (v_ids);
end;
$borrar$;
