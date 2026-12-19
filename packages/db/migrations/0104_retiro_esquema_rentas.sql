-- 0104_retiro_esquema_rentas.sql — Retiro de la vertical rentas, paso 2 de 2: borra el esquema `rentas`.
--
-- Autorización: Javier autorizó el 14-dic-2026 borrar el esquema `rentas` de producción (54 tablas con ~4 filas de prueba y 72
-- funciones propias). La vertical ya se había quitado del código ese mismo día (VERTICALES_RETIRADAS en @atiende/core-tenancy; ningún
-- TypeScript consulta `rentas.*`). Esta migración la aplica Javier o la sesión principal, CON RESPALDO PREVIO del esquema (abajo).
--
-- Dependencias externas (inventario contra una base con todas las migraciones, pg_depend + pg_proc.prosrc):
--   * Ninguna llave foránea, vista, trigger, tipo ni columna de otro esquema apunta a `rentas`.
--   * Las 12 funciones de core que leían `rentas.*` en su cuerpo ya no lo hacen desde la 0103 (debe aplicarse ANTES; el bloque de
--     guarda de abajo aborta si alguna función fuera de `rentas` todavía lo lee, para no dejar una función rota en silencio).
--   * Una sola dependencia real: la policy "propietario ve organizaciones donde tiene presencia" sobre core.organization (rentas 007,
--     portal de propietario) consulta rentas.owner_organization. `cascade` la borraría igual; se quita aquí de forma EXPLÍCITA para
--     que el efecto quede escrito. Sin rentas no hay propietarios: la policy ya no puede conceder nada.
--   * Sin pg_cron, crons de Vercel ni publicaciones que toquen `rentas`. Los datos de core que nombran la vertical como texto
--     (core.organization.vertical = 'rentas', core.retention_class 'rentas_*', planes) NO se tocan: no dependen del esquema.
--
-- Justificación de seguridad: solo quita objetos y permisos (las GRANT de rentas desaparecen con sus tablas y funciones). No se crea
-- ni se amplía ningún permiso. Quitar la policy reduce lo que `authenticated` puede ver de core.organization a la policy de staff.
--
-- Respaldo ANTES de aplicar (Javier, con su cuenta; el repo nunca tiene la URL de producción):
--   BACKUP_SCHEMAS=rentas BACKUP_ENCRYPT=age BACKUP_AGE_RECIPIENT=<llave pública> BACKUP_DATABASE_URL=<sesión 5432> \
--     bash scripts/respaldo/backup.sh
--   (pg_dump -Fc solo del esquema: estructura + datos + GRANT, en una sola foto; catalog.json trae el conteo por tabla.)
--
-- Cómo revertir: restaurar ese respaldo con `pg_restore --schema=rentas` (estructura y datos); si no hubiera respaldo, el esquema se
-- reconstruye vacío aplicando de nuevo, en orden, los espejos de rentas que siguen en supabase/migrations/ (lista en
-- scripts/verify-migration-versions/espejos-retirados.json) y la policy de 20240101000030_007_owner_portal_core_organization_policy.sql.
-- Las 12 funciones de core volverían a leer rentas reaplicando sus definiciones previas (lista en la cabecera de la 0103).
-- Verificación: scripts/verify-rentas-retiro/ (Postgres real, en el gate de CI).

do $$
declare
  v_funciones text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ' order by 1)
    into v_funciones
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname not in ('rentas', 'pg_catalog', 'information_schema')
     and p.prosrc ~* '\mrentas\.';
  if v_funciones is not null then
    raise exception '0104: estas funciones todavía leen el esquema rentas; aplica la 0103 primero: %', v_funciones
      using errcode = '55000';
  end if;
end;
$$;

drop policy if exists "propietario ve organizaciones donde tiene presencia" on core.organization;

drop schema if exists rentas cascade;
