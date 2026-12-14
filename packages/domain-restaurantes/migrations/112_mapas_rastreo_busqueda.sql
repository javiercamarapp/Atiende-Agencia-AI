-- 112 -- Mapas, rastreo de repartidores y buscador global (rediseño de restaurantes, 14-dic-2026). Solo AGREGA: ninguna tabla, columna,
-- policy ni funcion existente se borra ni se redefine. Contratos HTTP y orden de despliegue: docs/MAPAS-Y-RASTREO.md.
--
-- QUE AGREGA (idempotente):
--   1. restaurantes.orders.destino_lat / destino_lng / destino_fuente / destino_at: punto de entrega del pedido y de donde salio
--      (`cliente_ubicacion` = pin que mando el cliente; `direccion_geocodificada` = coordenadas de un link de Maps, del pedido o del domicilio
--      guardado en customer_addresses.maps_url; `zona_centroide` = centro de la colonia en known_zone, APROXIMADO). Sin dato: null (nunca un
--      punto inventado). Lo escribe restaurantes.pedido_destino_fijar.
--   2. restaurantes.repartidor_ubicacion: pings del GPS del repartidor (append-only, retencion de 7 dias por restaurantes.repartidor_ubicacion_purgar,
--      que corre dentro del cron diario EXISTENTE /internal/restaurantes/privacidad-retencion: no hay cron nuevo).
--   3. restaurantes.repartidor_ubicacion_registrar: alta de un ping con tope de frecuencia (uno cada 10 s por repartidor).
--   4. Lecturas para el panel (owner/admin/staff con alcance por sucursal):
--        mapas_operacion_en_vivo (pedidos abiertos + repartidores con su ultima ubicacion),
--        mapas_resumen_en_vivo (contadores, venta y tiempos del dia de negocio, por sucursal o de las sucursales visibles),
--        mapas_linea_tiempo_pedido (creado, listo, salio, entregado + order_status_events),
--        mapas_calor_entregas (entregas por celda redondeada, sin datos personales),
--        mapas_buscar (Ctrl K: clientes con telefono enmascarado, pedidos y productos; 8 por tipo).
--   5. Indices para esas lecturas (con gemelo concurrente en scripts/indices-concurrentes/112_mapas_rastreo_busqueda.sql para produccion).
--
-- No existe pg_trgm en este repo (verificado en todas las migraciones previas): la busqueda por nombre es un ILIKE acotado por organizacion
-- (indice por organizacion), el numero de pedido y los ultimos 4 del telefono van por indice btree exacto.
--
-- Justificacion de seguridad (una por una):
--  * Columnas nuevas de orders: no se concede nada nuevo (authenticated ya tiene UPDATE de la tabla bajo su RLS desde 007). Solo coordenadas,
--    un codigo cerrado (CHECK) y una marca de tiempo. La escritura normal es pedido_destino_fijar (definer).
--  * restaurantes.repartidor_ubicacion: RLS activa; `revoke all` de public/anon/authenticated; a authenticated solo SELECT (bajo policy) e INSERT
--    por COLUMNA (sin id ni received_at, que pone la base); sin UPDATE ni DELETE (append-only); service_role select/insert/delete (purga).
--      - policy de lectura del staff: owner/admin/staff de ESA organizacion con alcance a ESA sucursal (handoff_actor_en_sucursal, 028).
--      - policy de lectura propia: el repartidor ve solo sus filas (la usa el tope de frecuencia).
--      - policy de alta: user_id = auth.uid() Y repartidor_puede_ubicar (membresia de repartidor en esa organizacion con alcance a la sucursal,
--        sucursal de esa organizacion, y un pedido ASIGNADO abierto en esa sucursal o su perfil en `disponible` = en turno). Si manda order_id,
--        ese pedido debe ser suyo, de esa sucursal y estar abierto. Cross-tenant imposible: todo se compara contra core.membership de la fila.
--  * restaurantes.repartidor_puede_ubicar: SECURITY DEFINER (lee core.membership, orders y repartidor_perfil, que el repartidor no puede leer
--    completas), search_path fijo, revoke de public/anon; grant a authenticated porque la policy de alta lo evalua con ese rol. Solo responde
--    un booleano sobre el propio auth.uid(); no filtra datos de terceros.
--  * restaurantes.repartidor_ubicacion_registrar: SECURITY INVOKER (la policy de alta es la autoridad real), search_path fijo, revoke de
--    public/anon, grant a authenticated. El user_id sale de auth.uid(), nunca del llamador.
--  * restaurantes.pedido_destino_fijar: SECURITY DEFINER, search_path fijo, revoke de public/anon, grant a authenticated (la sesion de sistema
--    del agente de WhatsApp/voz es authenticated con auth.uid() nulo). Autorizacion: sistema, u owner/admin/staff con alcance a la sucursal del
--    pedido; cualquier otro 42501. El pedido se busca por (organizacion, id): uno de otra organizacion es `false`, nunca se filtra.
--  * restaurantes.pedido_destino_maps_url_guardado: SECURITY DEFINER (la sesion de sistema no ve customer_addresses por RLS, 071), search_path fijo,
--    revoke de public/anon, grant a authenticated. Devuelve solo el link de Maps del domicilio de un cliente de ESA organizacion, y solo al sistema
--    o a owner/admin/staff de la organizacion; a cualquier otro, null.
--  * mapas_* de lectura: SECURITY DEFINER (devuelven una forma cerrada: telefono enmascarado, sin direccion en el mapa de calor), search_path
--    fijo, revoke de public/anon, grant a authenticated. Exigen auth.uid() no nulo y membresia owner/admin/staff en la organizacion; el
--    alcance de sucursales sale de core.membership.property_ids (nunca se ensancha). Pedir una sucursal fuera del alcance es 42501.
--  * mapas_sucursales_visibles: helper interno SECURITY DEFINER, sin grant a nadie (lo llaman las funciones definer).
--  * repartidor_ubicacion_purgar: SECURITY DEFINER, search_path fijo, solo sistema (auth.uid() nulo; un usuario recibe 42501), revoke de
--    public/anon, grant a authenticated (la sesion de sistema corre con ese rol). Borra por lotes acotados.
--
-- Compatibilidad con la base SIN migrar: el TypeScript captura 42883/42P01/42703 en SAVEPOINT; las lecturas responden `disponible: false`,
-- el ping del repartidor 503 honesto y el destino del pedido simplemente no se guarda (el pedido se crea igual). Orden de despliegue: cualquiera
-- (en produccion: primero el gemelo concurrente de indices, luego esta migracion).
--
-- REVERSA (solo se pierden los destinos y los pings, nada historico de pedidos):
--     drop function if exists restaurantes.mapas_buscar(uuid, text, integer);
--     drop function if exists restaurantes.mapas_calor_entregas(uuid, timestamptz, timestamptz, integer, uuid[]);
--     drop function if exists restaurantes.mapas_linea_tiempo_pedido(uuid, uuid);
--     drop function if exists restaurantes.mapas_resumen_en_vivo(uuid, uuid[]);
--     drop function if exists restaurantes.mapas_operacion_en_vivo(uuid, uuid);
--     drop function if exists restaurantes.mapas_sucursales_visibles(uuid);
--     drop function if exists restaurantes.repartidor_ubicacion_purgar(integer);
--     drop function if exists restaurantes.repartidor_ubicacion_registrar(uuid, uuid, uuid, double precision, double precision, real, real, real, timestamptz);
--     drop table if exists restaurantes.repartidor_ubicacion;
--     drop function if exists restaurantes.repartidor_puede_ubicar(uuid, uuid, uuid);
--     drop function if exists restaurantes.pedido_destino_maps_url_guardado(uuid, uuid, text);
--     drop function if exists restaurantes.pedido_destino_fijar(uuid, uuid, double precision, double precision, text);
--     drop index concurrently if exists restaurantes.orders_org_entregado_idx;  (y los demas indices de la seccion 5)
--     alter table restaurantes.orders drop constraint if exists orders_destino_check,
--       drop column if exists destino_lat, drop column if exists destino_lng, drop column if exists destino_fuente, drop column if exists destino_at;

