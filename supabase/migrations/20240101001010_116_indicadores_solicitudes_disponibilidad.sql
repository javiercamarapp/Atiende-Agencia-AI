-- 116 — Indicadores de operacion, Solicitudes y Disponibilidad por sucursal (paginas «ops» del rediseno).
--
-- Que agrega y por que:
--   A) Metas de operacion por organizacion en restaurantes.resumen_settings (096): `meta_cancelacion_pct`, `meta_queja_pct`, `meta_demora_pct`, NULLABLES
--      (null = sin meta: la pantalla no inventa una). Las captura el dueno desde «Indicadores de operacion»; las politicas de 096 ya limitan el INSERT/UPDATE
--      a owner/admin de la organizacion con `updated_by = auth.uid()`.
--   B) restaurantes.ops_alcance(org, roles): helper INTERNO (sin EXECUTE para nadie) que devuelve si el usuario es de alcance general y las sucursales
--      que ve, solo si su rol esta en la lista. Una fila o ninguna.
--   C) restaurantes.ops_indicadores(org, props, desde, hasta): conteos del periodo (cancelados y cuantos por `sin_producto`, quejas = compensaciones sobre
--      entregados, demoras = entregado despues de la hora prometida solo con ambas horas, tiempo de preparacion) y el estado del catalogo hoy. Owner/admin;
--      un admin acotado solo con sus sucursales.
--   D) restaurantes.ops_solicitudes(org, tipo, desde, hasta, limite): bitacora de solo lectura de importaciones (clientes, SoftRestaurant, menu), cierres y
--      exportaciones con tipo/estado/quien/cuando. Solo owner/admin de alcance general (lee la bitacora de toda la organizacion).
--   E) restaurantes.ops_catalogo_matriz(org): productos x sucursales de UNA organizacion con precio, disponible y agotado hasta. Owner/admin/staff de alcance
--      general (el staff la ve en solo lectura; la edicion usa los endpoints existentes, que dejan bitacora).
--
-- Justificacion de seguridad, una por una:
--   * GRANT INSERT/UPDATE por COLUMNA de las 3 metas a `authenticated`: la escritura sigue gobernada por las politicas de 096 (owner/admin y
--     `updated_by = auth.uid()`); SELECT ya era de tabla para miembros. `anon` no recibe nada (096 revoco todo).
--   * Las funciones C-E son SECURITY DEFINER porque necesitan nombres de quien hizo cada solicitud (core.staff_user solo deja leer el propio registro) y
--     agregados sobre tablas con RLS por sucursal; cada una valida PRIMERO `auth.uid()` + rol + alcance con ops_alcance y lanza 42501 si no aplica, filtra
--     SIEMPRE por `p_organization_id` (las bases de clientes de cuentas distintas nunca se mezclan) y solo nombra a quien es miembro de esa organizacion.
--     `set search_path` fijo; `revoke all ... from public, anon` y EXECUTE solo para `authenticated`. Ningun `using (true)`, ninguna escritura.
--   * ops_alcance: `revoke all ... from public, anon, authenticated` (solo la usan las funciones definer de esta migracion).
--
-- REVERSA (manual):
--   drop function if exists restaurantes.ops_catalogo_matriz(uuid);
--   drop function if exists restaurantes.ops_solicitudes(uuid, text, date, date, integer);
--   drop function if exists restaurantes.ops_indicadores(uuid, uuid[], date, date);
--   drop function if exists restaurantes.ops_alcance(uuid, text[]);
--   alter table restaurantes.resumen_settings drop column if exists meta_cancelacion_pct, drop column if exists meta_queja_pct,
--     drop column if exists meta_demora_pct;

