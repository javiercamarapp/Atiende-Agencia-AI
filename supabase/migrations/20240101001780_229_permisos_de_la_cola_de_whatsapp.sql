-- 229 -- Envío de WhatsApp: vuelve a dejar los permisos y las guardas de la cola tal como los define la 015.
--
-- POR QUÉ: en producción la 015 figura como aplicada, pero las cuatro funciones que sacan los mensajes de `messaging_outbox` se quedaron sin permiso para `authenticated` (el rol con
-- el que trabaja la API, también en sesión de sistema) y tres seguían con el cuerpo de la 007, sin guarda. El envío fallaba en cada pasada con «permission denied»: con un número
-- conectado no habría salido ningún aviso. Se encontró comparando producción con una base armada desde cero (28-dic-2026).
--
-- QUÉ HACE: en una base correcta, nada (mismo cuerpo y mismos permisos). `claim_messaging_outbox_batch` no se redefine: su última versión es la de la 0031.
--
-- Justificación de seguridad: las cuatro son solo para la sesión de sistema; con `auth.uid()` presente lanzan 42501. `anon` y `public` siguen sin permiso.
--
-- ORDEN DE DESPLIEGUE: indistinto. Prueba: scripts/verify-outbox-grants/.
--
-- REVERSA: no aplica; quitar los permisos detiene el envío de WhatsApp.

create or replace function restaurantes.complete_messaging_outbox_sent(p_id uuid) returns void
language plpgsql security definer set search_path = restaurantes as $$
begin
  if auth.uid() is not null then
    raise exception 'complete_messaging_outbox_sent es solo para la sesión de sistema' using errcode = '42501';
  end if;
  update restaurantes.messaging_outbox set status = 'sent', sent_at = now()
  where id = p_id and status = 'processing';
end;
$$;

create or replace function restaurantes.complete_messaging_outbox_retry(
  p_id uuid, p_attempts integer, p_error_class text, p_next_attempt_at timestamptz
) returns void
language plpgsql security definer set search_path = restaurantes as $$
begin
  if auth.uid() is not null then
    raise exception 'complete_messaging_outbox_retry es solo para la sesión de sistema' using errcode = '42501';
  end if;
  update restaurantes.messaging_outbox
  set status = 'pending', attempts = p_attempts, last_error_class = left(p_error_class, 120), next_attempt_at = p_next_attempt_at, claimed_at = null
  where id = p_id and status = 'processing';
end;
$$;

create or replace function restaurantes.complete_messaging_outbox_dead(
  p_id uuid, p_attempts integer, p_error_class text
) returns void
language plpgsql security definer set search_path = restaurantes as $$
begin
  if auth.uid() is not null then
    raise exception 'complete_messaging_outbox_dead es solo para la sesión de sistema' using errcode = '42501';
  end if;
  update restaurantes.messaging_outbox
  set status = 'dead', attempts = p_attempts, last_error_class = left(p_error_class, 120), claimed_at = null
  where id = p_id and status = 'processing';
end;
$$;

revoke all on function restaurantes.claim_messaging_outbox_batch(integer, integer) from public, anon;
revoke all on function restaurantes.complete_messaging_outbox_sent(uuid) from public, anon;
revoke all on function restaurantes.complete_messaging_outbox_retry(uuid, integer, text, timestamptz) from public, anon;
revoke all on function restaurantes.complete_messaging_outbox_dead(uuid, integer, text) from public, anon;
grant execute on function restaurantes.claim_messaging_outbox_batch(integer, integer) to authenticated;
grant execute on function restaurantes.complete_messaging_outbox_sent(uuid) to authenticated;
grant execute on function restaurantes.complete_messaging_outbox_retry(uuid, integer, text, timestamptz) to authenticated;
grant execute on function restaurantes.complete_messaging_outbox_dead(uuid, integer, text) to authenticated;