-- ---------------------------------------------------------------------------
-- 1) Destino del pedido
-- ---------------------------------------------------------------------------
-- Columnas nulas sin default: solo catalogo, no reescribe la tabla.
alter table restaurantes.orders
  add column if not exists destino_lat double precision,
  add column if not exists destino_lng double precision,
  add column if not exists destino_fuente text,
  add column if not exists destino_at timestamptz;

-- CHECK con NOT VALID + VALIDATE: la validacion toma SHARE UPDATE EXCLUSIVE (no bloquea escrituras) y todas las filas viejas son nulas.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_destino_check' and conrelid = 'restaurantes.orders'::regclass) then
    alter table restaurantes.orders add constraint orders_destino_check check (
      (destino_lat is null and destino_lng is null and destino_fuente is null)
      or (
        destino_lat is not null and destino_lng is not null and destino_fuente is not null
        and destino_lat between -90 and 90
        and destino_lng between -180 and 180
        and not (destino_lat = 0 and destino_lng = 0)
        and destino_fuente in ('cliente_ubicacion', 'direccion_geocodificada', 'zona_centroide')
      )
    ) not valid;
  end if;
end $$;
alter table restaurantes.orders validate constraint orders_destino_check;

create or replace function restaurantes.pedido_destino_fijar(
  p_organization_id uuid,
  p_order_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_fuente text
) returns boolean
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o record;
  v_rango_nuevo integer;
  v_rango_actual integer;
