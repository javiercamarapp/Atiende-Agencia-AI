-- POS Xetux por «OrderHub · Xpedidos»: configuracion por sucursal, mapeo de catalogo y bitacora de envios.
--
-- Contexto: los pedidos que toman los agentes llegan como comanda al punto de venta Xetux por el API publico de
-- OrderHub (POST /api/public/xpedidos/send). Es OTRO proveedor dentro de la misma salida de comandas de la migracion
-- 024 (`restaurantes.pos_comanda_outbox` + bandera `softrestaurant_config`): el outbox, los reintentos y la captura
-- manual NO cambian. Este archivo solo AGREGA lo que ese proveedor necesita:
--
--   1. `restaurantes.pos_orderhub_sucursal` -- una fila por sucursal: branch_code, keyXpedidos, token CIFRADO
--      (sobre AES-256-GCM hecho en la API; la llave vive solo en el entorno de la API), ids de forma de pago del
--      POS y la bandera `activa`. DEFAULT APAGADA: sin fila, sin esta migracion o con `activa = false` la sucursal
--      sigue exactamente como antes (su comanda va por el camino de la 024).
--   2. `restaurantes.pos_orderhub_mapa` -- producto (y variante, p. ej. la tortilla) de Atiende -> id del item en el
--      POS, por sucursal. `por_revisar` = el importador no encontro pareja: un pedido con ese producto NO se envia.
--   3. `restaurantes.pos_orderhub_envio` -- bitacora de cada intento de envio (estado, HTTP, logId de OrderHub,
--      id del POS). Sin datos personales y sin el cuerpo del pedido.
--
-- Modelo de sesiones (ver 024): el motor conecta como `authenticated`; la sesion de sistema es esa conexion con
-- `auth.uid() is null`.
--
-- JUSTIFICACION DE SEGURIDAD (cada GRANT / policy / funcion):
--
--   * Las tres tablas: RLS habilitada, `revoke all` de public/anon/authenticated/service_role, NINGUN GRANT a anon,
--     nada de `using (true)`, sin GRANT ni policy de INSERT/UPDATE/DELETE: toda escritura pasa por funciones
--     `security definer` con `search_path` fijo (deny-by-default).
--   * `pos_orderhub_sucursal`: SIN GRANT de SELECT a nadie y sin policy (guarda el sobre cifrado del token, igual
--     que core.whatsapp_meta_credencial en la 0090). Lecturas solo por funcion:
--       - `pos_orderhub_sucursal_leer` (staff owner/admin con acceso a la sucursal): metadatos; NUNCA el sobre ni
--         la llave completa de Xpedidos (solo su terminacion y la bandera `tiene_token`).
--       - `pos_orderhub_sucursal_para_sistema` (SOLO sistema, auth.uid() is null): la unica que devuelve el sobre;
--         la usa el envio al POS, que lo descifra en memoria.
--   * `pos_orderhub_sucursal_guardar`: SOLO owner/admin de la organizacion con acceso a la sucursal (prender el
--     envio manda comandas a una cocina real: mismo umbral que `set_softrestaurant_modo`). Valida que la sucursal
--     sea de esa organizacion. No se puede activar sin token, branch_code, keyXpedidos y las dos formas de pago
--     (CHECK de tabla + 23514). El token solo se reemplaza si llega un sobre nuevo (null = conservar).
--   * `pos_orderhub_mapa`: GRANT SELECT a nivel columna a authenticated + policy: owner/admin/staff de la
--     organizacion con acceso a la sucursal (no guarda PII ni secretos: ids y nombres de platillos).
--     `pos_orderhub_mapa_guardar` (lote): SOLO owner/admin con acceso a la sucursal; cada producto debe ser de la
--     organizacion; una fila capturada a mano nunca la pisa una importacion. `pos_orderhub_mapa_para_sistema`:
--     SOLO sistema (el envio no tiene usuario).
--   * `pos_orderhub_envio`: GRANT SELECT a nivel columna + policy owner/admin/staff con acceso a la sucursal.
--     `pos_orderhub_envio_registrar`: SOLO sistema; valida que el pedido sea de esa organizacion y sucursal.
--   * Todas las funciones: `revoke all ... from public, anon` + `grant execute ... to authenticated`.
--
-- Requiere: core (organization, property, membership, staff_user, has_property_access), 001 (products, orders).