-- ═══════════════════════════════════════════════════════════════════════════
-- A) Metas de operacion
-- ═══════════════════════════════════════════════════════════════════════════
alter table restaurantes.resumen_settings
  add column if not exists meta_cancelacion_pct numeric(4, 1) check (meta_cancelacion_pct is null or meta_cancelacion_pct between 0 and 100),
  add column if not exists meta_queja_pct numeric(4, 1) check (meta_queja_pct is null or meta_queja_pct between 0 and 100),
  add column if not exists meta_demora_pct numeric(4, 1) check (meta_demora_pct is null or meta_demora_pct between 0 and 100);

grant insert (meta_cancelacion_pct, meta_queja_pct, meta_demora_pct) on restaurantes.resumen_settings to authenticated;
grant update (meta_cancelacion_pct, meta_queja_pct, meta_demora_pct) on restaurantes.resumen_settings to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- B) Alcance del usuario en la organizacion (helper interno)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.ops_alcance(p_organization_id uuid, p_roles text[])
returns table (general boolean, props uuid[])
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select m.property_ids is null,
         coalesce((
           select array_agg(p.id order by p.id) from core.property p
           where p.organization_id = p_organization_id and (m.property_ids is null or p.id = any (m.property_ids))
         ), '{}'::uuid[])
  from core.membership m
  where auth.uid() is not null and m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role = any (p_roles)
  limit 1;
$$;
revoke all on function restaurantes.ops_alcance(uuid, text[]) from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- C) Indicadores de operacion de un periodo (fechas locales de la organizacion, ambas incluidas)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.ops_indicadores(p_organization_id uuid, p_props uuid[], p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[];
  v_props uuid[];
  v_tz text;
  v_ini timestamptz;
  v_fin timestamptz;
  v_hoy date;
  v_res jsonb;
begin
  select a.props into v_visibles from restaurantes.ops_alcance(p_organization_id, array['owner', 'admin']) a;
  if v_visibles is null then
    raise exception 'ops_indicadores: sin acceso a la organizacion' using errcode = '42501';
  end if;
  if p_props is null then
    v_props := v_visibles;
  elsif cardinality(p_props) = 0 or not (p_props <@ v_visibles) then
    raise exception 'ops_indicadores: sin acceso a esas sucursales' using errcode = '42501';
  else
    v_props := p_props;
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception 'ops_indicadores: periodo invalido (maximo 367 dias)' using errcode = '22023';
  end if;

  select coalesce(o.timezone, 'America/Mexico_City') into v_tz from core.organization o where o.id = p_organization_id;
  v_ini := p_desde::timestamp at time zone v_tz;
  v_fin := (p_hasta + 1)::timestamp at time zone v_tz;
  v_hoy := (now() at time zone v_tz)::date;

  with periodo as (
    select o.id, o.status, o.created_at, o.listo_at, o.delivered_at, o.estimated_delivery_at, o.programado_para
    from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = any (v_props)
      and o.created_at >= v_ini and o.created_at < v_fin
  )
  select jsonb_build_object(
    'pedidos', (select count(*) from periodo),
    'cancelados', (select count(*) from periodo where status = 'cancelado'),
    'cancelados_sin_producto', (
      select count(distinct e.order_id) from restaurantes.order_status_events e
      join periodo p on p.id = e.order_id and p.status = 'cancelado'
      where e.organization_id = p_organization_id and e.to_status = 'cancelado' and e.motivo = 'sin_producto'),
    'entregados', (select count(*) from periodo where status = 'entregado'),
    'entregados_con_queja', (
      select count(distinct s.order_id) from restaurantes.solicitud_aprobacion s
      join periodo p on p.id = s.order_id and p.status = 'entregado'
      where s.organization_id = p_organization_id and s.tipo = 'compensacion'),
    'entregados_con_promesa', (
      select count(*) from periodo where status = 'entregado' and estimated_delivery_at is not null and delivered_at is not null),
    'entregados_tarde', (
      select count(*) from periodo
      where status = 'entregado' and estimated_delivery_at is not null and delivered_at is not null and delivered_at > estimated_delivery_at),
    'preparacion_muestras', (
      select count(*) from periodo where listo_at is not null and listo_at > created_at and programado_para is null),
    'preparacion_min_promedio', (
      select round((avg(extract(epoch from (listo_at - created_at))) / 60)::numeric, 1) from periodo
      where listo_at is not null and listo_at > created_at and programado_para is null),
    'productos_disponibles', (
      select count(*) from restaurantes.branch_products bp join restaurantes.products pr on pr.id = bp.product_id
      where pr.organization_id = p_organization_id and bp.property_id = any (v_props) and bp.is_available),
    'productos_agotados', (
      select count(*) from restaurantes.branch_products bp join restaurantes.products pr on pr.id = bp.product_id
      where pr.organization_id = p_organization_id and bp.property_id = any (v_props) and not bp.is_available),
    'productos_agotados_hoy', (
      select count(*) from restaurantes.branch_products bp join restaurantes.products pr on pr.id = bp.product_id
      where pr.organization_id = p_organization_id and bp.property_id = any (v_props) and not bp.is_available
        and bp.agotado_hasta is not null and bp.agotado_hasta > v_hoy),
    'zona_horaria', v_tz
  ) into v_res;
  return v_res;
end
$$;
revoke all on function restaurantes.ops_indicadores(uuid, uuid[], date, date) from public, anon;
grant execute on function restaurantes.ops_indicadores(uuid, uuid[], date, date) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- D) Solicitudes: importaciones, cierres y exportaciones de la organizacion (solo lectura)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.ops_solicitudes(p_organization_id uuid, p_tipo text, p_desde date, p_hasta date, p_limite integer)
returns table (
  id uuid, tipo text, accion text, estado text, origen text, actor_nombre text, property_id uuid, sucursal text, detalle text, creada_at timestamptz
)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_general boolean;
  v_tz text;
  v_ini timestamptz;
  v_fin timestamptz;
