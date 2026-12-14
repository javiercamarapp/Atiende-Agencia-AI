-- 119 (reparto fase 1, sin WhatsApp al grupo): asignacion de UN repartidor externo por pedido, mensaje para el grupo de repartidores, avisos de
-- reparto, medicion, vigilancia del agente y plazo para pasar el chat a una persona. Espejo byte-identico en
-- supabase/migrations/20240101001040_119_reparto_fase1.sql. Depende de 001 (orders, whatsapp_inbound_events, whatsapp_channel_config), 019 (audit_log),
-- 037 (demo_organization), 052 (marketing_es_gestor), 062 (storefront_marca), 090 (operador_puede, listo_at, salio_at) y 108 (solicitud_reparto).
--
-- QUE HACE
--   * restaurantes.reparto_config: UNA fila por organizacion con los umbrales. Sin fila = valores por omision conservadores:
--       mensaje_datos_completos=false (el mensaje al grupo lleva SOLO colonia y referencia: sin nombre ni direccion del cliente),
--       desempate_segundos=60 (ventana para cambiar de repartidor despues de la primera asignacion), sin_repartidor_min=8 (p75 de 9 min al primer «voy»),
--       no_salio_min=20, vigilancia_activa=true, agente_sin_respuesta_min=10, sin_pedidos_min=90, escalar_tras_min=null y escalar_tras_intentos=null
--       (null = el comportamiento de siempre: el agente escala con 2 intentos fallidos y sin plazo en minutos).
--   * restaurantes.repartidor_externo: la lista de repartidores externos de la organizacion (nombre y telefono que captura el equipo).
--   * restaurantes.asignacion_reparto: EL repartidor externo de un pedido. La llave primaria es order_id: nunca hay dos. La funcion de asignar toma el
--     candado de la fila del pedido (FOR UPDATE), de modo que dos personas que asignan a la vez se serializan; la segunda recibe 23505 pasada la
--     ventana de desempate. Dentro de la ventana el equipo puede cambiar de repartidor (en el grupo varios dicen «voy» casi a la vez).
--   * restaurantes.reparto_datos_mensaje: los datos del mensaje para el grupo. El nombre y la direccion del cliente SOLO salen si la organizacion lo
--     permite (la base lo decide, no el navegador).
--   * restaurantes.reparto_avisos_candidatos (solo sistema): pedidos listos sin repartidor y pedidos que no salen. «No entregado a la hora estimada» ya lo
--     cubre restaurantes.pedido.entrega_tardia (076): no se duplica.
--   * restaurantes.agente_vigilancia_candidatos (solo sistema) y restaurantes.agente_vigilancia_estado (equipo): el agente dejo de contestar o no entran
--     pedidos en horario normal (inferido del historico de 4 semanas, como 052). Sin canal de WhatsApp conectado no hay candidatos ni alarma.
--   * restaurantes.reparto_umbrales_escalacion (solo sistema): el plazo en minutos o intentos que lee el turno del agente.
--
-- Justificacion de seguridad
--   * Las tres tablas: RLS activa, revoke all a public/anon/authenticated, SELECT por COLUMNA a authenticated con policy de membresia (owner/admin/staff
--     de la MISMA organizacion; la asignacion ademas con alcance a la sucursal). Ninguna policy using(true). Escritura solo por funciones.
--   * Funciones del panel: security definer, search_path fijo, revoke de public/anon, grant a authenticated. Exigen auth.uid() y:
--     config y lista de repartidores -> owner/admin de TODA la organizacion (marketing_es_gestor); asignar/liberar -> operador_puede(...,'despachar')
--     (owner/admin o encargado con alcance a la sucursal); datos del mensaje y estado de vigilancia -> membresia owner/admin/staff con alcance.
--     Cada escritura deja renglon en audit_log (sin telefonos; entity_type del catalogo cerrado de 097: configuracion, repartidor o pedido).
--   * Funciones de sistema: rechazan auth.uid() no nulo (42501); grant a authenticated (el backend abre la sesion de sistema con ese rol sin usuario) y
--     service_role. Excluyen organizaciones demo.
--   * Las bases de clientes de cuentas distintas nunca se mezclan: toda lectura y escritura se filtra por organization_id de la fila.
--
-- Compatibilidad: el TypeScript atrapa 42P01/42883/42703 dentro de un SAVEPOINT y responde «no disponible aun»; nada de esto es requisito del pedido.
--
-- REVERSA:
--   drop function if exists restaurantes.reparto_umbrales_escalacion(uuid);
--   drop function if exists restaurantes.agente_vigilancia_estado(uuid);
--   drop function if exists restaurantes.agente_vigilancia_candidatos(timestamptz);
--   drop function if exists restaurantes.reparto_avisos_candidatos(timestamptz);
--   drop function if exists restaurantes.reparto_datos_mensaje(uuid, uuid, uuid);
--   drop function if exists restaurantes.reparto_liberar(uuid, uuid, uuid);
--   drop function if exists restaurantes.reparto_asignar(uuid, uuid, uuid, uuid, text, text);
--   drop function if exists restaurantes.reparto_guardar_repartidor_externo(uuid, uuid, text, text, text, boolean);
--   drop function if exists restaurantes.reparto_guardar_config(uuid, boolean, integer, integer, integer, boolean, integer, integer, integer, integer);
--   drop function if exists restaurantes.reparto_es_equipo(uuid, uuid);
--   drop table if exists restaurantes.asignacion_reparto; drop table if exists restaurantes.repartidor_externo; drop table if exists restaurantes.reparto_config;

