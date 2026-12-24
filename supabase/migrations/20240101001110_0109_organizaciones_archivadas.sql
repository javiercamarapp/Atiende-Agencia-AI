-- 0109_organizaciones_archivadas.sql — Archivado de organizaciones: columna core.organization.archived_at y archivado de 6 cuentas de
-- demostracion.
--
-- Contexto: decision de Javier del 24-dic-2026: en la plataforma solo deben aparecer `grupo-sandritos`, `los-taquitos-de-pm` y, como unica
-- demostracion, `demo-cadena` (El Tizon Norteño). Las filas de core.organization de las otras 6 demostraciones no se pueden borrar (las
-- referencian bitacoras inmutables, ver 0106), asi que se ARCHIVAN.
--
-- Nota: la primera version de este archivo, que fue la aplicada en produccion, archivaba tambien demo-cadena. Javier cambio la decision el
-- mismo dia y se desarchivo a mano (status 'trial'); el resultado en produccion es el mismo que deja esta version.
--
-- Que hace (idempotente):
--   1. Agrega `core.organization.archived_at timestamptz` (nula = vigente) y un CHECK: archivada implica 'suspended'. Asi los middlewares que
--      ya rechazan a una organizacion suspendida (core-auth, core-authz) rechazan tambien a la archivada, y nadie puede reactivarla sin
--      desarchivarla antes.
--   2. Archiva exactamente estos slugs: demo-citas, demo-despachos, demo-hoteles, demo-licitaciones, demo-rentas y
--      demo-restaurantes. Aborta si la lista incluyera grupo-sandritos, los-taquitos-de-pm o demo-cadena, o si alguna de las tres quedara
--      archivada.
--   3. core.find_memberships_by_user_id deja de devolver membresias de organizaciones archivadas (no se borra ninguna membresia).
--   4. core.ensure_demo_access_for_superadmin aborta (55000) si la demostracion esta archivada.
-- Las lecturas de plataforma se filtran en la 0110 y las tareas programadas en la 195 de domain-restaurantes.
--
-- Justificacion de seguridad: solo RESTRINGE. No borra datos, no crea permisos ni policies; las dos funciones conservan firma, security
-- definer, search_path, validacion de auth.uid() y GRANT, y solo agregan el filtro. La columna hereda el SELECT de tabla que ya tenia
-- `authenticated` sobre core.organization (acotado por su RLS); ningun rol de la aplicacion puede escribirla.
--
-- Compatibilidad: el codigo anterior funciona igual con esta migracion aplicada y el nuevo funciona igual sin ella (cualquier orden).
--
-- Como revertir (las 6 ya estaban 'suspended', asi que su status no cambia):
--   update core.organization set archived_at = null where archived_at is not null;
-- Con archived_at nula en todas las filas, los filtros de 0109, 0110 y 195 no excluyen nada; no hace falta quitar la columna.
-- Verificacion: scripts/verify-organizaciones-archivadas/ (Postgres real, en el gate de CI).

alter table core.organization add column if not exists archived_at timestamptz;

comment on column core.organization.archived_at is
  'Fecha en que se archivo la organizacion; nula = vigente. Una archivada esta siempre suspendida y no aparece en sesiones, listados ni totales.';

do $archivar$
declare
  v_slugs text[] := array['demo-citas', 'demo-despachos', 'demo-hoteles', 'demo-licitaciones', 'demo-rentas', 'demo-restaurantes'];
  v_protegidos text[] := array['grupo-sandritos', 'los-taquitos-de-pm', 'demo-cadena'];
begin
  if v_slugs && v_protegidos then
    raise exception '0109: el conjunto a archivar incluye una organizacion protegida' using errcode = '55000';
  end if;
  update core.organization o
     set archived_at = coalesce(o.archived_at, now()), status = 'suspended'
   where o.slug = any (v_slugs) and (o.archived_at is null or o.status <> 'suspended');
  if exists (select 1 from core.organization o where o.slug = any (v_protegidos) and o.archived_at is not null) then
    raise exception '0109: una organizacion protegida quedo archivada' using errcode = '55000';
  end if;
end;
$archivar$;

alter table core.organization drop constraint if exists organization_archivada_suspendida;
alter table core.organization add constraint organization_archivada_suspendida check (archived_at is null or status = 'suspended');

-- Una membresia de una organizacion archivada no llega a la sesion (login, refresh, cambio de organizacion y /auth/me la leen de aqui). (cuerpo de la 0017)
create or replace function core.find_memberships_by_user_id(p_user_id uuid)
returns table (
  organization_id uuid,
  slug text,
  name text,
  vertical text,
  platform_role text,
  vertical_role text,
  property_ids uuid[]
)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'find_memberships_by_user_id: solo alcanzable desde sesión de sistema' using errcode = '42501';
  end if;
  return query
    select m.organization_id, o.slug, o.name, o.vertical, m.platform_role, m.vertical_role, m.property_ids
    from core.membership m
    join core.organization o on o.id = m.organization_id
    where m.user_id = p_user_id
      and o.archived_at is null
    order by o.name asc;
end;
$$;

revoke all on function core.find_memberships_by_user_id(uuid) from public;
grant execute on function core.find_memberships_by_user_id(uuid) to authenticated;

-- Ya no da acceso a una demostracion archivada: aborta antes de crear la membresia. (cuerpo de la 0011)
create or replace function core.ensure_demo_access_for_superadmin(p_caller_id uuid, p_vertical text)
returns table (demo_organization_id uuid, demo_slug text)
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  v_org_id uuid;
  v_slug text;
  v_vertical_role text;
  v_org_name text;
begin
  if auth.uid() is null or auth.uid() <> p_caller_id then
    raise exception 'ensure_demo_access_for_superadmin: el caller autenticado debe coincidir con p_caller_id' using errcode = '42501';
  end if;
  if not core.is_platform_superadmin(p_caller_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_vertical not in ('hoteles','restaurantes','rentas','licitaciones','citas','despachos') then
    raise exception 'vertical inválida' using errcode = '22023';
  end if;

  v_vertical_role := case p_vertical
    when 'hoteles' then 'owner'
    when 'restaurantes' then 'owner'
    when 'citas' then 'owner'
    when 'licitaciones' then 'owner'
    when 'despachos' then 'admin'
    when 'rentas' then 'admin_gestora'
  end;

  v_slug := 'demo-' || p_vertical;
  v_org_name := 'Demo — Vista previa (' || p_vertical || ')';

  select o.id into v_org_id from core.organization o where o.slug = v_slug;

  if exists (select 1 from core.organization o where o.id = v_org_id and o.archived_at is not null) then
    raise exception 'ensure_demo_access_for_superadmin: la organizacion de demostracion esta archivada' using errcode = '55000';
  end if;

  if v_org_id is null then
    insert into core.organization (vertical, name, slug, status)
    values (p_vertical, v_org_name, v_slug, 'active')
    returning id into v_org_id;
  end if;

  insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role)
  values (p_caller_id, v_org_id, null, 'owner', v_vertical_role)
  on conflict (user_id, organization_id) do nothing;

  return query select v_org_id as demo_organization_id, v_slug as demo_slug;
end;
$$;

revoke all on function core.ensure_demo_access_for_superadmin(uuid, text) from public;
grant execute on function core.ensure_demo_access_for_superadmin(uuid, text) to authenticated;
