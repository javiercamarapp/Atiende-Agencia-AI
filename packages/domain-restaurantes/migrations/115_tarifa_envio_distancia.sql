-- 115 -- Costo de envio por distancia (tabulador por sucursal), interruptor de lluvia y el cargo de envio guardado en el pedido.
--
-- Caso de negocio (grupo de cuentas con Sandrito's, Dirty Chicken y Salamanca Express, 14-dic-2026): hasta 4 km $40; +$7 por cada km adicional;
-- +$10 si esta lloviendo (5 km $47 ... 10 km $82; con lluvia $50 ... $92). Los Taquitos de PM NO tiene tarifa: una sucursal sin tarifa (todas las
-- columnas nuevas en null, que es como quedan al aplicar) se comporta exactamente igual que antes: sin renglon de envio y con los mismos totales.
--
-- QUE HACE (aditivo e idempotente; ninguna fila existente cambia):
--   1. restaurantes.branch_detail: envio_base, envio_km_incluidos, envio_precio_km_adicional, envio_recargo_lluvia, envio_km_maximo (nullable, CHECK
--      de no negativos). La tarifa existe solo completa: base, km incluidos y precio por km van juntos (CHECK `branch_detail_tarifa_envio_completa`);
--      recargo por lluvia y km maximo son opcionales y solo valen con tarifa; el km maximo no puede ser menor que los km incluidos.
--   2. restaurantes.branch_lluvia: una fila por sucursal con el interruptor de lluvia (lloviendo) y quien/cuando lo cambio. Solo cambia por
--      restaurantes.lluvia_cambiar (owner/admin/staff con alcance a ESA sucursal). Sin fila = no llueve.
--   3. restaurantes.orders: cargo_envio, envio_distancia_km, envio_con_lluvia (nullable, CHECK de no negativos). Los escribe SOLO la sesion de
--      sistema al crear el pedido (restaurantes.sistema_pedido_envio_registrar, una sola vez por pedido); un trigger impide que una sesion
--      authenticated/anon las cambie con un UPDATE directo (el authenticated tiene UPDATE de tabla completa desde 007). `orders.total` ya incluye
--      el envio; estas columnas dicen cuanto de ese total fue envio, con que distancia y si llevo el recargo por lluvia.
--
-- Justificacion de seguridad:
--  * branch_detail (tarifa): sin GRANT ni policy nuevos. La escritura ya es de owner/admin de la sucursal: GRANT UPDATE de tabla a authenticated
--    (007) + policy "duenos y admins de la sucursal actualizan el detalle" (065, actor_tiene_rol_en_sucursal(property_id, owner/admin)). Un staff,
--    un repartidor, otra organizacion o un admin acotado a otra sucursal no pasan la policy; anon no tiene UPDATE. La lectura sigue la policy de
--    014 (staff de la organizacion o sesion sin usuario): la tarifa es un precio que el negocio publica a sus clientes, igual que el menu.
--  * branch_lluvia: RLS activa; `revoke all` de public/anon/authenticated; SELECT a authenticated con policy de sesion de sistema (auth.uid() nulo,
--    la cotizacion del agente) u owner/admin/staff con alcance a la sucursal (actor_tiene_rol_en_sucursal, nunca `using (true)`); sin
--    INSERT/UPDATE/DELETE directos: solo restaurantes.lluvia_cambiar. `cambiado_por` es un id de usuario (no se expone a anon).
--  * lluvia_cambiar: SECURITY DEFINER, search_path fijo, `revoke` de public/anon, EXECUTE solo a authenticated. Exige usuario (auth.uid() no nulo:
--    la sesion de sistema no cambia la lluvia), que la sucursal sea de la organizacion recibida y rol owner/admin/staff con alcance a la sucursal;
--    cualquier otro caso 42501. Registra quien y cuando; la API ademas escribe la bitacora (registrarAuditoria).
--  * orders (envio): el trigger `orders_envio_guarda` rechaza (42501) cualquier cambio de las tres columnas hecho como authenticated/anon.
--    sistema_pedido_envio_registrar: SECURITY DEFINER, search_path fijo, solo sesion de sistema (auth.uid() nulo; un usuario 42501), filtra por la
--    organizacion recibida (un pedido de otra organizacion no existe para ella), valida montos (22023) y escribe una sola vez (no pisa un cargo ya
--    guardado). `revoke` de public/anon; EXECUTE a authenticated (rol con el que conecta la sesion de sistema).
--  * anon no recibe GRANT ni EXECUTE de nada de esta migracion. Verificado en scripts/verify-restaurantes-tarifa-envio (positivo, negativo,
--    otra organizacion y anon).
--
-- Compatibilidad con la base SIN migrar: el TypeScript lee la tarifa y la lluvia con SAVEPOINT y ante 42703/42P01/42883 se comporta como hoy (sin
-- tarifa: sin envio); el registro del envio en el pedido es best-effort con SAVEPOINT (el total y la nota del pedido ya lo llevan); el panel muestra
-- "no disponible aun" y las escrituras responden 503. Orden de despliegue: cualquiera.
--
-- REVERSA (se pierde la tarifa, el estado de lluvia y el desglose de envio de los pedidos; `orders.total` conserva el envio cobrado):
--     drop function if exists restaurantes.sistema_pedido_envio_registrar(uuid, uuid, numeric, numeric, boolean);
--     drop trigger if exists orders_envio_guarda on restaurantes.orders;
--     drop function if exists restaurantes.orders_envio_guarda();
--     alter table restaurantes.orders drop column if exists cargo_envio, drop column if exists envio_distancia_km, drop column if exists envio_con_lluvia;
--     drop function if exists restaurantes.lluvia_cambiar(uuid, uuid, boolean);
--     drop table if exists restaurantes.branch_lluvia;
--     alter table restaurantes.branch_detail drop constraint if exists branch_detail_tarifa_envio_completa;
--     alter table restaurantes.branch_detail drop column if exists envio_base, drop column if exists envio_km_incluidos,
--       drop column if exists envio_precio_km_adicional, drop column if exists envio_recargo_lluvia, drop column if exists envio_km_maximo;

-- ---------------------------------------------------------------------------
-- 1) Tarifa de envio por sucursal
-- ---------------------------------------------------------------------------
alter table restaurantes.branch_detail
  add column if not exists envio_base numeric(10, 2) check (envio_base is null or envio_base >= 0),
  add column if not exists envio_km_incluidos numeric(6, 2) check (envio_km_incluidos is null or envio_km_incluidos >= 0),
  add column if not exists envio_precio_km_adicional numeric(10, 2) check (envio_precio_km_adicional is null or envio_precio_km_adicional >= 0),
  add column if not exists envio_recargo_lluvia numeric(10, 2) check (envio_recargo_lluvia is null or envio_recargo_lluvia >= 0),
  add column if not exists envio_km_maximo numeric(6, 2) check (envio_km_maximo is null or envio_km_maximo > 0);

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'branch_detail_tarifa_envio_completa' and conrelid = 'restaurantes.branch_detail'::regclass
  ) then
    alter table restaurantes.branch_detail add constraint branch_detail_tarifa_envio_completa check (
      ((envio_base is null) = (envio_km_incluidos is null) and (envio_base is null) = (envio_precio_km_adicional is null))
      and (envio_base is not null or (envio_recargo_lluvia is null and envio_km_maximo is null))
      and (envio_km_maximo is null or envio_km_incluidos is null or envio_km_maximo >= envio_km_incluidos)
    );
  end if;
