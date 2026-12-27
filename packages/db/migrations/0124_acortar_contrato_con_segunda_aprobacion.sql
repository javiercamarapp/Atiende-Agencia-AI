-- 0124 -- Una enmienda que acorta la vigencia de un contrato deja de aplicarse sola: la aprueba otro superadmin.
--
-- POR QUE: suspender una cuenta con contrato vigente ya exige dos personas (0038). El fin del contrato decide si esa regla aplica, asi que adelantarlo
-- necesita el mismo cuidado que la suspension.
--
-- QUE HACE:
--   1. core.contract_end_request: solicitudes de acortar un contrato (una pendiente por contrato), con sus condiciones completas, quien la pide y su motivo.
--   2. core.superadmin_request_contract_end: registra la solicitud. No cambia el contrato. La fecha de fin nueva no puede ser anterior a hoy.
--   3. core.superadmin_resolve_contract_end: `aprobar` aplica la enmienda; `cancelar` la descarta. Aprueba otro superadmin sin rol restringido. Si quien la pidio
--      es el unico que existe, puede aplicarla el mismo pasadas 24 horas (la API le pide ademas verificar su identidad), para no dejar parada la operacion.
--      Se decide con los superadmins que hay al aprobar, no con los que habia al pedir. Vence a los 7 dias.
--   4. core.superadmin_amend_contract (0037): misma firma; rechaza (55006) una enmienda que acorta. El cuerpo que inserta pasa a core.contract_amend_interno.
--   5. core.list_contract_end_requests_for_superadmin: solicitudes pendientes.
--
-- Justificacion de seguridad:
--   * contract_end_request: RLS sin policies y sin GRANT; solo la escriben estas funciones.
--   * Las de escritura exigen auth.uid() = p_caller_id, superadmin real y sin rol restringido (core.superadmin_require_caller); la lectura devuelve cero filas a
--     quien no es superadmin. SECURITY DEFINER, search_path fijo, revocadas a public y anon.
--   * contract_amend_interno no se concede a nadie. Pedir, aprobar y cancelar dejan evento en core.superadmin_security_event (sin montos).
--
-- Compatibilidad: con el codigo anterior, acortar un contrato responde 409 hasta desplegar el nuevo; con el codigo nuevo y sin esta migracion, acortar responde 503
--   y lo demas sigue igual. Orden recomendado: codigo primero.
--
-- REVERSA: volver a crear core.superadmin_amend_contract de la 0037; drop de las cuatro funciones nuevas y de la tabla; quitar los tres eventos del CHECK.

alter table core.superadmin_security_event drop constraint superadmin_security_event_event_check;
alter table core.superadmin_security_event add constraint superadmin_security_event_event_check check (event in (
  'mfa_enroll_started', 'mfa_activated', 'mfa_verified', 'mfa_failed', 'mfa_locked', 'mfa_replay', 'mfa_reset',
  'switch_set',
  'org_action_requested', 'org_action_executed', 'org_action_cancelled', 'org_action_expired',
  'org_action_approved',
  'org_invite_created', 'org_invite_resent', 'org_invite_revoked',
  'org_second_factor_removed',
  'contract_end_requested', 'contract_end_executed', 'contract_end_cancelled'
));

create table core.contract_end_request (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null,
  organization_id uuid not null,
  -- Version sobre la que se pidio: si el contrato cambio despues, hay que pedirla otra vez.
  base_version integer not null check (base_version >= 1),
  vigente_desde date not null,
  vigente_hasta date not null,
  base_centavos bigint not null,
  por_sucursal_centavos bigint not null,
  sucursales_incluidas integer not null,
  bolsa_minutos integer not null,
  excedente_centavos_minuto bigint not null,
  instalacion_centavos bigint not null,
  descuento_bp integer not null,
  descuento_fijo_centavos bigint not null,
  motivo text not null check (char_length(btrim(motivo)) between 20 and 500),
  creado_por uuid not null,
  creado_en timestamptz not null default now(),
  disponible_en timestamptz not null default now() + interval '24 hours',
  vence_en timestamptz not null default now() + interval '7 days',
  estado text not null default 'pending' check (estado in ('pending', 'executed', 'cancelled', 'expired')),
  resuelto_por uuid,
  resuelto_en timestamptz,
  version_aplicada integer
);
create unique index contract_end_request_una_pendiente on core.contract_end_request (contract_id) where estado = 'pending';
create index contract_end_request_org_idx on core.contract_end_request (organization_id, creado_en desc);
alter table core.contract_end_request enable row level security;
revoke all on core.contract_end_request from public, anon, authenticated, service_role;

