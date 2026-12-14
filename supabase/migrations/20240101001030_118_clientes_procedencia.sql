-- 118 -- Procedencia de los clientes, ranking de la cartera y Rappi/Uber como fuentes validas de pedido (14-dic-2026).
-- Interno 118, prefijo de supabase/migrations 20240101001030.
--
-- CONTEXTO: el historial de clientes se importo a produccion con la procedencia dentro de `customers.import_notas` (texto libre, 076) y sin un
-- campo propio, asi que la pagina de Clientes no podia filtrar por "de donde vino" ni separar a los socios del gimnasio.
--
-- QUE HACE (todo aditivo e idempotente; ninguna columna existente cambia de tipo):
--   1. restaurantes.customers.procedencia text[] (nullable): lista ABIERTA de fuentes con formato validado por CHECK: de 1 a 12 elementos, cada
--      uno `^[a-z][a-z0-9_]{1,47}$` (p. ej. whatsapp_salamanca_express, punto_de_venta, gym, rappi, uber, softrestaurant, manual). No es una lista
--      cerrada: una fuente nueva no exige otra migracion, pero nunca entra texto libre, mayusculas, espacios ni PII.
--   2. restaurantes.procedencia_desde_notas(text) -> text[]: parser PURO (immutable, sin tablas) del formato que escribio la importacion historica.
--      FORMATO QUE PARSEA (exactamente el de la importacion del 14-dic): `import_notas` es una serie de pares «Clave: valor» unidos por «. »,
--      p. ej. «Procedencia: Socios del gym 2026 + WhatsApp Salamanca Express. Pidió en: Salamanca Express (3). Segmento: ...». Se toma SOLO el
--      valor de la clave «Procedencia» (desde «Procedencia: » hasta el siguiente «. <Clave>: » o el final; se quita un «…» o «.» final de un
--      texto recortado) y se parte por « + ». Cada parte se traduce asi (sin acentos ni mayusculas al comparar):
--        «WhatsApp <negocio>»                    -> whatsapp_<negocio en minusculas, sin acentos ni apostrofos, no alfanumerico -> _>
--        contiene «gym» o «gimnasio»             -> gym
--        contiene «punto de venta»               -> punto_de_venta
--        «Contactos del teléfono de <negocio>»   -> contactos_<negocio como arriba>   («Contactos del teléfono» sin negocio -> contactos_telefono)
--        empieza con «Base de clientes»          -> base_clientes
--        contiene «rappi» / «uber» / «softrestaurant» / «soft restaurant» -> rappi / uber / softrestaurant
--        cualquier otra cosa                     -> se descarta (no se adivina)
--      Sin clave «Procedencia», o sin ninguna parte reconocible, devuelve null. Duplicados fuera; se conserva el orden de aparicion.
--   3. Relleno IDEMPOTENTE: `procedencia = procedencia_desde_notas(import_notas)` solo en filas con procedencia null e import_notas no null. Cada
--      fila lee unicamente SU PROPIO import_notas: nunca cruza clientes ni organizaciones (las bases de cuentas distintas no se mezclan). Si el
--      texto no es reconocible queda null. Repetirlo no cambia nada (solo toca filas aun en null y el parser es determinista).
--   4. restaurantes.clientes_cartera_v2(...): la cartera de 054 mas filtro por procedencia, segmento del gimnasio («gym» / «sin_gym»), ranking por
--      monto gastado o por numero de pedidos (paginado por offset) y, por fila, procedencia, total gastado, pedidos vigentes y las sucursales
--      (marcas) donde ha pedido, derivadas de restaurantes.orders de la MISMA organizacion. clientes_cartera (054) queda igual.
--   5. restaurantes.orders.source admite tambien 'rappi' y 'uber' (el CHECK se reemplaza por uno mas amplio, NOT VALID + VALIDATE: no se reescribe
--      la tabla). Ningun valor existente deja de ser valido. Nadie escribe aun esos valores: el detalle del pedido ya sabe nombrarlos.
--
-- JUSTIFICACION DE SEGURIDAD:
--   * customers.procedencia: SIN GRANT nuevo. authenticated solo tiene SELECT de tabla (001) bajo la policy existente «staff ve clientes de su
--     organizacion»; anon no tiene acceso a la tabla. Nadie la escribe desde la API en esta migracion (solo el relleno, que corre como dueno).
--   * procedencia_desde_notas: IMMUTABLE, SECURITY INVOKER (default), search_path fijo, no lee tablas ni escribe. revoke de public/anon y execute solo
--     a authenticated y service_role (no hay motivo para exponerla a anon).
--   * clientes_cartera_v2: SECURITY INVOKER con search_path fijo: corre con los privilegios del llamador, asi la RLS existente de customers, orders y
--     core.property sigue siendo la barrera (el id de OTRA organizacion devuelve cero filas, nunca datos ajenos). Valida cada parametro (22023).
--     No escribe nada. revoke de public/anon; execute solo a authenticated. La ruta de la API exige ademas MANAGER_ROLES y enmascara el telefono
--     para el rol staff.
--   * orders.source: solo amplia la lista de valores aceptados; no cambia GRANTs ni policies.
--
-- Compatibilidad con la base SIN migrar: el TypeScript llama a clientes_cartera_v2 y lee customers.procedencia dentro de un SAVEPOINT
-- (runWithSavepointFallback) y, ante 42883/42P01/42703, cae a clientes_cartera (054) o a «no disponible aun». Orden de despliegue: antes o despues
-- del codigo.
-- Verificacion: scripts/verify-clientes-procedencia (parser, relleno idempotente, CHECK, cartera v2 positivo/negativo/cross-tenant/anon, source).
--
-- REVERSA (pierde solo la columna nueva; el texto original sigue en import_notas):
--   drop function if exists restaurantes.clientes_cartera_v2(uuid, text, text, integer, uuid, text, text, text, text, integer, uuid, integer);
--   drop function if exists restaurantes.procedencia_desde_notas(text);
--   alter table restaurantes.customers drop constraint if exists customers_procedencia_formato_check;
--   alter table restaurantes.customers drop column if exists procedencia;
--   -- orders.source: solo si no hay filas con 'rappi' o 'uber':
--   alter table restaurantes.orders drop constraint if exists orders_source_check;
--   alter table restaurantes.orders add constraint orders_source_check check (source in ('web', 'voice', 'whatsapp', 'admin'));

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) Columna y formato
-- ═══════════════════════════════════════════════════════════════════════════
alter table restaurantes.customers add column if not exists procedencia text[];