create table if not exists restaurantes.reparto_config (
  organization_id uuid primary key references core.organization(id) on delete cascade,
  mensaje_datos_completos boolean not null default false,
  desempate_segundos integer not null default 60 check (desempate_segundos between 0 and 600),
  sin_repartidor_min integer not null default 8 check (sin_repartidor_min between 1 and 120),
  no_salio_min integer not null default 20 check (no_salio_min between 5 and 180),
  vigilancia_activa boolean not null default true,
  agente_sin_respuesta_min integer not null default 10 check (agente_sin_respuesta_min between 2 and 120),
  sin_pedidos_min integer not null default 90 check (sin_pedidos_min between 15 and 720),
  escalar_tras_min integer check (escalar_tras_min is null or escalar_tras_min between 1 and 240),
  escalar_tras_intentos integer check (escalar_tras_intentos is null or escalar_tras_intentos between 1 and 10),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists restaurantes.repartidor_externo (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  nombre text not null check (char_length(btrim(nombre)) between 1 and 80),
  telefono text not null check (telefono ~ '^\+?[0-9]{7,15}$'),
  proveedor text check (proveedor is null or char_length(btrim(proveedor)) between 1 and 60),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, telefono)
);

create table if not exists restaurantes.asignacion_reparto (
  order_id uuid primary key references restaurantes.orders(id) on delete cascade,
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  repartidor_externo_id uuid references restaurantes.repartidor_externo(id) on delete set null,
  nombre text not null check (char_length(btrim(nombre)) between 1 and 80),
  telefono text not null check (telefono ~ '^\+?[0-9]{7,15}$'),
  primera_asignacion_at timestamptz not null default now(),
  asignado_at timestamptz not null default now(),
  desempate_hasta timestamptz not null,
  asignado_por uuid,
  cambios integer not null default 0 check (cambios between 0 and 1000)
);
create index if not exists asignacion_reparto_org_sucursal_idx on restaurantes.asignacion_reparto (organization_id, property_id, primera_asignacion_at desc);
create index if not exists repartidor_externo_org_idx on restaurantes.repartidor_externo (organization_id, activo);

alter table restaurantes.reparto_config enable row level security;
alter table restaurantes.repartidor_externo enable row level security;
alter table restaurantes.asignacion_reparto enable row level security;
revoke all on restaurantes.reparto_config, restaurantes.repartidor_externo, restaurantes.asignacion_reparto from public, anon, authenticated;
grant select, insert, update, delete on restaurantes.reparto_config, restaurantes.repartidor_externo, restaurantes.asignacion_reparto to service_role;
grant select (organization_id, mensaje_datos_completos, desempate_segundos, sin_repartidor_min, no_salio_min, vigilancia_activa, agente_sin_respuesta_min,
  sin_pedidos_min, escalar_tras_min, escalar_tras_intentos, updated_at) on restaurantes.reparto_config to authenticated;
