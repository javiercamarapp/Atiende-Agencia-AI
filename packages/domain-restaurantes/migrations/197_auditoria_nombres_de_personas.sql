-- 197 -- Bitácora de auditoría del restaurante: el nombre de quien hizo cada cosa, en vez de su identificador.
--
-- QUE HACE (aditivo, una función de lectura): auditoria_actores(org, ids) devuelve, para las personas que YA aparecen en la bitácora de esa
-- organización (restaurantes.audit_log, 019), su nombre, su correo enmascarado y su relación con la cuenta:
--   'equipo'     -> tiene membresía vigente en la organización;
--   'anterior'   -> trabajó aquí y ya no tiene membresía (justo cuando la bitácora más importa: core.list_org_members ya no la trae);
--   'plataforma' -> administra la plataforma y no es del equipo: sin nombre ni correo (la pantalla dice «Equipo de Atiende»).
--
-- Justificación de seguridad:
--  * SECURITY DEFINER porque la RLS de core.staff_user solo deja leer el propio registro. `search_path` fijo y tablas calificadas.
--  * Mismo permiso que la policy de lectura de audit_log (019): auth.uid() con membresía vertical_role owner/admin EN ESA organización. Cualquier otro
--    (staff, repartidor, otra organización, sesión de sistema): cero filas, igual que la bitácora.
--  * Solo resuelve identificadores que ya están en la bitácora de esa organización: pasar ids sueltos no revela a nadie. Tope de 200 ids por llamada
--    (el tope de página de la bitácora).
--  * El correo sale siempre enmascarado (core.mask_email, 0053). Sin EXECUTE para public ni anon; a authenticated porque el motor conecta con ese rol.
--
-- Compatibilidad con la base SIN migrar: el TypeScript atrapa 42883 en SAVEPOINT y resuelve con core.list_org_members (solo el equipo vigente).
-- Orden de despliegue: cualquiera. REVERSA: drop function if exists restaurantes.auditoria_actores(uuid, uuid[]);
create or replace function restaurantes.auditoria_actores(p_organization_id uuid, p_ids uuid[])
returns table (user_id uuid, nombre text, correo_enmascarado text, relacion text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if auth.uid() is null or not exists (
    select 1 from core.membership m
    where m.organization_id = p_organization_id and m.user_id = auth.uid() and m.vertical_role in ('owner', 'admin')
  ) then
    return;
  end if;
  return query
    with pedidos as (
      select distinct x.id from unnest(p_ids[1:200]) as x(id) where x.id is not null
    ), conocidos as (
      select p.id,
             case
               when exists (select 1 from core.membership m where m.organization_id = p_organization_id and m.user_id = p.id) then 'equipo'
               when exists (select 1 from core.platform_superadmin s where s.staff_user_id = p.id) then 'plataforma'
               else 'anterior'
             end as rel
      from pedidos p
      where exists (select 1 from restaurantes.audit_log a where a.organization_id = p_organization_id and a.actor_user_id = p.id)
    )
    select c.id,
           case when c.rel = 'plataforma' then null else nullif(btrim(su.full_name), '') end,
           case when c.rel = 'plataforma' then null else core.mask_email(su.email) end,
           c.rel
    from conocidos c
    join core.staff_user su on su.id = c.id;
end;
$$;
revoke all on function restaurantes.auditoria_actores(uuid, uuid[]) from public, anon;
grant execute on function restaurantes.auditoria_actores(uuid, uuid[]) to authenticated;
comment on function restaurantes.auditoria_actores(uuid, uuid[]) is
  'Nombre y correo enmascarado de las personas que aparecen en la bitácora de la organización. Solo owner/admin de esa organización; cero filas para los demás.';