begin
  select a.general into v_general from restaurantes.ops_alcance(p_organization_id, array['owner', 'admin']) a;
  if v_general is distinct from true then
    raise exception 'ops_solicitudes: solo el dueno o un administrador con acceso a todas las sucursales' using errcode = '42501';
  end if;
  if p_tipo is not null and p_tipo not in ('importacion_clientes', 'importacion_softrestaurant', 'importacion_menu', 'cierre', 'exportacion') then
    raise exception 'ops_solicitudes: tipo no permitido' using errcode = '22023';
  end if;
  if (p_desde is not null and p_hasta is not null and p_hasta < p_desde) then
    raise exception 'ops_solicitudes: periodo invalido' using errcode = '22023';
  end if;

  select coalesce(o.timezone, 'America/Mexico_City') into v_tz from core.organization o where o.id = p_organization_id;
  v_ini := case when p_desde is null then '-infinity'::timestamptz else p_desde::timestamp at time zone v_tz end;
  v_fin := case when p_hasta is null then 'infinity'::timestamptz else (p_hasta + 1)::timestamp at time zone v_tz end;

  return query
  with bitacora as (
    select a.id, a.actor_user_id, a.action, a.entity_id, a.campo, a.despues, a.created_at,
           case
             when a.action = 'clientes.importados' then 'importacion_clientes'
             when a.action = 'cfo.sr_importado' then 'importacion_softrestaurant'
             when a.action = 'menu.importado' then 'importacion_menu'
             when a.action in ('cierre.dia_generado', 'cierre.semana_generada') then 'cierre'
             else 'exportacion'
           end as tipo
    from restaurantes.audit_log a
    where a.organization_id = p_organization_id
      and a.action in ('clientes.importados', 'cfo.sr_importado', 'menu.importado', 'cierre.dia_generado', 'cierre.semana_generada',
                       'historial.exportado', 'clientes.exportado', 'cfo.exportacion')
      and a.created_at >= v_ini and a.created_at < v_fin
  ),
  filas as (
    select b.id, b.tipo, b.action as accion,
           case
             when b.tipo = 'importacion_softrestaurant' then case l.estado when 'reemplazado' then 'reemplazada' when 'aplicado' then 'aplicada' else 'completada' end
             when b.tipo = 'importacion_clientes' and coalesce(substring(b.despues from 'rechazados=([0-9]+)')::int, 0) > 0 then 'con_rechazos'
             else 'completada'
           end as estado,
           'staff'::text as origen,
           (select su.full_name from core.staff_user su
             where su.id = b.actor_user_id
               and exists (select 1 from core.membership m where m.user_id = su.id and m.organization_id = p_organization_id)) as actor_nombre,
           case
             when b.tipo = 'importacion_softrestaurant' then l.property_id
             when b.tipo in ('importacion_menu', 'cierre') then b.entity_id
             else null
           end as property_id,
           left(case when b.tipo = 'exportacion' then b.campo else coalesce(b.despues, b.campo) end, 300) as detalle,
           b.created_at as creada_at
    from bitacora b
    left join restaurantes.sr_import_lote l on b.tipo = 'importacion_softrestaurant' and l.id = b.entity_id and l.organization_id = p_organization_id
    union all
    select c.id, 'cierre'::text, ('cierre.' || c.tipo || '_automatico')::text, 'completada'::text, 'sistema'::text, null::text, c.property_id,
           left(c.tipo || ' ' || c.fecha_inicio::text || case when c.fecha_fin <> c.fecha_inicio then ' a ' || c.fecha_fin::text else '' end, 300),
           c.generado_at
    from restaurantes.cierre_reporte c
    where c.organization_id = p_organization_id and c.generado_por = 'sistema' and c.generado_at >= v_ini and c.generado_at < v_fin
  )
  select f.id, f.tipo, f.accion, f.estado, f.origen, f.actor_nombre, f.property_id,
         (select p.name from core.property p where p.id = f.property_id and p.organization_id = p_organization_id),
         f.detalle, f.creada_at
  from filas f
  where p_tipo is null or f.tipo = p_tipo
  order by f.creada_at desc, f.id
  limit least(greatest(coalesce(p_limite, 200), 1), 500);