begin
  if p_fuente is null or p_fuente not in ('cliente_ubicacion', 'direccion_geocodificada', 'zona_centroide') then
    raise exception 'pedido_destino_fijar: fuente invalida' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 or (p_lat = 0 and p_lng = 0)
     or p_lat <> p_lat or p_lng <> p_lng then
    raise exception 'pedido_destino_fijar: coordenadas invalidas' using errcode = '22023';
  end if;
  select o.id, o.property_id, o.destino_fuente into v_o
  from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id
  for update;
  if not found then
    return false;
  end if;
  if auth.uid() is not null and not restaurantes.handoff_actor_en_sucursal(p_organization_id, v_o.property_id, false) then
    raise exception 'pedido_destino_fijar: sin acceso a este pedido' using errcode = '42501';
  end if;
  -- Una fuente mas precisa nunca se pisa con una menos precisa (pin > link de Maps > centro de la colonia).
  v_rango_nuevo := case p_fuente when 'cliente_ubicacion' then 3 when 'direccion_geocodificada' then 2 else 1 end;
  v_rango_actual := case v_o.destino_fuente when 'cliente_ubicacion' then 3 when 'direccion_geocodificada' then 2 when 'zona_centroide' then 1 else 0 end;
  if v_rango_nuevo < v_rango_actual then
    return false;
  end if;
  update restaurantes.orders
     set destino_lat = p_lat, destino_lng = p_lng, destino_fuente = p_fuente, destino_at = now()
   where id = p_order_id and organization_id = p_organization_id;
  return true;
end;
$$;
revoke all on function restaurantes.pedido_destino_fijar(uuid, uuid, double precision, double precision, text) from public, anon;
grant execute on function restaurantes.pedido_destino_fijar(uuid, uuid, double precision, double precision, text) to authenticated, service_role;

-- Link de Maps guardado en el domicilio del cliente (customer_addresses.maps_url, 049). La sesion de sistema del agente no ve customer_addresses por RLS
-- (071), por eso es definer: devuelve SOLO ese link del domicilio que coincide exacto (o el predeterminado si no se da domicilio) del cliente de ESA
-- organizacion. Sistema o owner/admin/staff de la organizacion (los clientes son de toda la organizacion); cualquier otro recibe null.
create or replace function restaurantes.pedido_destino_maps_url_guardado(p_organization_id uuid, p_customer_id uuid, p_address text)
returns text
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select ca.maps_url
  from restaurantes.customer_addresses ca
  join restaurantes.customers c on c.id = ca.customer_id
  where c.id = p_customer_id
    and c.organization_id = p_organization_id
    and ca.maps_url is not null
    and (case when p_address is null then ca.is_default else ca.address = p_address end)
    and (auth.uid() is null or exists (
      select 1 from core.membership m
      where m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role in ('owner', 'admin', 'staff')))
  order by ca.is_default desc, ca.created_at desc
  limit 1;
$$;
revoke all on function restaurantes.pedido_destino_maps_url_guardado(uuid, uuid, text) from public, anon;
grant execute on function restaurantes.pedido_destino_maps_url_guardado(uuid, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) Ubicacion del repartidor
-- ---------------------------------------------------------------------------
create table if not exists restaurantes.repartidor_ubicacion (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  user_id uuid not null references core.staff_user(id) on delete cascade,
  order_id uuid references restaurantes.orders(id) on delete set null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  precision_m real check (precision_m is null or (precision_m >= 0 and precision_m <= 100000)),
  rumbo real check (rumbo is null or (rumbo >= 0 and rumbo < 360)),
  velocidad_mps real check (velocidad_mps is null or (velocidad_mps >= 0 and velocidad_mps <= 100)),
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  check (not (lat = 0 and lng = 0)),
  -- El navegador puede mandar un ping guardado sin red hasta 10 min tarde; del futuro solo 1 min de desfase de reloj.
  check (recorded_at <= received_at + interval '1 minute' and recorded_at >= received_at - interval '10 minutes')
);
-- Ultima ubicacion por repartidor y sucursal (panel en vivo) y tope de frecuencia por repartidor.
create index if not exists repartidor_ubicacion_org_prop_user_idx on restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, recorded_at desc);
create index if not exists repartidor_ubicacion_user_recibido_idx on restaurantes.repartidor_ubicacion (user_id, received_at desc);
-- Purga por antiguedad.
create index if not exists repartidor_ubicacion_recorded_idx on restaurantes.repartidor_ubicacion (recorded_at);
create index if not exists repartidor_ubicacion_order_idx on restaurantes.repartidor_ubicacion (order_id) where order_id is not null;

