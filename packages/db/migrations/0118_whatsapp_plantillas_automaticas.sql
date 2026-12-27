-- 0118 -- Alta automatica de las plantillas de WhatsApp: al conectar un numero, sus mensajes se mandan a revision de Meta y al aprobarse se
-- activan solos, sin capturar nada a mano.
--
-- Las plantillas viven en una cuenta de WhatsApp Business (WABA), no en la organizacion. Hasta hoy la WABA del registro integrado solo quedaba
-- en el texto de la bitacora y `core.whatsapp_plantilla` (0050) se llenaba con SQL. Esto agrega:
--   * core.whatsapp_waba: que WABA conecto cada organizacion (y si su numero sigue en la app del celular, «coexistencia»).
--   * core.whatsapp_plantilla_waba: estado en Meta de cada plantilla EN CADA WABA, con el motivo del rechazo.
--   * funciones de sistema que registran, toman turno para consultar y aplican estados, y recalculan `core.whatsapp_plantilla`, que sigue siendo lo
--     unico que lee el despachador (0050, 0059, 052, 107 no cambian).
--   * core.whatsapp_plantillas_registrar_accion: rastro de lo que un superadmin dispara desde la consola.
--
-- Regla de una organizacion con varias WABA: una plantilla solo queda `aprobada` si TODAS sus WABA conectadas la aprobaron. El despachador no sabe por
-- que numero saldra cada mensaje, y mandar una plantilla que una WABA no tiene pierde el mensaje; mientras tanto se usa texto libre, como hoy.
--
-- `reactivacion_promo` aprobada: se escribe su nombre en restaurantes.marketing_config SOLO si estaba vacio. No enciende campanas (`activo` no se toca) ni
-- salta nada: consentimiento, tarifa, tope y la aprobacion de una persona por campana los sigue exigiendo la 052.
--
-- Justificacion de seguridad, una por una:
--   * Tablas core.whatsapp_waba y core.whatsapp_plantilla_waba: RLS habilitado SIN policies y `revoke all` a public, anon, authenticated y service_role:
--     nadie las toca directo. `waba_id` es llave primaria: una WABA nunca queda en dos organizaciones. No guardan tokens.
--   * core.whatsapp_waba_registrar, whatsapp_plantillas_aplicar, whatsapp_plantillas_tomar_pendientes, whatsapp_plantillas_estado y whatsapp_waba_desconectar:
--     `security definer`, `search_path` fijo, revoke de public/anon y SOLO sistema (`auth.uid()` no nulo -> 42501). GRANT a authenticated porque la
--     sesion de sistema de la API corre con ese rol y sin `sub` (mismo criterio que 0050 y 0090). La API valida antes los permisos del dueno o del superadmin.
--     aplicar solo toca plantillas ya registradas en esa WABA: un nombre desconocido no crea filas.
--   * core.whatsapp_plantillas_recalcular: interna, sin GRANT a nadie (solo la llaman las anteriores, que corren como el dueno).
--   * core.whatsapp_plantillas_registrar_accion: superadmin con caller-binding (core.superadmin_require_caller, 0034); solo escribe en la bitacora append-only.
--
-- Orden de despliegue: CUALQUIER ORDEN. Sin esta migracion el TypeScript captura 42P01/42883/42703 con SAVEPOINT: conectar el numero sigue funcionando y las
-- plantillas quedan como hoy (alta a mano). Mergear no aplica nada: las migraciones las aplica una persona.
--
-- Rollback (manual):
--   drop function if exists core.whatsapp_plantillas_registrar_accion(uuid, uuid, text), core.whatsapp_plantillas_estado(uuid), core.whatsapp_waba_desconectar(text),
--     core.whatsapp_plantillas_tomar_pendientes(integer), core.whatsapp_plantillas_aplicar(text, jsonb), core.whatsapp_waba_registrar(uuid, text, text, boolean, jsonb),
--     core.whatsapp_plantillas_recalcular(uuid, text[]);
--   drop table if exists core.whatsapp_plantilla_waba, core.whatsapp_waba;
-- Las filas ya escritas en core.whatsapp_plantilla se quedan. La bitacora conserva sus eventos: no restaures el CHECK anterior si ya hay filas nuevas.

-- ---------------------------------------------------------------------------------------------------------------
-- 1) Tablas
-- ---------------------------------------------------------------------------------------------------------------
create table core.whatsapp_waba (
  waba_id text primary key check (waba_id ~ '^[0-9]{5,32}$'),
  organization_id uuid not null references core.organization(id) on delete cascade,
  -- registro_integrado: la opera el token de la plataforma. credencial: la opera la app propia de la organizacion (0090).
  origen text not null check (origen in ('registro_integrado', 'credencial')),
  -- El numero se sigue usando en la app WhatsApp Business del celular.
  coexistencia boolean not null default false,
  conectada_en timestamptz not null default now(),
  -- Ultima vez que la tarea programada tomo turno para consultarla.
  consultada_en timestamptz,
  desconectada_en timestamptz
);
create index whatsapp_waba_org_idx on core.whatsapp_waba (organization_id);
alter table core.whatsapp_waba enable row level security;
revoke all on core.whatsapp_waba from public, anon, authenticated, service_role;