grant select (id, organization_id, nombre, telefono, proveedor, activo, created_at, updated_at) on restaurantes.repartidor_externo to authenticated;
grant select (order_id, organization_id, property_id, repartidor_externo_id, nombre, telefono, primera_asignacion_at, asignado_at, desempate_hasta, cambios)
  on restaurantes.asignacion_reparto to authenticated;

drop policy if exists "equipo lee la configuracion de reparto" on restaurantes.reparto_config;
create policy "equipo lee la configuracion de reparto" on restaurantes.reparto_config for select to authenticated
  using (exists (select 1 from core.membership m where m.user_id = auth.uid() and m.organization_id = reparto_config.organization_id and m.vertical_role in ('owner', 'admin', 'staff')));
drop policy if exists "equipo lee los repartidores externos" on restaurantes.repartidor_externo;
create policy "equipo lee los repartidores externos" on restaurantes.repartidor_externo for select to authenticated
  using (exists (select 1 from core.membership m where m.user_id = auth.uid() and m.organization_id = repartidor_externo.organization_id and m.vertical_role in ('owner', 'admin', 'staff')));
drop policy if exists "equipo lee la asignacion de reparto de su sucursal" on restaurantes.asignacion_reparto;
create policy "equipo lee la asignacion de reparto de su sucursal" on restaurantes.asignacion_reparto for select to authenticated
  using (exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = asignacion_reparto.organization_id
       and m.vertical_role in ('owner', 'admin', 'staff')
       and (m.property_ids is null or asignacion_reparto.property_id = any (m.property_ids))
  ));

-- Membresia owner/admin/staff con alcance a la sucursal (p_property_id nulo = cualquier sucursal de la organizacion).
create or replace function restaurantes.reparto_es_equipo(p_organization_id uuid, p_property_id uuid)
returns boolean language sql stable security definer set search_path = core, pg_temp as $$
  select auth.uid() is not null and exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role in ('owner', 'admin', 'staff')
       and (p_property_id is null or m.property_ids is null or p_property_id = any (m.property_ids))
       and (p_property_id is null or exists (select 1 from core.property p where p.id = p_property_id and p.organization_id = p_organization_id))
  );
$$;
revoke all on function restaurantes.reparto_es_equipo(uuid, uuid) from public, anon;
grant execute on function restaurantes.reparto_es_equipo(uuid, uuid) to authenticated;

create or replace function restaurantes.reparto_guardar_config(
  p_organization_id uuid, p_datos_completos boolean, p_desempate_segundos integer, p_sin_repartidor_min integer, p_no_salio_min integer,
  p_vigilancia_activa boolean, p_sin_respuesta_min integer, p_sin_pedidos_min integer, p_escalar_tras_min integer, p_escalar_tras_intentos integer
) returns void language plpgsql security definer set search_path = restaurantes, core, pg_temp as $$
begin
  if not restaurantes.marketing_es_gestor(p_organization_id) then
    raise exception 'reparto_guardar_config: requiere owner/admin de toda la organizacion' using errcode = '42501';
  end if;
  if p_datos_completos is null or p_vigilancia_activa is null
     or p_desempate_segundos is null or p_desempate_segundos not between 0 and 600
     or p_sin_repartidor_min is null or p_sin_repartidor_min not between 1 and 120
     or p_no_salio_min is null or p_no_salio_min not between 5 and 180
     or p_sin_respuesta_min is null or p_sin_respuesta_min not between 2 and 120
     or p_sin_pedidos_min is null or p_sin_pedidos_min not between 15 and 720
     or (p_escalar_tras_min is not null and p_escalar_tras_min not between 1 and 240)
     or (p_escalar_tras_intentos is not null and p_escalar_tras_intentos not between 1 and 10) then
    raise exception 'reparto_guardar_config: parametros invalidos' using errcode = '22023';
  end if;
  insert into restaurantes.reparto_config as c (organization_id, mensaje_datos_completos, desempate_segundos, sin_repartidor_min, no_salio_min, vigilancia_activa,
    agente_sin_respuesta_min, sin_pedidos_min, escalar_tras_min, escalar_tras_intentos, updated_by, updated_at)
  values (p_organization_id, p_datos_completos, p_desempate_segundos, p_sin_repartidor_min, p_no_salio_min, p_vigilancia_activa, p_sin_respuesta_min,
    p_sin_pedidos_min, p_escalar_tras_min, p_escalar_tras_intentos, auth.uid(), now())
  on conflict (organization_id) do update set
    mensaje_datos_completos = excluded.mensaje_datos_completos, desempate_segundos = excluded.desempate_segundos,
    sin_repartidor_min = excluded.sin_repartidor_min, no_salio_min = excluded.no_salio_min, vigilancia_activa = excluded.vigilancia_activa,
    agente_sin_respuesta_min = excluded.agente_sin_respuesta_min, sin_pedidos_min = excluded.sin_pedidos_min,
    escalar_tras_min = excluded.escalar_tras_min, escalar_tras_intentos = excluded.escalar_tras_intentos, updated_by = auth.uid(), updated_at = now();
  insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
  values (p_organization_id, auth.uid(), 'reparto.config_actualizada', 'configuracion', p_organization_id, 'reparto', null,
    'datos_completos=' || p_datos_completos::text || ' desempate=' || p_desempate_segundos || 's sin_repartidor=' || p_sin_repartidor_min || 'min no_salio=' || p_no_salio_min
    || 'min vigilancia=' || p_vigilancia_activa::text || ' escalar=' || coalesce(p_escalar_tras_min::text, '-') || 'min/' || coalesce(p_escalar_tras_intentos::text, '-'));