-- ---------------------------------------------------------------------------
-- 1) Configuracion por sucursal
-- ---------------------------------------------------------------------------
create table restaurantes.pos_orderhub_sucursal (
  property_id uuid primary key references core.property(id) on delete cascade,
  organization_id uuid not null references core.organization(id) on delete cascade,
  branch_code text check (branch_code is null or branch_code ~ '^[A-Za-z0-9_-]{1,40}$'),
  key_xpedidos text check (key_xpedidos is null or key_xpedidos ~ '^[A-Za-z0-9_-]{1,100}$'),
  -- Sobre `v<version>.<iv>.<tag>.<ciphertext>` (base64url). Nunca el token en claro.
  token_cifrado text check (token_cifrado is null or (char_length(token_cifrado) <= 8192 and token_cifrado ~ '^v[0-9]{1,3}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$')),
  token_rotado_en timestamptz,
  payform_efectivo integer check (payform_efectivo is null or payform_efectivo > 0),
  payform_tarjeta integer check (payform_tarjeta is null or payform_tarjeta > 0),
  activa boolean not null default false,
  updated_by uuid references core.staff_user(id) on delete set null,
  updated_at timestamptz not null default now(),
  -- Encendida solo con todo lo necesario para enviar.
  check (
    not activa
    or (token_cifrado is not null and branch_code is not null and key_xpedidos is not null and payform_efectivo is not null and payform_tarjeta is not null)
  )
);

create index pos_orderhub_sucursal_org_idx on restaurantes.pos_orderhub_sucursal (organization_id);

alter table restaurantes.pos_orderhub_sucursal enable row level security;
revoke all on restaurantes.pos_orderhub_sucursal from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) Mapeo producto de Atiende -> item del POS
-- ---------------------------------------------------------------------------
create table restaurantes.pos_orderhub_mapa (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  product_id uuid not null references restaurantes.products(id) on delete cascade,
  -- '' = el producto tal cual; 'tortilla:maiz' | 'tortilla:harina' | 'tortilla:mixta' = presentacion con item propio en el POS.
  variante text not null default '' check (variante ~ '^[a-z0-9:_-]{0,40}$'),
  pos_item_id bigint check (pos_item_id is null or pos_item_id > 0),
  pos_nombre text check (pos_nombre is null or char_length(pos_nombre) <= 200),
  estado text not null check (estado in ('emparejado', 'por_revisar')),
  origen text not null check (origen in ('importado', 'manual')),
  updated_by uuid references core.staff_user(id) on delete set null,
  updated_at timestamptz not null default now(),
  check ((estado = 'emparejado') = (pos_item_id is not null)),
  unique (property_id, product_id, variante)
);

create index pos_orderhub_mapa_org_idx on restaurantes.pos_orderhub_mapa (organization_id);

alter table restaurantes.pos_orderhub_mapa enable row level security;
revoke all on restaurantes.pos_orderhub_mapa from public, anon, authenticated, service_role;
grant select (id, organization_id, property_id, product_id, variante, pos_item_id, pos_nombre, estado, origen, updated_at)
  on restaurantes.pos_orderhub_mapa to authenticated;

create policy "staff ve el mapeo del POS de sus sucursales" on restaurantes.pos_orderhub_mapa for select
  using (
    exists (
      select 1 from core.membership m
      where m.organization_id = pos_orderhub_mapa.organization_id
        and m.user_id = auth.uid()
        and m.vertical_role in ('owner', 'admin', 'staff')
    )
    and core.has_property_access(auth.uid(), pos_orderhub_mapa.property_id)
  );