create table core.whatsapp_plantilla_waba (
  waba_id text not null references core.whatsapp_waba(waba_id) on delete cascade,
  nombre text not null check (char_length(nombre) between 1 and 512 and nombre ~ '^[a-z0-9_]+$'),
  evento text not null check (evento ~ '^[a-z][a-z0-9_.]{0,79}$'),
  variables text[] not null default '{}' check (core.whatsapp_variables_validas(variables)),
  -- POR_ENVIAR y ERROR son nuestros (falta mandarla / Meta no acepto el alta); el resto son los estados de Meta.
  estado text not null default 'POR_ENVIAR' check (estado in (
    'POR_ENVIAR', 'ERROR', 'PENDING', 'IN_APPEAL', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'ARCHIVED', 'DELETED', 'PENDING_DELETION', 'LIMIT_EXCEEDED')),
  -- Codigo corto (el motivo de Meta o el codigo de su error), nunca texto libre.
  motivo text check (motivo is null or motivo ~ '^[A-Z0-9_]{1,60}$'),
  intentos smallint not null default 0,
  actualizada_en timestamptz not null default now(),
  primary key (waba_id, nombre)
);
create index whatsapp_plantilla_waba_pendientes_idx on core.whatsapp_plantilla_waba (waba_id) where estado in ('POR_ENVIAR', 'PENDING', 'IN_APPEAL', 'PAUSED');
alter table core.whatsapp_plantilla_waba enable row level security;
revoke all on core.whatsapp_plantilla_waba from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2) Recalculo de core.whatsapp_plantilla (interna)
-- ---------------------------------------------------------------------------------------------------------------
create or replace function core.whatsapp_plantillas_recalcular(p_organization_id uuid, p_nombres text[])
returns void language plpgsql security definer set search_path = core, pg_temp as $$
begin
  -- Dos WABA de la misma organizacion que cambian a la vez: la segunda recalcula viendo lo que la primera ya confirmo.
  perform pg_advisory_xact_lock(hashtextextended('whatsapp_plantillas:' || p_organization_id::text, 0));
  insert into core.whatsapp_plantilla (organization_id, vertical, evento, nombre, idioma, variables, estado)
  select p_organization_id, 'restaurantes', x.evento, x.nombre, 'es_MX', x.variables,
         case
           when x.aprobadas = (select count(*) from core.whatsapp_waba w where w.organization_id = p_organization_id and w.desconectada_en is null) then 'aprobada'
           when x.detenidas > 0 then 'rechazada'
           when x.por_enviar = x.filas then 'borrador'
           else 'enviada'
         end
  from (
    select p.nombre, min(p.evento) as evento, max(p.variables) as variables, count(*) as filas,
           count(*) filter (where p.estado = 'APPROVED') as aprobadas,
           count(*) filter (where p.estado = 'POR_ENVIAR') as por_enviar,
           count(*) filter (where p.estado not in ('APPROVED', 'POR_ENVIAR', 'PENDING', 'IN_APPEAL')) as detenidas
    from core.whatsapp_plantilla_waba p
    join core.whatsapp_waba w on w.waba_id = p.waba_id and w.organization_id = p_organization_id and w.desconectada_en is null
    where p.nombre = any (p_nombres)
    group by p.nombre
  ) x
  on conflict (organization_id, vertical, evento) do update
    set estado = excluded.estado, variables = excluded.variables, idioma = excluded.idioma
    -- Un evento atendido con OTRA plantilla (registrada a mano) no se toca.
    where core.whatsapp_plantilla.nombre = excluded.nombre and core.whatsapp_plantilla.estado is distinct from excluded.estado;

  -- Campanas: solo el nombre, y solo si nadie eligio otro.
  if 'reactivacion_promo' = any (p_nombres) and to_regclass('restaurantes.marketing_config') is not null
     and exists (select 1 from core.whatsapp_plantilla t where t.organization_id = p_organization_id and t.nombre = 'reactivacion_promo' and t.estado = 'aprobada') then
    insert into restaurantes.marketing_config (organization_id, plantilla_nombre, plantilla_idioma)
    values (p_organization_id, 'reactivacion_promo', 'es_MX')
    on conflict (organization_id) do update set plantilla_nombre = excluded.plantilla_nombre, plantilla_idioma = excluded.plantilla_idioma, updated_at = now()
      where restaurantes.marketing_config.plantilla_nombre is null;
  end if;
