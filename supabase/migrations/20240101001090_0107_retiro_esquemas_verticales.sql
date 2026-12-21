-- 0107_retiro_esquemas_verticales.sql — Retiro de hoteles, despachos, licitaciones y citas, paso 3 de 3: borra sus esquemas.
--
-- Autorización: decisión de Javier del 21-dic-2026: Atiende es SOLO restaurantes y las verticales hoteles, despachos, licitaciones y
-- citas se retiran por completo, incluidos sus esquemas en la base. En producción (lectura del 21-dic-2026) son 88 + 33 + 61 + 29
-- tablas; solo 7 tenían filas, todas de las organizaciones demo retiradas (hoteles.housekeeping_day_run,
-- hoteles.reservation_status_transition, hoteles.room_type, hoteles.tax_config, licitaciones.audit_trail, licitaciones.source_run,
-- licitaciones.tender). Ningún TypeScript consulta esos esquemas. Esta migración la aplica Javier o la sesión principal, CON RESPALDO
-- PREVIO de los 4 esquemas (abajo), y DESPUÉS de la 0105 (core deja de leerlos) y la 0106 (limpieza de las orgs demo).
--
-- Dependencias externas (inventario contra producción y contra una base con todas las migraciones, pg_depend + pg_proc.prosrc):
--   * Ninguna llave foránea, vista, policy, trigger ni tipo de columna de core/restaurantes apunta a estos esquemas (las llaves
--     foráneas van al revés: de sus tablas hacia core, y se van con ellas).
--   * Las 18 funciones de core que leían sus tablas ya no lo hacen desde la 0105 (debe aplicarse ANTES; el bloque de guarda de abajo
--     aborta si alguna función fuera de estos esquemas todavía los lee, para no dejar una función rota en silencio).
--   * La única pertenencia externa es citas.appointments en la publicación supabase_realtime: `drop ... cascade` la saca de la
--     publicación (la publicación sigue existiendo con las demás tablas).
--   * Sin pg_cron, crons de Vercel ni rutas del API que toquen estos esquemas. Los datos de core que nombran las verticales como texto
--     (core.organization.vertical de las 5 organizaciones demo conservadas, catálogo de retención, planes) NO se tocan: no dependen del
--     esquema. El CHECK de core.organization.vertical conserva los valores retirados porque esas 5 filas lo necesitan.
--
-- Justificación de seguridad: solo quita objetos y permisos (los GRANT de esas tablas y funciones desaparecen con ellas). No se crea ni
-- se amplía ningún permiso.
--
-- Respaldo ANTES de aplicar (Javier, con su cuenta; el repo nunca tiene la URL de producción):
--   BACKUP_SCHEMAS=hoteles,despachos,licitaciones,citas BACKUP_ENCRYPT=age BACKUP_AGE_RECIPIENT=<llave pública> \
--     BACKUP_DATABASE_URL=<sesión 5432> bash scripts/respaldo/backup.sh
--
-- Cómo revertir: restaurar ese respaldo con `pg_restore --schema=<esquema>` (estructura y datos); si no hubiera respaldo, los esquemas
-- se reconstruyen vacíos aplicando de nuevo, en orden, sus espejos que siguen en supabase/migrations/ (lista en
-- scripts/verify-migration-versions/espejos-retirados.json). Las funciones de core volverían a leerlos reaplicando sus definiciones
-- previas a la 0105.
-- Verificación: scripts/verify-verticales-retiro/ (Postgres real, en el gate de CI).

do $$
declare
  v_funciones text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ' order by 1)
    into v_funciones
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname not in ('hoteles', 'despachos', 'licitaciones', 'citas', 'pg_catalog', 'information_schema')
     and p.prosrc ~* '\m(hoteles|despachos|licitaciones|citas)\.';
  if v_funciones is not null then
    raise exception '0107: estas funciones todavía leen un esquema retirado; aplica la 0105 primero: %', v_funciones
      using errcode = '55000';
  end if;
end;
$$;

drop schema if exists hoteles cascade;
drop schema if exists despachos cascade;
drop schema if exists licitaciones cascade;
drop schema if exists citas cascade;