-- La parte de la 0037 que valida e inserta la version nueva. `p_actor` queda como autor.
create function core.contract_amend_interno(
  p_actor uuid, p_contract_id uuid, p_vigente_desde date, p_vigente_hasta date,
  p_base_centavos bigint, p_por_sucursal_centavos bigint, p_sucursales_incluidas integer, p_bolsa_minutos integer,
  p_excedente_centavos_minuto bigint, p_instalacion_centavos bigint, p_descuento_bp integer, p_descuento_fijo_centavos bigint,
  p_motivo text, p_acortar boolean
) returns integer language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_ultima core.customer_contract_version;
  v_org uuid;
  v_inicio_mes date := date_trunc('month', (now() at time zone 'America/Mexico_City'))::date;
begin
  select v.organization_id into v_org from core.customer_contract_version v where v.contract_id = p_contract_id limit 1;
  if v_org is null then
    raise exception 'superadmin_amend_contract: el contrato no existe' using errcode = 'P0002';
  end if;
  -- Mismo candado que el guard de insercion: la "ultima version" que se lee aqui no cambia bajo nuestros pies.
  perform pg_advisory_xact_lock(hashtextextended('customer_contract:' || v_org::text, 0));
  select v.* into v_ultima from core.customer_contract_version v where v.contract_id = p_contract_id order by v.version desc limit 1;

  perform core.contract_validate_terms('superadmin_amend_contract', p_vigente_desde, p_vigente_hasta, p_base_centavos, p_por_sucursal_centavos,
    p_sucursales_incluidas, p_bolsa_minutos, p_excedente_centavos_minuto, p_instalacion_centavos, p_descuento_bp, p_descuento_fijo_centavos, p_motivo);
  if p_vigente_desde < v_inicio_mes then
    raise exception 'superadmin_amend_contract: una enmienda no puede comenzar antes del primer dia del mes en curso (%)', v_inicio_mes using errcode = '22023';
  end if;
  if not p_acortar and p_vigente_hasta is not null and p_vigente_hasta < coalesce(v_ultima.vigente_hasta, 'infinity'::date) then
    raise exception 'superadmin_amend_contract: acortar la vigencia de un contrato requiere la aprobacion de otro superadmin' using errcode = '55006';
  end if;
  if v_ultima.base_centavos = p_base_centavos and v_ultima.por_sucursal_centavos = p_por_sucursal_centavos
     and v_ultima.sucursales_incluidas = p_sucursales_incluidas and v_ultima.bolsa_minutos = p_bolsa_minutos
     and v_ultima.excedente_centavos_minuto = p_excedente_centavos_minuto and v_ultima.instalacion_centavos = p_instalacion_centavos
     and v_ultima.descuento_bp = p_descuento_bp and v_ultima.descuento_fijo_centavos = p_descuento_fijo_centavos
     and v_ultima.vigente_hasta is not distinct from p_vigente_hasta then
    raise exception 'superadmin_amend_contract: la enmienda no cambia ninguna condicion' using errcode = '22023';
  end if;

  insert into core.customer_contract_version (
    contract_id, organization_id, version, vigente_desde, vigente_hasta, base_centavos, por_sucursal_centavos, sucursales_incluidas,
    bolsa_minutos, excedente_centavos_minuto, instalacion_centavos, descuento_bp, descuento_fijo_centavos, motivo, created_by
  ) values (
    p_contract_id, v_org, v_ultima.version + 1, p_vigente_desde, p_vigente_hasta, p_base_centavos, p_por_sucursal_centavos, p_sucursales_incluidas,
    p_bolsa_minutos, p_excedente_centavos_minuto, p_instalacion_centavos, p_descuento_bp, p_descuento_fijo_centavos, btrim(p_motivo), p_actor
  );
  return v_ultima.version + 1;
end;
$$;
revoke all on function core.contract_amend_interno(uuid, uuid, date, date, bigint, bigint, integer, integer, bigint, bigint, integer, bigint, text, boolean) from public, anon, authenticated;

create or replace function core.superadmin_amend_contract(
  p_caller_id uuid, p_contract_id uuid, p_vigente_desde date, p_vigente_hasta date,
  p_base_centavos bigint, p_por_sucursal_centavos bigint, p_sucursales_incluidas integer, p_bolsa_minutos integer,
  p_excedente_centavos_minuto bigint, p_instalacion_centavos bigint, p_descuento_bp integer, p_descuento_fijo_centavos bigint,
  p_motivo text
) returns integer language plpgsql security definer set search_path = core, pg_temp as $$
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_amend_contract');
  return core.contract_amend_interno(p_caller_id, p_contract_id, p_vigente_desde, p_vigente_hasta, p_base_centavos, p_por_sucursal_centavos,
    p_sucursales_incluidas, p_bolsa_minutos, p_excedente_centavos_minuto, p_instalacion_centavos, p_descuento_bp, p_descuento_fijo_centavos, p_motivo, false);
