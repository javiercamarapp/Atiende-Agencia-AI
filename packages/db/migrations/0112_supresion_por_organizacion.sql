-- Lista de supresion POR ORGANIZACION (core.supresion_contacto_organizacion). Endurecimiento / defensa en profundidad.
--
-- Contexto: la lista de plataforma (core.supresion_contacto, 0043) es GLOBAL: una baja ahi detiene los avisos proactivos de TODAS las
-- organizaciones a ese contacto. Eso es correcto cuando el evento (BAJA / ALTA) lo atestigua la plataforma: su propia app de Meta firma el
-- webhook y el remitente esta autenticado por Meta. Con credenciales por organizacion (0090) un webhook tambien puede venir firmado con el
-- secreto de la app PROPIA de una organizacion; esa firma prueba que el evento viene de esa organizacion, no que el remitente declarado sea
-- real. Un evento asi no debe poder cambiar una lista que afecta a las demas organizaciones.
--
-- Regla desde esta migracion (la aplica el API): un evento firmado con la app de una organizacion escribe SOLO en esta tabla, acotada a ESA
-- organizacion; la lista global solo cambia con eventos firmados por la app de plataforma (o por el superadmin). El despachador consulta las
-- dos: suprimido = esta en la global O esta en la de la organizacion que envia.
--
-- Solo guarda bajas VOLUNTARIAS (BAJA / ALTA por mensaje). Quejas, rebotes, ARCO y "no contactar" siguen en la lista global.
-- Igual que 0043, nunca se guarda el valor en claro: solo `valor_hash` (SHA-256 en hex con el prefijo de dominio que calcula el API).
--
-- Justificacion de seguridad (cada tabla/funcion/GRANT trae su razon):
--   * core.supresion_contacto_organizacion: RLS habilitado SIN policies y REVOKE ALL a public, anon y authenticated => ningun rol de la
--     aplicacion lee ni escribe directo (mismo modelo de 0043). `organization_id` es NOT NULL y forma parte de la llave: una fila de una
--     organizacion nunca responde por otra. `on delete cascade`: al borrar la organizacion se va su lista.
--   * core.registrar_supresion_organizacion / core.reactivar_supresion_organizacion: solo-sistema (auth.uid() is null, 42501 si no). Razon:
--     las llama el webhook entrante, que corre sin sesion de usuario y pasa la organizacion que resolvio del numero FIRMADO, nunca un valor
--     del cuerpo; una sesion de staff con auth.uid() real no debe poder fabricar ni borrar bajas de clientes. Idempotentes. Devuelven solo
--     boolean. GRANT solo a `authenticated` (rol bajo el que corre withAppSession, con o sin auth.uid()); nada a anon.
--   * core.esta_suprimido_en_organizacion: solo-sistema por la misma razon (la consulta el despachador). Boolean puro: no revela origen ni
--     fecha. GRANT solo a `authenticated`.
--   * Todas son security definer con `set search_path = core, pg_temp` y REVOKE de public.
--
-- Orden de despliegue: CUALQUIER ORDEN. El codigo TypeScript captura SQLSTATE 42883/42P01/42703 (migracion pendiente) con SAVEPOINT:
-- sin esta migracion, un evento firmado por la app de una organizacion NO escribe en ninguna lista (la baja de marketing de esa
-- organizacion sigue aplicando y el texto sigue al agente, como cualquier otro mensaje) y el despachador consulta solo la lista global.

create table core.supresion_contacto_organizacion (
  organization_id uuid not null references core.organization(id) on delete cascade,
  tipo text not null check (tipo in ('telefono', 'correo')),
  valor_hash text not null check (valor_hash ~ '^[0-9a-f]{64}$'),
  origen text not null check (origen ~ '^[a-z0-9_.:-]{1,60}$'),
  creado_en timestamptz not null default now(),
  -- La consulta caliente del despachador es por (organization_id, tipo, valor_hash): la llave primaria la sirve.
  primary key (organization_id, tipo, valor_hash)
);

alter table core.supresion_contacto_organizacion enable row level security;
revoke all on core.supresion_contacto_organizacion from public, anon, authenticated;

-- Solo sistema, idempotente. Devuelve true si la fila es nueva (el llamador confirma la baja UNA sola vez).
create or replace function core.registrar_supresion_organizacion(
  p_organization_id uuid, p_tipo text, p_valor_hash text, p_origen text
)
returns boolean language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_filas integer;
begin
  if auth.uid() is not null then
    raise exception 'registrar_supresion_organizacion: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null then
    raise exception 'registrar_supresion_organizacion: organizacion requerida' using errcode = '22023';
  end if;
  if p_tipo is null or p_tipo not in ('telefono', 'correo') or p_valor_hash is null or p_valor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'registrar_supresion_organizacion: parametros invalidos' using errcode = '22023';
  end if;
  if p_origen is null or p_origen !~ '^[a-z0-9_.:-]{1,60}$' then
    raise exception 'registrar_supresion_organizacion: origen invalido' using errcode = '22023';
  end if;
  insert into core.supresion_contacto_organizacion (organization_id, tipo, valor_hash, origen)
  values (p_organization_id, p_tipo, p_valor_hash, p_origen)
  on conflict (organization_id, tipo, valor_hash) do nothing;
  get diagnostics v_filas = row_count;
  return v_filas > 0;
end;
$$;
revoke all on function core.registrar_supresion_organizacion(uuid, text, text, text) from public, anon;
grant execute on function core.registrar_supresion_organizacion(uuid, text, text, text) to authenticated;

-- Solo sistema. Quita la baja voluntaria del contacto EN ESA organizacion. Devuelve true si habia una.
create or replace function core.reactivar_supresion_organizacion(p_organization_id uuid, p_tipo text, p_valor_hash text)
returns boolean language plpgsql security definer set search_path = core, pg_temp as $$
declare
  v_filas integer;
begin
  if auth.uid() is not null then
    raise exception 'reactivar_supresion_organizacion: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or p_tipo is null or p_tipo not in ('telefono', 'correo') or p_valor_hash is null or p_valor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'reactivar_supresion_organizacion: parametros invalidos' using errcode = '22023';
  end if;
  delete from core.supresion_contacto_organizacion s
   where s.organization_id = p_organization_id and s.tipo = p_tipo and s.valor_hash = p_valor_hash;
  get diagnostics v_filas = row_count;
  return v_filas > 0;
end;
$$;
revoke all on function core.reactivar_supresion_organizacion(uuid, text, text) from public, anon;
grant execute on function core.reactivar_supresion_organizacion(uuid, text, text) to authenticated;

-- Solo sistema. Boolean puro.
create or replace function core.esta_suprimido_en_organizacion(p_organization_id uuid, p_tipo text, p_valor_hash text)
returns boolean language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'esta_suprimido_en_organizacion: solo alcanzable desde sesion de sistema' using errcode = '42501';
  end if;
  if p_organization_id is null or p_tipo is null or p_tipo not in ('telefono', 'correo') or p_valor_hash is null or p_valor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'esta_suprimido_en_organizacion: parametros invalidos' using errcode = '22023';
  end if;
  return exists (
    select 1 from core.supresion_contacto_organizacion s
     where s.organization_id = p_organization_id and s.tipo = p_tipo and s.valor_hash = p_valor_hash
  );
end;
$$;
revoke all on function core.esta_suprimido_en_organizacion(uuid, text, text) from public, anon;
grant execute on function core.esta_suprimido_en_organizacion(uuid, text, text) to authenticated;
