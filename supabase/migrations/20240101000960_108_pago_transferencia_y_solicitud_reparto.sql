-- 108 -- Pago por transferencia en el agente de WhatsApp (perfil generico) y solicitud de reparto en cola.
--
-- QUE HACE (aditivo e idempotente):
--   1. restaurantes.orders.payment_method admite 'transferencia' (se reemplaza el CHECK en linea de 001, nombre implicito
--      `orders_payment_method_check`). Los perfiles que no aceptan transferencia (p. ej. `taqueria_pm`) los sigue rechazando el TypeScript
--      antes de crear el pedido.
--   2. restaurantes.orders.pago_transferencia_estado (pendiente | por_verificar | verificado) y pago_transferencia_aviso_at (cuando el cliente
--      dijo «ya transferi»). Solo cambia por funciones: el sistema (agente) marca `pendiente` al crear y `por_verificar` al aviso del cliente;
--      SOLO una persona del equipo marca `verificado`. Un trigger impide que una sesion authenticated/anon cambie estas columnas con un UPDATE
--      directo (el authenticated tiene UPDATE de tabla completa desde 007).
--   3. restaurantes.datos_transferencia: el texto que el dueno captura para que el cliente transfiera (banco, titular, cuenta), por cuenta
--      (property_id nulo) o por marca/sucursal. El agente NUNCA lo pone en el prompt: el servidor lo agrega a la respuesta solo cuando en ese
--      turno se registro un pedido con transferencia.
--   4. restaurantes.solicitud_reparto: una fila por pedido a domicilio del perfil generico con el mensaje para el grupo de reparto (sin nombre,
--      telefono ni direccion del cliente). Hoy nace `no_disponible`: falta el canal de reparto (contactos registrados y plantilla aprobada).
--
-- Justificacion de seguridad:
--  * Columnas nuevas de orders: codigo de estado con CHECK cerrado y una marca de tiempo; nada de PII. El trigger
--    `orders_pago_transferencia_guarda` rechaza (42501) cualquier cambio de esas columnas hecho como `authenticated`/`anon` fuera de las funciones
--    definer de abajo (que corren como su dueno): el UPDATE de tabla completa de 007 no sirve para marcar un pago como verificado.
--  * sistema_pago_transferencia_marcar / _avisar / _reciente: SECURITY DEFINER, search_path fijo, solo la sesion de sistema (auth.uid() nulo,
--    convencion de 015/048/071); un usuario autenticado recibe 42501. Filtran por la organizacion recibida; un pedido de otra organizacion no
--    existe para ellas. El sistema NUNCA puede poner `verificado` (22023).
--  * pago_transferencia_verificar: SECURITY DEFINER, solo usuarios (auth.uid() no nulo) owner/admin/staff de la organizacion con alcance a la
--    sucursal del pedido; cualquier otro 42501. Solo de pendiente/por_verificar a verificado, y solo en pedidos con transferencia (22023).
--  * datos_transferencia: RLS activa, `revoke all` de public/anon/authenticated, sin policies (solo funciones); service_role lee/escribe.
--    _leer: sistema u owner/admin/staff de la organizacion (el texto es el que se le da a los clientes, no un secreto, pero no es publico).
--    _guardar: SOLO el owner con alcance de toda la organizacion (property_ids nulo); la sesion de sistema y los demas roles 42501 (cambiar a
--    donde transfieren los clientes es una decision del dueno). La sucursal, si viene, debe ser de esa organizacion (42501 si no).
--  * solicitud_reparto: RLS activa; SELECT para owner/admin/staff de la organizacion con alcance a la sucursal (policy con membresia, nunca
--    `using (true)`); sin INSERT/UPDATE/DELETE para authenticated: la escribe solo `sistema_encolar_solicitud_reparto` (definer, solo sistema).
--    El mensaje lo arma el TypeScript sin PII (colonia, folio, hora, tipo de cobro, cambio).
--  * anon no recibe EXECUTE ni GRANT de nada de esta migracion.
--
-- Compatibilidad con la base SIN migrar: el TypeScript captura 23514 (CHECK viejo), 42703, 42P01 y 42883 en SAVEPOINT: el pedido se crea con
-- payment_method nulo y la nota «Pago: transferencia (por verificar)»; sin la tabla de datos el agente escala; sin la cola de reparto no encola.
-- Orden de despliegue: cualquiera.
--
-- REVERSA (los pedidos con transferencia deben pasar antes a nulo; se pierde el estado del pago, los datos y la cola):
--     drop function if exists restaurantes.sistema_encolar_solicitud_reparto(uuid, uuid, text, text, text, text, text);
--     drop table if exists restaurantes.solicitud_reparto;
--     drop function if exists restaurantes.datos_transferencia_guardar(uuid, uuid, text);
--     drop function if exists restaurantes.datos_transferencia_leer(uuid, uuid);
--     drop table if exists restaurantes.datos_transferencia;
--     drop function if exists restaurantes.pago_transferencia_verificar(uuid, uuid);
--     drop function if exists restaurantes.sistema_pago_transferencia_reciente(uuid, text, timestamptz);
--     drop function if exists restaurantes.sistema_pago_transferencia_avisar(uuid, text, timestamptz);
--     drop function if exists restaurantes.sistema_pago_transferencia_marcar(uuid, uuid);
--     drop trigger if exists orders_pago_transferencia_guarda on restaurantes.orders;
--     drop function if exists restaurantes.orders_pago_transferencia_guarda();
--     alter table restaurantes.orders drop column if exists pago_transferencia_estado, drop column if exists pago_transferencia_aviso_at;
--     alter table restaurantes.orders drop constraint if exists orders_payment_method_check;
--     alter table restaurantes.orders add constraint orders_payment_method_check check (payment_method is null or payment_method in ('efectivo', 'tarjeta'));

