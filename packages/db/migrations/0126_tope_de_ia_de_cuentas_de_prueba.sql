-- 0126 -- Tope mensual de IA propio para las cuentas de prueba y parte del cupo comun reservada a las demas.
--
-- QUE HACE:
--   1. core.llm_org_es_prueba: cuenta en estado `trial`, con fecha de fin de prueba y sin contrato vigente. Las cuentas activas, las que tienen contrato y las
--      anteriores a la fecha de fin (trial_ends_at nulo) no cambian.
--   2. core.llm_org_tope_por_omision: 10 USD al mes para una cuenta de prueba; para las demas, el valor de siempre. Solo aplica SIN fila en core.llm_org_budget:
--      un tope ya configurado por un superadmin manda igual que antes.
--   3. core.reserve_llm_monthly_budget (4 argumentos, 0047): usa ese valor y agrega un limite conjunto: las cuentas de prueba sin tope propio no pueden
--      reservar, sumadas, mas del 30 % del tope de la plataforma. El resto queda siempre disponible para las demas. Lo demas es identico a la 0047.
--   4. Los reportes de superadmin que muestran el tope de cada cuenta leen el mismo valor (se reemplaza solo esa llamada en el cuerpo vigente).
--
-- Justificacion de seguridad:
--   * Las dos funciones de lectura son SECURITY DEFINER con search_path fijo y no se conceden a nadie: solo las llaman otras funciones definer.
--   * reserve_llm_monthly_budget conserva firma, permisos y la exigencia de sesion de sistema (auth.uid() nulo, 42501).
--   * El reemplazo de los reportes parte de pg_get_functiondef, asi que conserva firma, dueno, permisos y condiciones de acceso; si el texto esperado no esta,
--     la migracion falla completa en vez de dejar uno a medias.
--
-- Compatibilidad: mismas firmas y mismo mensaje de error; no depende del codigo. Cualquier orden.
--
-- REVERSA: volver a crear reserve_llm_monthly_budget(uuid, text, bigint, text) de la 0047; en los tres reportes cambiar core.llm_org_tope_por_omision(o.id) por
--   core.default_llm_org_monthly_cap_micro_usd(); drop de las tres funciones nuevas.

create function core.llm_org_es_prueba(p_organization_id uuid)
returns boolean
language sql stable security definer set search_path = core, pg_temp
as $$
  select exists (select 1 from core.organization o where o.id = p_organization_id and o.status = 'trial' and o.trial_ends_at is not null)
     and not exists (select 1 from core.org_contrato_vigente(p_organization_id));
$$;
revoke all on function core.llm_org_es_prueba(uuid) from public, anon, authenticated;

create function core.llm_org_tope_por_omision(p_organization_id uuid)
returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$
  select case when core.llm_org_es_prueba(p_organization_id) then least(10000000::bigint, core.default_llm_org_monthly_cap_micro_usd())
              else core.default_llm_org_monthly_cap_micro_usd() end;
$$;
revoke all on function core.llm_org_tope_por_omision(uuid) from public, anon, authenticated;

create function core.llm_pruebas_pct_plataforma()
returns integer
language sql immutable set search_path = pg_catalog, pg_temp
as $$ select 30; $$;
revoke all on function core.llm_pruebas_pct_plataforma() from public, anon, authenticated;

create or replace function core.reserve_llm_monthly_budget(
  p_organization_id uuid,
  p_reservation_id text,
  p_amount_micro_usd bigint,
  p_role text
)
returns table (org_total_micro_usd bigint, org_cap_micro_usd bigint, platform_total_micro_usd bigint, platform_cap_micro_usd bigint)
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_month text := to_char(now(), 'YYYY-MM');
  v_org_cap bigint;
  v_tope_propio boolean;
  v_platform_cap bigint;
  v_org_total bigint;
  v_platform_total bigint;
  v_copiloto boolean := p_role is not null and p_role ~ ':data_chat(_retry)?$';
  v_copiloto_total bigint;
  v_copiloto_cap bigint;
  v_pruebas_total bigint;
  v_pruebas_cap bigint;
