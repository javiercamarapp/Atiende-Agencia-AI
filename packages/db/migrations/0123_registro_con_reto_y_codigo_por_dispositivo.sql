-- 0123 -- El registro abierto cuenta contra el cupo comun solo lo que trae un reto resuelto, y los codigos del repartidor pertenecen al dispositivo que los pidio.
--
-- QUE HACE (aditivo):
--   A. core.registro_autoservicio_solicitud.reto_hash + core.registro_autoservicio_solicitar de 11 argumentos: exige la huella del reto que la API ya verifico
--      (firmado por el servidor, de un solo uso: indice unico) y el cupo por hora cuenta solo esas filas, por separado para correo y Google. Los topes por
--      origen y por correo de la 0077 no cambian. La de 10 argumentos se conserva igual para el codigo anterior.
--   B. Acceso del repartidor con celular (0059, 0120):
--      * core.chofer_login_codigo.dispositivo_hash y core.chofer_login_evento.{dispositivo_hash, conocido}: huella (HMAC) del navegador que pidio el codigo.
--      * Un codigo solo lo gasta o lo valida el dispositivo que lo pidio, y pedir uno desde otro dispositivo no invalida el del primero: el indice «un
--        pendiente por persona» pasa a «uno por persona y dispositivo».
--      * core.chofer_login_puede_solicitar_dispositivo: codigos equivocados, codigos agotados y solicitudes cuentan contra el dispositivo. Los dispositivos que
--        nunca han entrado con ese numero comparten ademas un tope por numero (acota los mensajes y los intentos totales); uno que ya entro no depende de el.
--      * core.chofer_login_telefono.{pausa_en, pausa_levantada_en}, core.chofer_login_levantar_pausa y core.chofer_login_pausas: quien gestiona al
--        repartidor ve la pausa de su numero y la quita.
--      Las funciones anteriores (sin dispositivo) quedan como envoltorio: solo ven codigos sin dispositivo.
--
-- Justificacion de seguridad:
--   * Todas son SECURITY DEFINER con search_path fijo, sin SQL dinamico, revocadas a public y anon. EXECUTE para authenticated porque la sesion de sistema
--     corre con ese rol; las de sistema exigen auth.uid() nulo (42501). levantar_pausa y pausas exigen una persona con core.chofer_login_puede_gestionar, y el
--     disparador de la 0121 sigue comprobando el alcance por sucursal en la escritura.
--   * Las tablas siguen sin policies ni GRANT. Solo se guardan huellas: ni el telefono en la auditoria, ni la galleta, ni el reto en claro.
--   * El resultado no depende de que el numero tenga cuenta: los topes se cuentan igual y la marca de pausa es el mismo UPDATE con cero o una fila.
--
-- Compatibilidad: el codigo nuevo cae a las funciones anteriores (42883) si falta esta migracion, y el anterior sigue funcionando con ella. Cualquier orden.
--
-- REVERSA: drop function de las nuevas (firmas abajo); volver a crear chofer_login_emitir(5) y chofer_login_reservar_intento(1) de la 0059; invalidar los codigos
--   pendientes; drop index chofer_login_codigo_un_pendiente_disp y crear chofer_login_codigo_un_pendiente (0059); las columnas pueden quedarse.

-- ---------------------------------------------------------------------------------------------------------------
-- A. Registro
-- ---------------------------------------------------------------------------------------------------------------
alter table core.registro_autoservicio_solicitud
  add column reto_hash text check (reto_hash is null or reto_hash ~ '^[0-9a-f]{64}$');
create unique index registro_autoservicio_reto_unico on core.registro_autoservicio_solicitud (reto_hash) where reto_hash is not null;