end $$;

comment on column restaurantes.branch_detail.envio_base is
  'Costo de envio hasta envio_km_incluidos (MXN). null = la sucursal no cobra envio por distancia (comportamiento de siempre).';
comment on column restaurantes.branch_detail.envio_km_incluidos is 'Km cubiertos por envio_base. La distancia se redondea hacia arriba al km entero.';
comment on column restaurantes.branch_detail.envio_precio_km_adicional is 'Costo de cada km entero (redondeado hacia arriba) por encima de envio_km_incluidos (MXN).';
comment on column restaurantes.branch_detail.envio_recargo_lluvia is 'Recargo (MXN) mientras el interruptor de lluvia de la sucursal esta encendido. null = sin recargo.';
comment on column restaurantes.branch_detail.envio_km_maximo is 'Mas alla de este km (redondeado hacia arriba) no hay cobertura: el sistema no cotiza un precio. null = sin tope.';

-- ---------------------------------------------------------------------------
-- 2) Interruptor de lluvia por sucursal
-- ---------------------------------------------------------------------------
create table if not exists restaurantes.branch_lluvia (
  property_id uuid primary key references core.property(id) on delete cascade,
  organization_id uuid not null references core.organization(id) on delete cascade,
  lloviendo boolean not null default false,
  cambiado_por uuid,
  cambiado_at timestamptz not null default now()
);

alter table restaurantes.branch_lluvia enable row level security;
revoke all on restaurantes.branch_lluvia from public, anon, authenticated;
-- Lectura: la sesion de sistema (cotizacion del agente) y el equipo con alcance a la sucursal. Sin INSERT/UPDATE/DELETE: solo lluvia_cambiar.
grant select on restaurantes.branch_lluvia to authenticated;
grant select, insert, update, delete on restaurantes.branch_lluvia to service_role;

drop policy if exists "sistema o equipo de la sucursal lee la lluvia" on restaurantes.branch_lluvia;
create policy "sistema o equipo de la sucursal lee la lluvia" on restaurantes.branch_lluvia for select
  using (auth.uid() is null or restaurantes.actor_tiene_rol_en_sucursal(property_id, array['owner', 'admin', 'staff']));