-- ---------------------------------------------------------------------------
-- 3) Bitacora de envios
-- ---------------------------------------------------------------------------
create table restaurantes.pos_orderhub_envio (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  order_id uuid not null references restaurantes.orders(id) on delete cascade,
  estado text not null check (estado in ('aceptado', 'duplicado', 'rechazado', 'no_disponible', 'no_enviado')),
  http_status integer check (http_status is null or http_status between 100 and 599),
  -- Identificador del log en OrderHub (para pedirle soporte a Xetux) e id de la orden en el POS.
  log_id text check (log_id is null or char_length(log_id) <= 100),
  pos_id text check (pos_id is null or char_length(pos_id) <= 100),
  -- Motivo tecnico corto, sin datos personales.
  detalle text check (detalle is null or char_length(detalle) <= 300),
  creado_en timestamptz not null default now()
);

create index pos_orderhub_envio_pedido_idx on restaurantes.pos_orderhub_envio (order_id, creado_en desc);
create index pos_orderhub_envio_org_idx on restaurantes.pos_orderhub_envio (organization_id, creado_en desc);
create index pos_orderhub_envio_property_idx on restaurantes.pos_orderhub_envio (property_id);

alter table restaurantes.pos_orderhub_envio enable row level security;
revoke all on restaurantes.pos_orderhub_envio from public, anon, authenticated, service_role;
grant select (id, organization_id, property_id, order_id, estado, http_status, log_id, pos_id, detalle, creado_en)
  on restaurantes.pos_orderhub_envio to authenticated;

create policy "staff ve los envios al POS de sus sucursales" on restaurantes.pos_orderhub_envio for select
  using (
    exists (
      select 1 from core.membership m
      where m.organization_id = pos_orderhub_envio.organization_id
        and m.user_id = auth.uid()
        and m.vertical_role in ('owner', 'admin', 'staff')
    )
    and core.has_property_access(auth.uid(), pos_orderhub_envio.property_id)
  );

-- ---------------------------------------------------------------------------
-- 4) Funciones
-- ---------------------------------------------------------------------------