end;
$$;
revoke all on function restaurantes.reparto_guardar_config(uuid, boolean, integer, integer, integer, boolean, integer, integer, integer, integer) from public, anon;
grant execute on function restaurantes.reparto_guardar_config(uuid, boolean, integer, integer, integer, boolean, integer, integer, integer, integer) to authenticated;

-- Alta (p_id nulo) o cambio de un repartidor externo de la organizacion. Devuelve su id. 23505 si el telefono ya esta en la lista.
create or replace function restaurantes.reparto_guardar_repartidor_externo(p_organization_id uuid, p_id uuid, p_nombre text, p_telefono text, p_proveedor text, p_activo boolean)
returns uuid language plpgsql security definer set search_path = restaurantes, core, pg_temp as $$
declare
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_tel text := regexp_replace(coalesce(p_telefono, ''), '[^0-9+]', '', 'g');
  v_prov text := nullif(btrim(coalesce(p_proveedor, '')), '');
  v_id uuid;
begin
  if not restaurantes.marketing_es_gestor(p_organization_id) then
    raise exception 'reparto_guardar_repartidor_externo: requiere owner/admin de toda la organizacion' using errcode = '42501';
  end if;
  if char_length(v_nombre) not between 1 and 80 or v_tel !~ '^\+?[0-9]{7,15}$' or (v_prov is not null and char_length(v_prov) > 60) or p_activo is null then
    raise exception 'reparto_guardar_repartidor_externo: parametros invalidos' using errcode = '22023';
  end if;
  if p_id is null then
    insert into restaurantes.repartidor_externo (organization_id, nombre, telefono, proveedor, activo) values (p_organization_id, v_nombre, v_tel, v_prov, p_activo)
    returning id into v_id;
  else
    update restaurantes.repartidor_externo set nombre = v_nombre, telefono = v_tel, proveedor = v_prov, activo = p_activo, updated_at = now()
     where id = p_id and organization_id = p_organization_id
    returning id into v_id;
    if v_id is null then
      raise exception 'reparto_guardar_repartidor_externo: repartidor no encontrado' using errcode = 'P0002';
    end if;
  end if;
  insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
  values (p_organization_id, auth.uid(), case when p_id is null then 'reparto.repartidor_externo_alta' else 'reparto.repartidor_externo_cambio' end,
    'repartidor', v_id, 'repartidor_externo', null, v_nombre || case when p_activo then '' else ' (inactivo)' end);
  return v_id;
end;
$$;
revoke all on function restaurantes.reparto_guardar_repartidor_externo(uuid, uuid, text, text, text, boolean) from public, anon;
grant execute on function restaurantes.reparto_guardar_repartidor_externo(uuid, uuid, text, text, text, boolean) to authenticated;

