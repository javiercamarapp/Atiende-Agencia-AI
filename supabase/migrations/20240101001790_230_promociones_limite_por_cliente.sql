-- 230 -- Promociones con código: límite de usos por cliente.
--
-- POR QUÉ: una promoción solo tenía tope total. La misma persona podía usar un código sin fin mientras quedaran usos.
--
-- QUÉ HACE:
--   1. `promotions.max_uses_per_customer` (nulo = sin límite, como hasta hoy). No aplica a las promociones que se aplican solas: el cliente no elige usarlas.
--   2. `promotion_customer_use`: un renglón por pedido que usó una promoción con límite. Guarda el pedido, no el teléfono: se compara con el del propio pedido.
--   3. `promocion_registrar_uso_cliente`: se llama con el pedido ya guardado, en la misma transacción. Con un candado por promoción y cliente cuenta sus pedidos que siguen en pie
--      (un cancelado o no recogido devuelve el uso) y contesta `false` si ya no le toca: quien llama cancela la transacción. Repetir la llamada del mismo pedido no cuenta dos veces.
--
-- Justificación de seguridad: SECURITY DEFINER con search_path fijo, solo para la sesión de sistema (la que crea pedidos). La tabla nueva tiene RLS y no concede nada a nadie.
--
-- ORDEN DE DESPLIEGUE: antes o después del código. Sin ella, crear una promoción con límite responde «no disponible»; las demás funcionan igual.
-- Prueba: scripts/verify-restaurantes-promociones-2x1/ (L1 a L5).
--
-- REVERSA: drop function restaurantes.promocion_registrar_uso_cliente(uuid, uuid, uuid); drop table restaurantes.promotion_customer_use;
--          alter table restaurantes.promotions drop column max_uses_per_customer;

alter table restaurantes.promotions add column if not exists max_uses_per_customer integer;
alter table restaurantes.promotions drop constraint if exists promotions_max_uses_per_customer_check;
alter table restaurantes.promotions add constraint promotions_max_uses_per_customer_check
  check (max_uses_per_customer is null or (max_uses_per_customer between 1 and 1000 and not auto_apply));
comment on column restaurantes.promotions.max_uses_per_customer is 'Usos por cliente (telefono); null = sin limite. Solo promociones con codigo.';

create table if not exists restaurantes.promotion_customer_use (
  order_id uuid primary key references restaurantes.orders(id) on delete cascade,
  promotion_id uuid not null references restaurantes.promotions(id) on delete cascade,
  organization_id uuid not null references core.organization(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists promotion_customer_use_promotion_idx on restaurantes.promotion_customer_use (promotion_id);
create index if not exists promotion_customer_use_org_idx on restaurantes.promotion_customer_use (organization_id);
alter table restaurantes.promotion_customer_use enable row level security;
revoke all on restaurantes.promotion_customer_use from public, anon, authenticated;

create or replace function restaurantes.promocion_registrar_uso_cliente(p_organization_id uuid, p_promotion_id uuid, p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_tope integer;
  v_clave text;
  v_usos integer;
begin
  if auth.uid() is not null then
    raise exception 'promocion_registrar_uso_cliente: solo la sesion de sistema' using errcode = '42501';
  end if;
  select p.max_uses_per_customer into v_tope from restaurantes.promotions p where p.id = p_promotion_id and p.organization_id = p_organization_id;
  if v_tope is null then return true; end if;
  select restaurantes.clave_telefono(o.customer_phone) into v_clave from restaurantes.orders o where o.id = p_order_id and o.organization_id = p_organization_id;
  if v_clave is null then return false; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_promotion_id::text || ':' || v_clave, 0));
  if exists (select 1 from restaurantes.promotion_customer_use u where u.order_id = p_order_id) then return true; end if;
  select count(*) into v_usos
    from restaurantes.promotion_customer_use u join restaurantes.orders o on o.id = u.order_id
   where u.promotion_id = p_promotion_id
     and restaurantes.clave_telefono(o.customer_phone) = v_clave
     and o.status not in ('cancelado', 'no_recogido');
  if v_usos >= v_tope then return false; end if;
  insert into restaurantes.promotion_customer_use (order_id, promotion_id, organization_id) values (p_order_id, p_promotion_id, p_organization_id);
  return true;
end;
$$;
revoke all on function restaurantes.promocion_registrar_uso_cliente(uuid, uuid, uuid) from public, anon;
grant execute on function restaurantes.promocion_registrar_uso_cliente(uuid, uuid, uuid) to authenticated, service_role;
