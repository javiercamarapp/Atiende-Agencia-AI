-- 217 -- El turno de WhatsApp se contesta por tramos: el arrendamiento de la conversacion se comprueba y se renueva en cada uno.
--
-- Contexto: el turno del agente ya no corre dentro de una transaccion; entre un tramo y otro (mientras el modelo piensa) no hay ninguna conexion ni candado tomado. Lo que
-- sostiene «un solo turno a la vez» es el arrendamiento (`whatsapp_conversation_leases`: dueno y vencimiento). Un turno que se atraso puede haberlo perdido, y entonces no
-- debe guardar, encolar ni registrar nada mas.
--
-- QUE HACE (1 funcion nueva, 1 redefinida; 0 tablas):
--   1. restaurantes.renovar_turno_whatsapp(p_organization_id, p_phone_hash, p_owner, p_lease_seconds) -> boolean -- SOLO SISTEMA. true = el arrendamiento SIGUE siendo de
--      p_owner y se extendio; false = es de otro o ya se solto. Deja la fila bloqueada hasta que confirme el tramo que la llama: nadie puede tomar el turno entre la
--      comprobacion y lo que ese tramo escribe. Un arrendamiento vencido que nadie tomo sigue siendo de su dueno.
--   2. restaurantes.reclamar_turnos_whatsapp_huerfanos (ultima definicion: 192), misma firma y mismo cuerpo salvo dos exclusiones: los mensajes de la demo publica (no tienen a
--      quien contestar por WhatsApp) y los ecos de la app que no se pudieron guardar (los reintenta Meta; tomarlos aqui los daria por procesados sin guardarlos). Hace
--      falta porque el barredor ahora cubre a todas las organizaciones: ya ningun turno corre dentro de la transaccion que recibe el mensaje.
--
-- Compatibilidad: el codigo anterior sigue funcionando con la 217 aplicada (no cambia ninguna firma). El codigo nuevo funciona sin ella: si la funcion no existe (42883) da por
-- vigente el turno solo mientras no haya pasado la duracion del arrendamiento contada desde antes de tomarlo.
--
-- Justificacion de seguridad:
--   * SECURITY DEFINER con search_path fijo: el rol de la API no tiene GRANT sobre la tabla de arrendamientos y no lo necesita.
--   * Exige auth.uid() IS NULL (solo la sesion de sistema; una persona autenticada recibe 42501). `revoke` de public y anon; execute a `authenticated` (la sesion de sistema corre
--     con ese rol) y `service_role`.
--   * Solo toca la fila de la organizacion, el telefono (como hash) y el dueno que recibe: no crea, no lista y no revela arrendamientos ajenos.
--
-- REVERSA: drop function restaurantes.renovar_turno_whatsapp(uuid, text, text, integer) y volver a crear reclamar_turnos_whatsapp_huerfanos con el cuerpo de la 192.

create or replace function restaurantes.renovar_turno_whatsapp(
  p_organization_id uuid,
  p_phone_hash text,
  p_owner text,
  p_lease_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'renovar_turno_whatsapp es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 1 and 300 then
    return false;
  end if;
  update restaurantes.whatsapp_conversation_leases
     set locked_until = greatest(locked_until, clock_timestamp() + make_interval(secs => p_lease_seconds))
   where organization_id = p_organization_id
     and phone_hash = p_phone_hash
     and owner_message_id = p_owner;
  return found;
end;
$$;

revoke all on function restaurantes.renovar_turno_whatsapp(uuid, text, text, integer) from public, anon;
grant execute on function restaurantes.renovar_turno_whatsapp(uuid, text, text, integer) to authenticated, service_role;

create or replace function restaurantes.reclamar_turnos_whatsapp_huerfanos(p_organization_id uuid, p_todas boolean, p_limite integer)
returns table (organization_id uuid, message_id text, phone text, property_id uuid, phone_number_id text)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.reclamar_turnos_whatsapp_huerfanos: solo la sesion de sistema (auth.uid() es NULL).' using errcode = '42501';
  end if;
  return query
  with candidatos as (
    select e.message_id
    from restaurantes.whatsapp_inbound_events e
    where e.claimed_at >= now() - interval '10 minutes'
      and e.message_id not like 'demo-widget:%'
      and (p_organization_id is null or e.organization_id = p_organization_id)
      and (
        (e.status = 'processing' and e.claimed_at < now() - interval '90 seconds')
        or (
          e.status = 'failed'
          and e.attempts < 5
          and coalesce(e.last_error_class, '') not in ('RecepcionConEsperaFallo', 'ConversationBusy', 'HuerfanoSinConversacion', 'EcoAppFallo')
        )
      )
      and (
        coalesce(p_todas, false)
        or exists (select 1 from restaurantes.agent_runtime_settings s where s.organization_id = e.organization_id and s.cerebro_v2)
      )
    order by e.claimed_at
    limit least(greatest(coalesce(p_limite, 1), 1), 10)
    for update of e skip locked
  ),
  reclamados as (
    update restaurantes.whatsapp_inbound_events ev
    set status = 'processing', attempts = ev.attempts + 1, claimed_at = now(), last_error_class = null
    from candidatos c
    where ev.message_id = c.message_id
    returning ev.organization_id as org, ev.message_id as mid, ev.phone_hash as hash
  )
  select r.org, r.mid, conv.phone, conv.property_id, coalesce(b.phone_number_id, o.phone_number_id)
  from reclamados r
  left join lateral (
    select cv.phone, cv.property_id
    from restaurantes.whatsapp_conversations cv
    where cv.organization_id = r.org and encode(sha256(convert_to(cv.phone, 'UTF8')), 'hex') = r.hash
    order by cv.updated_at desc
    limit 1
  ) conv on true
  left join restaurantes.whatsapp_branch_channel b on b.property_id = conv.property_id
  left join restaurantes.whatsapp_channel_config o on o.organization_id = r.org;
end;
$$;

revoke all on function restaurantes.reclamar_turnos_whatsapp_huerfanos(uuid, boolean, integer) from public, anon;
-- authenticated: la sesion de sistema de la API (la funcion rechaza a todo staff con auth.uid() no nulo).
grant execute on function restaurantes.reclamar_turnos_whatsapp_huerfanos(uuid, boolean, integer) to authenticated, service_role;
