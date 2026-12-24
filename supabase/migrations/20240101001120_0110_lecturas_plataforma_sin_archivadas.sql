-- 0110_lecturas_plataforma_sin_archivadas.sql — Las lecturas de plataforma (superadmin) dejan de mostrar y de contar organizaciones
-- archivadas (core.organization.archived_at, 0109).
--
-- Cada funcion es copia exacta de su ultima definicion con un solo cambio: el filtro de archivadas. Se conservan firma, tipo de retorno,
-- volatilidad, security definer, search_path, validacion de auth.uid()/superadmin, revokes y grants.
--
-- No cambian, a proposito:
--   * core.cfo_org_rows y core.cfo_uso_rows (tablero CFO): ya excluyen todo slug `demo-%` (0057, 0085).
--   * El gasto total de la plataforma (get_consola_costo_diario/_historico, get_llm_usage_summary, uso por proveedor y por agente, tope de
--     plataforma): es dinero ya pagado al proveedor y no nombra organizaciones; quitarlo descuadraria contra la factura.
--   * Las bitacoras (impersonacion, accesos, acciones, autorizacion): son evidencia inmutable.
--   * core.system_list_purge_targets: la retencion de datos personales sigue corriendo para las archivadas.
--
-- Justificacion de seguridad: solo RESTRINGE filas de funciones que ya exigian superadmin (o sesion de sistema); no amplia ningun permiso.
-- Requiere la 0109. Compatibilidad: solo SQL, sin cambio de contrato; se aplica antes o despues del codigo.
-- Como revertir: basta con desarchivar (ver 0109); sin filas archivadas estas funciones devuelven lo mismo que antes.
-- Verificacion: scripts/verify-organizaciones-archivadas/ (Postgres real, en el gate de CI).

-- Listado de organizaciones de la plataforma. (cuerpo de la 0011)
create or replace function core.list_all_organizations_for_superadmin(p_caller_id uuid)
returns setof core.organization
language sql stable security definer set search_path = core, pg_temp
as $$
  select o.* from core.organization o
  where auth.uid() is not null and auth.uid() = p_caller_id
    and exists (select 1 from core.platform_superadmin ps where ps.staff_user_id = p_caller_id)
    and o.archived_at is null
  order by o.created_at desc;
$$;

revoke all on function core.list_all_organizations_for_superadmin(uuid) from public;
grant execute on function core.list_all_organizations_for_superadmin(uuid) to authenticated;

-- Conteo de staff por organizacion. (cuerpo de la 0011)
create or replace function core.count_staff_by_organization_for_superadmin(p_caller_id uuid)
returns table (organization_id uuid, staff_count bigint)
language sql stable security definer set search_path = core, pg_temp
as $$
  select m.organization_id, count(*)::bigint as staff_count
  from core.membership m
  where auth.uid() is not null and auth.uid() = p_caller_id
    and exists (select 1 from core.platform_superadmin ps where ps.staff_user_id = p_caller_id)
    and not exists (select 1 from core.organization z where z.id = m.organization_id and z.archived_at is not null)
  group by m.organization_id;
$$;

revoke all on function core.count_staff_by_organization_for_superadmin(uuid) from public;
grant execute on function core.count_staff_by_organization_for_superadmin(uuid) to authenticated;

-- Totales de organizaciones por vertical del Resumen. (cuerpo de la 0042)
create or replace function core.get_consola_organizaciones_for_superadmin(p_caller_id uuid)
returns table (vertical text, total bigint, demo bigint, activas bigint)
language plpgsql stable security definer set search_path = core, pg_temp as $$
#variable_conflict use_column
declare
  v_demo_ids uuid[] := '{}';
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  begin
    select coalesce(array_agg(d.organization_id), '{}') into v_demo_ids from restaurantes.demo_organization d;
  exception when undefined_table or undefined_column or insufficient_privilege then
    v_demo_ids := '{}';
  end;
  return query
    select o.vertical, count(*)::bigint,
      (count(*) filter (where o.id = any (v_demo_ids) or o.slug like 'demo-%'))::bigint,
      (count(*) filter (where o.status = 'active'))::bigint
    from core.organization o
    where o.archived_at is null
    group by o.vertical
    order by o.vertical;
end;
$$;

revoke all on function core.get_consola_organizaciones_for_superadmin(uuid) from public, anon;
grant execute on function core.get_consola_organizaciones_for_superadmin(uuid) to authenticated;

