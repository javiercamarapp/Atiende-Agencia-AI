-- 220 -- Enlace de seguimiento para el cliente (/seguir/:codigo). Solo AGREGA: una tabla y siete funciones; nada existente se redefine.
-- Espejo byte-identico en supabase/migrations/20240101001690_220_seguimiento_del_cliente.sql. Depende de 001 (orders, branch_detail),
-- 019 (audit_log), 028 (handoff_actor_en_sucursal), 037 (demo_organization) y 112 (destino del pedido y repartidor_ubicacion).
--
-- QUE HACE
--   * restaurantes.seguimiento_enlace: un renglon por enlace creado. El codigo (192 bits al azar, lo genera la API) NUNCA se guarda: solo su huella
--     SHA-256. Por eso un enlace no se puede volver a mostrar; si se pierde se crea otro. Un pedido admite hasta 10 enlaces vigentes.
--   * seguimiento_crear / seguimiento_estado / seguimiento_revocar: las usa el equipo desde el detalle del pedido.
--   * seguimiento_publico: lo que ve quien abre el enlace. Devuelve null, siempre igual, para una huella inexistente, vencida (6 h), revocada, o de
--     un pedido ya entregado, cancelado o no recogido, o de una organizacion suspendida: quien llama no puede distinguir los casos.
--
-- Justificacion de seguridad (una por una)
--   * Tabla con RLS habilitado, SIN policies y sin grants a public/anon/authenticated: solo la tocan las funciones definer de abajo. service_role lee.
--   * seguimiento_crear / estado / revocar: SECURITY DEFINER, search_path fijo, revoke de public/anon, grant a authenticated. Exigen
--     handoff_actor_en_sucursal(..., false) (owner/admin/staff con alcance a la sucursal DEL PEDIDO); repartidor, otra sucursal, otra organizacion o
--     la sesion de sistema reciben 42501. El pedido se busca por (organizacion, id): uno ajeno es P0002, nunca se filtra. Cada alta y cada revocacion
--     dejan renglon en audit_log, sin el codigo ni su huella.
--   * seguimiento_publico: SECURITY DEFINER, search_path fijo, revoke de public/anon, grant a authenticated SOLO porque la sesion de sistema corre con
--     ese rol; exige auth.uid() nulo (un usuario recibe 42501). Forma cerrada: paso, nombre del restaurante y de la sucursal, horas, punto de la sucursal, punto de
--     entrega redondeado a 4 decimales (~11 m), nombre de pila del repartidor y su ultima posicion. SIN telefono, SIN nombre del cliente, SIN direccion
--     escrita, SIN total ni productos, SIN otros pedidos del viaje. El nombre del repartidor sale UNICAMENTE con ESTE pedido `en_camino`; su posicion, ademas,
--     solo cuando ESTE pedido es la siguiente parada, con un ping posterior a su salida y de menos de 10 minutos. Mientras hace otra entrega sale
--     `otra_entrega: true` y ninguna posicion, rumbo, hora de aviso ni distancia; no dice cuantas ni donde. `interno` (id del pedido y marca demo) es
--     para el servidor: la API lo consume y no lo devuelve.
--   * seguimiento_turno / seguimiento_metros: internas, sin grant a nadie. La primera decide si este pedido es la siguiente parada (reglas en la funcion).
--
-- Compatibilidad con la base SIN esta migracion: el TypeScript atrapa 42883/42P01/42703 en SAVEPOINT; el boton dice «no disponible» y la pagina publica
-- responde 503. Orden de despliegue: cualquiera.
--
-- REVERSA (los enlaces repartidos dejan de abrir; ningun pedido cambia):
--     drop function if exists restaurantes.seguimiento_publico(text);
--     drop function if exists restaurantes.seguimiento_turno(restaurantes.orders);
--     drop function if exists restaurantes.seguimiento_metros(double precision, double precision, double precision, double precision);
--     drop function if exists restaurantes.seguimiento_revocar(uuid, uuid);
--     drop function if exists restaurantes.seguimiento_estado(uuid, uuid);
--     drop function if exists restaurantes.seguimiento_crear(uuid, uuid, text);
--     drop table if exists restaurantes.seguimiento_enlace;

