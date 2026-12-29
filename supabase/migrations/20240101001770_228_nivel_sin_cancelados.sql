-- 228 -- Nivel del cliente (Black, Platinum, Gold, Blue): sin sumar pedidos cancelados ni no recogidos.
--
-- POR QUÉ: las tres funciones del nivel (002, 006 y 054) sumaban el total de TODOS los pedidos, también los cancelados, mientras que la ficha y la lista de clientes muestran
-- lo gastado solo con pedidos vigentes. Un cliente podía subir de nivel por pedidos que nunca pagó.
--
-- QUÉ HACE: misma firma y mismo resultado, con el filtro de estados que ya usa la ficha (`ESTADOS_PEDIDO_VIGENTE`). No toca datos: el nivel se calcula al leer.
--
-- Justificación de seguridad: siguen siendo SECURITY INVOKER con search_path fijo; `create or replace` conserva sus permisos. Leen lo mismo que antes, con menos filas.
--
-- ORDEN DE DESPLIEGUE: indistinto. Prueba: scripts/verify-restaurantes-clientes-import/ (A5).
--
-- REVERSA: volver a crear las tres funciones con el cuerpo de la 002, la 006 y la 054.

create or replace function restaurantes.calc_customer_tier(p_organization_id uuid, p_customer_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = restaurantes
as $$
  with clientes as (
    select
      c.id,
      c.order_count,
      coalesce(g.gasto, 0) as gasto
    from restaurantes.customers c
    left join (
      select customer_id, sum(total) as gasto
      from restaurantes.orders
      where organization_id = p_organization_id and customer_id is not null
        and status in ('pending', 'preparando', 'en_camino', 'entregado', 'completado')
      group by customer_id
    ) g on g.customer_id = c.id
    where c.organization_id = p_organization_id
  ),
  meta as (
    select
      count(*) as n,
      count(*) filter (where gasto > 0) as con_gasto,
      count(*) filter (where order_count > 0) as con_frecuencia
    from clientes
  ),
  metrica as (
    select case
      when (select n from meta) = 0 then 'sin_datos'
      when (select con_gasto from meta) >= greatest(1, ceil((select n from meta)::numeric * 0.3)) then 'gasto'
      when (select con_frecuencia from meta) > 0 then 'frecuencia'
      else 'sin_datos'
    end as elegida
  ),
  valores as (
    select
      id,
      case (select elegida from metrica)
        when 'gasto' then gasto
        when 'frecuencia' then order_count::numeric
        else 0::numeric
      end as valor
    from clientes
  ),
  ranked as (
    select
      id,
      (rank() over (order by valor asc) - 1) as rank_min,
      count(*) over (partition by valor) as tie_count,
      count(*) over () as n
    from valores
  ),
  percentiles as (
    select
      id,
      case
        when n = 1 then 100::numeric
        else (((rank_min::numeric + rank_min + tie_count - 1) / 2.0) / (n - 1)) * 100
      end as percentil
    from ranked
  )
  select case
    when (select elegida from metrica) = 'sin_datos' then jsonb_build_object('tier', null, 'percentile', null)
    else coalesce(
      (
        select jsonb_build_object(
          'tier', case
            when p.percentil >= 95 then 'BLACK'
            when p.percentil >= 90 then 'PLATINUM'
            when p.percentil >= 70 then 'GOLD'
            else 'BLUE'
          end,
          'percentile', round(p.percentil, 2)
        )
        from percentiles p
        where p.id = p_customer_id
      ),
      jsonb_build_object('tier', null, 'percentile', null)
    )
  end;
$$;

create or replace function restaurantes.calc_customer_tier_distribution(p_organization_id uuid)
returns table(metric text, black bigint, platinum bigint, gold bigint, blue bigint, without_tier bigint)
language sql
stable
security invoker
set search_path = restaurantes
as $$
  with clientes as (
    select
      c.id,
      c.order_count,
      coalesce(g.gasto, 0) as gasto
    from restaurantes.customers c
    left join (
      select customer_id, sum(total) as gasto
      from restaurantes.orders
      where organization_id = p_organization_id and customer_id is not null
        and status in ('pending', 'preparando', 'en_camino', 'entregado', 'completado')
      group by customer_id
    ) g on g.customer_id = c.id
    where c.organization_id = p_organization_id
  ),
  meta as (
    select
      count(*) as n,
      count(*) filter (where gasto > 0) as con_gasto,
      count(*) filter (where order_count > 0) as con_frecuencia
    from clientes
  ),
  metrica as (
    select case
      when (select n from meta) = 0 then 'sin_datos'
      when (select con_gasto from meta) >= greatest(1, ceil((select n from meta)::numeric * 0.3)) then 'gasto'
      when (select con_frecuencia from meta) > 0 then 'frecuencia'
      else 'sin_datos'
    end as elegida
  ),
  valores as (
    select
      id,
      case (select elegida from metrica)
        when 'gasto' then gasto
        when 'frecuencia' then order_count::numeric
        else 0::numeric
      end as valor
    from clientes
  ),
  ranked as (
    select
      id,
      (rank() over (order by valor asc) - 1) as rank_min,
      count(*) over (partition by valor) as tie_count,
      count(*) over () as n
    from valores
  ),
  percentiles as (
    select
      id,
      case
        when n = 1 then 100::numeric
        else (((rank_min::numeric + rank_min + tie_count - 1) / 2.0) / (n - 1)) * 100
      end as percentil
    from ranked
  ),
  tiers as (
    select
      id,
      case
        when p.percentil >= 95 then 'BLACK'
        when p.percentil >= 90 then 'PLATINUM'
        when p.percentil >= 70 then 'GOLD'
        else 'BLUE'
      end as tier
    from percentiles p
  )
  select
    m.elegida,
    case when m.elegida = 'sin_datos' then 0 else (select count(*) from tiers where tier = 'BLACK') end,
    case when m.elegida = 'sin_datos' then 0 else (select count(*) from tiers where tier = 'PLATINUM') end,
    case when m.elegida = 'sin_datos' then 0 else (select count(*) from tiers where tier = 'GOLD') end,
    case when m.elegida = 'sin_datos' then 0 else (select count(*) from tiers where tier = 'BLUE') end,
    case when m.elegida = 'sin_datos' then (select n from meta) else 0 end
  from metrica m;
$$;

create or replace function restaurantes.customer_tiers(p_organization_id uuid)
returns table (customer_id uuid, tier text, percentile numeric)
language sql
stable
security invoker
set search_path = restaurantes, pg_temp
as $$
  with clientes as (
    select c.id, c.order_count, coalesce(g.gasto, 0) as gasto
    from restaurantes.customers c
    left join (
      select o.customer_id, sum(o.total) as gasto
      from restaurantes.orders o
      where o.organization_id = p_organization_id and o.customer_id is not null
        and o.status in ('pending', 'preparando', 'en_camino', 'entregado', 'completado')
      group by o.customer_id
    ) g on g.customer_id = c.id
    where c.organization_id = p_organization_id
  ),
  meta as (
    select
      count(*) as n,
      count(*) filter (where gasto > 0) as con_gasto,
      count(*) filter (where order_count > 0) as con_frecuencia
    from clientes
  ),
  metrica as (
    select case
      when (select n from meta) = 0 then 'sin_datos'
      when (select con_gasto from meta) >= greatest(1, ceil((select n from meta)::numeric * 0.3)) then 'gasto'
      when (select con_frecuencia from meta) > 0 then 'frecuencia'
      else 'sin_datos'
    end as elegida
  ),
  valores as (
    select id,
      case (select elegida from metrica)
        when 'gasto' then gasto
        when 'frecuencia' then order_count::numeric
        else 0::numeric
      end as valor
    from clientes
  ),
  ranked as (
    select id,
      (rank() over (order by valor asc) - 1) as rank_min,
      count(*) over (partition by valor) as tie_count,
      count(*) over () as n
    from valores
  ),
  percentiles as (
    select id,
      case
        when n = 1 then 100::numeric
        else (((rank_min::numeric + rank_min + tie_count - 1) / 2.0) / (n - 1)) * 100
      end as percentil
    from ranked
  )
  select p.id as customer_id,
    case
      when (select elegida from metrica) = 'sin_datos' then null
      when p.percentil >= 95 then 'BLACK'
      when p.percentil >= 90 then 'PLATINUM'
      when p.percentil >= 70 then 'GOLD'
      else 'BLUE'
    end as tier,
    case when (select elegida from metrica) = 'sin_datos' then null else round(p.percentil, 2) end as percentile
  from percentiles p;
$$;