-- Guarda interna compartida: owner/admin de la organizacion con acceso a la sucursal, y la sucursal es de esa organizacion.
-- Sin EXECUTE para nadie (solo la llaman las funciones security definer de este archivo, que corren como su dueño).
create or replace function restaurantes.pos_orderhub_exigir_admin(p_organization_id uuid, p_property_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'pos_orderhub: requiere un actor autenticado' using errcode = '42501';
  end if;
  if not exists (
    select 1 from core.membership m
    where m.organization_id = p_organization_id and m.user_id = v_actor and m.vertical_role in ('owner', 'admin')
  ) or not core.has_property_access(v_actor, p_property_id) then
    raise exception 'pos_orderhub: solo owner/admin de la organizacion con acceso a la sucursal' using errcode = '42501';
  end if;
  if not exists (select 1 from core.property p where p.id = p_property_id and p.organization_id = p_organization_id) then
    raise exception 'pos_orderhub: la sucursal no pertenece a la organizacion' using errcode = '42501';
  end if;
  return v_actor;
end;
$$;

-- Metadatos de la configuracion (sin secreto). Sin fila => null.
create or replace function restaurantes.pos_orderhub_sucursal_leer(p_organization_id uuid, p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_fila restaurantes.pos_orderhub_sucursal;
begin
  perform restaurantes.pos_orderhub_exigir_admin(p_organization_id, p_property_id);
  select * into v_fila from restaurantes.pos_orderhub_sucursal s
  where s.property_id = p_property_id and s.organization_id = p_organization_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'property_id', v_fila.property_id,
    'branch_code', v_fila.branch_code,
    'key_xpedidos_terminacion', right(v_fila.key_xpedidos, 4),
    'tiene_key_xpedidos', v_fila.key_xpedidos is not null,
    'tiene_token', v_fila.token_cifrado is not null,
    'token_rotado_en', v_fila.token_rotado_en,
    'payform_efectivo', v_fila.payform_efectivo,
    'payform_tarjeta', v_fila.payform_tarjeta,
    'activa', v_fila.activa,
    'updated_at', v_fila.updated_at
  );
end;
$$;

-- Alta o cambio de la configuracion. `p_token_cifrado` null = conservar el sobre actual; `p_key_xpedidos` null = conservar.
create or replace function restaurantes.pos_orderhub_sucursal_guardar(
  p_organization_id uuid,
  p_property_id uuid,
  p_branch_code text,
  p_key_xpedidos text,
  p_token_cifrado text,
  p_payform_efectivo integer,
  p_payform_tarjeta integer,
  p_activa boolean
)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_actor uuid;
begin
  v_actor := restaurantes.pos_orderhub_exigir_admin(p_organization_id, p_property_id);
  if p_activa is null then
    raise exception 'pos_orderhub_sucursal_guardar: activa es obligatoria' using errcode = '22023';
  end if;
  insert into restaurantes.pos_orderhub_sucursal as s
    (property_id, organization_id, branch_code, key_xpedidos, token_cifrado, token_rotado_en, payform_efectivo, payform_tarjeta, activa, updated_by, updated_at)
  values
    (p_property_id, p_organization_id, p_branch_code, p_key_xpedidos, p_token_cifrado, case when p_token_cifrado is not null then now() end,
     p_payform_efectivo, p_payform_tarjeta, p_activa, v_actor, now())
  on conflict (property_id) do update set
    branch_code = excluded.branch_code,
    key_xpedidos = coalesce(excluded.key_xpedidos, s.key_xpedidos),
    token_cifrado = coalesce(excluded.token_cifrado, s.token_cifrado),
    token_rotado_en = case when excluded.token_cifrado is not null then now() else s.token_rotado_en end,
    payform_efectivo = excluded.payform_efectivo,
    payform_tarjeta = excluded.payform_tarjeta,
    activa = excluded.activa,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;
  return restaurantes.pos_orderhub_sucursal_leer(p_organization_id, p_property_id);
end;
$$;

-- Lectura de SISTEMA (envio al POS): la unica que devuelve el sobre cifrado.
create or replace function restaurantes.pos_orderhub_sucursal_para_sistema(p_property_id uuid)
returns table (
  property_id uuid, organization_id uuid, branch_code text, key_xpedidos text, token_cifrado text,
  payform_efectivo integer, payform_tarjeta integer, activa boolean
)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_orderhub_sucursal_para_sistema es solo para la sesion de sistema' using errcode = '42501';
  end if;
  return query
    select s.property_id, s.organization_id, s.branch_code, s.key_xpedidos, s.token_cifrado, s.payform_efectivo, s.payform_tarjeta, s.activa
    from restaurantes.pos_orderhub_sucursal s
    where s.property_id = p_property_id;
end;
$$;

-- Guarda un lote del mapeo. p_filas: [{ "product_id": uuid, "variante": text, "pos_item_id": number|null, "pos_nombre": text|null }].
-- p_origen 'importado' nunca pisa una fila 'manual'. Devuelve cuantas filas quedaron escritas.
create or replace function restaurantes.pos_orderhub_mapa_guardar(
  p_organization_id uuid,
  p_property_id uuid,
  p_filas jsonb,
  p_origen text
)
returns integer
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_actor uuid;
  v_escritas integer;
begin
  v_actor := restaurantes.pos_orderhub_exigir_admin(p_organization_id, p_property_id);
  if p_origen is null or p_origen not in ('importado', 'manual') then
    raise exception 'pos_orderhub_mapa_guardar: origen invalido' using errcode = '22023';
  end if;
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) > 2000 then
    raise exception 'pos_orderhub_mapa_guardar: se espera un arreglo de hasta 2000 filas' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_filas) f
    where not exists (
      select 1 from restaurantes.products p
      where p.id = (f->>'product_id')::uuid and p.organization_id = p_organization_id
    )
  ) then
    raise exception 'pos_orderhub_mapa_guardar: un producto no pertenece a la organizacion' using errcode = '42501';
  end if;

  with entrada as (
    select distinct on ((f->>'product_id')::uuid, coalesce(f->>'variante', ''))
      (f->>'product_id')::uuid as product_id,
      coalesce(f->>'variante', '') as variante,
      nullif(f->>'pos_item_id', '')::bigint as pos_item_id,
      left(nullif(btrim(f->>'pos_nombre'), ''), 200) as pos_nombre
    from jsonb_array_elements(p_filas) f
  ), escritas as (
    insert into restaurantes.pos_orderhub_mapa as m
      (organization_id, property_id, product_id, variante, pos_item_id, pos_nombre, estado, origen, updated_by, updated_at)
    select p_organization_id, p_property_id, e.product_id, e.variante, e.pos_item_id, e.pos_nombre,
           case when e.pos_item_id is null then 'por_revisar' else 'emparejado' end, p_origen, v_actor, now()
    from entrada e
    on conflict (property_id, product_id, variante) do update set
      pos_item_id = excluded.pos_item_id,
      pos_nombre = excluded.pos_nombre,
      estado = excluded.estado,
      origen = excluded.origen,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
    where m.origen <> 'manual' or excluded.origen = 'manual'
    returning 1
  )
  select count(*)::integer into v_escritas from escritas;
  return v_escritas;