create function core.registro_autoservicio_solicitar(
  p_vertical text,
  p_metodo text,
  p_correo text,
  p_nombre_negocio text,
  p_nombre_sucursal text,
  p_nombre_completo text,
  p_zona_horaria text,
  p_token_hash text,
  p_origen_hash text,
  p_ttl_minutos integer,
  p_reto_hash text
)
returns uuid
language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_correo text := nullif(lower(btrim(coalesce(p_correo, ''))), '');
  v_zona text := nullif(btrim(coalesce(p_zona_horaria, '')), '');
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'registro_autoservicio_solicitar: solo la sesion de sistema' using errcode = '42501';
  end if;
  if p_reto_hash is null or p_reto_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'registro_autoservicio_solicitar: falta el reto resuelto' using errcode = '22023';
  end if;
  if p_vertical is distinct from 'restaurantes' then
    raise exception 'registro_autoservicio_solicitar: vertical no soportada' using errcode = '22023';
  end if;
  if p_metodo is null or p_metodo not in ('correo', 'google') then
    raise exception 'registro_autoservicio_solicitar: metodo invalido' using errcode = '22023';
  end if;
  if p_metodo = 'correo' and (v_correo is null or v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then
    raise exception 'registro_autoservicio_solicitar: correo invalido' using errcode = '22023';
  end if;
  if p_metodo = 'google' then
    v_correo := null;
  end if;
  if char_length(btrim(coalesce(p_nombre_negocio, ''))) not between 2 and 120
     or char_length(btrim(coalesce(p_nombre_sucursal, ''))) not between 2 and 120
     or char_length(btrim(coalesce(p_nombre_completo, ''))) not between 2 and 120 then
    raise exception 'registro_autoservicio_solicitar: los nombres deben tener entre 2 y 120 caracteres' using errcode = '22023';
  end if;
  if v_zona is not null and not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_zona) then
    raise exception 'registro_autoservicio_solicitar: zona horaria IANA invalida' using errcode = '22023';
  end if;
  if p_token_hash is null or char_length(p_token_hash) < 32 or p_origen_hash is null or char_length(p_origen_hash) < 16 then
    raise exception 'registro_autoservicio_solicitar: token u origen invalido' using errcode = '22023';
  end if;
  if p_ttl_minutos is null or p_ttl_minutos < 5 or p_ttl_minutos > 60 then
    raise exception 'registro_autoservicio_solicitar: vigencia fuera de rango' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('core.registro_autoservicio', 0));
  delete from core.registro_autoservicio_solicitud s where s.created_at < now() - interval '30 days';

  if exists (select 1 from core.registro_autoservicio_solicitud s where s.reto_hash = p_reto_hash) then
    raise exception 'registro_autoservicio_solicitar: el reto ya se uso' using errcode = '55000';
  end if;
  -- Primero lo que depende solo de quien pide; el cupo comun va al final y no lo gasta quien ya topo por su cuenta.
  if (select count(*) from core.registro_autoservicio_solicitud s
       where s.origen_hash = p_origen_hash and s.created_at > now() - interval '24 hours') >= 10
     or (select count(*) from core.registro_autoservicio_solicitud s
       where s.origen_hash = p_origen_hash and s.organization_id is not null and s.consumed_at > now() - interval '24 hours') >= 3 then
    raise exception 'registro_autoservicio_solicitar: demasiados registros desde esta conexion' using errcode = '54000';
  end if;
  if v_correo is not null and (select count(*) from core.registro_autoservicio_solicitud s
       where s.correo = v_correo and s.consumed_at is null and s.expires_at > now()) >= 3 then
    raise exception 'registro_autoservicio_solicitar: ya hay enlaces vigentes para este correo' using errcode = '54000';
  end if;
  -- Cortacircuitos: solo solicitudes con reto, y cada metodo con el suyo (agotar uno no cierra el otro).
  if (select count(*) from core.registro_autoservicio_solicitud s
       where s.reto_hash is not null and s.metodo = p_metodo and s.created_at > now() - interval '1 hour') >= 1000 then
    raise exception 'registro_autoservicio_solicitar: demasiados registros en la plataforma; intenta mas tarde' using errcode = '54000';
  end if;

  insert into core.registro_autoservicio_solicitud
    (vertical, metodo, correo, nombre_negocio, nombre_sucursal, nombre_completo, zona_horaria, token_hash, origen_hash, expires_at, reto_hash)
  values
    (p_vertical, p_metodo, v_correo, btrim(p_nombre_negocio), btrim(p_nombre_sucursal), btrim(p_nombre_completo), v_zona, p_token_hash,
     p_origen_hash, now() + make_interval(mins => p_ttl_minutos), p_reto_hash)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function core.registro_autoservicio_solicitar(text, text, text, text, text, text, text, text, text, integer, text) from public, anon;
