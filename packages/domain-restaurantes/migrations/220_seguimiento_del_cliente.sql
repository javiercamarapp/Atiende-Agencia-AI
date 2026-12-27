-- 220 -- Enlace de seguimiento para el cliente (/seguir/:codigo). Solo AGREGA: una tabla y cuatro funciones; nada existente se redefine.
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
--     escrita, SIN total ni productos, SIN otros pedidos del viaje (solo si el viaje es directo o no). La posicion y el nombre del repartidor salen UNICAMENTE con ESTE pedido
--     `en_camino`, con un ping posterior a su salida y de menos de 10 minutos. `interno` (id del pedido y marca demo) es para el servidor: la API lo
--     consume y no lo devuelve.
--
-- Compatibilidad con la base SIN esta migracion: el TypeScript atrapa 42883/42P01/42703 en SAVEPOINT; el boton dice «no disponible» y la pagina publica
-- responde 503. Orden de despliegue: cualquiera.
--
-- REVERSA (los enlaces repartidos dejan de abrir; ningun pedido cambia):
--     drop function if exists restaurantes.seguimiento_publico(text);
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
    -- Solo un si o no: con mas entregas en el mismo viaje, calcular la llegada por la ruta directa seria mentir. No dice cuantas ni cuales.
    'viaje_directo', o.status = 'en_camino' and o.assigned_repartidor_id is not null and not exists (
      select 1 from restaurantes.orders x
      where x.organization_id = o.organization_id and x.assigned_repartidor_id = o.assigned_repartidor_id and x.status = 'en_camino' and x.id <> o.id),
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
        order by u.recorded_at desc
        limit 1
      )) end
  ) into v_resultado
  from restaurantes.seguimiento_enlace e
  join restaurantes.orders o on o.id = e.order_id and o.organization_id = e.organization_id
  join core.organization org on org.id = o.organization_id
  left join restaurantes.branch_detail bd on bd.property_id = o.property_id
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