end;
$$;
revoke all on function core.whatsapp_plantillas_recalcular(uuid, text[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3) Solo sistema
-- ---------------------------------------------------------------------------------------------------------------
-- Guarda la WABA de una organizacion y deja en POR_ENVIAR las plantillas del catalogo que no tenia. Idempotente: reconectar conserva los estados y
-- vuelve a intentar las que Meta no acepto. p_plantillas: [{ "nombre", "evento", "variables": [] }].
create or replace function core.whatsapp_waba_registrar(p_organization_id uuid, p_waba_id text, p_origen text, p_coexistencia boolean, p_plantillas jsonb)
returns void language plpgsql security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_waba_registrar: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_plantillas is null or jsonb_typeof(p_plantillas) <> 'array' or jsonb_array_length(p_plantillas) not between 1 and 100 then
    raise exception 'whatsapp_waba_registrar: plantillas invalidas' using errcode = '22023';
  end if;
  insert into core.whatsapp_waba (waba_id, organization_id, origen, coexistencia)
  values (p_waba_id, p_organization_id, p_origen, coalesce(p_coexistencia, false))
  on conflict (waba_id) do update set origen = excluded.origen, coexistencia = excluded.coexistencia, desconectada_en = null,
      conectada_en = case when core.whatsapp_waba.desconectada_en is null then core.whatsapp_waba.conectada_en else now() end
    where core.whatsapp_waba.organization_id = excluded.organization_id;
  if not found then
    raise exception 'whatsapp_waba_registrar: esa cuenta de WhatsApp ya es de otra organizacion' using errcode = '23505';
  end if;
  insert into core.whatsapp_plantilla_waba (waba_id, nombre, evento, variables)
  select p_waba_id, x.nombre, x.evento, coalesce(x.variables, '{}')
  from jsonb_to_recordset(p_plantillas) as x(nombre text, evento text, variables text[])
  on conflict (waba_id, nombre) do update set estado = 'POR_ENVIAR', motivo = null, intentos = 0, actualizada_en = now()
    where core.whatsapp_plantilla_waba.estado = 'ERROR';
  perform core.whatsapp_plantillas_recalcular(p_organization_id, (select array_agg(x.nombre) from jsonb_to_recordset(p_plantillas) as x(nombre text)));
end;
$$;
revoke all on function core.whatsapp_waba_registrar(uuid, text, text, boolean, jsonb) from public, anon;
grant execute on function core.whatsapp_waba_registrar(uuid, text, text, boolean, jsonb) to authenticated;

-- Aplica estados a las plantillas de UNA WABA y devuelve solo las que cambiaron. p_cambios: [{ "nombre", "estado", "motivo" }].
create or replace function core.whatsapp_plantillas_aplicar(p_waba_id text, p_cambios jsonb)
returns table (organization_id uuid, nombre text, anterior text, nuevo text, motivo text)
language plpgsql security definer set search_path = core, pg_temp as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_c record;
  v_anterior text;
  v_tocadas text[] := '{}';
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_plantillas_aplicar: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_cambios is null or jsonb_typeof(p_cambios) <> 'array' or jsonb_array_length(p_cambios) > 200 then
    raise exception 'whatsapp_plantillas_aplicar: cambios invalidos' using errcode = '22023';
  end if;
  -- El candado de la WABA serializa un webhook y la tarea programada que llegan a la vez.
  select w.organization_id into v_org from core.whatsapp_waba w where w.waba_id = p_waba_id for update;
  if v_org is null then
    return;
  end if;
  for v_c in select x.nombre, x.estado, x.motivo from jsonb_to_recordset(p_cambios) as x(nombre text, estado text, motivo text) loop
    select p.estado into v_anterior from core.whatsapp_plantilla_waba p where p.waba_id = p_waba_id and p.nombre = v_c.nombre;
    continue when not found;
    update core.whatsapp_plantilla_waba p
      set estado = v_c.estado, motivo = v_c.motivo, actualizada_en = now(),
          intentos = case when v_c.estado = 'POR_ENVIAR' then least(p.intentos + 1, 1000) else 0 end
      where p.waba_id = p_waba_id and p.nombre = v_c.nombre
        and (v_c.estado = 'POR_ENVIAR' or p.estado is distinct from v_c.estado or p.motivo is distinct from v_c.motivo);
    if v_anterior is distinct from v_c.estado then
      v_tocadas := array_append(v_tocadas, v_c.nombre);
      organization_id := v_org;
      nombre := v_c.nombre;
      anterior := v_anterior;
      nuevo := v_c.estado;
      motivo := v_c.motivo;
      return next;
    end if;
  end loop;
  if cardinality(v_tocadas) > 0 then
    perform core.whatsapp_plantillas_recalcular(v_org, v_tocadas);
  end if;
end;
$$;
revoke all on function core.whatsapp_plantillas_aplicar(text, jsonb) from public, anon;
grant execute on function core.whatsapp_plantillas_aplicar(text, jsonb) to authenticated;

-- Toma turno sobre las WABA conectadas que todavia tienen algo pendiente (la que lleva mas tiempo sin consultarse primero). `skip locked` y la marca de
-- consulta evitan que dos corridas a la vez consulten la misma. A los 10 intentos un alta que Meta no termina de aceptar deja de reintentarse sola.
create or replace function core.whatsapp_plantillas_tomar_pendientes(p_limite integer)
returns table (waba_id text, organization_id uuid, origen text)
language plpgsql security definer set search_path = core, pg_temp as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_plantillas_tomar_pendientes: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  return query
    update core.whatsapp_waba w set consultada_en = now()
    where w.waba_id in (
      select c.waba_id from core.whatsapp_waba c
      where c.desconectada_en is null
        and (c.consultada_en is null or c.consultada_en < now() - interval '5 minutes')
        and exists (select 1 from core.whatsapp_plantilla_waba p where p.waba_id = c.waba_id
                    and (p.estado in ('PENDING', 'IN_APPEAL', 'PAUSED') or (p.estado = 'POR_ENVIAR' and p.intentos < 10)))
      order by c.consultada_en nulls first, c.waba_id
      limit least(greatest(coalesce(p_limite, 1), 1), 50)
      for update skip locked
    )
    returning w.waba_id, w.organization_id, w.origen;
end;
$$;
revoke all on function core.whatsapp_plantillas_tomar_pendientes(integer) from public, anon;
grant execute on function core.whatsapp_plantillas_tomar_pendientes(integer) to authenticated;

-- El negocio desconecto el numero desde Meta o desde el celular. Devuelve su organizacion la primera vez; null si no se conoce o ya estaba desconectada.
create or replace function core.whatsapp_waba_desconectar(p_waba_id text)
returns uuid language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_org uuid;
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_waba_desconectar: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  update core.whatsapp_waba w set desconectada_en = now() where w.waba_id = p_waba_id and w.desconectada_en is null returning w.organization_id into v_org;
  return v_org;
end;
$$;
revoke all on function core.whatsapp_waba_desconectar(text) from public, anon;
grant execute on function core.whatsapp_waba_desconectar(text) to authenticated;

-- Las WABA de una organizacion con el estado de cada plantilla.
create or replace function core.whatsapp_plantillas_estado(p_organization_id uuid)
returns table (waba_id text, origen text, coexistencia boolean, desconectada boolean, nombre text, estado text, motivo text)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'whatsapp_plantillas_estado: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  return query
    select w.waba_id, w.origen, w.coexistencia, w.desconectada_en is not null, p.nombre, p.estado, p.motivo
    from core.whatsapp_waba w
    left join core.whatsapp_plantilla_waba p on p.waba_id = w.waba_id
    where w.organization_id = p_organization_id
    order by w.conectada_en, w.waba_id, p.nombre;
end;
$$;
revoke all on function core.whatsapp_plantillas_estado(uuid) from public, anon;
grant execute on function core.whatsapp_plantillas_estado(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 4) Rastro de lo que un superadmin dispara desde la consola
-- ---------------------------------------------------------------------------------------------------------------
alter table core.whatsapp_meta_evento drop constraint whatsapp_meta_evento_evento_check;
alter table core.whatsapp_meta_evento add constraint whatsapp_meta_evento_evento_check check (evento in (
  'credencial_registrada', 'credencial_rotada', 'credencial_revocada', 'numero_asignado', 'numero_liberado', 'plantillas_enviadas', 'plantillas_actualizadas'));

create or replace function core.whatsapp_plantillas_registrar_accion(p_caller_id uuid, p_organization_id uuid, p_evento text)
returns void language plpgsql security definer set search_path = core, pg_temp as $$
begin
  perform core.superadmin_require_caller(p_caller_id, 'whatsapp_plantillas_registrar_accion');
  if p_evento is null or p_evento not in ('plantillas_enviadas', 'plantillas_actualizadas') then
    raise exception 'whatsapp_plantillas_registrar_accion: evento invalido' using errcode = '22023';
  end if;
  if not exists (select 1 from core.organization o where o.id = p_organization_id) then
    raise exception 'whatsapp_plantillas_registrar_accion: la organizacion no existe' using errcode = 'P0002';
  end if;
  insert into core.whatsapp_meta_evento (organization_id, evento, actor_user_id) values (p_organization_id, p_evento, p_caller_id);
end;
$$;
revoke all on function core.whatsapp_plantillas_registrar_accion(uuid, uuid, text) from public, anon;
grant execute on function core.whatsapp_plantillas_registrar_accion(uuid, uuid, text) to authenticated;