grant execute on function core.registro_autoservicio_solicitar(text, text, text, text, text, text, text, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- B. Acceso del repartidor
-- ---------------------------------------------------------------------------------------------------------------
alter table core.chofer_login_codigo
  add column dispositivo_hash text check (dispositivo_hash is null or dispositivo_hash ~ '^[0-9a-f]{64}$');
alter table core.chofer_login_evento
  add column dispositivo_hash text check (dispositivo_hash is null or dispositivo_hash ~ '^[0-9a-f]{64}$'),
  add column conocido boolean not null default false;
alter table core.chofer_login_telefono
  add column pausa_en timestamptz,
  add column pausa_levantada_en timestamptz;

create unique index chofer_login_codigo_un_pendiente_disp on core.chofer_login_codigo (staff_user_id, coalesce(dispositivo_hash, '')) where estado = 'pendiente';
drop index core.chofer_login_codigo_un_pendiente;
create index chofer_login_evento_disp_idx on core.chofer_login_evento (telefono_hash, dispositivo_hash, tipo, created_at);

-- Tope por dispositivo y, para dispositivos que nunca han entrado con ese numero, tope compartido por numero. Mismos valores de retorno que
-- core.chofer_login_puede_solicitar. `p_telefono` solo se usa para la pausa del numero registrado: nunca se guarda en la auditoria.
create function core.chofer_login_puede_solicitar_dispositivo(
  p_telefono text, p_telefono_hash text, p_ip_hash text, p_dispositivo_hash text, p_max_telefono int, p_max_ip int, p_ventana_segundos int, p_bloqueo_segundos int
) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  -- Dispositivos desconocidos, sumados: por ventana y por dia. Cada codigo admite 5 intentos, asi que el dia acota a 100 los intentos de todos ellos.
  c_comun_ventana constant int := 8;
  c_comun_dia constant int := 20;
  c_fallos_dia constant int := 30;
  v_desde timestamptz;
  v_conocido boolean;
  v_propias int;
  v_ip int := 0;
  v_fallos int;
  v_agotados int;
  v_comun boolean := false;
  v_resultado text := 'ok';
begin
  if auth.uid() is not null then
    raise exception 'chofer_login_puede_solicitar_dispositivo: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_dispositivo_hash is null or p_max_telefono < 1 or p_max_ip < 1 or p_ventana_segundos < 1 or p_bloqueo_segundos < 1 then
    raise exception 'parametros de limite invalidos' using errcode = '22023';
  end if;
  -- Higiene acotada. Lo que dice que un dispositivo ya entro con ese numero se conserva 180 dias.
  delete from core.chofer_login_evento where id in (
    select id from core.chofer_login_evento where created_at < now() - interval '30 days' and (tipo <> 'verificacion_ok' or created_at < now() - interval '180 days') limit 50);
  perform pg_advisory_xact_lock(hashtextextended(p_telefono_hash, 0));

  select max(t.pausa_levantada_en) into v_desde from core.chofer_login_telefono t where t.telefono_e164 = p_telefono;
  v_desde := coalesce(v_desde, '-infinity'::timestamptz);
  v_conocido := exists (select 1 from core.chofer_login_evento e
    where e.telefono_hash = p_telefono_hash and e.dispositivo_hash = p_dispositivo_hash and e.tipo = 'verificacion_ok');

  select count(*) filter (where e.tipo in ('solicitud', 'solicitud_bloqueada') and e.created_at > now() - make_interval(secs => p_ventana_segundos)),
         count(*) filter (where e.tipo in ('verificacion_fallo', 'codigo_agotado') and e.created_at > now() - interval '24 hours'),
         count(*) filter (where e.tipo = 'codigo_agotado' and e.created_at > now() - make_interval(secs => p_bloqueo_segundos))
    into v_propias, v_fallos, v_agotados
    from core.chofer_login_evento e
   where e.telefono_hash = p_telefono_hash and e.dispositivo_hash = p_dispositivo_hash and e.created_at > v_desde;
  if p_ip_hash is not null then
    select count(*) into v_ip from core.chofer_login_evento e
     where e.ip_hash = p_ip_hash and e.tipo in ('solicitud', 'solicitud_bloqueada') and e.created_at > now() - make_interval(secs => p_ventana_segundos);
  end if;
  if not v_conocido then
    select count(*) filter (where e.created_at > now() - make_interval(secs => p_ventana_segundos)) >= c_comun_ventana or count(*) >= c_comun_dia
      into v_comun
      from core.chofer_login_evento e
     where e.telefono_hash = p_telefono_hash and e.tipo = 'solicitud' and not e.conocido
       and e.created_at > greatest(v_desde, now() - interval '24 hours');
  end if;

  if v_propias >= p_max_telefono or v_ip >= p_max_ip or v_fallos >= c_fallos_dia or v_comun then
    v_resultado := 'limitado';
  elsif v_agotados >= 2 then
    v_resultado := 'bloqueado';
  end if;
  -- Lo que ve el encargado: el numero topo para dispositivos nuevos, o el dispositivo de siempre se equivoco demasiado.
  update core.chofer_login_telefono t set pausa_en = now()
   where t.telefono_e164 = p_telefono and (v_comun or (v_conocido and (v_agotados >= 2 or v_fallos >= c_fallos_dia)));

  insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash, dispositivo_hash, conocido)
  values (case v_resultado when 'ok' then 'solicitud' when 'limitado' then 'solicitud_limitada' else 'solicitud_bloqueada' end,
          p_telefono_hash, p_ip_hash, p_dispositivo_hash, v_conocido);
  return v_resultado;