end;
$$;

-- Hay otro superadmin (sin rol restringido) que pueda aprobar lo que pidio p_creador.
create function core.contract_end_hay_segundo(p_creador uuid)
returns boolean language sql stable security definer set search_path = core, pg_temp as $$
  select exists (
    select 1 from core.platform_superadmin s
     where s.staff_user_id <> p_creador and not exists (select 1 from core.cfo_zone_role r where r.staff_user_id = s.staff_user_id));
$$;
revoke all on function core.contract_end_hay_segundo(uuid) from public, anon, authenticated;

create function core.superadmin_request_contract_end(
  p_caller_id uuid, p_contract_id uuid, p_vigente_desde date, p_vigente_hasta date,
  p_base_centavos bigint, p_por_sucursal_centavos bigint, p_sucursales_incluidas integer, p_bolsa_minutos integer,
  p_excedente_centavos_minuto bigint, p_instalacion_centavos bigint, p_descuento_bp integer, p_descuento_fijo_centavos bigint,
  p_motivo text
) returns uuid language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_ultima core.customer_contract_version;
  v_id uuid;
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_request_contract_end');
  select v.* into v_ultima from core.customer_contract_version v where v.contract_id = p_contract_id order by v.version desc limit 1;
  if not found then
    raise exception 'superadmin_request_contract_end: el contrato no existe' using errcode = 'P0002';
  end if;
  perform core.contract_validate_terms('superadmin_request_contract_end', p_vigente_desde, p_vigente_hasta, p_base_centavos, p_por_sucursal_centavos,
    p_sucursales_incluidas, p_bolsa_minutos, p_excedente_centavos_minuto, p_instalacion_centavos, p_descuento_bp, p_descuento_fijo_centavos, p_motivo);
  if p_vigente_hasta is null or p_vigente_hasta >= coalesce(v_ultima.vigente_hasta, 'infinity'::date) then
    raise exception 'superadmin_request_contract_end: la enmienda no acorta el contrato' using errcode = '22023';
  end if;
  if p_vigente_hasta < (now() at time zone 'America/Mexico_City')::date then
    raise exception 'superadmin_request_contract_end: el fin del contrato no puede ser anterior a hoy' using errcode = '22023';
  end if;
  update core.contract_end_request r set estado = 'expired' where r.contract_id = p_contract_id and r.estado = 'pending' and r.vence_en <= now();
  begin
    insert into core.contract_end_request (contract_id, organization_id, base_version, vigente_desde, vigente_hasta, base_centavos, por_sucursal_centavos,
      sucursales_incluidas, bolsa_minutos, excedente_centavos_minuto, instalacion_centavos, descuento_bp, descuento_fijo_centavos, motivo, creado_por)
    values (p_contract_id, v_ultima.organization_id, v_ultima.version, p_vigente_desde, p_vigente_hasta, p_base_centavos, p_por_sucursal_centavos,
      p_sucursales_incluidas, p_bolsa_minutos, p_excedente_centavos_minuto, p_instalacion_centavos, p_descuento_bp, p_descuento_fijo_centavos, btrim(p_motivo), p_caller_id)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'superadmin_request_contract_end: ya hay una solicitud pendiente para este contrato' using errcode = '55006';
  end;
  insert into core.superadmin_security_event (area, event, actor_user_id, organization_id, detail)
  values ('org', 'contract_end_requested', p_caller_id, v_ultima.organization_id,
          jsonb_build_object('request_id', v_id, 'contract_id', p_contract_id, 'fin_anterior', v_ultima.vigente_hasta, 'fin_nuevo', p_vigente_hasta));
  return v_id;
end;
$$;
revoke all on function core.superadmin_request_contract_end(uuid, uuid, date, date, bigint, bigint, integer, integer, bigint, bigint, integer, bigint, text) from public, anon;
grant execute on function core.superadmin_request_contract_end(uuid, uuid, date, date, bigint, bigint, integer, integer, bigint, bigint, integer, bigint, text) to authenticated;

-- Devuelve el estado en que quedo y, si se aplico, la version nueva.
create function core.superadmin_resolve_contract_end(p_caller_id uuid, p_request_id uuid, p_accion text)
returns table (estado text, version integer) language plpgsql security definer set search_path = core, pg_temp as $$
#variable_conflict use_column
declare
  v core.contract_end_request;
  v_version integer;