-- Asigna el repartidor externo de un pedido a domicilio (de la lista, o nombre y telefono capturados). Candado: FOR UPDATE de la fila del pedido.
-- Primera vez: inserta. Dentro de la ventana de desempate: cambia de repartidor. Pasada la ventana: 23505 (ya tiene repartidor; hay que liberarlo antes).
create or replace function restaurantes.reparto_asignar(p_organization_id uuid, p_property_id uuid, p_order_id uuid, p_repartidor_externo_id uuid, p_nombre text, p_telefono text)
returns table (order_id uuid, repartidor_externo_id uuid, nombre text, telefono text, primera_asignacion_at timestamptz, asignado_at timestamptz, desempate_hasta timestamptz, resultado text)
language plpgsql security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
declare
  v_order restaurantes.orders;
  v_actual restaurantes.asignacion_reparto;
  v_nombre text;
  v_tel text;
  v_ext uuid := p_repartidor_externo_id;
  v_desempate integer;
  v_resultado text;
begin
  if auth.uid() is null or not restaurantes.operador_puede(p_organization_id, p_property_id, 'despachar') then
    raise exception 'reparto_asignar: sin permiso para despachar en esta sucursal' using errcode = '42501';
  end if;
  select o.* into v_order from restaurantes.orders o
   where o.id = p_order_id and o.organization_id = p_organization_id and o.property_id = p_property_id
   for update;
  if not found then
    raise exception 'reparto_asignar: pedido no encontrado' using errcode = 'P0002';
  end if;
  if v_order.status in ('entregado', 'completado', 'cancelado', 'no_recogido') or v_order.canal = 'recoger' then
    raise exception 'reparto_asignar: el pedido no admite repartidor' using errcode = '22023';
  end if;
  if v_ext is not null then
    select r.nombre, r.telefono into v_nombre, v_tel from restaurantes.repartidor_externo r
     where r.id = v_ext and r.organization_id = p_organization_id and r.activo;
    if not found then
      raise exception 'reparto_asignar: repartidor externo no encontrado o inactivo' using errcode = '22023';
    end if;
  else
    v_nombre := btrim(coalesce(p_nombre, ''));
    v_tel := regexp_replace(coalesce(p_telefono, ''), '[^0-9+]', '', 'g');
    if char_length(v_nombre) not between 1 and 80 or v_tel !~ '^\+?[0-9]{7,15}$' then
      raise exception 'reparto_asignar: nombre o telefono invalidos' using errcode = '22023';
    end if;
  end if;
  select coalesce((select c.desempate_segundos from restaurantes.reparto_config c where c.organization_id = p_organization_id), 60) into v_desempate;
  select a.* into v_actual from restaurantes.asignacion_reparto a where a.order_id = p_order_id for update;
  if not found then
    insert into restaurantes.asignacion_reparto (order_id, organization_id, property_id, repartidor_externo_id, nombre, telefono, primera_asignacion_at, asignado_at, desempate_hasta, asignado_por)
    values (p_order_id, p_organization_id, p_property_id, v_ext, v_nombre, v_tel, now(), now(), now() + make_interval(secs => v_desempate), auth.uid());
    v_resultado := 'asignado';
  elsif v_actual.telefono = v_tel then
    v_resultado := 'sin_cambio';
  elsif now() <= v_actual.desempate_hasta then
    update restaurantes.asignacion_reparto a
       set repartidor_externo_id = v_ext, nombre = v_nombre, telefono = v_tel, asignado_at = now(), asignado_por = auth.uid(), cambios = a.cambios + 1
     where a.order_id = p_order_id;
    v_resultado := 'reasignado';
  else
    raise exception 'reparto_asignar: el pedido ya tiene repartidor asignado' using errcode = '23505';
  end if;
  if v_resultado <> 'sin_cambio' then
    insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
    values (p_organization_id, auth.uid(), 'reparto.' || v_resultado, 'pedido', p_order_id, 'repartidor_externo', case when v_actual.nombre is null then null else v_actual.nombre end, v_nombre);
  end if;
  return query select a.order_id, a.repartidor_externo_id, a.nombre, a.telefono, a.primera_asignacion_at, a.asignado_at, a.desempate_hasta, v_resultado
    from restaurantes.asignacion_reparto a where a.order_id = p_order_id;