create or replace function restaurantes.repartidor_puede_ubicar(p_organization_id uuid, p_property_id uuid, p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select auth.uid() is not null
    and exists (select 1 from core.property p where p.id = p_property_id and p.organization_id = p_organization_id)
    and exists (
      select 1 from core.membership m
      where m.user_id = auth.uid()
        and m.organization_id = p_organization_id
        and m.vertical_role = 'repartidor'
        and (m.property_ids is null or p_property_id = any (m.property_ids))
    )
    and case
      when p_order_id is not null then exists (
        select 1 from restaurantes.orders o
        where o.id = p_order_id and o.organization_id = p_organization_id and o.property_id = p_property_id
          and o.assigned_repartidor_id = auth.uid()
          and o.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema')
      )
      else exists (
        select 1 from restaurantes.orders o
        where o.organization_id = p_organization_id and o.property_id = p_property_id
          and o.assigned_repartidor_id = auth.uid()
          and o.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema')
      ) or exists (
        select 1 from restaurantes.repartidor_perfil rp
        where rp.organization_id = p_organization_id and rp.user_id = auth.uid() and rp.disponibilidad = 'disponible'
      )
    end;
$$;
revoke all on function restaurantes.repartidor_puede_ubicar(uuid, uuid, uuid) from public, anon;
grant execute on function restaurantes.repartidor_puede_ubicar(uuid, uuid, uuid) to authenticated;

alter table restaurantes.repartidor_ubicacion enable row level security;

drop policy if exists "staff de la sucursal lee la ubicacion de sus repartidores" on restaurantes.repartidor_ubicacion;
create policy "staff de la sucursal lee la ubicacion de sus repartidores" on restaurantes.repartidor_ubicacion for select
  using (restaurantes.handoff_actor_en_sucursal(organization_id, property_id, false));
drop policy if exists "el repartidor lee su propia ubicacion" on restaurantes.repartidor_ubicacion;
create policy "el repartidor lee su propia ubicacion" on restaurantes.repartidor_ubicacion for select
  using (user_id = auth.uid());
drop policy if exists "el repartidor registra solo la suya en turno o con pedido asignado" on restaurantes.repartidor_ubicacion;
create policy "el repartidor registra solo la suya en turno o con pedido asignado" on restaurantes.repartidor_ubicacion for insert
  with check (user_id = auth.uid() and restaurantes.repartidor_puede_ubicar(organization_id, property_id, order_id));

revoke all on restaurantes.repartidor_ubicacion from public, anon, authenticated;
grant select on restaurantes.repartidor_ubicacion to authenticated;
grant insert (organization_id, property_id, user_id, order_id, lat, lng, precision_m, rumbo, velocidad_mps, recorded_at) on restaurantes.repartidor_ubicacion to authenticated;
grant select, insert, delete on restaurantes.repartidor_ubicacion to service_role;

-- Alta de un ping. Devuelve 'registrada' o 'muy_frecuente' (otro ping del mismo repartidor hace menos de 10 s: no se guarda). Sin permiso la
-- policy de alta rechaza con 42501. El candado consultivo por repartidor serializa dos pings simultaneos del mismo telefono.
create or replace function restaurantes.repartidor_ubicacion_registrar(
  p_organization_id uuid,
  p_property_id uuid,
  p_order_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_precision_m real,
  p_rumbo real,
  p_velocidad_mps real,
  p_recorded_at timestamptz
) returns text
language plpgsql
security invoker
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'repartidor_ubicacion_registrar: requiere un repartidor autenticado' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurantes.repartidor_ubicacion:' || v_uid::text, 0));
  if exists (
    select 1 from restaurantes.repartidor_ubicacion u
    where u.user_id = v_uid and u.received_at > now() - interval '10 seconds'
  ) then
    return 'muy_frecuente';
  end if;
  insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, order_id, lat, lng, precision_m, rumbo, velocidad_mps, recorded_at)
  values (p_organization_id, p_property_id, v_uid, p_order_id, p_lat, p_lng, p_precision_m, p_rumbo, p_velocidad_mps, coalesce(p_recorded_at, now()));
  return 'registrada';
end;
$$;
revoke all on function restaurantes.repartidor_ubicacion_registrar(uuid, uuid, uuid, double precision, double precision, real, real, real, timestamptz) from public, anon;
grant execute on function restaurantes.repartidor_ubicacion_registrar(uuid, uuid, uuid, double precision, double precision, real, real, real, timestamptz) to authenticated;

-- Retencion corta: borra pings de mas de 7 dias, en lotes. Solo sistema.
create or replace function restaurantes.repartidor_ubicacion_purgar(p_limite integer)
returns integer
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_n integer;
begin
  if auth.uid() is not null then
    raise exception 'repartidor_ubicacion_purgar: solo el sistema' using errcode = '42501';
  end if;
  if p_limite is null or p_limite < 1 or p_limite > 5000 then
    raise exception 'repartidor_ubicacion_purgar: limite fuera de rango (1 a 5000)' using errcode = '22023';
  end if;
  with vencidas as (
    select u.id from restaurantes.repartidor_ubicacion u
    where u.recorded_at < now() - interval '7 days'
    order by u.recorded_at
    limit p_limite
    for update skip locked
  )
  delete from restaurantes.repartidor_ubicacion u using vencidas v where u.id = v.id;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function restaurantes.repartidor_ubicacion_purgar(integer) from public, anon;