-- Sucursales activas y usuarios con acceso del Resumen. (cuerpo de la 0042)
create or replace function core.get_consola_alcance_for_superadmin(p_caller_id uuid)
returns table (sucursales_activas bigint, staff_con_membresia bigint, superadmins bigint, usuarios_con_acceso bigint)
language plpgsql stable security definer set search_path = core, pg_temp as $$
#variable_conflict use_column
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    with staff as (
      select distinct m.user_id from core.membership m join core.organization o on o.id = m.organization_id where o.status <> 'suspended' and o.archived_at is null
    ),
    sa as (select ps.staff_user_id as user_id from core.platform_superadmin ps)
    select
      (select count(*) from core.property p join core.organization o on o.id = p.organization_id where p.status = 'active' and o.archived_at is null)::bigint,
      (select count(*) from staff)::bigint,
      (select count(*) from sa)::bigint,
      (select count(*) from (select user_id from staff union select user_id from sa) u)::bigint;
end;
$$;

revoke all on function core.get_consola_alcance_for_superadmin(uuid) from public, anon;
grant execute on function core.get_consola_alcance_for_superadmin(uuid) to authenticated;

-- Total de conversaciones de WhatsApp. (cuerpo de la 0105)
CREATE OR REPLACE FUNCTION core.get_consola_conversaciones_wa_for_superadmin(p_caller_id uuid)
 RETURNS TABLE(vertical text, total bigint, razon text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  begin
    return query select 'restaurantes'::text, count(*)::bigint, null::text from restaurantes.whatsapp_conversations c
      where not exists (select 1 from core.organization z where z.id = c.organization_id and z.archived_at is not null);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'restaurantes'::text, null::bigint, 'fuente_no_migrada'::text;
  end;
end;
$function$;

revoke all on function core.get_consola_conversaciones_wa_for_superadmin(uuid) from public, anon;
grant execute on function core.get_consola_conversaciones_wa_for_superadmin(uuid) to authenticated;

-- Pedidos por dia y totales. (cuerpo de la 0105)
CREATE OR REPLACE FUNCTION core.get_consola_operaciones_for_superadmin(p_caller_id uuid, p_desde date, p_hasta date)
 RETURNS TABLE(vertical text, dia date, cantidad bigint, razon text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'get_consola_operaciones_for_superadmin: rango invalido (maximo 400 dias)' using errcode = '22023';
  end if;

  -- restaurantes
  begin
    return query
      with ev as (select (o.created_at at time zone 'America/Mexico_City')::date as dia from restaurantes.orders o where o.status <> 'cancelado'
                 and not exists (select 1 from core.organization z where z.id = o.organization_id and z.archived_at is not null))
      select 'restaurantes'::text, null::date, (select count(*) from ev)::bigint, null::text
      union all
      select 'restaurantes'::text, (p_desde + n)::date, (select count(*) from ev where ev.dia = (p_desde + n)::date)::bigint, null::text
      from generate_series(0, p_hasta - p_desde) n;
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select 'restaurantes'::text, null::date, null::bigint, 'fuente_no_migrada'::text;
  end;
end;
$function$;

revoke all on function core.get_consola_operaciones_for_superadmin(uuid, date, date) from public, anon;
grant execute on function core.get_consola_operaciones_for_superadmin(uuid, date, date) to authenticated;

-- Conversaciones resueltas sin humano. (cuerpo de la 0042)
create or replace function core.get_consola_resueltas_sin_humano_for_superadmin(p_caller_id uuid, p_desde timestamptz, p_hasta timestamptz)
returns table (total bigint, resueltas_sin_humano bigint, razon text)
language plpgsql stable security definer set search_path = core, pg_temp as $$
#variable_conflict use_column
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  if p_desde is null or p_hasta is null or p_hasta <= p_desde then
    raise exception 'get_consola_resueltas_sin_humano_for_superadmin: rango invalido' using errcode = '22023';
  end if;
  begin
    return query
      select count(*)::bigint,
        (count(*) filter (where c.status = 'completed'
          and not exists (select 1 from restaurantes.conversation_handoff h where h.canal = 'whatsapp' and h.conversation_id = c.id)))::bigint,
        null::text
      from restaurantes.whatsapp_conversations c
      where c.updated_at >= p_desde and c.updated_at < p_hasta
        and not exists (select 1 from core.organization z where z.id = c.organization_id and z.archived_at is not null);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query select null::bigint, null::bigint, 'fuente_no_migrada'::text;
  end;
end;
$$;

revoke all on function core.get_consola_resueltas_sin_humano_for_superadmin(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function core.get_consola_resueltas_sin_humano_for_superadmin(uuid, timestamptz, timestamptz) to authenticated;

-- Costos y margen por organizacion. (cuerpo de la 0028)
create or replace function core.get_cost_margin_report_for_superadmin(p_caller_id uuid, p_month date default null)
returns table (
  organization_id uuid, organization_name text, organization_slug text, vertical text, org_status text,
  plan_id text, plan_nombre text, precio_base_mxn_centavos bigint, precio_asiento_mxn_centavos bigint, asientos_incluidos integer,
  billing_status text, billing_seats integer, sucursales_activas integer,
  llm_micro_usd bigint, voz_micro_usd bigint, whatsapp_micro_usd bigint, telefonia_micro_usd bigint, otros_micro_usd bigint,
  eventos_total bigint, eventos_estimados bigint, minutos_voz numeric, mensajes numeric,
  llm_cap_micro_usd bigint, llm_alert_pct numeric
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
declare
  v_from date;
  v_to date;
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  v_from := date_trunc('month', coalesce(p_month, current_date))::date;
  v_to := (v_from + interval '1 month')::date;
  return query
    select o.id, o.name, o.slug, o.vertical, o.status,
      pl.id, pl.nombre, pl.precio_base_mxn_centavos, pl.precio_asiento_mxn_centavos, pl.asientos_incluidos,
      ob.status, ob.seats, coalesce(pc.n, 0)::integer,
      coalesce(l.cost, 0)::bigint,
      coalesce(e.voz, 0)::bigint, coalesce(e.whatsapp, 0)::bigint, coalesce(e.telefonia, 0)::bigint, coalesce(e.otros, 0)::bigint,
      coalesce(e.total, 0)::bigint, coalesce(e.estimados, 0)::bigint,
      coalesce(e.minutos_voz, 0)::numeric, coalesce(e.mensajes, 0)::numeric,
      coalesce(b.monthly_cap_micro_usd, core.default_llm_org_monthly_cap_micro_usd()),
      coalesce(b.alert_threshold_pct, 80)::numeric
    from core.organization o
    left join core.organization_plan op on op.organization_id = o.id
    left join core.plan pl on pl.id = op.plan_id
    left join core.organization_billing ob on ob.organization_id = o.id
    left join core.llm_org_budget b on b.organization_id = o.id
    left join lateral (
      select count(*) as n from core.property p where p.organization_id = o.id and p.status = 'active'
    ) pc on true
    left join lateral (
      select sum(u.cost_micro_usd) as cost
      from core.llm_usage_daily u
      where u.organization_id = o.id and u.usage_date >= v_from and u.usage_date < v_to
    ) l on true
    left join lateral (
      select
        sum(x.costo_micro_usd) filter (where x.categoria = 'voz') as voz,
        sum(x.costo_micro_usd) filter (where x.categoria = 'whatsapp') as whatsapp,
        sum(x.costo_micro_usd) filter (where x.categoria = 'telefonia') as telefonia,
        sum(x.costo_micro_usd) filter (where x.categoria in ('sms', 'email', 'storage')) as otros,
        count(*) as total,
        count(*) filter (where x.costo_estimado) as estimados,
        sum(case x.unidad when 'minuto' then x.cantidad when 'segundo' then x.cantidad / 60 else 0 end) filter (where x.categoria = 'voz') as minutos_voz,
        sum(x.cantidad) filter (where x.categoria = 'whatsapp' and x.unidad = 'mensaje') as mensajes
      from core.usage_cost_event x
      where x.organization_id = o.id and x.occurred_at >= v_from::timestamptz and x.occurred_at < v_to::timestamptz
    ) e on true
    where o.archived_at is null
    order by o.name, o.id;
end;
$$;

revoke all on function core.get_cost_margin_report_for_superadmin(uuid, date) from public;
grant execute on function core.get_cost_margin_report_for_superadmin(uuid, date) to authenticated;

-- Operaciones por organizacion. (cuerpo de la 0105)
CREATE OR REPLACE FUNCTION core.get_operaciones_por_organizacion_for_superadmin(p_caller_id uuid, p_desde date, p_hasta date, p_hoy date, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(organization_id uuid, vertical text, operaciones bigint, ingresos numeric, escalaciones bigint, abiertos bigint, vencidos bigint, razon text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_esc jsonb := null;
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  if core.cfo_zone_resolve_role(p_caller_id) is distinct from 'superadmin' then
    return;
  end if;
  if p_desde is null or p_hasta is null or p_hoy is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'get_operaciones_por_organizacion_for_superadmin: rango invalido (maximo 400 dias)' using errcode = '22023';
  end if;

  -- restaurantes (las escalaciones viven en una migracion posterior: se leen aparte para no perder pedidos si falta)
  begin
    select coalesce(jsonb_object_agg(x.organization_id::text, x.n), '{}'::jsonb) into v_esc
      from (
        select h.organization_id, count(*) as n
          from restaurantes.conversation_handoff h
         where (h.solicitada_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
         group by h.organization_id
      ) x;
  exception when undefined_table or undefined_column or insufficient_privilege then
    v_esc := null;
  end;
  begin
    return query
      select o.id, 'restaurantes'::text,
             coalesce(op.n, 0)::bigint, coalesce(op.ingresos, 0)::numeric,
             case when v_esc is null then null::bigint else coalesce((v_esc ->> o.id::text)::bigint, 0) end,
             coalesce(ab.n, 0)::bigint, null::bigint, null::text
        from core.organization o
        left join (
          select r.organization_id, count(*) as n, sum(r.total) as ingresos
            from restaurantes.orders r
           where r.status <> 'cancelado' and (r.created_at at time zone 'America/Mexico_City')::date between p_desde and p_hasta
           group by r.organization_id
        ) op on op.organization_id = o.id
        left join (
          select r.organization_id, count(*) as n from restaurantes.orders r where r.status in ('pending', 'preparando', 'en_camino') group by r.organization_id
        ) ab on ab.organization_id = o.id
       where o.vertical = 'restaurantes' and o.archived_at is null and (p_organization_id is null or o.id = p_organization_id);
  exception when undefined_table or undefined_column or insufficient_privilege then
    return query
      select o.id, 'restaurantes'::text, null::bigint, null::numeric, null::bigint, null::bigint, null::bigint, 'fuente_no_migrada'::text
        from core.organization o where o.vertical = 'restaurantes' and o.archived_at is null and (p_organization_id is null or o.id = p_organization_id);
  end;
end;
$function$;

revoke all on function core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid) from public, anon;
grant execute on function core.get_operaciones_por_organizacion_for_superadmin(uuid, date, date, date, uuid) to authenticated;

-- Metricas por organizacion del listado. (cuerpo de la 0052)
create or replace function core.get_orgs_metricas_for_superadmin(p_caller_id uuid, p_hoy date)
returns table (organization_id uuid, operaciones_30d bigint, operaciones_razon text, llm_30d_micro_usd bigint, eventos_30d_micro_usd bigint, plan_id text, plan_nombre text, plan_razon text)
language plpgsql stable security definer set search_path = core, pg_temp as $$
declare
  v_org record;
  v_c record;
  v_llm bigint;
  v_ev bigint;
  v_plan_id text;
  v_plan_nombre text;
  v_plan_razon text;
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  if p_hoy is null then
    raise exception 'get_orgs_metricas_for_superadmin: p_hoy obligatorio' using errcode = '22023';
  end if;
  for v_org in select o.id, o.vertical from core.organization o where o.archived_at is null order by o.id loop
    select * into v_c from core.org_conteo_vertical(v_org.id, v_org.vertical, 'operaciones', p_hoy - 29, p_hoy);
    begin
      select coalesce(sum(u.cost_micro_usd), 0)::bigint into v_llm from core.llm_usage_daily u
        where u.organization_id = v_org.id and u.usage_date > p_hoy - 30 and u.usage_date <= p_hoy;
    exception when undefined_table or undefined_column or insufficient_privilege then
      v_llm := null;
    end;
    begin
      select coalesce(sum(e.costo_micro_usd), 0)::bigint into v_ev from core.usage_cost_event e
        where e.organization_id = v_org.id
          and e.occurred_at >= ((p_hoy - 29)::timestamp at time zone 'America/Mexico_City')
          and e.occurred_at < ((p_hoy + 1)::timestamp at time zone 'America/Mexico_City');
    exception when undefined_table or undefined_column or insufficient_privilege then
      v_ev := null;
    end;
    -- Plan asignado (solo id y nombre: ningun precio; el margen vive en la zona CFO).
    v_plan_id := null; v_plan_nombre := null; v_plan_razon := null;
    begin
      select pl.id, pl.nombre into v_plan_id, v_plan_nombre from core.organization_plan op join core.plan pl on pl.id = op.plan_id where op.organization_id = v_org.id;
    exception when undefined_table or undefined_column or insufficient_privilege then
      v_plan_razon := 'fuente_no_migrada';
    end;
    organization_id := v_org.id;
    plan_id := v_plan_id;
    plan_nombre := v_plan_nombre;
    plan_razon := v_plan_razon;
    operaciones_30d := v_c.o_cantidad;
    operaciones_razon := v_c.o_razon;
    llm_30d_micro_usd := v_llm;
    eventos_30d_micro_usd := v_ev;
    return next;
  end loop;
end;
$$;

revoke all on function core.get_orgs_metricas_for_superadmin(uuid, date) from public, anon;
grant execute on function core.get_orgs_metricas_for_superadmin(uuid, date) to authenticated;

-- Avance de puesta en marcha por organizacion. (cuerpo de la 0052)
create or replace function core.get_orgs_onboarding_resumen_for_superadmin(p_caller_id uuid)
returns table (organization_id uuid, hechos integer, total integer, no_medibles integer)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select o.id,
      (count(*) filter (where p.estado = 'hecho'))::integer,
      (count(*))::integer,
      (count(*) filter (where p.estado = 'no_se_pudo_medir'))::integer
    from core.organization o
    cross join lateral core.org_onboarding_pasos(o.id) p
    where o.archived_at is null
    group by o.id
    order by o.id;
end;
$$;

revoke all on function core.get_orgs_onboarding_resumen_for_superadmin(uuid) from public, anon;
grant execute on function core.get_orgs_onboarding_resumen_for_superadmin(uuid) to authenticated;

-- Uso de IA por organizacion. (cuerpo de la 0011)
create or replace function core.list_llm_usage_by_organization_for_superadmin(p_caller_id uuid, p_from date, p_to date)
returns table (
  organization_id uuid,
  organization_name text,
  organization_slug text,
  vertical text,
  tokens_in bigint,
  tokens_out bigint,
  cost_micro_usd bigint,
  call_count bigint,
  monthly_cap_micro_usd bigint,
  alert_threshold_pct numeric,
  spend_this_month_micro_usd bigint
)
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  select
    o.id,
    o.name,
    o.slug,
    o.vertical,
    coalesce(r.tokens_in, 0),
    coalesce(r.tokens_out, 0),
    coalesce(r.cost_micro_usd, 0),
    coalesce(r.call_count, 0),
    coalesce(b.monthly_cap_micro_usd, core.default_llm_org_monthly_cap_micro_usd()),
    coalesce(b.alert_threshold_pct, 80),
    coalesce(m.spend_this_month_micro_usd, 0)
  from core.organization o
  left join lateral (
    select sum(u.tokens_in) as tokens_in, sum(u.tokens_out) as tokens_out, sum(u.cost_micro_usd) as cost_micro_usd, sum(u.call_count) as call_count
    from core.llm_usage_daily u
    where u.organization_id = o.id and u.usage_date between p_from and p_to
  ) r on true
  left join core.llm_org_budget b on b.organization_id = o.id
  left join lateral (
    select sum(u.cost_micro_usd) as spend_this_month_micro_usd
    from core.llm_usage_daily u
    where u.organization_id = o.id and date_trunc('month', u.usage_date) = date_trunc('month', current_date)
  ) m on true
  where auth.uid() is not null and auth.uid() = p_caller_id
    and core.is_platform_superadmin(p_caller_id)
    and o.archived_at is null
  order by coalesce(r.cost_micro_usd, 0) desc;
$$;

revoke all on function core.list_llm_usage_by_organization_for_superadmin(uuid, date, date) from public;
grant execute on function core.list_llm_usage_by_organization_for_superadmin(uuid, date, date) to authenticated;

-- Uso de IA por organizacion, rol y mes. (cuerpo de la 0047)
create or replace function core.get_llm_usage_by_org_role_month_for_superadmin(p_caller_id uuid, p_from date, p_to date)
returns table (
  organization_id uuid,
  organization_name text,
  role text,
  month text,
  cost_micro_usd bigint,
  call_count bigint,
  fallback_call_count bigint,
  tokens_in bigint,
  tokens_out bigint
)
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select u.organization_id, o.name, u.role, to_char(u.usage_date, 'YYYY-MM'),
           sum(u.cost_micro_usd)::bigint, sum(u.call_count)::bigint, sum(u.fallback_call_count)::bigint,
           sum(u.tokens_in)::bigint, sum(u.tokens_out)::bigint
      from core.llm_usage_daily u
      join core.organization o on o.id = u.organization_id
     where u.usage_date between p_from and p_to
       and o.archived_at is null
     group by u.organization_id, o.name, u.role, to_char(u.usage_date, 'YYYY-MM')
     order by to_char(u.usage_date, 'YYYY-MM') desc, sum(u.cost_micro_usd) desc, o.name, u.role
     limit 1000;
end;
$$;

revoke all on function core.get_llm_usage_by_org_role_month_for_superadmin(uuid, date, date) from public, anon;
grant execute on function core.get_llm_usage_by_org_role_month_for_superadmin(uuid, date, date) to authenticated;

-- Facturacion por organizacion. (cuerpo de la 0013)
create or replace function core.list_organization_billing_for_superadmin(p_caller_id uuid)
returns table (
  organization_id uuid,
  vertical text,
  name text,
  slug text,
  org_status text,
  created_at timestamptz,
  billing_status text,
  seats integer,
  staff_count bigint,
  price_id text,
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_end timestamptz,
  last_applied_event_unix bigint
)
language sql
stable
security definer
set search_path = core, pg_temp
as $$
  select
    o.id,
    o.vertical,
    o.name,
    o.slug,
    o.status,
    o.created_at,
    coalesce(b.status, 'sin_suscripcion'),
    coalesce(b.seats, 0),
    coalesce(sc.staff_count, 0),
    b.price_id,
    b.stripe_customer_id,
    b.stripe_subscription_id,
    b.current_period_end,
    eo.last_applied_created_unix
  from core.organization o
  left join core.organization_billing b on b.organization_id = o.id
  left join (
    select m.organization_id, count(*)::bigint as staff_count
    from core.membership m
    group by m.organization_id
  ) sc on sc.organization_id = o.id
  left join core.billing_entity_order eo on eo.entity_id = b.stripe_customer_id
  where auth.uid() is not null and auth.uid() = p_caller_id
    and core.is_platform_superadmin(p_caller_id)
    and o.archived_at is null
  order by o.created_at desc;
$$;

revoke all on function core.list_organization_billing_for_superadmin(uuid) from public;
grant execute on function core.list_organization_billing_for_superadmin(uuid) to authenticated;

-- Fotografias mensuales de facturacion. (cuerpo de la 0030)
create or replace function core.list_billing_snapshots_for_superadmin(p_caller_id uuid, p_desde date, p_hasta date)
returns table (
  organization_id uuid, mes date, vertical text, org_status text, plan_id text, billing_status text,
  mrr_mxn_centavos bigint, mrr_razon text
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select s.organization_id, s.mes, s.vertical, s.org_status, s.plan_id, s.billing_status, s.mrr_mxn_centavos, s.mrr_razon
    from core.billing_snapshot_monthly s
    where s.mes >= date_trunc('month', p_desde)::date and s.mes <= date_trunc('month', p_hasta)::date
      and not exists (select 1 from core.organization z where z.id = s.organization_id and z.archived_at is not null)
    order by s.mes, s.organization_id
    limit 20000;
end;
$$;

revoke all on function core.list_billing_snapshots_for_superadmin(uuid, date, date) from public, anon;
grant execute on function core.list_billing_snapshots_for_superadmin(uuid, date, date) to authenticated;

-- Mensajes usados por organizacion. (cuerpo de la 0046)
create or replace function core.superadmin_list_message_usage(p_caller_id uuid, p_limit integer default 200)
returns table (
  organization_id uuid, organization_name text, slug text, vertical text, periodo date,
  plan_id text, limite bigint, accion text, usado bigint, excedente bigint, proactivos_omitidos bigint
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_list_message_usage');
  return query
    select o.id, o.name, o.slug, o.vertical, per.periodo,
           op.plan_id, pl.limite, pl.accion_al_exceder,
           coalesce(agg.usado, 0)::bigint, coalesce(agg.excedente, 0)::bigint, coalesce(agg.omitidos, 0)::bigint
    from core.organization o
    cross join lateral (select (date_trunc('month', now() at time zone o.timezone))::date as periodo) per
    left join core.organization_plan op on op.organization_id = o.id
    left join core.plan_limit pl on pl.plan_id = op.plan_id and pl.metrica = 'mensajes_mes'
    left join lateral (
      select count(*) filter (where e.resultado = 'contado') as usado,
             count(*) filter (where e.resultado = 'contado' and e.excedente) as excedente,
             count(*) filter (where e.resultado = 'omitido_proactivo') as omitidos
      from core.message_usage_event e
      where e.organization_id = o.id and e.periodo = per.periodo
    ) agg on true
    where o.archived_at is null
    order by (case when pl.limite is not null and pl.limite > 0 then coalesce(agg.usado, 0)::numeric / pl.limite else 0 end) desc, o.name
    limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

revoke all on function core.superadmin_list_message_usage(uuid, integer) from public, anon;
grant execute on function core.superadmin_list_message_usage(uuid, integer) to authenticated;

-- Contratos por organizacion. (cuerpo de la 0037)
create or replace function core.list_customer_contracts_for_superadmin(p_caller_id uuid, p_organization_id uuid default null, p_limit integer default 200)
returns table (
  id uuid, contract_id uuid, organization_id uuid, organization_name text, version integer,
  vigente_desde date, vigente_hasta date, moneda text, base_centavos bigint, por_sucursal_centavos bigint,
  sucursales_incluidas integer, bolsa_minutos integer, excedente_centavos_minuto bigint, instalacion_centavos bigint,
  descuento_bp integer, descuento_fijo_centavos bigint, motivo text, created_by uuid, created_by_email text, created_at timestamptz
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select v.id, v.contract_id, v.organization_id, o.name::text, v.version,
           v.vigente_desde, v.vigente_hasta, v.moneda, v.base_centavos, v.por_sucursal_centavos,
           v.sucursales_incluidas, v.bolsa_minutos, v.excedente_centavos_minuto, v.instalacion_centavos,
           v.descuento_bp, v.descuento_fijo_centavos, v.motivo, v.created_by, u.email::text, v.created_at
    from core.customer_contract_version v
    left join core.organization o on o.id = v.organization_id
    left join core.staff_user u on u.id = v.created_by
    where (p_organization_id is null or v.organization_id = p_organization_id)
      and o.archived_at is null
    order by v.seq desc
    limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

revoke all on function core.list_customer_contracts_for_superadmin(uuid, uuid, integer) from public, anon;
grant execute on function core.list_customer_contracts_for_superadmin(uuid, uuid, integer) to authenticated;

-- Solicitudes de asignacion de plan. (cuerpo de la 0028)
create or replace function core.list_plan_assignments_for_superadmin(p_caller_id uuid, p_limit int default 50)
returns table (
  id uuid, organization_id uuid, organization_name text, plan_id text, motivo text, estado text,
  creado_por uuid, creado_en timestamptz, vence_en timestamptz, confirmado_por uuid, confirmado_en timestamptz, resultado jsonb
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select r.id, r.organization_id, o.name, r.plan_id, r.motivo,
      -- Una pendiente ya vencida se MUESTRA como expirada aunque nadie la haya tocado aun.
      case when r.estado = 'pending' and r.vence_en <= now() then 'expired' else r.estado end,
      r.creado_por, r.creado_en, r.vence_en, r.confirmado_por, r.confirmado_en, r.resultado
    from core.plan_assignment_request r
    join core.organization o on o.id = r.organization_id
    where o.archived_at is null
    order by r.creado_en desc
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

revoke all on function core.list_plan_assignments_for_superadmin(uuid, int) from public;
grant execute on function core.list_plan_assignments_for_superadmin(uuid, int) to authenticated;

-- Planes: conteo de organizaciones por plan. (cuerpo de la 0028)
create or replace function core.list_plans_for_superadmin(p_caller_id uuid)
returns table (
  id text, nombre text, vertical text,
  precio_base_mxn_centavos bigint, precio_asiento_mxn_centavos bigint, asientos_incluidos integer,
  activo boolean, limites jsonb, organizaciones integer, updated_at timestamptz
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select pl.id, pl.nombre, pl.vertical, pl.precio_base_mxn_centavos, pl.precio_asiento_mxn_centavos, pl.asientos_incluidos, pl.activo,
      coalesce((select jsonb_agg(jsonb_build_object('metrica', l.metrica, 'limite', l.limite, 'accion', l.accion_al_exceder) order by l.metrica)
                from core.plan_limit l where l.plan_id = pl.id), '[]'::jsonb),
      (select count(*)::integer from core.organization_plan op
        where op.plan_id = pl.id
          and not exists (select 1 from core.organization z where z.id = op.organization_id and z.archived_at is not null)),
      pl.updated_at
    from core.plan pl
    order by pl.vertical, pl.id;
end;
$$;

revoke all on function core.list_plans_for_superadmin(uuid) from public;
grant execute on function core.list_plans_for_superadmin(uuid) to authenticated;

-- Solicitudes ARCO de la plataforma. (cuerpo de la 0036)
create or replace function core.platform_list_arco_requests(p_caller_id uuid, p_only_open boolean, p_only_overdue boolean, p_limit integer, p_offset integer)
returns table (
  out_organization_id uuid, out_organization_name text, out_vertical text, out_request_id uuid, out_right_type text,
  out_channel text, out_native_status text, out_status_bucket text, out_opened_at timestamptz,
  out_response_due_at timestamptz, out_execution_due_at timestamptz, out_due_at timestamptz,
  out_resolved_at timestamptz, out_is_open boolean, out_is_overdue boolean, out_total bigint
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if not core._privacy_is_platform_reader(p_caller_id) then
    return;
  end if;
  return query
    select u.organization_id, o.name, u.vertical, u.request_id, u.right_type, u.channel, u.native_status, u.status_bucket,
           u.opened_at, u.response_due_at, u.execution_due_at, u.due_at, u.resolved_at, u.is_open, u.is_overdue,
           count(*) over ()
      from core._arco_union() u
      join core.organization o on o.id = u.organization_id
     where (not coalesce(p_only_open, false) or u.is_open) and (not coalesce(p_only_overdue, false) or u.is_overdue)
       and o.archived_at is null
     order by u.is_overdue desc, u.is_open desc, u.due_at asc nulls last, u.opened_at desc, u.request_id
     limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function core.platform_list_arco_requests(uuid, boolean, boolean, integer, integer) from public, anon;
grant execute on function core.platform_list_arco_requests(uuid, boolean, boolean, integer, integer) to authenticated;

-- Resumen de privacidad por organizacion. (cuerpo de la 0036)
create or replace function core.platform_privacy_overview(p_caller_id uuid, p_limit integer, p_offset integer)
returns table (
  out_organization_id uuid, out_organization_name text, out_vertical text, out_open_arco bigint, out_overdue_arco bigint,
  out_notice_version integer, out_notice_acceptances bigint, out_active_holds bigint,
  out_last_purge_at timestamptz, out_last_purge_status text, out_total bigint
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if not core._privacy_is_platform_reader(p_caller_id) then
    return;
  end if;
  return query
    with arco as (
      select u.organization_id as org, count(*) filter (where u.is_open) as open_cnt, count(*) filter (where u.is_overdue) as overdue_cnt
        from core._arco_union() u group by u.organization_id
    )
    select o.id, o.name, o.vertical,
           coalesce(a.open_cnt, 0), coalesce(a.overdue_cnt, 0),
           n.version,
           coalesce((select count(*) from core.privacy_notice_acceptance x where x.notice_id = n.id), 0),
           (select count(*) from core.purge_hold h where h.organization_id = o.id and h.released_at is null),
           pr.created_at, pr.status,
           count(*) over ()
      from core.organization o
      left join arco a on a.org = o.id
      left join lateral (select v.id, v.version from core.privacy_notice_version v where v.organization_id = o.id order by v.version desc limit 1) n on true
      left join lateral (select l.created_at, l.status from core.purge_run_log l where l.organization_id = o.id order by l.seq desc limit 1) pr on true
     where o.archived_at is null
     order by coalesce(a.overdue_cnt, 0) desc, coalesce(a.open_cnt, 0) desc, o.name, o.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function core.platform_privacy_overview(uuid, integer, integer) from public, anon;
grant execute on function core.platform_privacy_overview(uuid, integer, integer) to authenticated;

-- Registro de purgas (las filas de la bitacora se conservan; solo dejan de listarse). (cuerpo de la 0036)
create or replace function core.platform_list_purge_runs(p_caller_id uuid, p_limit integer, p_before_seq bigint)
returns table (
  out_seq bigint, out_organization_id uuid, out_organization_name text, out_data_class text, out_status text,
  out_retention_days integer, out_cutoff_at timestamptz, out_rows_affected integer, out_rows_anonymized integer,
  out_rows_protected integer, out_blocked_reason text, out_created_at timestamptz
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if not core._privacy_is_platform_reader(p_caller_id) then
    return;
  end if;
  return query
    select l.seq, l.organization_id, o.name, l.data_class, l.status, l.retention_days, l.cutoff_at, l.rows_affected,
           l.rows_anonymized, l.rows_protected, l.blocked_reason, l.created_at
      from core.purge_run_log l
      join core.organization o on o.id = l.organization_id
     where (p_before_seq is null or l.seq < p_before_seq)
       and o.archived_at is null
     order by l.seq desc
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

revoke all on function core.platform_list_purge_runs(uuid, integer, bigint) from public, anon;
grant execute on function core.platform_list_purge_runs(uuid, integer, bigint) to authenticated;

-- Resumen diario: organizaciones sin suscripcion. Solo sesion de sistema, igual que antes. (cuerpo de la 0015)
create or replace function core.get_facturacion_agregado_for_system(p_desde timestamptz, p_hasta timestamptz)
returns table (
  altas bigint,
  bajas bigint,
  morosos_nuevos bigint,
  activas_total bigint,
  pago_pendiente_total bigint,
  cancelada_total bigint,
  sin_suscripcion_total bigint
)
language plpgsql
stable
security definer
set search_path = core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'get_facturacion_agregado_for_system es solo para la sesión de sistema' using errcode = '42501';
  end if;
  return query
    select
      (select count(*) from core.organization_billing b where b.status = 'activa' and b.updated_at >= p_desde and b.updated_at < p_hasta)::bigint,
      (select count(*) from core.organization_billing b where b.status = 'cancelada' and b.updated_at >= p_desde and b.updated_at < p_hasta)::bigint,
      (select count(*) from core.organization_billing b where b.status = 'pago_pendiente' and b.updated_at >= p_desde and b.updated_at < p_hasta)::bigint,
      (select count(*) from core.organization_billing b where b.status = 'activa')::bigint,
      (select count(*) from core.organization_billing b where b.status = 'pago_pendiente')::bigint,
      (select count(*) from core.organization_billing b where b.status = 'cancelada')::bigint,
      (select count(*) from core.organization o left join core.organization_billing b on b.organization_id = o.id where coalesce(b.status, 'sin_suscripcion') = 'sin_suscripcion' and o.archived_at is null)::bigint;
end;
$$;

revoke all on function core.get_facturacion_agregado_for_system(timestamptz, timestamptz) from public;
grant execute on function core.get_facturacion_agregado_for_system(timestamptz, timestamptz) to authenticated;
