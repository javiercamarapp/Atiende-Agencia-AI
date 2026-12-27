-- 218 -- La comanda se manda al punto de venta SIN transaccion abierta: se reclama con dueno y vencimiento, y un envio sin respuesta lo revisa una persona.
--
-- Contexto: entre reclamar la comanda y guardar lo que contesto el punto de venta ya no hay conexion ni candado tomado. Dos consecuencias que la base debe sostener:
--   * Solo quien reclamo la comanda puede cerrar ese intento (`reclamo_token`).
--   * Si el proceso muere a la mitad nadie sabe si la comanda entro al punto de venta. Antes, al vencer el reclamo, se mandaba OTRA VEZ. Ahora pasa a `captura_manual` con
--     `ultimo_error = 'por_confirmar:sin_respuesta'`: una persona la busca en el punto de venta antes de capturarla. Nunca se reenvia sola.
--
-- QUE HACE (2 columnas nuevas, 3 funciones nuevas, 1 redefinida; 0 tablas, 0 estados nuevos):
--   1. pos_comanda_outbox.reclamo_token (dueno del intento en curso) y reclamo_vence_en (hasta cuando). Nulos fuera de `enviada`.
--   2. restaurantes.pos_comanda_reclamar_envio(p_id, p_limite, p_lease_seconds) -- toma solo comandas `pendiente`/`fallida` listas (nunca una `enviada`) y les pone dueno y
--      vencimiento. Respeta la bandera de la organizacion, igual que la 024.
--   3. restaurantes.pos_comanda_cerrar_envio(p_id, p_token, p_estado, p_folio, p_ultimo_error, p_proximo_intento) -> boolean -- false = ya no era de ese dueno.
--   4. restaurantes.pos_comanda_vencer_envios(p_limite) -- pasa a revision humana los envios vencidos y los devuelve para avisar. Corre aunque la bandera este apagada.
--   5. restaurantes.pos_comanda_reclamar (ultima definicion: 024), misma firma: ahora delega en 4 y 2. Es la que usa el codigo anterior; asi tampoco el reenvia.
--
-- Compatibilidad: el codigo anterior sigue funcionando con la 218 (firmas intactas; `pos_comanda_completar` no cambia). El codigo nuevo contra una base sin la 218 encola igual
-- y NO manda nada al punto de venta (42883 -> no hay nada reclamable): la comanda queda `pendiente`, visible en el panel.
--
-- Justificacion de seguridad:
--   * SECURITY DEFINER con search_path fijo: nadie tiene GRANT de escritura sobre el outbox (024) y no se agrega ninguno.
--   * Las tres exigen auth.uid() IS NULL (solo la sesion de sistema; una persona recibe 42501). `revoke` de public y anon; execute a `authenticated`, rol con el que corre
--     la sesion de sistema en este motor.
--   * Las columnas nuevas NO se agregan al GRANT SELECT por columna de la 024: el panel no puede leer el dueno del reclamo.
--
-- REVERSA: drop de las tres funciones nuevas, volver a crear pos_comanda_reclamar con el cuerpo de la 024 y quitar las dos columnas.

alter table restaurantes.pos_comanda_outbox
  add column if not exists reclamo_token uuid,
  add column if not exists reclamo_vence_en timestamptz;

create or replace function restaurantes.pos_comanda_reclamar_envio(
  p_id uuid default null,
  p_limite integer default 1,
  p_lease_seconds integer default 120
)
returns setof restaurantes.pos_comanda_outbox
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_comanda_reclamar_envio es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_limite is null or p_limite < 1 or p_limite > 200 then
    raise exception 'restaurantes.pos_comanda_reclamar_envio: limite invalido' using errcode = '22023';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'restaurantes.pos_comanda_reclamar_envio: lease invalido' using errcode = '22023';
  end if;

  return query
    update restaurantes.pos_comanda_outbox x
    set estado = 'enviada', intentos = x.intentos + 1, reclamada_en = now(), actualizado_en = now(),
        reclamo_token = gen_random_uuid(), reclamo_vence_en = now() + make_interval(secs => p_lease_seconds)
    where x.id in (
      select y.id from restaurantes.pos_comanda_outbox y
      join restaurantes.softrestaurant_config c on c.organization_id = y.organization_id and c.modo <> 'apagado'
      where (p_id is null or y.id = p_id)
        and y.estado in ('pendiente', 'fallida')
        and y.proximo_intento_en <= now()
      order by y.proximo_intento_en, y.creado_en
      limit p_limite
      for update of y skip locked
    )
    returning x.*;
