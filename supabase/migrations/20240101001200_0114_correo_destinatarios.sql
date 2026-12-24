-- 0114 -- A quién se le escribe un correo de aviso: owner/admin con su preferencia REAL, en vez de inferirla por el número de notificaciones.
--
-- QUE HACE (aditivo, dos funciones de lectura; ninguna tabla nueva):
--   * core.correo_destinatarios(organización, tipos, sucursal, roles): correos de owner/admin (más los roles de vertical pedidos) que NO apagaron
--     ninguno de `tipos` en core.notification_preference y que tienen acceso a la sucursal, con cuántos correos de aviso se les encolaron en la
--     última hora (para el tope global por persona). Quien llama pide a la vez el tipo del evento (`restaurantes.handoff.sin_tomar`) y el del canal
--     (`restaurantes.correo.avisos_urgentes` o `restaurantes.correo.resumen_dia`): basta un apagado para no escribirle.
--   * core.correo_handoff_ya_escalado(organización, toma): true si esa conversación YA sale por la escalera de correos (0194 de restaurantes,
--     `avisos_correo_escalera`): evita dos correos por la misma espera.
--
-- Las dos preferencias de canal se guardan con core.set_notification_preference (restaurantes 043), que ya valida formato, vertical y permisos: sin fila =
-- encendido, igual que cualquier aviso.
--
-- Justificación de seguridad:
--  * SECURITY DEFINER porque la RLS de core.staff_user, core.notification_preference y restaurantes.messaging_outbox no deja a la sesión de sistema leer
--    esas filas. `search_path` fijo y tablas calificadas. Solo sesión de sistema (auth.uid() es NULL): a cualquier persona le responde 42501, así que
--    nadie obtiene por aquí correos ni preferencias de su equipo.
--  * Solo devuelve personas de la organización pedida; una organización demo o archivada devuelve cero filas. Tope de 200.
--  * El conteo solo mira correos encolados por organizaciones a las que pertenece esa persona y compara la huella de la llave, nunca el contenido.
--  * Sin EXECUTE para public ni anon; a authenticated porque el motor conecta siempre con ese rol. No escribe nada.
--
-- Compatibilidad con la base SIN migrar: el TypeScript atrapa 42883 en SAVEPOINT y NO manda el correo (sin esta función no se puede respetar la
-- preferencia); la campana sigue igual y la pantalla Avisos dice que el interruptor aún no está disponible.
-- Orden de despliegue: cualquiera. Requiere 0109 (archived_at), restaurantes 037, 043 y 194.
-- REVERSA: drop function if exists core.correo_handoff_ya_escalado(uuid, uuid); drop function if exists core.correo_destinatarios(uuid, text[], uuid, text[]);
create or replace function core.correo_destinatarios(p_organization_id uuid, p_tipos text[], p_property_id uuid default null, p_roles text[] default null)
returns table (email text, correos_ultima_hora integer)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'core.correo_destinatarios: solo la sesion de sistema (auth.uid() es NULL).' using errcode = '42501';
  end if;
  if p_organization_id is null or coalesce(cardinality(p_tipos), 0) = 0 or array_position(p_tipos, null) is not null then
    raise exception 'core.correo_destinatarios: organizacion y al menos un tipo son obligatorios.' using errcode = '22023';
  end if;
  return query
    select d.email,
           (select count(*)::integer
              from restaurantes.messaging_outbox o
             where o.organization_id in (select mm.organization_id from core.membership mm where mm.user_id = d.user_id)
               and o.channel = 'email'
               and o.event_type in ('aviso.duenio', 'resumen.dia', 'alerta.aviso_sin_atender')
               and o.created_at > now() - interval '1 hour'
               and right(o.dedupe_key, 16) = left(encode(sha256(convert_to(lower(d.email), 'UTF8')), 'hex'), 16))
    from (
      select distinct on (lower(su.email)) su.email::text as email, m.user_id
      from core.membership m
      join core.staff_user su on su.id = m.user_id
      join core.organization org on org.id = m.organization_id
      where m.organization_id = p_organization_id
        and org.archived_at is null
        and not exists (select 1 from restaurantes.demo_organization dm where dm.organization_id = p_organization_id)
        and coalesce(su.email, '') <> ''
        and (m.platform_role in ('owner', 'admin') or (p_roles is not null and m.vertical_role = any (p_roles)))
        and (p_property_id is null or m.property_ids is null or p_property_id = any (m.property_ids))
        and not exists (
          select 1 from core.notification_preference np
          where np.organization_id = m.organization_id and np.user_id = m.user_id and np.tipo = any (p_tipos) and np.enabled = false
        )
      order by lower(su.email), m.user_id
      limit 200
    ) d;
end;
$$;
revoke all on function core.correo_destinatarios(uuid, text[], uuid, text[]) from public, anon;
grant execute on function core.correo_destinatarios(uuid, text[], uuid, text[]) to authenticated;
comment on function core.correo_destinatarios(uuid, text[], uuid, text[]) is
  'Solo sistema: correos de owner/admin (y roles pedidos) que no apagaron ninguno de los tipos, con sus correos de aviso de la última hora.';

create or replace function core.correo_handoff_ya_escalado(p_organization_id uuid, p_handoff_id uuid)
returns boolean
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'core.correo_handoff_ya_escalado: solo la sesion de sistema (auth.uid() es NULL).' using errcode = '42501';
  end if;
  return exists (
    select 1
    from restaurantes.agent_runtime_settings s
    join restaurantes.conversation_handoff h on h.organization_id = s.organization_id and h.id = p_handoff_id
    join restaurantes.whatsapp_conversations w on w.id = h.conversation_id
    join restaurantes.callback_requests c on c.organization_id = s.organization_id
     and right(regexp_replace(c.customer_phone, '\D', '', 'g'), 10) = right(regexp_replace(w.phone, '\D', '', 'g'), 10)
    where s.organization_id = p_organization_id
      and s.cerebro_v2 and s.avisos_correo_escalera
      and c.resolved = false
      and c.created_at > now() - interval '24 hours'
      -- El de posible baja solo sale una vez (nivel 1) y nunca escala al dueño: no cubre la espera.
      and position('[posible baja' in coalesce(c.message, '')) = 0
  );
end;
$$;
revoke all on function core.correo_handoff_ya_escalado(uuid, uuid) from public, anon;
grant execute on function core.correo_handoff_ya_escalado(uuid, uuid) to authenticated;
comment on function core.correo_handoff_ya_escalado(uuid, uuid) is
  'Solo sistema: la conversación de esa toma ya sale por la escalera de correos de avisos (avisos_correo_escalera).';