begin
  perform core.superadmin_require_caller(p_caller_id, 'superadmin_resolve_contract_end');
  if p_accion is null or p_accion not in ('aprobar', 'cancelar') then
    raise exception 'superadmin_resolve_contract_end: accion invalida' using errcode = '22023';
  end if;
  select r.* into v from core.contract_end_request r where r.id = p_request_id for update;
  if not found then
    raise exception 'superadmin_resolve_contract_end: la solicitud no existe' using errcode = 'P0002';
  end if;
  if v.estado <> 'pending' then
    raise exception 'superadmin_resolve_contract_end: la solicitud ya no esta pendiente' using errcode = '55006';
  end if;
  if v.vence_en <= now() then
    update core.contract_end_request r set estado = 'expired' where r.id = v.id;
    return query select 'expired'::text, null::integer;
    return;
  end if;
  if p_accion = 'cancelar' then
    update core.contract_end_request r set estado = 'cancelled', resuelto_por = p_caller_id, resuelto_en = now() where r.id = v.id;
    insert into core.superadmin_security_event (area, event, actor_user_id, organization_id, detail)
    values ('org', 'contract_end_cancelled', p_caller_id, v.organization_id, jsonb_build_object('request_id', v.id, 'contract_id', v.contract_id));
    return query select 'cancelled'::text, null::integer;
    return;
  end if;

  if v.creado_por = p_caller_id then
    if core.contract_end_hay_segundo(v.creado_por) then
      raise exception 'superadmin_resolve_contract_end: la aprueba otro superadmin, no quien la pidio' using errcode = '42501';
    end if;
    if v.disponible_en > now() then
      raise exception 'superadmin_resolve_contract_end: todavia no pasan las 24 horas de espera' using errcode = '55006';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('customer_contract:' || v.organization_id::text, 0));
  if v.base_version <> (select max(x.version) from core.customer_contract_version x where x.contract_id = v.contract_id) then
    raise exception 'superadmin_resolve_contract_end: el contrato cambio despues de la solicitud; pidela otra vez' using errcode = '55006';
  end if;
  if v.vigente_hasta < (now() at time zone 'America/Mexico_City')::date then
    raise exception 'superadmin_resolve_contract_end: la fecha de fin ya paso; pide una nueva' using errcode = '55006';
  end if;
  v_version := core.contract_amend_interno(v.creado_por, v.contract_id, v.vigente_desde, v.vigente_hasta, v.base_centavos, v.por_sucursal_centavos,
    v.sucursales_incluidas, v.bolsa_minutos, v.excedente_centavos_minuto, v.instalacion_centavos, v.descuento_bp, v.descuento_fijo_centavos, v.motivo, true);
  update core.contract_end_request r set estado = 'executed', resuelto_por = p_caller_id, resuelto_en = now(), version_aplicada = v_version where r.id = v.id;
  insert into core.superadmin_security_event (area, event, actor_user_id, organization_id, detail)
  values ('org', 'contract_end_executed', p_caller_id, v.organization_id,
          jsonb_build_object('request_id', v.id, 'contract_id', v.contract_id, 'version', v_version, 'solicitado_por', v.creado_por));
  return query select 'executed'::text, v_version;
end;
$$;
revoke all on function core.superadmin_resolve_contract_end(uuid, uuid, text) from public, anon;
grant execute on function core.superadmin_resolve_contract_end(uuid, uuid, text) to authenticated;

create function core.list_contract_end_requests_for_superadmin(p_caller_id uuid, p_organization_id uuid default null)
returns table (
  id uuid, contract_id uuid, organization_id uuid, vigente_hasta date, motivo text, creado_por uuid, creado_por_email text,
  creado_en timestamptz, disponible_en timestamptz, vence_en timestamptz, requiere_segunda_persona boolean
)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select r.id, r.contract_id, r.organization_id, r.vigente_hasta, r.motivo, r.creado_por, u.email::text, r.creado_en, r.disponible_en, r.vence_en,
           core.contract_end_hay_segundo(r.creado_por)
      from core.contract_end_request r left join core.staff_user u on u.id = r.creado_por
     where r.estado = 'pending' and r.vence_en > now() and (p_organization_id is null or r.organization_id = p_organization_id)
     order by r.creado_en desc limit 100;
end;
$$;
revoke all on function core.list_contract_end_requests_for_superadmin(uuid, uuid) from public, anon;
grant execute on function core.list_contract_end_requests_for_superadmin(uuid, uuid) to authenticated;