end
$$;
revoke all on function restaurantes.ops_solicitudes(uuid, text, date, date, integer) from public, anon;
grant execute on function restaurantes.ops_solicitudes(uuid, text, date, date, integer) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- E) Matriz producto x sucursal de UNA organizacion
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.ops_catalogo_matriz(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_general boolean;
begin
  select a.general into v_general from restaurantes.ops_alcance(p_organization_id, array['owner', 'admin', 'staff']) a;
  if v_general is distinct from true then
    raise exception 'ops_catalogo_matriz: solo con acceso a todas las sucursales' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'sucursales', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.name) order by p.name, p.id)
      from core.property p where p.organization_id = p_organization_id), '[]'::jsonb),
    'productos', coalesce((
      select jsonb_agg(jsonb_build_object('id', pr.id, 'nombre', pr.name, 'categoria', c.name, 'precio_base', pr.price) order by c.name nulls last, pr.display_order, pr.name, pr.id)
      from restaurantes.products pr
      left join restaurantes.categories c on c.id = pr.category_id and c.organization_id = p_organization_id
      where pr.organization_id = p_organization_id), '[]'::jsonb),
    'celdas', coalesce((
      select jsonb_agg(jsonb_build_object('producto_id', bp.product_id, 'sucursal_id', bp.property_id, 'precio', bp.price,
                                          'disponible', bp.is_available, 'agotado_hasta', bp.agotado_hasta))
      from restaurantes.branch_products bp
      join restaurantes.products pr on pr.id = bp.product_id and pr.organization_id = p_organization_id
      join core.property p on p.id = bp.property_id and p.organization_id = p_organization_id), '[]'::jsonb)
  );
end
$$;
revoke all on function restaurantes.ops_catalogo_matriz(uuid) from public, anon;
grant execute on function restaurantes.ops_catalogo_matriz(uuid) to authenticated;
