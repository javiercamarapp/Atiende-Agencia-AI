-- 196 -- Transferencia que no llegó, y con cuánto paga e indicaciones de entrega guardadas en el pedido.
--
-- QUE HACE (aditivo e idempotente):
--   1. orders.pago_transferencia_estado admite 'no_llego': una persona del equipo revisó la cuenta y el dinero no está. Se reemplaza el CHECK de la 108
--      (nombre implícito `orders_pago_transferencia_estado_check`) por uno que solo agrega ese valor.
--   2. pago_transferencia_no_llego(org, pedido): la persona marca que la transferencia no llegó (también corrige una marcada verificada por error).
--      Devuelve el estado ANTERIOR, para la bitácora. Para marcarla verificada después se usa la función de siempre (pago_transferencia_verificar, 108).
--   3. sistema_pago_transferencia_avisar (108): si el cliente vuelve a decir «ya transferí» sobre un pedido marcado `no_llego`, el pedido regresa a
--      `por_verificar` para que alguien lo revise otra vez. Lo demás de la función es idéntico a la 108.
--   4. sistema_pedido_cobro_registrar(org, pedido, paga_con, indicaciones): el backend guarda, al crear el pedido, con cuánto paga el cliente y las
--      indicaciones para llegar. Las columnas `paga_con` e `indicaciones_entrega` existen desde la 090 y ya las lee el mensaje al grupo de
--      repartidores (reparto_datos_mensaje, 119), pero nadie las escribía.
--
-- Justificación de seguridad:
--  * pago_transferencia_no_llego: SECURITY DEFINER, search_path fijo, solo personas (auth.uid() no nulo) owner/admin/staff de la organización con alcance
--    a la sucursal del pedido; cualquier otro (chofer, otra sucursal, otra organización, sesión de sistema) 42501. Pedido sin transferencia: 22023. Mismas
--    reglas que pago_transferencia_verificar. El trigger `orders_pago_transferencia_guarda` (108) sigue rechazando el UPDATE directo de esa columna.
--  * sistema_pago_transferencia_avisar y sistema_pedido_cobro_registrar: SECURITY DEFINER, search_path fijo, solo la sesión de sistema (auth.uid() nulo);
--    una persona recibe 42501. Filtran por la organización recibida: un pedido de otra organización no existe para ellas. El sistema nunca puede poner
--    `verificado` ni `no_llego`.
--  * sistema_pedido_cobro_registrar solo escribe columnas vacías (un reintento no pisa lo que una persona corrigió), limita el monto a 0..100000 y el texto
--    a 240 caracteres (los CHECK de la 090). Las indicaciones son texto del cliente: no van a logs ni a notificaciones.
--  * Ninguna función se concede a anon; EXECUTE a authenticated porque el motor conecta siempre con ese rol (la autorización real está dentro).
--
-- Compatibilidad con la base SIN migrar: el TypeScript atrapa 42883 en SAVEPOINT. «No llegó» responde 503 honesto; el pedido se crea igual (el dato sigue en
-- las notas). Orden de despliegue: cualquiera; esta migración antes que el código para que «No llegó» funcione desde el primer momento.
--
-- REVERSA (los pedidos en `no_llego` deben pasar antes a `por_verificar`):
--     drop function if exists restaurantes.sistema_pedido_cobro_registrar(uuid, uuid, numeric, text);
--     drop function if exists restaurantes.pago_transferencia_no_llego(uuid, uuid);
--     -- volver a ejecutar sistema_pago_transferencia_avisar de la 108
--     update restaurantes.orders set pago_transferencia_estado = 'por_verificar' where pago_transferencia_estado = 'no_llego';
--     alter table restaurantes.orders drop constraint if exists orders_pago_transferencia_estado_check;
--     alter table restaurantes.orders add constraint orders_pago_transferencia_estado_check
--       check (pago_transferencia_estado is null or pago_transferencia_estado in ('pendiente', 'por_verificar', 'verificado'));