end;
$$;
revoke all on function restaurantes.reparto_asignar(uuid, uuid, uuid, uuid, text, text) from public, anon;
grant execute on function restaurantes.reparto_asignar(uuid, uuid, uuid, uuid, text, text) to authenticated;

-- Libera la asignacion (el repartidor no llego): queda en bitacora y el pedido puede asignarse de nuevo. Devuelve true si habia asignacion.
create or replace function restaurantes.reparto_liberar(p_organization_id uuid, p_property_id uuid, p_order_id uuid)
returns boolean language plpgsql security definer set search_path = restaurantes, core, pg_temp as $$
declare
  v_nombre text;
begin
  if auth.uid() is null or not restaurantes.operador_puede(p_organization_id, p_property_id, 'despachar') then
    raise exception 'reparto_liberar: sin permiso para despachar en esta sucursal' using errcode = '42501';
  end if;
  perform 1 from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id and o.property_id = p_property_id for update;
  if not found then
    raise exception 'reparto_liberar: pedido no encontrado' using errcode = 'P0002';
  end if;
  delete from restaurantes.asignacion_reparto a where a.order_id = p_order_id and a.organization_id = p_organization_id returning a.nombre into v_nombre;
  if v_nombre is null then
    return false;
  end if;
  insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
  values (p_organization_id, auth.uid(), 'reparto.liberado', 'pedido', p_order_id, 'repartidor_externo', v_nombre, null);
  return true;
end;
$$;
revoke all on function restaurantes.reparto_liberar(uuid, uuid, uuid) from public, anon;
grant execute on function restaurantes.reparto_liberar(uuid, uuid, uuid) to authenticated;

-- Datos del mensaje para el grupo de repartidores. cliente_nombre y cliente_direccion salen nulos si la organizacion no permite datos completos.
create or replace function restaurantes.reparto_datos_mensaje(p_organization_id uuid, p_property_id uuid, p_order_id uuid)
returns table (marca text, order_number bigint, colonia text, referencia text, forma_pago text, pago_transferencia_estado text, total numeric, paga_con numeric,
  datos_completos boolean, cliente_nombre text, cliente_direccion text, estado text, canal text, salio_at timestamptz)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
declare
  v_completos boolean;
begin
  if not restaurantes.reparto_es_equipo(p_organization_id, p_property_id) then
    raise exception 'reparto_datos_mensaje: sin acceso a la sucursal' using errcode = '42501';
  end if;
  select coalesce((select c.mensaje_datos_completos from restaurantes.reparto_config c where c.organization_id = p_organization_id), false) into v_completos;
  return query
  select coalesce(nullif(btrim(m.titular), ''), org.name)::text,
         o.order_number::bigint,
         coalesce(nullif(btrim(s.colonia), ''), nullif(btrim(substring(coalesce(o.customer_address, '') from '(?i)\mcol(?:onia|\.)?\s+([^,;#]{2,60})')), ''))::text,
         o.indicaciones_entrega::text,
         o.payment_method::text,
         o.pago_transferencia_estado::text,
         o.total::numeric,
         o.paga_con::numeric,
         v_completos,
         case when v_completos then o.customer_name::text else null end,
         case when v_completos then o.customer_address::text else null end,
         o.status::text,
         o.canal::text,
         o.salio_at
    from restaurantes.orders o
    join core.organization org on org.id = o.organization_id
    left join restaurantes.storefront_marca m on m.organization_id = o.organization_id
    left join restaurantes.solicitud_reparto s on s.order_id = o.id and s.organization_id = o.organization_id
   where o.id = p_order_id and o.organization_id = p_organization_id and o.property_id = p_property_id;
end;
$$;
revoke all on function restaurantes.reparto_datos_mensaje(uuid, uuid, uuid) from public, anon;
grant execute on function restaurantes.reparto_datos_mensaje(uuid, uuid, uuid) to authenticated;