grant execute on function restaurantes.repartidor_ubicacion_purgar(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) Lecturas del panel
-- ---------------------------------------------------------------------------
-- Sucursales de la organizacion que el gestor actual puede ver (owner/admin/staff). null = no es gestor de esa organizacion.
create or replace function restaurantes.mapas_sucursales_visibles(p_organization_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select case when m.user_id is null then null else coalesce((
    select array_agg(p.id order by p.id) from core.property p
    where p.organization_id = p_organization_id and (m.property_ids is null or p.id = any (m.property_ids))
  ), '{}'::uuid[]) end
  from (select 1) uno
  left join core.membership m
    on auth.uid() is not null and m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role in ('owner', 'admin', 'staff');
$$;
revoke all on function restaurantes.mapas_sucursales_visibles(uuid) from public, anon, authenticated;

-- Operacion en vivo de UNA sucursal: pedidos abiertos (estado, destino, repartidor asignado) y repartidores con su ultima ubicacion de las
-- ultimas 12 h (mas vieja = sin ubicacion). `estado_ubicacion`: reciente (<= 5 min), desactualizada, sin_ubicacion.
create or replace function restaurantes.mapas_operacion_en_vivo(p_organization_id uuid, p_property_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[] := restaurantes.mapas_sucursales_visibles(p_organization_id);
  v_resultado jsonb;
begin
  if v_visibles is null or not (p_property_id = any (v_visibles)) then
    raise exception 'mapas_operacion_en_vivo: sin acceso a la sucursal' using errcode = '42501';
  end if;

  with abiertos as (
    select o.* from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = p_property_id
      and o.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema')
  ),
  repartidores as (
    select distinct x.user_id from (
      select a.assigned_repartidor_id as user_id from abiertos a where a.assigned_repartidor_id is not null
      union
      select u.user_id from restaurantes.repartidor_ubicacion u
      where u.organization_id = p_organization_id and u.property_id = p_property_id and u.recorded_at > now() - interval '12 hours'
    ) x
  ),
  ultima as (
    select r.user_id, s.full_name, l.lat, l.lng, l.precision_m, l.rumbo, l.velocidad_mps, l.recorded_at, l.order_id
    from repartidores r
    left join core.staff_user s on s.id = r.user_id
    left join lateral (
      select u.lat, u.lng, u.precision_m, u.rumbo, u.velocidad_mps, u.recorded_at, u.order_id
      from restaurantes.repartidor_ubicacion u
      where u.organization_id = p_organization_id and u.property_id = p_property_id and u.user_id = r.user_id
        and u.recorded_at > now() - interval '12 hours'
      order by u.recorded_at desc
      limit 1
    ) l on true
  ),
  ultima_json as (
    select ul.user_id, jsonb_build_object(
      'user_id', ul.user_id,
      'nombre', ul.full_name,
      'pedidos_abiertos', (select count(*) from abiertos a where a.assigned_repartidor_id = ul.user_id),
      'estado_ubicacion', case when ul.recorded_at is null then 'sin_ubicacion'
                               when ul.recorded_at >= now() - interval '5 minutes' then 'reciente'
                               else 'desactualizada' end,
      'ubicacion', case when ul.recorded_at is null then null else jsonb_build_object(
        'lat', ul.lat, 'lng', ul.lng, 'precision_m', ul.precision_m, 'rumbo', ul.rumbo, 'velocidad_mps', ul.velocidad_mps,
        'order_id', ul.order_id, 'recorded_at', ul.recorded_at,
        'antiguedad_s', greatest(0, floor(extract(epoch from now() - ul.recorded_at)))::bigint) end
    ) as j
    from ultima ul
  )
  select jsonb_build_object(
    'property_id', p_property_id,
    'generado_at', now(),
    'sucursal', (select jsonb_build_object('lat', bd.lat, 'lng', bd.lng) from restaurantes.branch_detail bd where bd.property_id = p_property_id),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'numero', a.order_number,
        'estado', a.status,
        'canal', a.canal,
        'cliente', a.customer_name,
        'created_at', a.created_at,
        'listo_at', a.listo_at,
        'salio_at', a.salio_at,
        'estimated_delivery_at', a.estimated_delivery_at,
        'destino', case when a.destino_fuente is null then null
                        else jsonb_build_object('lat', a.destino_lat, 'lng', a.destino_lng, 'fuente', a.destino_fuente) end,
        'repartidor', case when a.assigned_repartidor_id is null then null
                           else (select uj.j from ultima_json uj where uj.user_id = a.assigned_repartidor_id) end
      ) order by a.created_at)
      from abiertos a
    ), '[]'::jsonb),
    'repartidores', coalesce((select jsonb_agg(uj.j order by uj.j->>'nombre', uj.user_id) from ultima_json uj), '[]'::jsonb)
  ) into v_resultado;
  return v_resultado;
end;
$$;
revoke all on function restaurantes.mapas_operacion_en_vivo(uuid, uuid) from public, anon;
grant execute on function restaurantes.mapas_operacion_en_vivo(uuid, uuid) to authenticated;

