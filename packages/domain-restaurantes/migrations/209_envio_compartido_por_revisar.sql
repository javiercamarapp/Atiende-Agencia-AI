-- 209: el pedido que viaja sin envio recuerda que pedido lo pago, y si ese se cancela queda marcado para revisar su envio.
--
-- Por que: dos marcas de la misma cocina al mismo domicilio pagan un solo envio (115); el segundo pedido se crea con envio en $0 y nada recordaba de quien dependia. Si el
-- primero se cancela, nadie cobra el viaje. Ahora la cancelacion, venga de donde venga (panel, autopiloto o una solicitud del cliente), marca el segundo pedido y avisa al
-- equipo. El total NO cambia solo: una persona decide con el cliente y quita la marca.
--
-- Que agrega (ninguna fila existente cambia):
--   * orders.envio_compartido_con (pedido que pago el envio de este) y orders.envio_por_revisar_at (cuando se cancelo ese pedido; null = nada que revisar).
--   * sistema_pedido_envio_compartir: la llama la sesion de sistema al crear el segundo pedido, una sola vez.
--   * disparador al cancelar un pedido: marca a los que viajaban con el y emite `restaurantes.pedido.envio_por_revisar` (catalogo en packages/db/src/notificaciones/catalogo.ts).
--   * pedido_envio_revisado: el equipo quita la marca.
--
-- Justificacion de seguridad:
--   * Las dos columnas solo cambian por las funciones de aqui: `orders_envio_compartido_guarda` rechaza (42501) un UPDATE directo de authenticated/anon, igual que el cargo.
--   * sistema_pedido_envio_compartir: security definer, search_path fijo, solo sesion de sistema (auth.uid() nulo); los dos pedidos tienen que ser de la organizacion
--     recibida y distintos.
--   * pedido_envio_revisado: security definer, search_path fijo; exige usuario con rol owner/admin/staff y alcance a la sucursal del pedido (actor_tiene_rol_en_sucursal).
--   * El disparador corre como su dueno, solo toca pedidos de la misma organizacion que no esten cancelados y nunca impide cancelar: si el aviso falla, la marca queda.
--   * EXECUTE a authenticated (y service_role la de sistema); revocado a public y anon. El aviso no lleva datos del cliente.
--
-- Compatibilidad: sin esta migracion el pedido se crea igual y la nota ya dice con que marca viaja (42883/42703 capturados con SAVEPOINT).
--
-- Reversa: drop trigger orders_envio_compartido_cancelado on restaurantes.orders; drop trigger orders_envio_compartido_guarda on restaurantes.orders;
--   drop function restaurantes.orders_envio_compartido_cancelado(), restaurantes.orders_envio_compartido_guarda(),
--   restaurantes.sistema_pedido_envio_compartir(uuid, uuid, uuid), restaurantes.pedido_envio_revisado(uuid, uuid);
--   alter table restaurantes.orders drop column envio_compartido_con, drop column envio_por_revisar_at;
alter table restaurantes.orders
  add column if not exists envio_compartido_con uuid references restaurantes.orders(id) on delete set null,
  add column if not exists envio_por_revisar_at timestamptz;
create index if not exists orders_envio_compartido_con_idx on restaurantes.orders (envio_compartido_con) where envio_compartido_con is not null;

comment on column restaurantes.orders.envio_compartido_con is 'Pedido que pago el envio de este (misma cocina y mismo destino). null = este pedido no depende de otro.';
comment on column restaurantes.orders.envio_por_revisar_at is 'Cuando se cancelo el pedido que pagaba el envio de este. El equipo decide si lo cobra y quita la marca; el total no cambia solo.';

create or replace function restaurantes.orders_envio_compartido_guarda()
returns trigger
language plpgsql
set search_path = restaurantes, pg_temp
as $$
begin
  if (new.envio_compartido_con is distinct from old.envio_compartido_con or new.envio_por_revisar_at is distinct from old.envio_por_revisar_at)
     and current_user in ('authenticated', 'anon') then
    raise exception 'la marca de envio compartido solo la cambia el sistema' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function restaurantes.orders_envio_compartido_guarda() from public, anon, authenticated;