end;
$$;

create or replace function restaurantes.pos_comanda_cerrar_envio(
  p_id uuid,
  p_token uuid,
  p_estado text,
  p_folio text,
  p_ultimo_error text,
  p_proximo_intento timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_filas integer;
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_comanda_cerrar_envio es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_token is null then
    raise exception 'restaurantes.pos_comanda_cerrar_envio: falta el dueno del reclamo' using errcode = '22023';
  end if;
  if p_estado is null or p_estado not in ('confirmada', 'fallida', 'captura_manual') then
    raise exception 'restaurantes.pos_comanda_cerrar_envio: estado destino invalido' using errcode = '22023';
  end if;
  if p_estado = 'confirmada' and (p_folio is null or btrim(p_folio) = '') then
    raise exception 'restaurantes.pos_comanda_cerrar_envio: una comanda confirmada requiere el folio del POS' using errcode = '22023';
  end if;
  if p_estado = 'fallida' and p_proximo_intento is null then
    raise exception 'restaurantes.pos_comanda_cerrar_envio: una comanda fallida requiere proximo intento' using errcode = '22023';
  end if;

  update restaurantes.pos_comanda_outbox x
  set estado = p_estado,
      folio = case when p_estado = 'confirmada' then left(p_folio, 100) else null end,
      ultimo_error = left(p_ultimo_error, 200),
      proximo_intento_en = case when p_estado = 'fallida' then p_proximo_intento else x.proximo_intento_en end,
      reclamada_en = null, reclamo_token = null, reclamo_vence_en = null,
      actualizado_en = now()
  where x.id = p_id and x.estado = 'enviada' and x.reclamo_token = p_token;
  get diagnostics v_filas = row_count;
  return v_filas > 0;
end;
$$;

create or replace function restaurantes.pos_comanda_vencer_envios(p_limite integer default 200)
returns setof restaurantes.pos_comanda_outbox
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_comanda_vencer_envios es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_limite is null or p_limite < 1 or p_limite > 200 then
    raise exception 'restaurantes.pos_comanda_vencer_envios: limite invalido' using errcode = '22023';
  end if;

  return query
    update restaurantes.pos_comanda_outbox x
    set estado = 'captura_manual', ultimo_error = 'por_confirmar:sin_respuesta',
        reclamada_en = null, reclamo_token = null, reclamo_vence_en = null, actualizado_en = now()
    where x.id in (
      select y.id from restaurantes.pos_comanda_outbox y
      where y.estado = 'enviada'
        -- Una comanda que reclamo el codigo anterior no trae vencimiento: vale el de siempre (120 s).
        and coalesce(y.reclamo_vence_en, y.reclamada_en + interval '120 seconds') < now()
      order by y.reclamada_en
      limit p_limite
      for update of y skip locked
    )
    returning x.*;
end;
$$;

create or replace function restaurantes.pos_comanda_reclamar(
  p_id uuid default null,
  p_limite integer default 10,
  p_lease_seconds integer default 120
)
returns setof restaurantes.pos_comanda_outbox
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_comanda_reclamar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  perform restaurantes.pos_comanda_vencer_envios();
  return query select * from restaurantes.pos_comanda_reclamar_envio(p_id, p_limite, p_lease_seconds);
end;
$$;

revoke all on function restaurantes.pos_comanda_reclamar_envio(uuid, integer, integer) from public, anon;
revoke all on function restaurantes.pos_comanda_cerrar_envio(uuid, uuid, text, text, text, timestamptz) from public, anon;
revoke all on function restaurantes.pos_comanda_vencer_envios(integer) from public, anon;
revoke all on function restaurantes.pos_comanda_reclamar(uuid, integer, integer) from public, anon;
grant execute on function restaurantes.pos_comanda_reclamar_envio(uuid, integer, integer) to authenticated;
grant execute on function restaurantes.pos_comanda_cerrar_envio(uuid, uuid, text, text, text, timestamptz) to authenticated;
grant execute on function restaurantes.pos_comanda_vencer_envios(integer) to authenticated;
grant execute on function restaurantes.pos_comanda_reclamar(uuid, integer, integer) to authenticated;
