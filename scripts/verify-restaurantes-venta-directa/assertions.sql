\set ON_ERROR_STOP on
\pset pager off
\echo '=== 1. la venta directa cuadra sin contar plataformas ni el renglon historico ==='
begin;
\if :{?con200}
\else
\set con200 1
\endif
-- Un día (20-nov-2026, 14:00 en Mérida): WhatsApp con platillo $200, importado sin detalle $300, teléfono $100, Rappi $1,000, Uber $2,000 y un Rappi cancelado $400.
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-0000000200d1', 'restaurantes', 'Prueba', 'prueba-200', 'active');
insert into core.staff_user (id, email, full_name) values ('00000000-0000-0000-0000-0000000200a1', 'duenio@prueba.mx', 'Dueño');
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values ('00000000-0000-0000-0000-0000000200a1', '00000000-0000-0000-0000-0000000200d1', 'owner', 'owner');
insert into core.property (id, organization_id, vertical, name) values ('00000000-0000-0000-0000-0000000200e1', '00000000-0000-0000-0000-0000000200d1', 'restaurantes', 'Centro');
insert into restaurantes.branch_detail (property_id, slug, organization_id, zona_horaria) values ('00000000-0000-0000-0000-0000000200e1', 'centro', '00000000-0000-0000-0000-0000000200d1', 'America/Merida');
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, source, canal, created_at, items)
select '00000000-0000-0000-0000-0000000200d1', '00000000-0000-0000-0000-0000000200e1', 'x', '', t, e, s, 'recoger', '2026-11-20T20:00:00Z', i::jsonb
  from (values
    (200, 'entregado', 'whatsapp', '[{"id":"taco","name":"Taco","price":100,"quantity":1},{"id":"agua","name":"Agua","price":100,"quantity":1}]'),
    (300, 'entregado', 'whatsapp', '[{"id":"h1","name":"Pedido histórico (WhatsApp)","price":300,"quantity":1}]'),
    (100, 'entregado', 'voice', '[{"id":"taco","name":"Taco","price":100,"quantity":1}]'),
    (1000, 'entregado', 'rappi', '[{"id":"r1","name":"Kilo","price":1000,"quantity":1}]'),
    (2000, 'entregado', 'uber', '[{"id":"u1","name":"Pepito","price":2000,"quantity":1}]'),
    (400, 'cancelado', 'rappi', '[{"id":"r1","name":"Kilo","price":400,"quantity":1}]')
  ) v(t, e, s, i);
-- Venta directa esperada: 3 pedidos y $600 (200 + 300 + 100). `con200` = 0 prueba solo lo que filtra el código; 1 prueba las funciones.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000200a1', false) as sesion \gset
select set_config('prueba.con200', :'con200', false) as modo \gset
do $$
declare
  o constant uuid := '00000000-0000-0000-0000-0000000200d1'; b constant uuid := '00000000-0000-0000-0000-0000000200e1'; d constant date := '2026-11-20';
  m boolean := current_setting('prueba.con200') = '1'; n bigint; c bigint; j jsonb; r record;
  procedure_ok text;