create table if not exists restaurantes.seguimiento_enlace (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  order_id uuid not null references restaurantes.orders(id) on delete cascade,
  huella text not null unique check (huella ~ '^[0-9a-f]{64}$'),
  creado_por uuid references core.staff_user(id) on delete set null,
  created_at timestamptz not null default now(),
  vence_at timestamptz not null,
  revocado_at timestamptz,
  check (vence_at > created_at and vence_at <= created_at + interval '6 hours')
);
create index if not exists seguimiento_enlace_pedido_idx on restaurantes.seguimiento_enlace (order_id, vence_at desc);
comment on table restaurantes.seguimiento_enlace is
  'Enlaces de seguimiento para el cliente. Guarda solo la huella SHA-256 del codigo. Vence a las 6 h o al cerrarse el pedido.';

alter table restaurantes.seguimiento_enlace enable row level security;
revoke all on restaurantes.seguimiento_enlace from public, anon, authenticated;
grant select on restaurantes.seguimiento_enlace to service_role;

-- Sucursal del pedido si quien llama es del equipo con alcance a ella; si no, error. Interna: sin grant a nadie.
create or replace function restaurantes.seguimiento_pedido_del_equipo(p_organization_id uuid, p_order_id uuid)
returns restaurantes.orders
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders;
begin
  -- Primero la membresia: quien no es del equipo de esta organizacion no aprende si el pedido existe.
  if auth.uid() is null or not exists (
    select 1 from core.membership m
    where m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role in ('owner', 'admin', 'staff')
  ) then
    raise exception 'seguimiento: sin acceso a esta organizacion' using errcode = '42501';
  end if;
  select o.* into v_o from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id;
  if not found then
    raise exception 'seguimiento: pedido no encontrado' using errcode = 'P0002';
  end if;
  if not restaurantes.handoff_actor_en_sucursal(p_organization_id, v_o.property_id, false) then
    raise exception 'seguimiento: sin acceso a la sucursal del pedido' using errcode = '42501';
  end if;
  return v_o;
end;
$$;
revoke all on function restaurantes.seguimiento_pedido_del_equipo(uuid, uuid) from public, anon, authenticated;

create or replace function restaurantes.seguimiento_crear(p_organization_id uuid, p_order_id uuid, p_huella text)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders;
  v_vence timestamptz := now() + interval '6 hours';
  v_vigentes integer;
begin
  if p_huella is null or p_huella !~ '^[0-9a-f]{64}$' then
    raise exception 'seguimiento_crear: huella invalida' using errcode = '22023';
  end if;
  v_o := restaurantes.seguimiento_pedido_del_equipo(p_organization_id, p_order_id);
  if coalesce(v_o.canal, 'domicilio') <> 'domicilio'
     or v_o.status not in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema') then
    return jsonb_build_object('resultado', 'no_aplica');
  end if;
  -- Dos personas a la vez no pasan del tope.
  perform pg_advisory_xact_lock(hashtextextended('restaurantes.seguimiento:' || p_order_id::text, 0));
  select count(*) into v_vigentes from restaurantes.seguimiento_enlace e
  where e.order_id = p_order_id and e.revocado_at is null and e.vence_at > now();
  if v_vigentes >= 10 then
    return jsonb_build_object('resultado', 'tope');
  end if;
  insert into restaurantes.seguimiento_enlace (organization_id, order_id, huella, creado_por, vence_at)
  values (p_organization_id, p_order_id, p_huella, auth.uid(), v_vence);
  insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
  values (p_organization_id, auth.uid(), 'pedido.seguimiento_creado', 'pedido', p_order_id, 'seguimiento', null, 'enlace para el cliente, vence en 6 h');
  return jsonb_build_object('resultado', 'creado', 'vigentes', v_vigentes + 1, 'vence_at', v_vence);
end;
$$;
revoke all on function restaurantes.seguimiento_crear(uuid, uuid, text) from public, anon;
grant execute on function restaurantes.seguimiento_crear(uuid, uuid, text) to authenticated;

