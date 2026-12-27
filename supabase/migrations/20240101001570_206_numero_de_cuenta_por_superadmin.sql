-- 206: el superadmin puede asignar el numero de WhatsApp que usa TODA la cuenta (restaurantes.whatsapp_channel_config).
--
-- Por que: el numero decide a que organizacion le llegan los mensajes. Desde el panel, un numero escrito a mano ya solo se guarda si Meta confirma que es de esa
-- organizacion; cuando no hay credencial con que comprobarlo lo asigna el superadmin. Por sucursal ya podia (core.whatsapp_meta_asignar_numero, 0090); faltaba el
-- caso de una cuenta con un solo numero.
--
-- No toca los numeros ya conectados: solo agrega una funcion.
--
-- Justificacion de seguridad:
--   * security definer con search_path fijo; core.superadmin_require_caller exige auth.uid() = p_caller_id, superadmin de plataforma real y sin rol restringido.
--   * Un numero que rutea a otra organizacion se rechaza (23505): aqui, por el UNIQUE de la tabla y por guard_whatsapp_phone_number_id (023/205).
--   * Rastro append-only en core.whatsapp_meta_evento (numero anterior y nuevo, sin secretos).
--   * EXECUTE solo a authenticated; revocado a public y anon.
--
-- Reversa: drop function restaurantes.whatsapp_asignar_numero_de_cuenta(uuid, uuid, text);
create or replace function restaurantes.whatsapp_asignar_numero_de_cuenta(p_caller_id uuid, p_organization_id uuid, p_phone_number_id text)
returns void
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_anterior text;
begin
  perform core.superadmin_require_caller(p_caller_id, 'whatsapp_asignar_numero_de_cuenta');
  if not exists (select 1 from core.organization o where o.id = p_organization_id and o.vertical = 'restaurantes') then
    raise exception 'whatsapp_asignar_numero_de_cuenta: la organizacion no existe' using errcode = 'P0002';
  end if;
  if p_phone_number_id is null or p_phone_number_id !~ '^[0-9]{5,32}$' then
    raise exception 'whatsapp_asignar_numero_de_cuenta: phone_number_id invalido (solo digitos, 5 a 32)' using errcode = '22023';
  end if;
  select w.phone_number_id into v_anterior from restaurantes.whatsapp_channel_config w where w.organization_id = p_organization_id for update;
  insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id)
  values (p_organization_id, p_phone_number_id)
  on conflict (organization_id) do update set phone_number_id = excluded.phone_number_id;
  insert into core.whatsapp_meta_evento (organization_id, credencial_id, evento, actor_user_id, detalle)
  values (p_organization_id, null, 'numero_asignado', p_caller_id,
          jsonb_build_object('phone_number_id', p_phone_number_id, 'numero_de_cuenta', true, 'numero_anterior', v_anterior));
end;
$$;
revoke all on function restaurantes.whatsapp_asignar_numero_de_cuenta(uuid, uuid, text) from public, anon;
grant execute on function restaurantes.whatsapp_asignar_numero_de_cuenta(uuid, uuid, text) to authenticated;