end;
$$;
revoke all on function core.chofer_login_puede_solicitar_dispositivo(text, text, text, text, int, int, int, int) from public, anon;
grant execute on function core.chofer_login_puede_solicitar_dispositivo(text, text, text, text, int, int, int, int) to authenticated;

create function core.chofer_login_registrar_evento(p_tipo text, p_telefono_hash text, p_ip_hash text, p_staff_user_id uuid, p_organization_id uuid, p_dispositivo_hash text)
returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'chofer_login_registrar_evento: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  insert into core.chofer_login_evento (tipo, telefono_hash, ip_hash, staff_user_id, organization_id, dispositivo_hash)
  values (p_tipo, p_telefono_hash, p_ip_hash, p_staff_user_id, p_organization_id, p_dispositivo_hash);
end;
$$;
revoke all on function core.chofer_login_registrar_evento(text, text, text, uuid, uuid, text) from public, anon;
grant execute on function core.chofer_login_registrar_evento(text, text, text, uuid, uuid, text) to authenticated;

-- Emite un codigo para UN dispositivo: reemplaza el pendiente de ese dispositivo y deja vivos los demas.
create function core.chofer_login_emitir(p_user_id uuid, p_organization_id uuid, p_code_hash text, p_code_salt text, p_ttl_segundos int, p_dispositivo_hash text)
returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'chofer_login_emitir: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if not core.chofer_login_es_elegible(p_user_id, p_organization_id) then return null; end if;
  if p_ttl_segundos is null or p_ttl_segundos < 1 or p_ttl_segundos > 600 then
    raise exception 'chofer_login_emitir: vigencia entre 1 segundo y 10 minutos' using errcode = '22023';
  end if;
  update core.chofer_login_codigo set estado = 'invalidado', motivo_cierre = 'reemplazado'
    where staff_user_id = p_user_id and estado = 'pendiente' and dispositivo_hash is not distinct from p_dispositivo_hash;
  insert into core.chofer_login_codigo (staff_user_id, organization_id, code_hash, code_salt, expires_at, dispositivo_hash)
  values (p_user_id, p_organization_id, p_code_hash, p_code_salt, now() + make_interval(secs => p_ttl_segundos), p_dispositivo_hash)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function core.chofer_login_emitir(uuid, uuid, text, text, int, text) from public, anon;
