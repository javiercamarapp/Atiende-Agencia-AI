-- 226 -- Cobertura de Estadísticas (primer y último día con ventas): leer los extremos en vez de todos los pedidos.
--
-- POR QUÉ: `cfo_cobertura` (204) corre en todas las pantallas de Estadísticas y revisaba cada pedido de la sucursal, desde el primero, para quedarse con dos fechas: su costo
-- crecía con la historia. Ahora toma el primero y el último de los índices que ya existen por sucursal y fecha.
--
-- QUÉ HACE: misma firma y mismo resultado. `least` y `greatest` ignoran los nulos, así que una sucursal sin programados promovidos (o solo con ellos) responde igual.
--
-- Justificación de seguridad: conserva SECURITY DEFINER, search_path fijo, la validación de alcance (`cfo_resolver_sucursales`) y sus permisos. No lee nada nuevo.
--
-- ORDEN DE DESPLIEGUE: indistinto; no depende de la 224 ni de la 225. Prueba: scripts/verify-restaurantes-velocidad/.
--
-- REVERSA: volver a crear `cfo_cobertura` con el cuerpo de la 204.

create or replace function restaurantes.cfo_cobertura(p_org uuid, p_props uuid[])
returns table (
  property_id uuid,
  primer_dia date,
  ultimo_dia date,
  zona text,
  corte text
)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_props uuid[];
begin
  v_props := restaurantes.cfo_resolver_sucursales(p_org, p_props);
  return query
    select pr.pid,
           case when m.mn is null then null else restaurantes.dia_negocio(pr.pid, m.mn) end,
           case when m.mx is null then null else restaurantes.dia_negocio(pr.pid, m.mx) end,
           restaurantes.voz_zona_horaria(pr.pid),
           restaurantes.dia_negocio_corte(pr.pid)::text
      from unnest(v_props) as pr(pid)
      left join lateral (
        -- Los dos extremos salen de los indices por sucursal y fecha: primero los pedidos normales; aparte los programados ya promovidos, que cuentan por su promocion.
        select least(n1.at, p1.at) as mn, greatest(n2.at, p2.at) as mx
          from (select 1) uno
          left join lateral (
            select o.created_at as at from restaurantes.orders o
             where o.organization_id = p_org and o.property_id = pr.pid and o.promovido_at is null
               and o.status <> 'programado'
               -- Misma regla que la 200: la venta de plataforma entra por sus liquidaciones, no por aquí.
               and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
               and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
             order by o.created_at limit 1
          ) n1 on true
          left join lateral (
            select o.created_at as at from restaurantes.orders o
             where o.organization_id = p_org and o.property_id = pr.pid and o.promovido_at is null
               and o.status <> 'programado'
               and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
               and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
             order by o.created_at desc limit 1
          ) n2 on true
          left join lateral (
            select o.promovido_at as at from restaurantes.orders o
             where o.organization_id = p_org and o.property_id = pr.pid and o.promovido_at is not null
               and o.status <> 'programado'
               and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
               and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
             order by o.promovido_at limit 1
          ) p1 on true
          left join lateral (
            select o.promovido_at as at from restaurantes.orders o
             where o.organization_id = p_org and o.property_id = pr.pid and o.promovido_at is not null
               and o.status <> 'programado'
               and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
               and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
             order by o.promovido_at desc limit 1
          ) p2 on true
      ) m on true
     order by pr.pid;
end;
$$;
revoke all on function restaurantes.cfo_cobertura(uuid, uuid[]) from public, anon;
grant execute on function restaurantes.cfo_cobertura(uuid, uuid[]) to authenticated;