begin
  -- Consultas del código (repositorio-postgres.ts): cuadran con y sin la migración.
  select sum(pedidos), sum(neta_centavos) into n, c from restaurantes.cfo_ventas_diarias(o, array[b], d, d, 50) where source not in ('rappi', 'uber', 'uber_eats', 'didi');
  if (n, c) is distinct from (3::bigint, 60000::bigint) then raise exception 'ventas diarias: % pedidos, % centavos', n, c; end if;
  select sum(pedidos), sum(neta_centavos) into n, c from restaurantes.cfo_ventas_hora(o, array[b], d, d) where source not in ('rappi', 'uber', 'uber_eats', 'didi');
  if (n, c) is distinct from (3::bigint, 60000::bigint) then raise exception 'ventas por hora: %, %', n, c; end if;
  select count(*) into n from restaurantes.cfo_productos(o, array[b], d, d) where nombre_actual !~* '^\s*pedido hist[oó]rico' and nombre_actual ilike 'pedido%';
  if n <> 0 then raise exception 'platillos: salio el renglon de relleno'; end if;
  -- Cobros: el origen llega en cada renglón y el código excluye las plataformas.
  j := restaurantes.cobros_leer(o, array[b], d, d);
  select sum((x ->> 'cobrado_centavos')::bigint) into c from jsonb_array_elements(j -> 'metodos') x where x ->> 'source' not in ('rappi', 'uber', 'uber_eats', 'didi');
  if c is distinct from 60000 then raise exception 'cobros: %', c; end if;

  if not m then
    select sum(neta_centavos) into c from restaurantes.cfo_ventas_diarias(o, array[b], d, d, 50);
    if c <> 360000 then raise exception 'la prueba no distingue: sin la 200 debia dar 360000 y dio %', c; end if;
    return;
  end if;

  select sum(pedidos), sum(neta_centavos), sum(cancelados) into r from restaurantes.cfo_ventas_diarias(o, array[b], d, d, 50);
  if r is distinct from row (3::numeric, 60000::numeric, 0::numeric) then raise exception '200 ventas diarias: %', r; end if;
  select array_agg(distinct nombre_actual order by nombre_actual)::text into procedure_ok from restaurantes.cfo_productos(o, array[b], d, d);
  if procedure_ok <> '{Agua,Taco}' then raise exception '200 platillos: %', procedure_ok; end if;
  j := restaurantes.cfo_canasta_pares(o, array[b], d, d, 50);
  if (j #>> '{totales,0,pedidos_totales}')::int <> 3 or jsonb_array_length(j -> 'pares') <> 1 or (select sum((x ->> 'pedidos')::int) from jsonb_array_elements(j -> 'tickets') x) <> 2 then raise exception '200 pares: %', j; end if;
  j := restaurantes.cierre_agregados(o, b, '2026-11-20T06:00:00Z', '2026-11-21T06:00:00Z');
  if (j ->> 'ventas_centavos')::bigint <> 60000 or (j ->> 'pedidos')::int <> 3 or (j ->> 'cancelados')::int <> 0 then raise exception '200 cierre: %', j; end if;
  select total_orders, total_revenue into r from restaurantes.orders_channel_stats(o, null);
  if r is distinct from row (3::bigint, 600::numeric) then raise exception '200 canales: %', r; end if;
  select total_orders, total_revenue into r from restaurantes.orders_channel_stats_periodo(o, null, '2026-11-20T06:00:00Z', '2026-11-21T06:00:00Z');
  if r is distinct from row (3::bigint, 600::numeric) then raise exception '200 canales del periodo: %', r; end if;
  select average_order_value into c from restaurantes.get_customer_overview_kpis(o);
  if c <> 200 then raise exception '200 ticket promedio: %', c; end if;
  j := restaurantes.ops_indicadores(o, null, d, d);
  if (j ->> 'pedidos')::int <> 3 or (j ->> 'cancelados')::int <> 0 then raise exception '200 indicadores: %', j; end if;
  select count(*) into n from restaurantes.cfo_venta_lean(o, array[b], d, d);
  if n <> 3 then raise exception '200 venta para clientes: %', n; end if;
  -- Permisos: la base interna y el cierre siguen sin ejecución para usuarios; las lecturas del panel la conservan.
  if has_function_privilege('authenticated', 'restaurantes.cfo_pedidos_base(uuid,uuid[],date,date)', 'execute')
     or has_function_privilege('authenticated', 'restaurantes.cfo_venta_lean(uuid,uuid[],date,date)', 'execute')
     or has_function_privilege('anon', 'restaurantes.cfo_productos(uuid,uuid[],date,date)', 'execute')
     or not has_function_privilege('authenticated', 'restaurantes.cfo_productos(uuid,uuid[],date,date)', 'execute')
     or not has_function_privilege('authenticated', 'restaurantes.ops_indicadores(uuid,uuid[],date,date)', 'execute') then
    raise exception '200 permisos';
  end if;
end $$;
rollback;