grant execute on function core.chofer_login_emitir(uuid, uuid, text, text, int, text) to authenticated;

create or replace function core.chofer_login_emitir(p_user_id uuid, p_organization_id uuid, p_code_hash text, p_code_salt text, p_ttl_segundos int)
returns uuid
language sql security definer set search_path = core, pg_temp
as $$ select core.chofer_login_emitir(p_user_id, p_organization_id, p_code_hash, p_code_salt, p_ttl_segundos, null::text); $$;

-- Reserva UN intento del codigo de ESE dispositivo. Sin codigo propio no devuelve nada y no toca el de nadie mas.
create function core.chofer_login_reservar_intento(p_telefono text, p_dispositivo_hash text)
returns table (codigo_id uuid, user_id uuid, organization_id uuid, code_hash text, code_salt text, intentos smallint)
language plpgsql security definer set search_path = core, pg_temp
as $$
declare
  v_user uuid;
  v_c core.chofer_login_codigo;
begin
  if auth.uid() is not null then
    raise exception 'chofer_login_reservar_intento: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  select r.user_id into v_user from core.chofer_login_resolver(p_telefono) r;
  if v_user is null then return; end if;

  update core.chofer_login_codigo cc set intentos = cc.intentos + 1
    where cc.staff_user_id = v_user and cc.estado = 'pendiente' and cc.dispositivo_hash is not distinct from p_dispositivo_hash
      and cc.expires_at > now() and cc.intentos < 5
    returning cc.* into v_c;
  if not found then
    update core.chofer_login_codigo cc set estado = 'expirado', motivo_cierre = 'expirado'
      where cc.staff_user_id = v_user and cc.estado = 'pendiente' and cc.expires_at <= now();
    update core.chofer_login_codigo cc set estado = 'invalidado', motivo_cierre = 'intentos'
      where cc.staff_user_id = v_user and cc.estado = 'pendiente' and cc.intentos >= 5;
    return;
  end if;
  return query select v_c.id, v_c.staff_user_id, v_c.organization_id, v_c.code_hash, v_c.code_salt, v_c.intentos;
end;
$$;
revoke all on function core.chofer_login_reservar_intento(text, text) from public, anon;
grant execute on function core.chofer_login_reservar_intento(text, text) to authenticated;

create or replace function core.chofer_login_reservar_intento(p_telefono text)
returns table (codigo_id uuid, user_id uuid, organization_id uuid, code_hash text, code_salt text, intentos smallint)
language sql security definer set search_path = core, pg_temp
as $$ select * from core.chofer_login_reservar_intento(p_telefono, null::text); $$;

-- Quien gestiona al repartidor quita la pausa de su numero: los topes por numero y por dispositivo vuelven a contar desde ahora.
create function core.chofer_login_levantar_pausa(p_organization_id uuid, p_target_user_id uuid)
returns boolean
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'chofer_login_levantar_pausa: requiere sesion autenticada' using errcode = '42501';
  end if;
  if not core.chofer_login_puede_gestionar(p_organization_id) then
    raise exception 'tu rol no alcanza para quitar la pausa del acceso de un repartidor' using errcode = 'P0001';
  end if;
  update core.chofer_login_telefono t set pausa_en = null, pausa_levantada_en = now()
   where t.organization_id = p_organization_id and t.user_id = p_target_user_id;
  return found;
end;
$$;
revoke all on function core.chofer_login_levantar_pausa(uuid, uuid) from public, anon;
grant execute on function core.chofer_login_levantar_pausa(uuid, uuid) to authenticated;

create function core.chofer_login_pausas(p_organization_id uuid)
returns table (user_id uuid)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  if not core.chofer_login_puede_gestionar(p_organization_id) then
    raise exception 'tu rol no alcanza para ver los telefonos de acceso' using errcode = 'P0001';
  end if;
  return query select t.user_id from core.chofer_login_telefono t
    where t.organization_id = p_organization_id and t.pausa_en > now() - interval '24 hours';
end;
$$;
revoke all on function core.chofer_login_pausas(uuid) from public, anon;
grant execute on function core.chofer_login_pausas(uuid) to authenticated;
