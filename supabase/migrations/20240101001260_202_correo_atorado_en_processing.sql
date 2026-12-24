-- 202: rescate de correos atorados en `processing`.
--
-- Por que: el claim de correo no anotaba `claimed_at`. Si la funcion moria despues de reclamar, la fila quedaba en `processing` para siempre: ni el claim
-- (solo tomaba pending/failed) ni el mantenimiento diario (`core._desatascar_outbox_colgados` exige `claimed_at`) podian rescatarla.
--
-- Copia exacta de la ultima definicion (0031: equidad por organizacion y espera creciente 60 s * 2^(n-1), que se CONSERVAN). Cambios:
--   * claim_email_outbox_batch: escribe `claimed_at`; vuelve a tomar un `processing` con mas de 30 min (la funcion vive 60 s: nadie lo esta enviando). Se
--     rescata en minutos y no solo una vez al dia porque Resend recuerda la llave de idempotencia (id de la fila) 24 h: dentro de ese plazo un reenvio no
--     duplica el correo. Un atorado en su intento 5 pasa a `dead`, sin reenvio.
--   * complete_email_outbox_job: limpia `claimed_at`. Ya escribia `next_attempt_at` desde la 0031.
--   * Con `claimed_at` presente, el mantenimiento diario tambien los ve, sin tocar su funcion.
--
-- Seguridad: sin cambios. Ambas `security definer` con search_path fijo y SOLO sesion de sistema (`auth.uid()` no nulo -> 42501). Mismos permisos.
-- Compatible hacia atras: mismas firmas; el codigo no depende de esta migracion.
-- Reversa: volver a crear ambas funciones con el texto de la 0031.
create or replace function restaurantes.claim_email_outbox_batch(p_limit integer default 25)
returns setof restaurantes.messaging_outbox
language plpgsql
security definer
set search_path = restaurantes
as $$
begin
  if auth.uid() is not null then
    raise exception 'claim_email_outbox_batch es solo para la sesión de sistema' using errcode = '42501';
  end if;

  -- Ultimo intento que nunca se cerro: no se reenvia, queda sin entregar para que una persona lo decida.
  update restaurantes.messaging_outbox
  set status = 'dead', claimed_at = null, last_error_class = coalesce(last_error_class, 'atorado_en_ultimo_intento')
  where id in (
    select e.id from restaurantes.messaging_outbox e
    where e.channel = 'email' and e.status = 'processing' and e.attempts >= 5
      and e.claimed_at < now() - interval '30 minutes'
    for update skip locked
  );

  return query
    update restaurantes.messaging_outbox
    set status = 'processing', attempts = attempts + 1, claimed_at = now()
    where id in (
      select l.id from restaurantes.messaging_outbox l
      join (
        select c.id, c.turno, c.created_at from (
          select e.id, e.created_at,
                 row_number() over (partition by e.organization_id order by e.created_at, e.id) as turno
          from restaurantes.messaging_outbox e
          where e.channel = 'email'
            and e.attempts < 5
            and (
              (e.status in ('pending', 'failed') and e.next_attempt_at <= now())
              or (e.status = 'processing' and e.claimed_at < now() - interval '30 minutes')
            )
        ) c
        order by c.turno, c.created_at, c.id
        limit greatest(p_limit, 0) * 3
      ) elegidos on elegidos.id = l.id
      where l.channel = 'email'
        and l.attempts < 5
        and (
          (l.status in ('pending', 'failed') and l.next_attempt_at <= now())
          or (l.status = 'processing' and l.claimed_at < now() - interval '30 minutes')
        )
      order by elegidos.turno, elegidos.created_at, l.id
      limit greatest(p_limit, 0)
      for update of l skip locked
    )
    returning *;
end;
$$;

create or replace function restaurantes.complete_email_outbox_job(
  p_id uuid,
  p_status text,
  p_error text default null
) returns void
language plpgsql
security definer
set search_path = restaurantes
as $$
begin
  if auth.uid() is not null then
    raise exception 'complete_email_outbox_job es solo para la sesión de sistema' using errcode = '42501';
  end if;
  if p_status not in ('sent', 'failed', 'dead') then
    raise exception 'invalid email outbox completion status: %', p_status;
  end if;
  update restaurantes.messaging_outbox
  set status = p_status,
      claimed_at = null,
      last_error_class = left(p_error, 120),
      next_attempt_at = case
        when p_status = 'failed' then now() + make_interval(secs => core.outbox_backoff_seconds(attempts))
        else next_attempt_at
      end
  where id = p_id and channel = 'email';
end;
$$;

-- Los mismos permisos que tenian (create or replace los conserva; se reafirman para que la migracion sea autocontenida).
revoke all on function restaurantes.claim_email_outbox_batch(integer) from public, anon;
revoke all on function restaurantes.complete_email_outbox_job(uuid, text, text) from public, anon;
grant execute on function restaurantes.claim_email_outbox_batch(integer) to authenticated, service_role;
grant execute on function restaurantes.complete_email_outbox_job(uuid, text, text) to authenticated, service_role;

-- Atorados de antes (sin `claimed_at` no se sabe desde cuando ni si salieron): a `dead`, nunca a reenvio automatico. Un envio en curso no se ve afectado:
-- su reclamo aun no esta confirmado y la fila sigue bloqueada por el.
update restaurantes.messaging_outbox
set status = 'dead', last_error_class = coalesce(last_error_class, 'atorado_antes_de_202')
where channel = 'email' and status = 'processing' and claimed_at is null and created_at < now() - interval '1 hour';