-- Resumen en vivo por sucursal (p_property_ids con una) o de todas las sucursales visibles (p_property_ids nulo). «Hoy» es el dia de negocio
-- de CADA sucursal (restaurantes.dia_negocio, 076/077). Conteos reales (0 es 0); promedios sin muestra = null; venta en centavos.
create or replace function restaurantes.mapas_resumen_en_vivo(p_organization_id uuid, p_property_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[] := restaurantes.mapas_sucursales_visibles(p_organization_id);
  v_sucursales uuid[];
  v_resultado jsonb;
begin
  if v_visibles is null then
    raise exception 'mapas_resumen_en_vivo: sin acceso a la organizacion' using errcode = '42501';
  end if;
  if p_property_ids is null then
    v_sucursales := v_visibles;
  else
    if cardinality(p_property_ids) = 0 or not (p_property_ids <@ v_visibles) then
      raise exception 'mapas_resumen_en_vivo: sin acceso a alguna sucursal' using errcode = '42501';
    end if;
    v_sucursales := p_property_ids;
  end if;

  with abiertos as (
    select o.property_id, o.status, o.total, o.assigned_repartidor_id
    from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = any (v_sucursales)
      and o.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger', 'en_camino', 'problema')
  ),
  entregados_hoy as (
    select o.total, o.created_at, o.salio_at, o.delivered_at
    from restaurantes.orders o
    where o.organization_id = p_organization_id and o.property_id = any (v_sucursales)
      and o.delivered_at is not null and o.delivered_at > now() - interval '36 hours'
      and o.status in ('entregado', 'completado')
      and restaurantes.dia_negocio(o.property_id, o.delivered_at) = restaurantes.dia_negocio(o.property_id, now())
  ),
  en_ruta as (
    select a.assigned_repartidor_id as user_id, count(*) as pedidos
    from abiertos a where a.status = 'en_camino' and a.assigned_repartidor_id is not null
    group by a.assigned_repartidor_id
  ),
  en_ruta_json as (
    select jsonb_build_object(
      'user_id', r.user_id,
      'nombre', s.full_name,
      'pedidos_en_camino', r.pedidos,
      'ubicacion', case when l.recorded_at is null then null else jsonb_build_object(
        'lat', l.lat, 'lng', l.lng, 'precision_m', l.precision_m, 'property_id', l.property_id, 'recorded_at', l.recorded_at) end,
      'antiguedad_s', case when l.recorded_at is null then null else greatest(0, floor(extract(epoch from now() - l.recorded_at)))::bigint end
    ) as j, s.full_name, r.user_id
    from en_ruta r
    left join core.staff_user s on s.id = r.user_id
    left join lateral (
      select u.lat, u.lng, u.precision_m, u.recorded_at, u.property_id
      from restaurantes.repartidor_ubicacion u
      where u.organization_id = p_organization_id and u.property_id = any (v_sucursales) and u.user_id = r.user_id
        and u.recorded_at > now() - interval '12 hours'
      order by u.recorded_at desc
      limit 1
    ) l on true
  )
  select jsonb_build_object(
    'alcance', case when p_property_ids is null then 'cuenta' else 'sucursal' end,
    'sucursales', to_jsonb(v_sucursales),
    'generado_at', now(),
    'repartidores_en_ruta', coalesce((select jsonb_agg(e.j order by e.full_name, e.user_id) from en_ruta_json e), '[]'::jsonb),
    'pedidos_en_camino', (select count(*) from abiertos a where a.status = 'en_camino'),
    'pedidos_pendientes', (select count(*) from abiertos a where a.status in ('pending', 'por_aprobar', 'preparando', 'listo_para_recoger')),
    'pedidos_con_problema', (select count(*) from abiertos a where a.status = 'problema'),
    'entregados_hoy', (select count(*) from entregados_hoy),
    'venta_entregada_hoy_centavos', (select coalesce(sum(round(e.total * 100)), 0)::bigint from entregados_hoy e),
    'venta_en_camino_centavos', (select coalesce(sum(round(a.total * 100)), 0)::bigint from abiertos a where a.status = 'en_camino'),
    'tiempo_promedio_entrega_min', (
      select round((avg(extract(epoch from e.delivered_at - e.salio_at)) / 60)::numeric, 1)
      from entregados_hoy e where e.salio_at is not null and e.delivered_at >= e.salio_at),
    'tiempo_promedio_entrega_muestra', (select count(*) from entregados_hoy e where e.salio_at is not null and e.delivered_at >= e.salio_at),
    'tiempo_promedio_total_min', (
      select round((avg(extract(epoch from e.delivered_at - e.created_at)) / 60)::numeric, 1)
      from entregados_hoy e where e.delivered_at >= e.created_at)
  ) into v_resultado;
  return v_resultado;
end;
$$;
revoke all on function restaurantes.mapas_resumen_en_vivo(uuid, uuid[]) from public, anon;
grant execute on function restaurantes.mapas_resumen_en_vivo(uuid, uuid[]) to authenticated;

-- Linea de tiempo de un pedido: marcas del pedido + order_status_events (actor como tipo y, si es staff, su nombre). null = no existe en ESA organizacion.
create or replace function restaurantes.mapas_linea_tiempo_pedido(p_organization_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[] := restaurantes.mapas_sucursales_visibles(p_organization_id);
  v_o restaurantes.orders;
begin
  if v_visibles is null then
    raise exception 'mapas_linea_tiempo_pedido: sin acceso a la organizacion' using errcode = '42501';
  end if;
  select * into v_o from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id;
  if not found then
    return null;
  end if;
  if not (v_o.property_id = any (v_visibles)) then
    raise exception 'mapas_linea_tiempo_pedido: sin acceso a la sucursal del pedido' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'order_id', v_o.id,
    'numero', v_o.order_number,
    'property_id', v_o.property_id,
    'estado', v_o.status,
    'canal', v_o.canal,
    'created_at', v_o.created_at,
    'listo_at', v_o.listo_at,
    'salio_at', v_o.salio_at,
    'delivered_at', v_o.delivered_at,
    'estimated_delivery_at', v_o.estimated_delivery_at,
    'origen', (select case when bd.lat is null or bd.lng is null then null else jsonb_build_object('lat', bd.lat, 'lng', bd.lng) end
               from restaurantes.branch_detail bd where bd.property_id = v_o.property_id),
    'destino', case when v_o.destino_fuente is null then null
                    else jsonb_build_object('lat', v_o.destino_lat, 'lng', v_o.destino_lng, 'fuente', v_o.destino_fuente) end,
    'repartidor', case when v_o.assigned_repartidor_id is null then null
                       else jsonb_build_object('user_id', v_o.assigned_repartidor_id,
                                               'nombre', (select s.full_name from core.staff_user s where s.id = v_o.assigned_repartidor_id)) end,
    'eventos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'de', e.from_status,
        'a', e.to_status,
        'actor', split_part(e.actor, ':', 1),
        'actor_nombre', case when e.actor like 'staff:%' then (select s.full_name from core.staff_user s where s.id::text = split_part(e.actor, ':', 2)) end,
        'motivo', e.motivo,
        'at', e.at
      ) order by e.at, e.id)
      from restaurantes.order_status_events e
      where e.order_id = v_o.id and e.organization_id = p_organization_id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function restaurantes.mapas_linea_tiempo_pedido(uuid, uuid) from public, anon;