-- Avisos de reparto (solo sistema): pedido a domicilio listo sin repartidor (ni de staff ni externo) tras sin_repartidor_min, y pedido listo que no sale
-- tras no_salio_min. Ventana de 12 h para no revivir pedidos viejos.
create or replace function restaurantes.reparto_avisos_candidatos(p_now timestamptz default now())
returns table (tipo text, organization_id uuid, property_id uuid, order_id uuid, order_number bigint, minutos integer)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'reparto_avisos_candidatos: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  return query
  with abiertos as (
    select o.id, o.organization_id, o.property_id, o.order_number, o.listo_at, o.assigned_repartidor_id,
           coalesce(c.sin_repartidor_min, 8) as sin_rep, coalesce(c.no_salio_min, 20) as no_salio
      from restaurantes.orders o
      left join restaurantes.reparto_config c on c.organization_id = o.organization_id
     where o.listo_at is not null and o.salio_at is null
       and o.status in ('pending', 'preparando', 'listo_para_recoger')
       and coalesce(o.canal, case when nullif(btrim(coalesce(o.customer_address, '')), '') is not null then 'domicilio' else 'recoger' end) = 'domicilio'
       and o.listo_at > p_now - interval '12 hours'
       and not exists (select 1 from restaurantes.demo_organization d where d.organization_id = o.organization_id)
  )
  select * from (
    select 'restaurantes.reparto.sin_repartidor'::text, a.organization_id, a.property_id, a.id, a.order_number::bigint,
           floor(extract(epoch from (p_now - a.listo_at)) / 60)::integer
      from abiertos a
     where a.assigned_repartidor_id is null
       and not exists (select 1 from restaurantes.asignacion_reparto r where r.order_id = a.id)
       and a.listo_at <= p_now - make_interval(mins => a.sin_rep)
    union all
    select 'restaurantes.reparto.no_salio'::text, a.organization_id, a.property_id, a.id, a.order_number::bigint,
           floor(extract(epoch from (p_now - a.listo_at)) / 60)::integer
      from abiertos a
     where a.listo_at <= p_now - make_interval(mins => a.no_salio)
  ) t
  limit 500;
end;
$$;
revoke all on function restaurantes.reparto_avisos_candidatos(timestamptz) from public, anon;
grant execute on function restaurantes.reparto_avisos_candidatos(timestamptz) to authenticated, service_role;

-- Vigilancia del agente (solo sistema). Solo organizaciones con canal de WhatsApp conectado (fila en whatsapp_channel_config) y vigilancia activa.
--   sin_respuesta: mensajes entrantes de las ultimas 2 h que siguen sin procesar (o fallaron) despues de agente_sin_respuesta_min.
--   sin_pedidos: 0 pedidos en los ultimos sin_pedidos_min cuando la misma ventana de 3 de las 4 semanas previas tuvo pedidos (horario normal inferido).
create or replace function restaurantes.agente_vigilancia_candidatos(p_now timestamptz default now())
returns table (tipo text, organization_id uuid, minutos integer, cantidad integer)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
declare
  v_org record;
  v_n integer;
  v_semanas integer;
  v_k integer;
begin
  if auth.uid() is not null then
    raise exception 'agente_vigilancia_candidatos: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  for v_org in
    select w.organization_id as org, coalesce(c.vigilancia_activa, true) as activa, coalesce(c.agente_sin_respuesta_min, 10) as sin_resp,
           coalesce(c.sin_pedidos_min, 90) as sin_ped
      from restaurantes.whatsapp_channel_config w
      left join restaurantes.reparto_config c on c.organization_id = w.organization_id
     where not exists (select 1 from restaurantes.demo_organization d where d.organization_id = w.organization_id)
     order by w.organization_id
     limit 500
  loop
    continue when not v_org.activa;
    select count(*) into v_n from restaurantes.whatsapp_inbound_events e
     where e.organization_id = v_org.org
       and e.claimed_at > p_now - interval '2 hours'
       and e.claimed_at <= p_now - make_interval(mins => v_org.sin_resp)
       and (e.status = 'failed' or (e.status = 'processing' and e.processed_at is null));
    if v_n > 0 then
      tipo := 'restaurantes.agente.sin_respuesta'; organization_id := v_org.org; minutos := v_org.sin_resp; cantidad := v_n;
      return next;
    end if;
    perform 1 from restaurantes.orders o where o.organization_id = v_org.org and o.created_at > p_now - make_interval(mins => v_org.sin_ped) and o.created_at <= p_now;
    continue when found;
    v_semanas := 0;
    for v_k in 1..4 loop
      perform 1 from restaurantes.orders o
       where o.organization_id = v_org.org
         and o.created_at > p_now - make_interval(mins => v_org.sin_ped) - make_interval(days => 7 * v_k)
         and o.created_at <= p_now - make_interval(days => 7 * v_k);
      if found then v_semanas := v_semanas + 1; end if;
    end loop;
    if v_semanas >= 3 then
      tipo := 'restaurantes.agente.sin_pedidos'; organization_id := v_org.org; minutos := v_org.sin_ped; cantidad := 0;
      return next;
    end if;
  end loop;
