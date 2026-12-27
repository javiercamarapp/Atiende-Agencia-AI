-- 204 -- Estadísticas: el primer y el último día de una sucursal son los de su VENTA DIRECTA, igual que las cifras.
--
-- POR QUÉ: desde la 200 las ventas no cuentan pedidos de plataforma (Rappi, Uber, DiDi), pero `cfo_cobertura` (081) sí los contaba. Con pedidos de Rappi más
-- recientes que la última venta directa, el panel creía que había ventas en la semana: abría en un periodo en ceros y anunciaba una «última venta» que no sumaba.
--
-- QUÉ HACE: vuelve a definir `restaurantes.cfo_cobertura` con la misma firma y agrega esa condición. Una sucursal que solo tiene pedidos de plataforma responde
-- sin fechas, como una sin ventas.
--
-- Justificación de seguridad: igual que la 081. SECURITY DEFINER con search_path fijo; `cfo_resolver_sucursales` autoriza al usuario antes de leer; ejecución solo
-- para `authenticated`. No agrega tablas, permisos ni políticas.
--
-- Depende de 081, 200 y 203. Orden de despliegue: indistinto. Prueba: scripts/verify-restaurantes-cfo-ultima-venta-directa/.
-- REVERSA: volver a ejecutar `create or replace function restaurantes.cfo_cobertura` de la 081.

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
        select min(coalesce(o.promovido_at, o.created_at)) as mn, max(coalesce(o.promovido_at, o.created_at)) as mx
          from restaurantes.orders o
         where o.organization_id = p_org and o.property_id = pr.pid
           and o.status <> 'programado'
           -- Misma regla que la 200: la venta de plataforma entra por sus liquidaciones, no por aquí.
           and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
           and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
      ) m on true
     order by pr.pid;
end;
$$;
revoke all on function restaurantes.cfo_cobertura(uuid, uuid[]) from public, anon;
grant execute on function restaurantes.cfo_cobertura(uuid, uuid[]) to authenticated;