drop trigger if exists orders_envio_compartido_guarda on restaurantes.orders;
create trigger orders_envio_compartido_guarda
  before update of envio_compartido_con, envio_por_revisar_at on restaurantes.orders
  for each row execute function restaurantes.orders_envio_compartido_guarda();

-- Marca un pedido y avisa. Interna: la llaman las dos funciones de abajo.
create or replace function restaurantes.envio_por_revisar_marcar(p_organization_id uuid, p_pagador uuid)
returns integer
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  r record;
  v_total integer := 0;
begin
  for r in
    update restaurantes.orders o
       set envio_por_revisar_at = now()
     where o.organization_id = p_organization_id and o.envio_compartido_con = p_pagador
       and o.status <> 'cancelado' and o.envio_por_revisar_at is null
    returning o.id, o.property_id
  loop
    v_total := v_total + 1;
    begin
      perform core.emit_notification(
        p_organization_id, r.property_id, 'restaurantes.pedido.envio_por_revisar', 'operacion', 'atencion',
        'Revisa el envío de un pedido',
        'Se canceló el pedido que pagaba su viaje. Confirma con el cliente si se cobra el envío; el total no cambió.',
        '/restaurantes/{orgSlug}/pedidos', 'pedido', r.id,
        'restaurantes.pedido.envio_por_revisar:' || r.id::text, array['staff'], interval '3 days');
    exception when others then
      raise warning 'envio por revisar sin aviso (%)', sqlstate;
    end;
  end loop;
  return v_total;
end;
$$;
revoke all on function restaurantes.envio_por_revisar_marcar(uuid, uuid) from public, anon, authenticated;

create or replace function restaurantes.orders_envio_compartido_cancelado()
returns trigger
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
begin
  perform restaurantes.envio_por_revisar_marcar(new.organization_id, new.id);
  return null;
end;
$$;
revoke all on function restaurantes.orders_envio_compartido_cancelado() from public, anon, authenticated;
drop trigger if exists orders_envio_compartido_cancelado on restaurantes.orders;
create trigger orders_envio_compartido_cancelado
  after update of status on restaurantes.orders
  for each row when (new.status = 'cancelado' and old.status is distinct from new.status)
  execute function restaurantes.orders_envio_compartido_cancelado();

create or replace function restaurantes.sistema_pedido_envio_compartir(p_organization_id uuid, p_order_id uuid, p_pagador uuid)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_estado text;
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pedido_envio_compartir es solo para la sesion de sistema' using errcode = '42501';
  end if;
  -- Bloquea al pagador: si alguien lo cancela en este momento, una de las dos partes ve a la otra.
  select o.status into v_estado from restaurantes.orders o where o.id = p_pagador and o.organization_id = p_organization_id for share;
  if not found or p_order_id = p_pagador then
    return false;
  end if;
  update restaurantes.orders o set envio_compartido_con = p_pagador
   where o.id = p_order_id and o.organization_id = p_organization_id and o.envio_compartido_con is null
  returning o.id into v_id;
  if v_id is not null and v_estado = 'cancelado' then
    perform restaurantes.envio_por_revisar_marcar(p_organization_id, p_pagador);
  end if;
  return v_id is not null;
end;
$$;
revoke all on function restaurantes.sistema_pedido_envio_compartir(uuid, uuid, uuid) from public, anon;
grant execute on function restaurantes.sistema_pedido_envio_compartir(uuid, uuid, uuid) to authenticated, service_role;

-- El equipo ya resolvio el envio con el cliente. `true` si habia una marca que quitar.
create or replace function restaurantes.pedido_envio_revisado(p_organization_id uuid, p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_property uuid;
  v_id uuid;
begin
  select o.property_id into v_property from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id;
  if auth.uid() is null or v_property is null or not restaurantes.actor_tiene_rol_en_sucursal(v_property, array['owner', 'admin', 'staff']) then
    raise exception 'pedido_envio_revisado: sin acceso al pedido' using errcode = '42501';
  end if;
  update restaurantes.orders o set envio_por_revisar_at = null
   where o.id = p_order_id and o.organization_id = p_organization_id and o.envio_por_revisar_at is not null
  returning o.id into v_id;
  return v_id is not null;
end;
$$;
revoke all on function restaurantes.pedido_envio_revisado(uuid, uuid) from public, anon;
grant execute on function restaurantes.pedido_envio_revisado(uuid, uuid) to authenticated;