end;
$$;
revoke all on function restaurantes.agente_vigilancia_candidatos(timestamptz) from public, anon;
grant execute on function restaurantes.agente_vigilancia_candidatos(timestamptz) to authenticated, service_role;

-- Estado de la vigilancia para el panel (equipo de la organizacion). Solo agregados: sin telefonos ni contenido.
create or replace function restaurantes.agente_vigilancia_estado(p_organization_id uuid)
returns table (canal_conectado boolean, vigilancia_activa boolean, agente_sin_respuesta_min integer, sin_pedidos_min integer, ultimo_mensaje_at timestamptz,
  ultima_respuesta_at timestamptz, pendientes_atrasados integer, ultimo_pedido_at timestamptz)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
declare
  v_sin_resp integer;
begin
  if not restaurantes.reparto_es_equipo(p_organization_id, null) then
    raise exception 'agente_vigilancia_estado: sin acceso a la organizacion' using errcode = '42501';
  end if;
  select coalesce((select c.agente_sin_respuesta_min from restaurantes.reparto_config c where c.organization_id = p_organization_id), 10) into v_sin_resp;
  return query
  select exists (select 1 from restaurantes.whatsapp_channel_config w where w.organization_id = p_organization_id),
         coalesce((select c.vigilancia_activa from restaurantes.reparto_config c where c.organization_id = p_organization_id), true),
         v_sin_resp,
         coalesce((select c.sin_pedidos_min from restaurantes.reparto_config c where c.organization_id = p_organization_id), 90),
         (select max(e.claimed_at) from restaurantes.whatsapp_inbound_events e where e.organization_id = p_organization_id and e.claimed_at > now() - interval '7 days'),
         (select max(e.processed_at) from restaurantes.whatsapp_inbound_events e where e.organization_id = p_organization_id and e.status = 'processed' and e.claimed_at > now() - interval '7 days'),
         (select count(*)::integer from restaurantes.whatsapp_inbound_events e
           where e.organization_id = p_organization_id and e.claimed_at > now() - interval '2 hours' and e.claimed_at <= now() - make_interval(mins => v_sin_resp)
             and (e.status = 'failed' or (e.status = 'processing' and e.processed_at is null))),
         (select max(o.created_at) from restaurantes.orders o where o.organization_id = p_organization_id and o.created_at > now() - interval '7 days');
end;
$$;
revoke all on function restaurantes.agente_vigilancia_estado(uuid) from public, anon;
grant execute on function restaurantes.agente_vigilancia_estado(uuid) to authenticated;

-- Plazo para pasar el chat a una persona (solo sistema: lo lee el turno del agente). Sin fila = nulos (comportamiento de siempre).
create or replace function restaurantes.reparto_umbrales_escalacion(p_organization_id uuid)
returns table (escalar_tras_min integer, escalar_tras_intentos integer)
language plpgsql stable security definer set search_path = restaurantes, core, pg_temp as $$
#variable_conflict use_column
begin
  if auth.uid() is not null then
    raise exception 'reparto_umbrales_escalacion: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  return query select c.escalar_tras_min, c.escalar_tras_intentos from restaurantes.reparto_config c where c.organization_id = p_organization_id;
end;
$$;
revoke all on function restaurantes.reparto_umbrales_escalacion(uuid) from public, anon;
grant execute on function restaurantes.reparto_umbrales_escalacion(uuid) to authenticated, service_role;