grant execute on function restaurantes.mapas_linea_tiempo_pedido(uuid, uuid) to authenticated;

-- Mapa de calor de entregas de la organizacion: conteo por celda (lat/lng redondeados a 2 o 3 decimales, ~1.1 km o ~110 m) de los pedidos
-- ENTREGADOS con destino en [p_desde, p_hasta). Sin nombre, telefono, direccion ni id de pedido. `aproximadas` = cuantas vienen del centro
-- de la colonia. Rango maximo 366 dias. p_property_ids nulo = todas las sucursales visibles.
create or replace function restaurantes.mapas_calor_entregas(
  p_organization_id uuid,
  p_desde timestamptz,
  p_hasta timestamptz,
  p_decimales integer,
  p_property_ids uuid[]
) returns table (lat double precision, lng double precision, entregas bigint, aproximadas bigint)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[] := restaurantes.mapas_sucursales_visibles(p_organization_id);
  v_sucursales uuid[];
begin
  if v_visibles is null then
    raise exception 'mapas_calor_entregas: sin acceso a la organizacion' using errcode = '42501';
  end if;
  if p_property_ids is null then
    v_sucursales := v_visibles;
  else
    if cardinality(p_property_ids) = 0 or not (p_property_ids <@ v_visibles) then
      raise exception 'mapas_calor_entregas: sin acceso a alguna sucursal' using errcode = '42501';
    end if;
    v_sucursales := p_property_ids;
  end if;
  if p_desde is null or p_hasta is null or p_hasta <= p_desde or p_hasta - p_desde > interval '366 days' then
    raise exception 'mapas_calor_entregas: rango de fechas invalido (maximo 366 dias)' using errcode = '22023';
  end if;
  if p_decimales is null or p_decimales not in (2, 3) then
    raise exception 'mapas_calor_entregas: precision invalida (2 o 3 decimales)' using errcode = '22023';
  end if;
  return query
    select round(o.destino_lat::numeric, p_decimales)::double precision,
           round(o.destino_lng::numeric, p_decimales)::double precision,
           count(*),
           count(*) filter (where o.destino_fuente = 'zona_centroide')
    from restaurantes.orders o
    where o.organization_id = p_organization_id
      and o.property_id = any (v_sucursales)
      and o.delivered_at >= p_desde and o.delivered_at < p_hasta
      and o.status in ('entregado', 'completado')
      and o.destino_fuente is not null
    group by 1, 2
    order by 3 desc, 1, 2
    limit 5000;
end;
$$;
revoke all on function restaurantes.mapas_calor_entregas(uuid, timestamptz, timestamptz, integer, uuid[]) from public, anon;
grant execute on function restaurantes.mapas_calor_entregas(uuid, timestamptz, timestamptz, integer, uuid[]) to authenticated;