-- 1. Forma de pago.
alter table restaurantes.orders drop constraint if exists orders_payment_method_check;
alter table restaurantes.orders add constraint orders_payment_method_check
  check (payment_method is null or payment_method in ('efectivo', 'tarjeta', 'transferencia'));

-- 2. Estado del pago por transferencia.
alter table restaurantes.orders
  add column if not exists pago_transferencia_estado text check (pago_transferencia_estado is null or pago_transferencia_estado in ('pendiente', 'por_verificar', 'verificado')),
  add column if not exists pago_transferencia_aviso_at timestamptz;

-- Seguridad: estas columnas solo cambian por las funciones definer (que corren como su dueno, no como authenticated/anon).
create or replace function restaurantes.orders_pago_transferencia_guarda()
returns trigger
language plpgsql
set search_path = restaurantes, pg_temp
as $$
begin
  if (new.pago_transferencia_estado is distinct from old.pago_transferencia_estado or new.pago_transferencia_aviso_at is distinct from old.pago_transferencia_aviso_at)
     and current_user in ('authenticated', 'anon') then
    raise exception 'el estado del pago por transferencia solo cambia por sus funciones' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function restaurantes.orders_pago_transferencia_guarda() from public, anon, authenticated;
drop trigger if exists orders_pago_transferencia_guarda on restaurantes.orders;
create trigger orders_pago_transferencia_guarda
  before update of pago_transferencia_estado, pago_transferencia_aviso_at on restaurantes.orders
  for each row execute function restaurantes.orders_pago_transferencia_guarda();