end;
$$;

-- Lectura de SISTEMA del mapeo ya emparejado de una sucursal.
create or replace function restaurantes.pos_orderhub_mapa_para_sistema(p_property_id uuid)
returns table (product_id uuid, variante text, pos_item_id bigint)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_orderhub_mapa_para_sistema es solo para la sesion de sistema' using errcode = '42501';
  end if;
  return query
    select m.product_id, m.variante, m.pos_item_id
    from restaurantes.pos_orderhub_mapa m
    where m.property_id = p_property_id and m.estado = 'emparejado';
end;
$$;

-- Bitacora de un intento de envio (solo sistema).
create or replace function restaurantes.pos_orderhub_envio_registrar(
  p_organization_id uuid,
  p_property_id uuid,
  p_order_id uuid,
  p_estado text,
  p_http_status integer,
  p_log_id text,
  p_pos_id text,
  p_detalle text
)
returns uuid
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.pos_orderhub_envio_registrar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if not exists (
    select 1 from restaurantes.orders o
    where o.id = p_order_id and o.organization_id = p_organization_id and o.property_id = p_property_id
  ) then
    raise exception 'restaurantes.pos_orderhub_envio_registrar: el pedido no pertenece a la organizacion/sucursal indicada' using errcode = '42501';
  end if;
  insert into restaurantes.pos_orderhub_envio (organization_id, property_id, order_id, estado, http_status, log_id, pos_id, detalle)
  values (p_organization_id, p_property_id, p_order_id, p_estado, p_http_status, left(p_log_id, 100), left(p_pos_id, 100), left(p_detalle, 300))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function restaurantes.pos_orderhub_exigir_admin(uuid, uuid) from public, anon, authenticated;
revoke all on function restaurantes.pos_orderhub_sucursal_leer(uuid, uuid) from public, anon;
revoke all on function restaurantes.pos_orderhub_sucursal_guardar(uuid, uuid, text, text, text, integer, integer, boolean) from public, anon;
revoke all on function restaurantes.pos_orderhub_sucursal_para_sistema(uuid) from public, anon;
revoke all on function restaurantes.pos_orderhub_mapa_guardar(uuid, uuid, jsonb, text) from public, anon;
revoke all on function restaurantes.pos_orderhub_mapa_para_sistema(uuid) from public, anon;
revoke all on function restaurantes.pos_orderhub_envio_registrar(uuid, uuid, uuid, text, integer, text, text, text) from public, anon;
grant execute on function restaurantes.pos_orderhub_sucursal_leer(uuid, uuid) to authenticated;
grant execute on function restaurantes.pos_orderhub_sucursal_guardar(uuid, uuid, text, text, text, integer, integer, boolean) to authenticated;
grant execute on function restaurantes.pos_orderhub_sucursal_para_sistema(uuid) to authenticated;
grant execute on function restaurantes.pos_orderhub_mapa_guardar(uuid, uuid, jsonb, text) to authenticated;
grant execute on function restaurantes.pos_orderhub_mapa_para_sistema(uuid) to authenticated;
grant execute on function restaurantes.pos_orderhub_envio_registrar(uuid, uuid, uuid, text, integer, text, text, text) to authenticated;