begin
  if auth.uid() is not null then
    raise exception 'reserve_llm_monthly_budget es solo para la sesión de sistema' using errcode = '42501';
  end if;
  if p_amount_micro_usd <= 0 then
    raise exception 'reserve_llm_monthly_budget: el monto a reservar debe ser positivo' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('core.llm_monthly_reservation:' || v_month));

  select b.monthly_cap_micro_usd into v_org_cap from core.llm_org_budget b where b.organization_id = p_organization_id;
  v_tope_propio := found;
  if not v_tope_propio then
    v_org_cap := core.llm_org_tope_por_omision(p_organization_id);
  end if;

  select monthly_cap_micro_usd into v_platform_cap from core.llm_platform_budget where id = true;
  if v_platform_cap is null then
    raise exception 'reserve_llm_monthly_budget: no hay tope de plataforma configurado (fila semilla ausente)' using errcode = 'P0002';
  end if;

  select coalesce(sum(amount_micro_usd), 0) into v_org_total
    from core.llm_monthly_reservation where organization_id = p_organization_id and month = v_month;
  select coalesce(sum(amount_micro_usd), 0) into v_platform_total
    from core.llm_monthly_reservation where month = v_month;

  if v_org_total + p_amount_micro_usd > v_org_cap then
    raise exception 'llm_monthly_budget_exceeded:organization:%:%:%', p_organization_id, (v_org_total + p_amount_micro_usd), v_org_cap
      using errcode = 'P0001';
  end if;
  if not v_tope_propio and core.llm_org_es_prueba(p_organization_id) then
    v_pruebas_cap := (v_platform_cap * core.llm_pruebas_pct_plataforma()) / 100;
    select coalesce(sum(t.total), 0) into v_pruebas_total
      from (select r.organization_id, sum(r.amount_micro_usd) as total from core.llm_monthly_reservation r where r.month = v_month group by r.organization_id) t
     where not exists (select 1 from core.llm_org_budget b where b.organization_id = t.organization_id)
       and core.llm_org_es_prueba(t.organization_id);
    if v_pruebas_total + p_amount_micro_usd > v_pruebas_cap then
      -- Alcance `organization`: se detiene esta cuenta, no la plataforma. Las cifras son las del limite conjunto de las cuentas de prueba.
      raise exception 'llm_monthly_budget_exceeded:organization:%:%:%', p_organization_id, (v_pruebas_total + p_amount_micro_usd), v_pruebas_cap
        using errcode = 'P0001';
    end if;
  end if;
  if v_platform_total + p_amount_micro_usd > v_platform_cap then
    raise exception 'llm_monthly_budget_exceeded:platform:%:%:%', p_organization_id, (v_platform_total + p_amount_micro_usd), v_platform_cap
      using errcode = 'P0001';
  end if;

  if v_copiloto then
    v_copiloto_cap := (v_org_cap * core.copiloto_subtope_pct()) / 100;
    select coalesce(sum(amount_micro_usd), 0) into v_copiloto_total
      from core.llm_monthly_reservation
      where organization_id = p_organization_id and month = v_month and role ~ ':data_chat(_retry)?$';
    if v_copiloto_total + p_amount_micro_usd > v_copiloto_cap then
      raise exception 'llm_monthly_budget_exceeded:copiloto:%:%:%', p_organization_id, (v_copiloto_total + p_amount_micro_usd), v_copiloto_cap
        using errcode = 'P0001';
    end if;
  end if;

  insert into core.llm_monthly_reservation (id, organization_id, month, amount_micro_usd, role)
  values (p_reservation_id, p_organization_id, v_month, p_amount_micro_usd, p_role);

  return query select v_org_total + p_amount_micro_usd, v_org_cap, v_platform_total + p_amount_micro_usd, v_platform_cap;
end;
$$;

do $$
declare
  v_firma regprocedure;
  v_antes text;
  v_despues text;
begin
  foreach v_firma in array array[
    'core.get_cost_margin_report_for_superadmin(uuid, date)'::regprocedure,
    'core.list_llm_usage_by_organization_for_superadmin(uuid, date, date)'::regprocedure,
    'core.cfo_org_rows(date)'::regprocedure
  ] loop
    v_antes := pg_get_functiondef(v_firma);
    v_despues := replace(v_antes, 'core.default_llm_org_monthly_cap_micro_usd()', 'core.llm_org_tope_por_omision(o.id)');
    if v_despues = v_antes then
      raise exception '0126: % ya no muestra el tope por omision esperado', v_firma;
    end if;
    execute v_despues;
  end loop;
end;
$$;