-- Buscador global (Ctrl K). Clientes (nombre, o los ultimos 4 del telefono si q son 4 digitos; telefono ENMASCARADO), pedidos de las
-- sucursales visibles (numero exacto si q es numerico, o nombre del cliente) y productos (nombre). Maximo p_limite (1 a 8) por tipo.
create or replace function restaurantes.mapas_buscar(p_organization_id uuid, p_q text, p_limite integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_visibles uuid[] := restaurantes.mapas_sucursales_visibles(p_organization_id);
  v_q text := btrim(coalesce(p_q, ''));
  v_patron text;
  v_digitos text;
  v_numero bigint;
  v_limite integer := least(greatest(coalesce(p_limite, 8), 1), 8);
begin
  if v_visibles is null then
    raise exception 'mapas_buscar: sin acceso a la organizacion' using errcode = '42501';
  end if;
  if char_length(v_q) < 2 or char_length(v_q) > 80 then
    raise exception 'mapas_buscar: la busqueda debe tener de 2 a 80 caracteres' using errcode = '22023';
  end if;
  -- ILIKE con comodines del usuario escapados (un «%» no puede volverse «todo»).
  v_patron := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digitos := case when v_q ~ '^[0-9]+$' then v_q end;
  v_numero := case when v_digitos is not null and char_length(v_digitos) <= 15 then v_digitos::bigint end;

  return jsonb_build_object(
    'clientes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'telefono', c.telefono, 'pedidos', c.order_count, 'ultimo_pedido_at', c.last_order_at)
                       order by c.orden, c.last_order_at desc nulls last, c.id)
      from (
        select cu.id, coalesce(cu.name, cu.import_nombre) as nombre, cu.order_count, cu.last_order_at,
               case when char_length(regexp_replace(cu.phone, '[^0-9]', '', 'g')) < 4 then '****'
                    else repeat('*', char_length(regexp_replace(cu.phone, '[^0-9]', '', 'g')) - 4) || right(regexp_replace(cu.phone, '[^0-9]', '', 'g'), 4) end as telefono,
               case when v_digitos is not null and char_length(v_digitos) = 4 and right(regexp_replace(cu.phone, '[^0-9]', '', 'g'), 4) = v_digitos then 0 else 1 end as orden
        from restaurantes.customers cu
        where cu.organization_id = p_organization_id
          and (
            (v_digitos is not null and char_length(v_digitos) = 4 and right(regexp_replace(cu.phone, '[^0-9]', '', 'g'), 4) = v_digitos)
            or coalesce(cu.name, cu.import_nombre) ilike v_patron
          )
        order by orden, cu.last_order_at desc nulls last, cu.id
        limit v_limite
      ) c
    ), '[]'::jsonb),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'numero', o.order_number, 'cliente', o.customer_name, 'estado', o.status,
                                          'property_id', o.property_id, 'total', o.total, 'created_at', o.created_at)
                       order by o.orden, o.created_at desc, o.id)
      from (
        select x.*, case when v_numero is not null and x.order_number = v_numero then 0 else 1 end as orden
        from restaurantes.orders x
        where x.organization_id = p_organization_id and x.property_id = any (v_visibles)
          and ((v_numero is not null and x.order_number = v_numero) or x.customer_name ilike v_patron)
        order by orden, x.created_at desc, x.id
        limit v_limite
      ) o
    ), '[]'::jsonb),
    'productos', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.name, 'categoria', p.categoria, 'disponible', p.is_available) order by p.name, p.id)
      from (
        select pr.id, pr.name, pr.is_available, ca.name as categoria
        from restaurantes.products pr
        left join restaurantes.categories ca on ca.id = pr.category_id
        where pr.organization_id = p_organization_id and pr.name ilike v_patron
        order by pr.name, pr.id
        limit v_limite
      ) p
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function restaurantes.mapas_buscar(uuid, text, integer) from public, anon;
grant execute on function restaurantes.mapas_buscar(uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Indices (gemelo concurrente: scripts/indices-concurrentes/112_mapas_rastreo_busqueda.sql)
-- ---------------------------------------------------------------------------
set lock_timeout = '5s';

do $$
declare v_invalido text;
begin
  select string_agg(n.nspname || '.' || c.relname, ', ') into v_invalido
  from pg_index x
  join pg_class c on c.oid = x.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  where not x.indisvalid
    and (n.nspname, c.relname) in (('restaurantes', 'orders_org_entregado_idx'), ('restaurantes', 'orders_org_numero_idx'),
                                   ('restaurantes', 'customers_org_tel_ultimos4_idx'));
  if v_invalido is not null then
    raise exception 'indice invalido (build concurrente interrumpido): %. Borralo con drop index concurrently y repite scripts/indices-concurrentes/112_mapas_rastreo_busqueda.sql', v_invalido;
  end if;
end $$;

-- Entregados por organizacion y fecha (resumen del dia y mapa de calor).
create index if not exists orders_org_entregado_idx on restaurantes.orders (organization_id, delivered_at) where delivered_at is not null;
-- Busqueda por numero de pedido.
create index if not exists orders_org_numero_idx on restaurantes.orders (organization_id, order_number);
-- Busqueda por los ultimos 4 del telefono.
create index if not exists customers_org_tel_ultimos4_idx on restaurantes.customers (organization_id, right(regexp_replace(phone, '[^0-9]', '', 'g'), 4));

reset lock_timeout;
