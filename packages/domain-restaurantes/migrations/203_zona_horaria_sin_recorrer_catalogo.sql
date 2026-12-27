-- 203 -- Estadísticas rápidas: la zona horaria de una sucursal se resuelve sin recorrer el catálogo de zonas de PostgreSQL.
--
-- POR QUÉ: `voz_zona_horaria` (035) y `cfo_zonas` (082) validan la zona contra `pg_timezone_names`, una vista que abre ~1,200 archivos del servidor en cada
-- recorrido (80 ms medidos con EXPLAIN ANALYZE en producción, 24-dic-2026). Cada función de Estadísticas la recorre de una a nueve veces: `cfo_cobertura`,
-- que corre en todas las pantallas, promediaba 598 ms, y una carga de «Todo el grupo» sumaba más de 3 s solo en esto.
--
-- QUÉ HACE: vuelve a definir las dos funciones con la MISMA firma y el mismo resultado. Una zona de la lista de México de abajo (todas existen en el catálogo de
-- PostgreSQL) se acepta sin consultarlo; cualquier otra sigue el camino anterior: vale si está en `pg_timezone_names`; si no, o si es nula, 'America/Mexico_City'.
-- El `case` garantiza que el catálogo solo se recorra cuando la zona no es de la lista.
--
-- Justificación de seguridad: igual que la 035 y la 082. SECURITY DEFINER con search_path fijo y SIN permiso de ejecución para nadie: solo las llaman otras
-- funciones del esquema, que ya autorizaron al usuario. No lee nada nuevo ni agrega permisos, tablas o políticas.
--
-- Depende de 035 y 082. Orden de despliegue: indistinto; el código no la necesita (sin ella solo es más lento). Prueba: scripts/verify-restaurantes-zona-horaria/.
--
-- REVERSA: volver a ejecutar `create or replace function restaurantes.voz_zona_horaria` de la 035 y `restaurantes.cfo_zonas` de la 082.

create or replace function restaurantes.voz_zona_horaria(p_property_id uuid)
returns text
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select coalesce(
    (select bd.zona_horaria from restaurantes.branch_detail bd
      where bd.property_id = p_property_id
        and bd.zona_horaria is not null
        and case when bd.zona_horaria in ('America/Mexico_City', 'America/Merida', 'America/Cancun', 'America/Monterrey', 'America/Matamoros', 'America/Chihuahua',
                                          'America/Ciudad_Juarez', 'America/Ojinaga', 'America/Hermosillo', 'America/Mazatlan', 'America/Bahia_Banderas', 'America/Tijuana')
                 then true
                 else exists (select 1 from pg_catalog.pg_timezone_names z where z.name = bd.zona_horaria) end),
    'America/Mexico_City'
  );
$$;
revoke all on function restaurantes.voz_zona_horaria(uuid) from public, anon, authenticated;

create or replace function restaurantes.cfo_zonas(p_props uuid[])
returns table (property_id uuid, tz text, corte interval)
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  -- El catálogo se recorre a lo más una vez, y solo si alguna sucursal tiene una zona fuera de la lista (una CTE que nadie lee no se ejecuta).
  with z as materialized (select zn.name from pg_catalog.pg_timezone_names zn)
  select x.pid,
         coalesce((select bd.zona_horaria from restaurantes.branch_detail bd
                    where bd.property_id = x.pid and bd.zona_horaria is not null
                      and case when bd.zona_horaria in ('America/Mexico_City', 'America/Merida', 'America/Cancun', 'America/Monterrey', 'America/Matamoros', 'America/Chihuahua',
                                                        'America/Ciudad_Juarez', 'America/Ojinaga', 'America/Hermosillo', 'America/Mazatlan', 'America/Bahia_Banderas', 'America/Tijuana')
                               then true
                               else exists (select 1 from z where z.name = bd.zona_horaria) end),
                  'America/Mexico_City'),
         restaurantes.dia_negocio_corte(x.pid)
    from unnest(p_props) as x(pid);
$$;
revoke all on function restaurantes.cfo_zonas(uuid[]) from public, anon, authenticated;