-- owner/admin/staff con alcance a la sucursal prenden o apagan la lluvia. Devuelve {lloviendo, cambiado_at}.
create or replace function restaurantes.lluvia_cambiar(p_organization_id uuid, p_property_id uuid, p_lloviendo boolean)
returns jsonb
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_lloviendo boolean;
  v_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'lluvia_cambiar requiere un usuario del equipo' using errcode = '42501';
  end if;
  if p_lloviendo is null then
    raise exception 'lluvia_cambiar: indica si llueve' using errcode = '22023';
  end if;
  if not exists (select 1 from core.property p where p.id = p_property_id and p.organization_id = p_organization_id) then
    raise exception 'lluvia_cambiar: sin acceso a la sucursal' using errcode = '42501';
  end if;
  if not restaurantes.actor_tiene_rol_en_sucursal(p_property_id, array['owner', 'admin', 'staff']) then
    raise exception 'lluvia_cambiar: sin acceso a la sucursal' using errcode = '42501';
  end if;
  insert into restaurantes.branch_lluvia as bl (property_id, organization_id, lloviendo, cambiado_por, cambiado_at)
  values (p_property_id, p_organization_id, p_lloviendo, auth.uid(), now())
  on conflict (property_id) do update
    set lloviendo = excluded.lloviendo, cambiado_por = excluded.cambiado_por, cambiado_at = excluded.cambiado_at
  returning bl.lloviendo, bl.cambiado_at into v_lloviendo, v_at;
  return jsonb_build_object('lloviendo', v_lloviendo, 'cambiado_at', v_at);
end;
$$;

revoke all on function restaurantes.lluvia_cambiar(uuid, uuid, boolean) from public, anon;
grant execute on function restaurantes.lluvia_cambiar(uuid, uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) Cargo de envio guardado en el pedido
-- ---------------------------------------------------------------------------
alter table restaurantes.orders
  add column if not exists cargo_envio numeric(10, 2) check (cargo_envio is null or cargo_envio >= 0),
  add column if not exists envio_distancia_km numeric(6, 2) check (envio_distancia_km is null or envio_distancia_km >= 0),
  add column if not exists envio_con_lluvia boolean;

-- Seguridad: estas columnas solo cambian por la funcion definer de abajo (corre como su dueno, no como authenticated/anon).
create or replace function restaurantes.orders_envio_guarda()
returns trigger
language plpgsql
set search_path = restaurantes, pg_temp
as $$
begin
  if (new.cargo_envio is distinct from old.cargo_envio
      or new.envio_distancia_km is distinct from old.envio_distancia_km
      or new.envio_con_lluvia is distinct from old.envio_con_lluvia)
     and current_user in ('authenticated', 'anon') then
    raise exception 'el cargo de envio del pedido solo lo registra el sistema' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function restaurantes.orders_envio_guarda() from public, anon, authenticated;
drop trigger if exists orders_envio_guarda on restaurantes.orders;
create trigger orders_envio_guarda
  before update of cargo_envio, envio_distancia_km, envio_con_lluvia on restaurantes.orders
  for each row execute function restaurantes.orders_envio_guarda();

-- Sistema: guarda el envio cobrado de un pedido recien creado. Una sola vez (no pisa un cargo ya guardado). Devuelve true si lo guardo.
create or replace function restaurantes.sistema_pedido_envio_registrar(
  p_organization_id uuid,
  p_order_id uuid,
  p_cargo numeric,
  p_distancia_km numeric,
  p_con_lluvia boolean
)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_id uuid;
begin
  if auth.uid() is not null then
    raise exception 'sistema_pedido_envio_registrar es solo para la sesion de sistema' using errcode = '42501';
  end if;
  if p_cargo is null or p_cargo < 0 or p_cargo > 100000 or p_distancia_km is null or p_distancia_km < 0 or p_distancia_km > 1000 or p_con_lluvia is null then
    raise exception 'sistema_pedido_envio_registrar: cargo o distancia invalidos' using errcode = '22023';
  end if;
  update restaurantes.orders o
     set cargo_envio = round(p_cargo, 2), envio_distancia_km = round(p_distancia_km, 2), envio_con_lluvia = p_con_lluvia
   where o.id = p_order_id and o.organization_id = p_organization_id and o.cargo_envio is null
  returning o.id into v_id;
  return v_id is not null;
end;
$$;

revoke all on function restaurantes.sistema_pedido_envio_registrar(uuid, uuid, numeric, numeric, boolean) from public, anon;
grant execute on function restaurantes.sistema_pedido_envio_registrar(uuid, uuid, numeric, numeric, boolean) to authenticated, service_role;