do $do$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'restaurantes.customers'::regclass and conname = 'customers_procedencia_formato_check'
  ) then
    -- array_position(.., null) is null = ningun elemento nulo (array_to_string se los saltaria).
    alter table restaurantes.customers add constraint customers_procedencia_formato_check check (
      procedencia is null
      or (
        cardinality(procedencia) between 1 and 12
        and array_position(procedencia, null) is null
        and array_to_string(procedencia, ',') ~ '^[a-z][a-z0-9_]{1,47}(,[a-z][a-z0-9_]{1,47})*$'
      )
    );
  end if;
end
$do$;

-- Filtro por procedencia (`procedencia @> array[...]`). En produccion se construye antes con scripts/indices-concurrentes/118_clientes_procedencia.sql
-- (sin bloquear escrituras); aqui `if not exists` lo deja igual.
create index if not exists customers_procedencia_idx on restaurantes.customers using gin (procedencia) where procedencia is not null;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2) Parser de import_notas (puro)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.procedencia_desde_notas(p_notas text)
returns text[]
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_valor text;
  v_parte text;
  v_norm text;
  v_slug text;
  v_fuente text;
  v_salida text[] := array[]::text[];
begin
  if p_notas is null then
    return null;
  end if;
  -- Valor de la clave «Procedencia»: desde «Procedencia: » (al inicio o tras «. ») hasta el siguiente «. <Clave>: » (Clave = mayuscula inicial,
  -- sin «:» ni «.», hasta 40 caracteres) o el final. Dos pasos con un solo cuantificador cada uno (la codicia de un RE de Postgres la fija su
  -- primer cuantificador, asi que un «.*?» seguido de alternativas no corta donde parece).
  v_valor := substring(p_notas from '(?:^|\. )Procedencia: (.*)$');
  if v_valor is null then
    return null;
  end if;
  v_valor := regexp_replace(v_valor, '\. [[:upper:]][^:.]{0,39}: .*$', '');
  v_valor := btrim(regexp_replace(v_valor, '[….]+$', ''));

  foreach v_parte in array regexp_split_to_array(v_valor, '\s+\+\s+') loop
    v_norm := lower(translate(btrim(v_parte), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'));
    v_fuente := null;
    if v_norm ~ '^whatsapp\s+\S' then
      v_slug := btrim(regexp_replace(regexp_replace(substring(v_norm from '^whatsapp\s+(.*)$'), '[''’`´]', '', 'g'), '[^a-z0-9]+', '_', 'g'), '_');
      v_fuente := 'whatsapp_' || left(v_slug, 38);
    elsif v_norm ~ '(gym|gimnasio)' then
      v_fuente := 'gym';
    elsif v_norm ~ 'punto de venta' then
      v_fuente := 'punto_de_venta';
    elsif v_norm ~ '^contactos del telefono' then
      v_slug := btrim(regexp_replace(regexp_replace(coalesce(substring(v_norm from '^contactos del telefono de\s+(.*)$'), ''), '[''’`´]', '', 'g'), '[^a-z0-9]+', '_', 'g'), '_');
      v_fuente := case when v_slug = '' then 'contactos_telefono' else 'contactos_' || left(v_slug, 38) end;
    elsif v_norm ~ '^base de clientes' then
      v_fuente := 'base_clientes';
    elsif v_norm ~ 'rappi' then
      v_fuente := 'rappi';
    elsif v_norm ~ 'uber' then
      v_fuente := 'uber';
    elsif v_norm ~ 'soft\s*restaurant' then
      v_fuente := 'softrestaurant';
    end if;
    v_fuente := btrim(v_fuente, '_');
    if v_fuente is not null and v_fuente ~ '^[a-z][a-z0-9_]{1,47}$' and not (v_fuente = any (v_salida)) and cardinality(v_salida) < 12 then
      v_salida := v_salida || v_fuente;
    end if;
  end loop;

  return case when cardinality(v_salida) = 0 then null else v_salida end;
end;
$$;

revoke all on function restaurantes.procedencia_desde_notas(text) from public, anon;
grant execute on function restaurantes.procedencia_desde_notas(text) to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Relleno idempotente: cada fila con SU import_notas, nada mas
-- ═══════════════════════════════════════════════════════════════════════════
update restaurantes.customers c
set procedencia = restaurantes.procedencia_desde_notas(c.import_notas)
where c.procedencia is null
  and c.import_notas is not null
  and restaurantes.procedencia_desde_notas(c.import_notas) is not null;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4) Cartera v2: procedencia, segmento del gimnasio, ranking y marcas donde ha pedido
--    p_segmento: 'gym' (procedencia incluye gym) | 'sin_gym' (no la incluye o no tiene procedencia).
--    p_orden: 'id' (cursor = ultimo id, igual que 054) | 'gastado' | 'pedidos' (ranking; pagina con p_offset).
--    Pedido vigente = pending, preparando, en_camino, entregado o completado (mismo criterio que cartera_kpis, 054).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.clientes_cartera_v2(
  p_organization_id uuid,
  p_nivel text default null,
  p_frecuencia text default null,
  p_inactivo_dias integer default null,
  p_property_id uuid default null,
  p_search text default null,
  p_procedencia text default null,
  p_segmento text default null,
  p_orden text default 'id',
  p_limit integer default 50,
  p_cursor uuid default null,
  p_offset integer default 0
)
returns table (
  customer_id uuid,
  phone text,
  name text,
  order_count integer,
  last_order_at timestamptz,
  tier text,
  procedencia text[],
  total_gastado numeric,
  pedidos_vigentes integer,
  marcas jsonb
)
language plpgsql
stable
security invoker
set search_path = restaurantes, pg_temp
as $$
#variable_conflict use_column
begin
  if p_nivel is not null and p_nivel not in ('BLACK', 'PLATINUM', 'GOLD', 'BLUE') then
    raise exception 'clientes_cartera_v2: nivel invalido' using errcode = '22023';
  end if;
  if p_frecuencia is not null and p_frecuencia not in ('una_vez', 'recurrentes') then
    raise exception 'clientes_cartera_v2: frecuencia invalida' using errcode = '22023';
  end if;
  if p_inactivo_dias is not null and (p_inactivo_dias < 1 or p_inactivo_dias > 3650) then
    raise exception 'clientes_cartera_v2: dias sin pedir fuera de rango' using errcode = '22023';
  end if;
  if p_procedencia is not null and p_procedencia !~ '^[a-z][a-z0-9_]{1,47}$' then
    raise exception 'clientes_cartera_v2: procedencia invalida' using errcode = '22023';
  end if;
  if p_segmento is not null and p_segmento not in ('gym', 'sin_gym') then
    raise exception 'clientes_cartera_v2: segmento invalido' using errcode = '22023';
  end if;
  if p_orden is null or p_orden not in ('id', 'gastado', 'pedidos') then
    raise exception 'clientes_cartera_v2: orden invalido' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'clientes_cartera_v2: limite invalido' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 or p_offset > 100000 then
    raise exception 'clientes_cartera_v2: desplazamiento invalido' using errcode = '22023';
  end if;

  return query
    with base as (
      select c.id, c.phone, c.name, c.order_count, c.last_order_at, c.procedencia
      from restaurantes.customers c
      where c.organization_id = p_organization_id
        and (p_frecuencia is null
             or (p_frecuencia = 'una_vez' and c.order_count = 1)
             or (p_frecuencia = 'recurrentes' and c.order_count >= 2))
        and (p_inactivo_dias is null
             or c.last_order_at is null
             or c.last_order_at < now() - make_interval(days => p_inactivo_dias))
        and (p_property_id is null
             or exists (select 1 from restaurantes.orders o
                        where o.organization_id = p_organization_id and o.customer_id = c.id and o.property_id = p_property_id))
        and (p_search is null or p_search = ''
             or c.name ilike '%' || p_search || '%' or c.phone ilike '%' || p_search || '%')
        and (p_procedencia is null or c.procedencia @> array[p_procedencia])
        and (p_segmento is null
             or (p_segmento = 'gym' and c.procedencia @> array['gym'])
             or (p_segmento = 'sin_gym' and (c.procedencia is null or not (c.procedencia @> array['gym']))))
        and (p_orden <> 'id' or p_cursor is null or c.id > p_cursor)
    ),
    por_sucursal as (
      select o.customer_id, o.property_id,
             count(*) filter (where o.status in ('pending', 'preparando', 'en_camino', 'entregado', 'completado'))::int as pedidos,
             coalesce(sum(o.total) filter (where o.status in ('pending', 'preparando', 'en_camino', 'entregado', 'completado')), 0) as gastado
      from restaurantes.orders o
      join base b on b.id = o.customer_id
      where o.organization_id = p_organization_id
      group by o.customer_id, o.property_id
    ),
    agregado as (
      select s.customer_id,
             sum(s.gastado) as gastado,
             sum(s.pedidos)::int as pedidos,
             jsonb_agg(jsonb_build_object('propertyId', s.property_id, 'nombre', p.name, 'pedidos', s.pedidos)
                       order by s.pedidos desc, p.name asc nulls last) filter (where s.pedidos > 0) as marcas
      from por_sucursal s
      left join core.property p on p.id = s.property_id and p.organization_id = p_organization_id
      group by s.customer_id
    ),
    niveles as (
      select t.customer_id, t.tier from restaurantes.customer_tiers(p_organization_id) t
    )
    select b.id, b.phone, b.name, b.order_count, b.last_order_at, n.tier, b.procedencia,
           coalesce(a.gastado, 0), coalesce(a.pedidos, 0), coalesce(a.marcas, '[]'::jsonb)
    from base b
    left join agregado a on a.customer_id = b.id
    left join niveles n on n.customer_id = b.id
    where p_nivel is null or n.tier = p_nivel
    order by
      case when p_orden = 'gastado' then coalesce(a.gastado, 0) end desc nulls last,
      case when p_orden = 'pedidos' then coalesce(a.pedidos, 0) end desc nulls last,
      case when p_orden = 'pedidos' then coalesce(a.gastado, 0) end desc nulls last,
      b.id asc
    limit p_limit
    offset case when p_orden = 'id' then 0 else p_offset end;
end;
$$;

revoke all on function restaurantes.clientes_cartera_v2(uuid, text, text, integer, uuid, text, text, text, text, integer, uuid, integer) from public, anon;
grant execute on function restaurantes.clientes_cartera_v2(uuid, text, text, integer, uuid, text, text, text, text, integer, uuid, integer) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5) Rappi y Uber como fuentes validas de pedido (ampliar el CHECK sin reescribir la tabla)
-- ═══════════════════════════════════════════════════════════════════════════
alter table restaurantes.orders drop constraint if exists orders_source_check;
alter table restaurantes.orders add constraint orders_source_check
  check (source in ('web', 'voice', 'whatsapp', 'admin', 'rappi', 'uber')) not valid;
alter table restaurantes.orders validate constraint orders_source_check;