create or replace function restaurantes.seguimiento_estado(p_organization_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders := restaurantes.seguimiento_pedido_del_equipo(p_organization_id, p_order_id);
begin
  return (
    select jsonb_build_object('vigentes', count(*), 'vence_at', max(e.vence_at))
    from restaurantes.seguimiento_enlace e
    where e.order_id = v_o.id and e.revocado_at is null and e.vence_at > now()
      and v_o.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema')
  );
end;
$$;
revoke all on function restaurantes.seguimiento_estado(uuid, uuid) from public, anon;
grant execute on function restaurantes.seguimiento_estado(uuid, uuid) to authenticated;

create or replace function restaurantes.seguimiento_revocar(p_organization_id uuid, p_order_id uuid)
returns integer
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders := restaurantes.seguimiento_pedido_del_equipo(p_organization_id, p_order_id);
  v_n integer;
begin
  update restaurantes.seguimiento_enlace e set revocado_at = now()
  where e.order_id = v_o.id and e.revocado_at is null and e.vence_at > now();
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
    values (p_organization_id, auth.uid(), 'pedido.seguimiento_revocado', 'pedido', p_order_id, 'seguimiento', v_n || ' vigentes', '0 vigentes');
  end if;
  return v_n;
end;
$$;
revoke all on function restaurantes.seguimiento_revocar(uuid, uuid) from public, anon;
grant execute on function restaurantes.seguimiento_revocar(uuid, uuid) to authenticated;

-- Metros en linea recta (haversine), la misma cuenta con la que el telefono del repartidor ordena sus paradas. Interna.
create or replace function restaurantes.seguimiento_metros(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select 12742000 * asin(sqrt(least(1, power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2))));
$$;
revoke all on function restaurantes.seguimiento_metros(double precision, double precision, double precision, double precision) from public, anon, authenticated;

-- ¿Es ESTE pedido la siguiente parada de su repartidor? `desde` = a partir de que aviso del GPS se puede mostrar (null = no se muestra);
-- `otra_entrega` = la posicion se calla porque el repartidor atiende otra entrega, o porque no se sabe con certeza que venga para aca.
--
-- Orden: el del telefono del repartidor (ordenarPorCercania): la parada mas cercana al punto donde estaba al cambiar su lista. Se decide con ese punto y
-- no con el de ahora, asi que un temblor del GPS no cambia la respuesta: solo la cambia que entre o salga un pedido del viaje.
-- Ante la duda se calla: otra parada sin punto exacto, de otra organizacion o sucursal o que no es a domicilio, dos paradas casi a la misma distancia, o una parada junto a la otra.
-- Cambio de estado: terminar una entrega no enciende el mapa ahi mismo (se veria el domicilio anterior), sino con el primer aviso a mas de 400 m de ella.
-- Si despues pasa a menos de 300 m de otra parada del viaje se vuelve a callar y asi se queda hasta que cambie la lista: cada cambio ocurre una sola vez.
create or replace function restaurantes.seguimiento_turno(p_o restaurantes.orders, out desde timestamptz, out otra_entrega boolean)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  c_salida constant double precision := 400;
  c_cerca constant double precision := 300;
  c_empate constant double precision := 150;
  v_corte timestamptz;
  v_varias boolean;
  v_dudosa boolean;
  v_hubo_cierres boolean;
  v_cierre_sin_punto boolean;
  v_lat double precision;
  v_lng double precision;
  v_mia double precision;
begin
  desde := null;
  otra_entrega := false;
  if p_o.status is distinct from 'en_camino' or p_o.assigned_repartidor_id is null then
    return;
  end if;

  -- Las demas paradas en camino, de cualquier organizacion: tambien esas son domicilios ajenos.
  select count(*) > 0,
         coalesce(bool_or(x.organization_id <> p_o.organization_id or x.property_id <> p_o.property_id or coalesce(x.canal, 'domicilio') <> 'domicilio'
                          or x.destino_fuente is null or x.destino_fuente = 'zona_centroide'
                          or restaurantes.seguimiento_metros(x.destino_lat, x.destino_lng, p_o.destino_lat, p_o.destino_lng) < c_salida), false)
    into v_varias, v_dudosa
  from restaurantes.orders x
  where x.assigned_repartidor_id = p_o.assigned_repartidor_id and x.status = 'en_camino' and x.id <> p_o.id;

  -- Lo que ya cerro en este viaje (desde poco antes de que saliera este pedido).
  select count(*) > 0, coalesce(bool_or(x.destino_fuente is null or x.destino_fuente = 'zona_centroide'), false)
    into v_hubo_cierres, v_cierre_sin_punto
  from restaurantes.orders x
  where x.assigned_repartidor_id = p_o.assigned_repartidor_id and x.status <> 'en_camino' and x.id <> p_o.id
    and coalesce(x.salio_at, x.created_at) > now() - interval '1 day'
    and exists (select 1 from restaurantes.order_status_events e where e.order_id = x.id and e.from_status = 'en_camino' and e.to_status <> 'en_camino'
                  and e.at > coalesce(p_o.salio_at, p_o.created_at) - interval '10 minutes');

  if not v_varias and not v_hubo_cierres then
    desde := coalesce(p_o.salio_at, '-infinity'::timestamptz);
    return;
  end if;

  otra_entrega := true;
  if v_varias and (v_dudosa or p_o.destino_fuente is null or p_o.destino_fuente = 'zona_centroide') then
    return;
  end if;

  -- Ultima vez que cambio su lista de paradas en camino (salida, entrega, contratiempo, entrega deshecha o cambio de repartidor).
  select greatest(p_o.salio_at, max(x.salio_at) filter (where x.status = 'en_camino'), max(e.at)) into v_corte
  from restaurantes.orders x
  left join restaurantes.order_status_events e on e.order_id = x.id and 'en_camino' in (e.from_status, e.to_status)
  where x.assigned_repartidor_id = p_o.assigned_repartidor_id and coalesce(x.salio_at, x.created_at) > now() - interval '1 day';
  if v_corte is null then
    return;
  end if;

  -- Donde estaba en ese momento: su ultimo aviso, o el primero despues. Recien salido y sin aviso, la sucursal (igual que su telefono).
  select u.lat, u.lng into v_lat, v_lng
  from restaurantes.repartidor_ubicacion u
  where u.organization_id = p_o.organization_id and u.property_id = p_o.property_id and u.user_id = p_o.assigned_repartidor_id
    and u.recorded_at between v_corte - interval '2 minutes' and v_corte + interval '2 minutes'
  order by u.recorded_at > v_corte, abs(extract(epoch from u.recorded_at - v_corte))
  limit 1;
  if v_lat is null and not v_hubo_cierres then
    select bd.lat, bd.lng into v_lat, v_lng from restaurantes.branch_detail bd where bd.property_id = p_o.property_id;
  end if;

  if v_varias then
    if v_lat is null or v_lng is null then
      return;
    end if;
    v_mia := restaurantes.seguimiento_metros(v_lat, v_lng, p_o.destino_lat, p_o.destino_lng);
    if exists (
      select 1 from restaurantes.orders x
      where x.assigned_repartidor_id = p_o.assigned_repartidor_id and x.status = 'en_camino' and x.id <> p_o.id
        and restaurantes.seguimiento_metros(v_lat, v_lng, x.destino_lat, x.destino_lng) < v_mia + c_empate
    ) then
      return;
    end if;
  end if;

  if not v_hubo_cierres then
    desde := v_corte;
  elsif v_lat is not null or not v_cierre_sin_punto then
    -- El primer aviso ya lejos de donde cerro la entrega anterior y de los domicilios que ya atendio.
    select min(u.recorded_at) into desde
    from restaurantes.repartidor_ubicacion u
    where u.organization_id = p_o.organization_id and u.property_id = p_o.property_id and u.user_id = p_o.assigned_repartidor_id
      and u.recorded_at > v_corte and coalesce(u.precision_m, 0) <= 100
      and (v_lat is null or restaurantes.seguimiento_metros(v_lat, v_lng, u.lat, u.lng) > c_salida)
      and not exists (
        select 1 from restaurantes.orders x
        where x.assigned_repartidor_id = p_o.assigned_repartidor_id and x.status <> 'en_camino' and x.id <> p_o.id
          and coalesce(x.salio_at, x.created_at) > now() - interval '1 day' and x.destino_fuente is not null and x.destino_fuente <> 'zona_centroide'
          and exists (select 1 from restaurantes.order_status_events e where e.order_id = x.id and e.from_status = 'en_camino' and e.to_status <> 'en_camino'
                        and e.at > coalesce(p_o.salio_at, p_o.created_at) - interval '10 minutes')
          and restaurantes.seguimiento_metros(x.destino_lat, x.destino_lng, u.lat, u.lng) <= c_salida
      );
  end if;

  -- Paso cerca de otra parada del viaje: pudo cambiar el orden (el telefono solo sugiere) o haber cerrado la entrega antes de llegar.
  if desde is not null and exists (
    select 1
    from restaurantes.repartidor_ubicacion u
    join restaurantes.orders x on x.assigned_repartidor_id = p_o.assigned_repartidor_id and x.id <> p_o.id
      and x.destino_fuente is not null and x.destino_fuente <> 'zona_centroide' and coalesce(x.salio_at, x.created_at) > now() - interval '1 day'
      and restaurantes.seguimiento_metros(x.destino_lat, x.destino_lng, u.lat, u.lng) < c_cerca
    where u.organization_id = p_o.organization_id and u.property_id = p_o.property_id and u.user_id = p_o.assigned_repartidor_id and u.recorded_at >= desde
      and (x.status = 'en_camino'
           or exists (select 1 from restaurantes.order_status_events e where e.order_id = x.id and e.from_status = 'en_camino' and e.to_status <> 'en_camino'
                        and e.at > coalesce(p_o.salio_at, p_o.created_at) - interval '10 minutes'))
  ) then
    desde := null;
  end if;

  -- Ya es su unica parada y no comparte ubicacion: no hay nada que callar ni otra entrega que anunciar.
  otra_entrega := desde is null and (v_varias or exists (
    select 1 from restaurantes.repartidor_ubicacion u
    where u.organization_id = p_o.organization_id and u.property_id = p_o.property_id and u.user_id = p_o.assigned_repartidor_id
      and u.recorded_at > greatest(v_corte, now() - interval '10 minutes')));
end;
$$;
revoke all on function restaurantes.seguimiento_turno(restaurantes.orders) from public, anon, authenticated;

create or replace function restaurantes.seguimiento_publico(p_huella text)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_resultado jsonb;
begin
  if auth.uid() is not null then
    raise exception 'seguimiento_publico: solo el sistema' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'interno', jsonb_build_object(
      'order_id', o.id,
      'es_demo', exists (select 1 from restaurantes.demo_organization d where d.organization_id = o.organization_id)
    ),
    'restaurante', org.name,
    -- Una cuenta puede tener varios negocios: la sucursal dice de cual es el pedido.
    'sucursal_nombre', (select p.name from core.property p where p.id = o.property_id),
    'paso', case when o.status in ('pending', 'por_aprobar') then 'recibido'
                 when o.status in ('preparando', 'listo_para_recoger') then 'preparando'
                 else 'en_camino' end,
    'con_problema', o.status = 'problema',
    'recibido_at', o.created_at,
    'salio_at', o.salio_at,
    'llegada_estimada_at', o.estimated_delivery_at,
    'vence_at', e.vence_at,
    'sucursal', case when bd.lat is null or bd.lng is null then null else jsonb_build_object('lat', bd.lat, 'lng', bd.lng) end,
    'destino', case when o.destino_fuente is null then null else jsonb_build_object(
      'lat', round(o.destino_lat::numeric, 4), 'lng', round(o.destino_lng::numeric, 4), 'aproximado', o.destino_fuente = 'zona_centroide') end,
    -- Solo un si o no: ni cuantas entregas lleva, ni cuales, ni en que lugar va este pedido.
    'otra_entrega', turno.otra_entrega,
    'repartidor', case when o.status <> 'en_camino' or o.assigned_repartidor_id is null then null else jsonb_build_object(
      -- Solo el nombre de pila: ni apellidos, ni id, ni telefono.
      'nombre', (select nullif(left(split_part(btrim(s.full_name), ' ', 1), 40), '') from core.staff_user s where s.id = o.assigned_repartidor_id),
      'ubicacion', (
        select jsonb_build_object('lat', u.lat, 'lng', u.lng, 'rumbo', u.rumbo, 'recorded_at', u.recorded_at,
                                  'antiguedad_s', greatest(0, floor(extract(epoch from now() - u.recorded_at)))::bigint)
        from restaurantes.repartidor_ubicacion u
        where u.organization_id = o.organization_id and u.property_id = o.property_id and u.user_id = o.assigned_repartidor_id
          and u.recorded_at > now() - interval '10 minutes'
          and (o.salio_at is null or u.recorded_at >= o.salio_at)
          and u.recorded_at >= turno.desde
        order by u.recorded_at desc
        limit 1
      )) end
  ) into v_resultado
  from restaurantes.seguimiento_enlace e
  join restaurantes.orders o on o.id = e.order_id and o.organization_id = e.organization_id
  join core.organization org on org.id = o.organization_id
  left join restaurantes.branch_detail bd on bd.property_id = o.property_id
  cross join lateral restaurantes.seguimiento_turno(o) turno
  where e.huella = p_huella
    and e.revocado_at is null
    and e.vence_at > now()
    and o.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema')
    and org.status <> 'suspended';
  return v_resultado;
end;
$$;
revoke all on function restaurantes.seguimiento_publico(text) from public, anon;
grant execute on function restaurantes.seguimiento_publico(text) to authenticated;
