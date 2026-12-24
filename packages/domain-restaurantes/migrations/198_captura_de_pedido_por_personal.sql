-- 198 -- Captura de pedidos por el personal (teléfono, mostrador o WhatsApp a mano) desde el panel del operador.
--
-- El pedido lo crea el MISMO camino que usa el agente (`create_order_idempotent`, solo sesión de sistema) con `source = 'admin'`. Esta migración agrega lo
-- que faltaba para que quede ligado a la persona que lo capturó y al permiso del cliente, en la misma transacción que lo crea.
--
-- QUE HACE (aditivo e idempotente):
--   1. orders.captura_huella: SHA-256 del cuerpo capturado. Con la misma llave de idempotencia y otra huella el backend responde «conflicto» en vez de
--      devolver un pedido distinto del que la persona ve en pantalla. No contiene datos legibles.
--   2. pedido_captura_registrar(...): fija quién lo capturó (`capturado_por`), cómo entró (`canal_captura`), las indicaciones, con cuánto paga y si el
--      cliente aceptó avisos (`aviso_whatsapp`), y registra el consentimiento con la función de la 091 (una BAJA del cliente sigue ganando).
--      Una segunda llamada sobre el mismo pedido no cambia nada (`ya_registrado = true`).
--
-- Justificación de seguridad:
--  * SECURITY DEFINER con search_path fijo; SOLO la sesión de sistema (auth.uid() nulo): una persona con sesión recibe 42501. El backend la llama después de
--    autorizar a la persona en su propia sesión.
--  * No confía en ese paso: comprueba que `p_actor` sea owner/admin/staff de la organización con alcance a la sucursal del pedido (un repartidor, alguien
--    de otra sucursal o de otra organización: 42501). El pedido se busca por (id, organización): uno ajeno es P0404.
--  * Solo toca pedidos `source = 'admin'` que nadie ha registrado: no puede reetiquetar un pedido del agente ni cambiar quién capturó otro.
--  * El teléfono solo sirve para calcular la huella del consentimiento (091); no se guarda aquí ni aparece en los mensajes de error.
--  * EXECUTE a authenticated porque el motor conecta siempre con ese rol (igual que 015/048/091); la guarda real está dentro. Nada para anon.
--  * captura_huella hereda el alcance de fila de `orders`; no agrega policies.
--
-- Depende de 090 y 091. Compatibilidad con la base SIN migrar: el TypeScript comprueba que la función exista antes de cotizar o crear y responde
-- «no disponible aún»; nunca crea un pedido sin saber quién lo capturó ni asume el consentimiento. Orden de despliegue: esta migración ANTES del código para
-- que la captura funcione desde el primer momento.
--
-- REVERSA:
--     drop function if exists restaurantes.pedido_captura_registrar(uuid, uuid, uuid, text, text, text, numeric, text, boolean, text);
--     alter table restaurantes.orders drop column if exists captura_huella;

alter table restaurantes.orders
  add column if not exists captura_huella text check (captura_huella is null or captura_huella ~ '^[0-9a-f]{64}$');

create or replace function restaurantes.pedido_captura_registrar(
  p_organization_id uuid,
  p_order_id uuid,
  p_actor uuid,
  p_canal_captura text,
  p_huella text,
  p_indicaciones text,
  p_paga_con numeric,
  p_telefono text,
  p_consentimiento boolean,
  p_via text
) returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_o restaurantes.orders;
  v_consentimiento jsonb;
  v_bloqueado boolean;
  v_aviso boolean;
begin
  if auth.uid() is not null then
    raise exception 'pedido_captura_registrar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_actor is null or p_consentimiento is null then
    raise exception 'pedido_captura_registrar: faltan datos' using errcode = '22023';
  end if;
  if p_canal_captura is null or p_canal_captura not in ('llamada', 'mostrador', 'whatsapp_manual') then
    raise exception 'pedido_captura_registrar: canal de captura invalido' using errcode = '22023';
  end if;
  if p_huella is null or p_huella !~ '^[0-9a-f]{64}$' then
    raise exception 'pedido_captura_registrar: huella invalida' using errcode = '22023';
  end if;
  if p_paga_con is not null and (p_paga_con = 'NaN'::numeric or p_paga_con < 0 or p_paga_con > 100000) then
    raise exception 'pedido_captura_registrar: monto fuera de rango' using errcode = '22023';
  end if;

  select * into v_o from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id for update;
  if not found then
    raise exception 'pedido no encontrado' using errcode = 'P0404';
  end if;
  if not exists (
    select 1 from core.membership m
     where m.user_id = p_actor and m.organization_id = p_organization_id
       and m.vertical_role in ('owner', 'admin', 'staff')
       and (m.property_ids is null or v_o.property_id = any (m.property_ids))
  ) then
    raise exception 'pedido_captura_registrar: la persona no puede capturar en esta sucursal' using errcode = '42501';
  end if;
  if v_o.source <> 'admin' then
    raise exception 'pedido_captura_registrar: el pedido no es de captura manual' using errcode = '22023';
  end if;
  if v_o.canal_captura is not null then
    return jsonb_build_object('ya_registrado', true, 'aviso_whatsapp', coalesce(v_o.aviso_whatsapp, false), 'bloqueado_por_baja', false);
  end if;

  v_consentimiento := restaurantes.registrar_consentimiento_aviso(p_organization_id, v_o.property_id, p_telefono, p_consentimiento, p_via, p_order_id);
  v_bloqueado := coalesce((v_consentimiento ->> 'bloqueado_por_baja')::boolean, false);
  v_aviso := p_consentimiento and not v_bloqueado;
  if not v_bloqueado then
    -- La 091 toma a la persona de auth.uid(), que aquí es nulo: se anota quien preguntó. La evidencia del primer consentimiento solo se completa si es de ahora.
    update restaurantes.whatsapp_aviso_consentimiento c
       set capturado_por = p_actor,
           primer_capturado_por = case when c.primer_otorgado_en = now() then coalesce(c.primer_capturado_por, p_actor) else c.primer_capturado_por end
     where c.organization_id = p_organization_id
       and c.telefono_hash = encode(sha256(convert_to(p_telefono, 'UTF8')), 'hex');
  end if;

  update restaurantes.orders o
     set capturado_por = p_actor,
         canal_captura = p_canal_captura,
         captura_huella = p_huella,
         aviso_whatsapp = v_aviso,
         indicaciones_entrega = coalesce(o.indicaciones_entrega, nullif(left(btrim(coalesce(p_indicaciones, '')), 240), '')),
         paga_con = coalesce(o.paga_con, case when o.payment_method = 'efectivo' then round(p_paga_con, 2) end)
   where o.id = p_order_id and o.organization_id = p_organization_id;

  return jsonb_build_object('ya_registrado', false, 'aviso_whatsapp', v_aviso, 'bloqueado_por_baja', v_bloqueado);
end;
$$;

revoke all on function restaurantes.pedido_captura_registrar(uuid, uuid, uuid, text, text, text, numeric, text, boolean, text) from public, anon;
grant execute on function restaurantes.pedido_captura_registrar(uuid, uuid, uuid, text, text, text, numeric, text, boolean, text) to authenticated, service_role;