-- Sistema: un pedido con transferencia recien creado queda `pendiente`. Devuelve el estado resultante (null = no aplica / no existe).
create or replace function restaurantes.sistema_pago_transferencia_marcar(p_organization_id uuid, p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_estado text;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pago_transferencia_marcar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  update restaurantes.orders o
     set pago_transferencia_estado = 'pendiente'
   where o.id = p_order_id and o.organization_id = p_organization_id
     and o.payment_method = 'transferencia' and o.pago_transferencia_estado is null
  returning o.pago_transferencia_estado into v_estado;
  if v_estado is null then
    select o.pago_transferencia_estado into v_estado from restaurantes.orders o
     where o.id = p_order_id and o.organization_id = p_organization_id and o.payment_method = 'transferencia';
  end if;
  return v_estado;
end;
$$;

-- Sistema: el cliente dice «ya transferi». El pedido abierto mas reciente de ese telefono con transferencia pendiente pasa a `por_verificar`
-- (nunca a verificado). Devuelve {order_id, property_id, estado} o null si no hay pedido que marcar.
create or replace function restaurantes.sistema_pago_transferencia_avisar(p_organization_id uuid, p_phone10 text, p_desde timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_id uuid;
  v_property uuid;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pago_transferencia_avisar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or p_phone10 is null or p_phone10 !~ '^[0-9]{10}$' then
    return null;
  end if;
  select o.id, o.property_id into v_id, v_property
    from restaurantes.orders o
   where o.organization_id = p_organization_id
     and right(regexp_replace(o.customer_phone, '[^0-9]', '', 'g'), 10) = p_phone10
     and o.payment_method = 'transferencia'
     and o.pago_transferencia_estado in ('pendiente', 'por_verificar')
     and o.status not in ('cancelado', 'entregado', 'completado', 'no_recogido')
     and o.created_at >= coalesce(p_desde, now() - interval '7 days')
   order by o.created_at desc, o.id desc
   limit 1
   for update;
  if v_id is null then
    return null;
  end if;
  update restaurantes.orders
     set pago_transferencia_estado = 'por_verificar', pago_transferencia_aviso_at = now()
   where id = v_id and organization_id = p_organization_id and pago_transferencia_estado = 'pendiente';
  return jsonb_build_object('order_id', v_id, 'property_id', v_property, 'estado', 'por_verificar');
end;
$$;

-- Sistema: estado del pago del pedido con transferencia mas reciente de ese telefono (para no dejar pasar «pago confirmado» si no esta verificado).
create or replace function restaurantes.sistema_pago_transferencia_reciente(p_organization_id uuid, p_phone10 text, p_desde timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_estado text;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pago_transferencia_reciente es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or p_phone10 is null or p_phone10 !~ '^[0-9]{10}$' then
    return null;
  end if;
  select o.pago_transferencia_estado into v_estado
    from restaurantes.orders o
   where o.organization_id = p_organization_id
     and right(regexp_replace(o.customer_phone, '[^0-9]', '', 'g'), 10) = p_phone10
     and o.payment_method = 'transferencia'
     and o.status <> 'cancelado'
     and o.created_at >= coalesce(p_desde, now() - interval '7 days')
   order by o.created_at desc, o.id desc
   limit 1;
  return v_estado;
end;
$$;

-- Persona del equipo: marca el pago como verificado. Devuelve el estado ANTERIOR (para la bitacora).
create or replace function restaurantes.pago_transferencia_verificar(p_organization_id uuid, p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders;
begin
  if auth.uid() is null then
    raise exception 'pago_transferencia_verificar requiere una persona del equipo' using errcode = '42501';
  end if;
  select * into v_o from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id for update;
  if not found then
    raise exception 'pago_transferencia_verificar: pedido inexistente' using errcode = '42501';
  end if;
  if not exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = p_organization_id
       and m.vertical_role in ('owner', 'admin', 'staff')
       and (m.property_ids is null or v_o.property_id = any (m.property_ids))
  ) then
    raise exception 'pago_transferencia_verificar: sin acceso a este pedido' using errcode = '42501';
  end if;
  if v_o.payment_method is distinct from 'transferencia' or v_o.pago_transferencia_estado is null then
    raise exception 'el pedido no es un pago por transferencia' using errcode = '22023';
  end if;
  if v_o.pago_transferencia_estado = 'verificado' then
    return 'verificado';
  end if;
  update restaurantes.orders set pago_transferencia_estado = 'verificado'
   where id = p_order_id and organization_id = p_organization_id;
  return v_o.pago_transferencia_estado;
end;
$$;

revoke all on function restaurantes.sistema_pago_transferencia_marcar(uuid, uuid) from public, anon;
revoke all on function restaurantes.sistema_pago_transferencia_avisar(uuid, text, timestamptz) from public, anon;
revoke all on function restaurantes.sistema_pago_transferencia_reciente(uuid, text, timestamptz) from public, anon;
revoke all on function restaurantes.pago_transferencia_verificar(uuid, uuid) from public, anon;
-- El motor conecta siempre como authenticated (sesion de sistema = auth.uid() nulo); la autorizacion real esta dentro de cada funcion.
grant execute on function restaurantes.sistema_pago_transferencia_marcar(uuid, uuid) to authenticated, service_role;
grant execute on function restaurantes.sistema_pago_transferencia_avisar(uuid, text, timestamptz) to authenticated, service_role;
grant execute on function restaurantes.sistema_pago_transferencia_reciente(uuid, text, timestamptz) to authenticated, service_role;
grant execute on function restaurantes.pago_transferencia_verificar(uuid, uuid) to authenticated;

-- 3. Datos para transferencia (por cuenta o por marca/sucursal).
create table if not exists restaurantes.datos_transferencia (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid references core.property(id) on delete cascade,
  texto text not null check (char_length(btrim(texto)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references core.staff_user(id) on delete set null
);
create unique index if not exists datos_transferencia_alcance_uq
  on restaurantes.datos_transferencia (organization_id, coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table restaurantes.datos_transferencia enable row level security;
revoke all on restaurantes.datos_transferencia from public, anon, authenticated;
grant select, insert, update, delete on restaurantes.datos_transferencia to service_role;

-- Fila EXACTA de ese alcance (p_property_id nulo = la de toda la cuenta). El TypeScript resuelve marca primero y luego cuenta.
create or replace function restaurantes.datos_transferencia_leer(p_organization_id uuid, p_property_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v text;
begin
  if auth.uid() is not null and not exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role in ('owner', 'admin', 'staff')
  ) then
    raise exception 'datos_transferencia_leer: sin acceso a la organizacion' using errcode = '42501';
  end if;
  select d.texto into v from restaurantes.datos_transferencia d
   where d.organization_id = p_organization_id
     and d.property_id is not distinct from p_property_id;
  return v;
end;
$$;

-- Guarda (o borra con texto vacio/nulo) los datos de ese alcance. Devuelve el texto guardado (null = borrado).
create or replace function restaurantes.datos_transferencia_guardar(p_organization_id uuid, p_property_id uuid, p_texto text)
returns text
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_texto text := nullif(btrim(coalesce(p_texto, '')), '');
begin
  if auth.uid() is null or not exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = p_organization_id and m.vertical_role = 'owner' and m.property_ids is null
  ) then
    raise exception 'datos_transferencia_guardar: requiere al dueno de toda la organizacion' using errcode = '42501';
  end if;
  if p_property_id is not null and not exists (select 1 from core.property p where p.id = p_property_id and p.organization_id = p_organization_id) then
    raise exception 'datos_transferencia_guardar: la sucursal no es de esta organizacion' using errcode = '42501';
  end if;
  if v_texto is not null and char_length(v_texto) > 1000 then
    raise exception 'datos_transferencia_guardar: maximo 1000 caracteres' using errcode = '22023';
  end if;
  if v_texto is null then
    delete from restaurantes.datos_transferencia d
     where d.organization_id = p_organization_id and d.property_id is not distinct from p_property_id;
    return null;
  end if;
  insert into restaurantes.datos_transferencia as d (organization_id, property_id, texto, updated_by)
  values (p_organization_id, p_property_id, v_texto, auth.uid())
  on conflict (organization_id, coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set texto = excluded.texto, updated_at = now(), updated_by = auth.uid();
  return v_texto;
end;
$$;

revoke all on function restaurantes.datos_transferencia_leer(uuid, uuid) from public, anon;
revoke all on function restaurantes.datos_transferencia_guardar(uuid, uuid, text) from public, anon;
grant execute on function restaurantes.datos_transferencia_leer(uuid, uuid) to authenticated, service_role;
grant execute on function restaurantes.datos_transferencia_guardar(uuid, uuid, text) to authenticated;

-- 4. Solicitud de reparto (cola). Sin datos personales del cliente.
create table if not exists restaurantes.solicitud_reparto (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  order_id uuid not null unique references restaurantes.orders(id) on delete cascade,
  folio text,
  colonia text check (colonia is null or char_length(colonia) <= 200),
  estado text not null check (estado in ('no_disponible', 'pendiente', 'enviada', 'tomada', 'cancelada')),
  motivo text check (motivo is null or char_length(motivo) <= 500),
  mensaje text not null check (char_length(mensaje) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists solicitud_reparto_org_estado_idx on restaurantes.solicitud_reparto (organization_id, estado, created_at desc);
alter table restaurantes.solicitud_reparto enable row level security;
revoke all on restaurantes.solicitud_reparto from public, anon, authenticated;
grant select, insert, update, delete on restaurantes.solicitud_reparto to service_role;
-- Lectura para el equipo con alcance a la sucursal (una bandeja futura); la escritura es solo por la funcion de sistema.
grant select on restaurantes.solicitud_reparto to authenticated;
drop policy if exists "equipo ve solicitudes de reparto de su sucursal" on restaurantes.solicitud_reparto;
create policy "equipo ve solicitudes de reparto de su sucursal" on restaurantes.solicitud_reparto for select to authenticated
  using (exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = solicitud_reparto.organization_id
       and m.vertical_role in ('owner', 'admin', 'staff')
       and (m.property_ids is null or solicitud_reparto.property_id = any (m.property_ids))
  ));

-- Sistema: encola la solicitud de un pedido de la organizacion (una por pedido). Devuelve true si la inserto.
create or replace function restaurantes.sistema_encolar_solicitud_reparto(p_organization_id uuid, p_order_id uuid, p_estado text, p_motivo text, p_mensaje text, p_folio text, p_colonia text)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_property uuid;
  v_n integer;
begin
  if auth.uid() is not null then
    raise exception 'sistema_encolar_solicitud_reparto es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_estado is null or p_estado not in ('no_disponible', 'pendiente') then
    raise exception 'sistema_encolar_solicitud_reparto: estado invalido' using errcode = '22023';
  end if;
  select o.property_id into v_property from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id;
  if v_property is null then
    return false;
  end if;
  insert into restaurantes.solicitud_reparto (organization_id, property_id, order_id, folio, colonia, estado, motivo, mensaje)
  values (p_organization_id, v_property, p_order_id, left(p_folio, 40), left(p_colonia, 200), p_estado, left(p_motivo, 500), left(p_mensaje, 1000))
  on conflict (order_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke all on function restaurantes.sistema_encolar_solicitud_reparto(uuid, uuid, text, text, text, text, text) from public, anon;
grant execute on function restaurantes.sistema_encolar_solicitud_reparto(uuid, uuid, text, text, text, text, text) to authenticated, service_role;