-- 1. Estado nuevo.
alter table restaurantes.orders drop constraint if exists orders_pago_transferencia_estado_check;
alter table restaurantes.orders add constraint orders_pago_transferencia_estado_check
  check (pago_transferencia_estado is null or pago_transferencia_estado in ('pendiente', 'por_verificar', 'verificado', 'no_llego'));

-- 2. Persona del equipo: la transferencia no llegó. Devuelve el estado anterior.
create or replace function restaurantes.pago_transferencia_no_llego(p_organization_id uuid, p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders;
begin
  if auth.uid() is null then
    raise exception 'pago_transferencia_no_llego requiere una persona del equipo' using errcode = '42501';
  end if;
  select * into v_o from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id for update;
  if not found then
    raise exception 'pago_transferencia_no_llego: pedido inexistente' using errcode = '42501';
  end if;
  if not exists (
    select 1 from core.membership m
     where m.user_id = auth.uid() and m.organization_id = p_organization_id
       and m.vertical_role in ('owner', 'admin', 'staff')
       and (m.property_ids is null or v_o.property_id = any (m.property_ids))
  ) then
    raise exception 'pago_transferencia_no_llego: sin acceso a este pedido' using errcode = '42501';
  end if;
  if v_o.payment_method is distinct from 'transferencia' or v_o.pago_transferencia_estado is null then
    raise exception 'el pedido no es un pago por transferencia' using errcode = '22023';
  end if;
  if v_o.pago_transferencia_estado <> 'no_llego' then
    update restaurantes.orders set pago_transferencia_estado = 'no_llego'
     where id = p_order_id and organization_id = p_organization_id;
  end if;
  return v_o.pago_transferencia_estado;
end;
$$;

-- 3. «Ya transferí»: igual que la 108, y un pedido en `no_llego` también vuelve a `por_verificar`.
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
     and o.pago_transferencia_estado in ('pendiente', 'por_verificar', 'no_llego')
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
   where id = v_id and organization_id = p_organization_id and pago_transferencia_estado in ('pendiente', 'no_llego');
  return jsonb_build_object('order_id', v_id, 'property_id', v_property, 'estado', 'por_verificar');
end;
$$;

-- 4. Sistema: con cuánto paga y cómo llegar, recién creado el pedido. Devuelve true si guardó algo.
create or replace function restaurantes.sistema_pedido_cobro_registrar(p_organization_id uuid, p_order_id uuid, p_paga_con numeric, p_indicaciones text)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_indicaciones text := nullif(left(btrim(coalesce(p_indicaciones, '')), 240), '');
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pedido_cobro_registrar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_paga_con is not null and (p_paga_con = 'NaN'::numeric or p_paga_con < 0 or p_paga_con > 100000) then
    raise exception 'sistema_pedido_cobro_registrar: monto fuera de rango' using errcode = '22023';
  end if;
  update restaurantes.orders o
     set paga_con = coalesce(o.paga_con, case when o.payment_method = 'efectivo' then round(p_paga_con, 2) end),
         indicaciones_entrega = coalesce(o.indicaciones_entrega, v_indicaciones)
   where o.id = p_order_id and o.organization_id = p_organization_id
     and ((o.paga_con is null and p_paga_con is not null and o.payment_method = 'efectivo')
       or (o.indicaciones_entrega is null and v_indicaciones is not null))
  returning o.id into v_id;
  return v_id is not null;
end;
$$;

revoke all on function restaurantes.pago_transferencia_no_llego(uuid, uuid) from public, anon;
revoke all on function restaurantes.sistema_pago_transferencia_avisar(uuid, text, timestamptz) from public, anon;
revoke all on function restaurantes.sistema_pedido_cobro_registrar(uuid, uuid, numeric, text) from public, anon;
grant execute on function restaurantes.pago_transferencia_no_llego(uuid, uuid) to authenticated;
grant execute on function restaurantes.sistema_pago_transferencia_avisar(uuid, text, timestamptz) to authenticated, service_role;
grant execute on function restaurantes.sistema_pedido_cobro_registrar(uuid, uuid, numeric, text) to authenticated, service_role;
