-- Migraciones 224, 225 y 226 contra Postgres REAL: mismas respuestas que las reglas que reemplazan, mismos permisos y uso de los indices nuevos.
-- Cada comprobacion pasa por t_es, que termina en ERROR si el valor no es el esperado (un bloque del gate puede tener varias). El alias `should_fail` marca la sentencia que debe
-- terminar en ERROR.
\set ON_ERROR_STOP on
\pset pager off

create function public.t_es(p_que text, p_esperado integer, p_valor integer) returns text language plpgsql as $$
begin
  if p_valor is distinct from p_esperado then
    raise exception '%: se esperaba % y se obtuvo %', p_que, p_esperado, p_valor;
  end if;
  return p_que || ': bien';
end $$;

insert into core.organization (id, vertical, name, slug) values
  ('00000000-0000-0000-0000-000000224001', 'restaurantes', 'Velocidad A', 'velocidad-a'),
  ('00000000-0000-0000-0000-000000224002', 'restaurantes', 'Velocidad B (ajena)', 'velocidad-b');
insert into core.property (id, organization_id, vertical, name) values
  ('00000000-0000-0000-0000-0000002240a1', '00000000-0000-0000-0000-000000224001', 'restaurantes', 'A1 (corte 01:00)'),
  ('00000000-0000-0000-0000-0000002240a2', '00000000-0000-0000-0000-000000224001', 'restaurantes', 'A2 (Madrid)'),
  ('00000000-0000-0000-0000-0000002240a3', '00000000-0000-0000-0000-000000224001', 'restaurantes', 'A3 (sin pedidos)'),
  ('00000000-0000-0000-0000-0000002240b1', '00000000-0000-0000-0000-000000224002', 'restaurantes', 'B1');
insert into restaurantes.branch_detail (property_id, organization_id, slug, zona_horaria) values
  ('00000000-0000-0000-0000-0000002240a1', '00000000-0000-0000-0000-000000224001', 'v-a1', 'America/Merida'),
  ('00000000-0000-0000-0000-0000002240a2', '00000000-0000-0000-0000-000000224001', 'v-a2', 'Europe/Madrid'),
  ('00000000-0000-0000-0000-0000002240a3', '00000000-0000-0000-0000-000000224001', 'v-a3', null),
  ('00000000-0000-0000-0000-0000002240b1', '00000000-0000-0000-0000-000000224002', 'v-b1', 'America/Mexico_City');
insert into restaurantes.branch_policy (property_id, organization_id, horario) values
  ('00000000-0000-0000-0000-0000002240a1', '00000000-0000-0000-0000-000000224001', '[{"dias":[0,1,2,3,4,5,6],"abre":"12:00","cierra":"01:00"}]');
insert into core.staff_user (id, email, full_name, created_via) values
  ('00000000-0000-0000-0000-0000002240f1', 'dueno-a@velocidad.example.com', 'Dueño A', 'seed'),
  ('00000000-0000-0000-0000-0000002240f2', 'dueno-b@velocidad.example.com', 'Dueño B', 'seed');
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values
  ('00000000-0000-0000-0000-0000002240f1', '00000000-0000-0000-0000-000000224001', 'owner', 'owner'),
  ('00000000-0000-0000-0000-0000002240f2', '00000000-0000-0000-0000-000000224002', 'owner', 'owner');
insert into restaurantes.categories (id, organization_id, name, slug) values
  ('00000000-0000-0000-0000-0000002240c1', '00000000-0000-0000-0000-000000224001', 'Tacos', 'tacos');
insert into restaurantes.products (id, organization_id, name, price, category_id)
select ('00000000-0000-0000-0000-0000002241' || lpad(k::text, 2, '0'))::uuid, '00000000-0000-0000-0000-000000224001', 'Producto ' || k, 40 + k, '00000000-0000-0000-0000-0000002240c1'
  from generate_series(1, 6) k;
insert into restaurantes.branch_products (property_id, product_id, price, is_available)
select p, ('00000000-0000-0000-0000-0000002241' || lpad(k::text, 2, '0'))::uuid, 45 + k, true
  from unnest(array['00000000-0000-0000-0000-0000002240a1', '00000000-0000-0000-0000-0000002240a2']::uuid[]) p, generate_series(1, 6) k;

-- 900 pedidos con todos los estados, origenes, promovidos, telefonos de prueba y renglones raros; el producto 6 deja de venderse hace 20 dias.
set session_replication_role = replica;
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, canal_captura, payment_method, created_at, delivered_at, promovido_at, programado_para,
                                 pedido_falso_at)
select md5('v' || i)::uuid, '00000000-0000-0000-0000-000000224001',
       case when i % 3 = 0 then '00000000-0000-0000-0000-0000002240a2' else '00000000-0000-0000-0000-0000002240a1' end::uuid,
       'Cliente', case when i % 41 = 0 then '+52 000-9' || lpad(i::text, 6, '0') else '999' || lpad(i::text, 7, '0') end, 100 + i % 90,
       (array['entregado', 'completado', 'entregado', 'cancelado', 'no_recogido', 'por_aprobar', 'entregado', 'programado'])[1 + i % 8],
       jsonb_build_array(jsonb_build_object('id', '00000000-0000-0000-0000-0000002241' || lpad((1 + i % (case when i < 480 then 5 else 6 end))::text, 2, '0'), 'name', 'P', 'price', 50.5, 'quantity', 1 + i % 3),
                         jsonb_build_object('id', 'x', 'name', 'Roto', 'price', 'abc', 'quantity', 1)),
       (array['whatsapp', 'rappi', 'admin', 'voice', 'uber', 'web', 'admin'])[1 + i % 7], case when i % 14 = 2 then 'mostrador' end, 'efectivo',
       timestamptz '2026-10-20 18:00+00' - i * interval '1 hour', timestamptz '2026-10-20 18:40+00' - i * interval '1 hour',
       case when i % 25 = 0 then timestamptz '2026-10-20 18:00+00' - i * interval '1 hour' + interval '3 days' end,
       case when i % 25 = 0 or i % 8 = 7 then timestamptz '2026-10-20 18:00+00' - i * interval '1 hour' + interval '3 days' end,
       case when i % 50 = 1 then now() end
  from generate_series(1, 900) i;
insert into restaurantes.solicitud_aprobacion (organization_id, property_id, tipo, estado, order_id, reposicion_order_id, decision, resuelta_at)
select o.organization_id, o.property_id, 'compensacion', 'resuelta', o.id, o.id, 'reponer_producto', o.created_at from restaurantes.orders o
 where o.organization_id = '00000000-0000-0000-0000-000000224001' and o.order_number % 11 = 0;
-- Dos cancelados por falta del producto 1 y un pedido atrasado.
insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source, created_at, estimated_delivery_at)
select md5('c' || i)::uuid, '00000000-0000-0000-0000-000000224001', '00000000-0000-0000-0000-0000002240a1', 'Cliente', '9990000001', 50, case when i = 3 then 'preparando' else 'cancelado' end,
       '[{"id":"00000000-0000-0000-0000-000000224101","name":"Producto 1","price":50,"quantity":1}]', 'whatsapp', timestamptz '2026-10-20 18:30+00', timestamptz '2026-10-20 19:30+00'
  from generate_series(1, 3) i;
insert into restaurantes.order_status_events (order_id, organization_id, property_id, to_status, actor, motivo, at)
select md5('c' || i)::uuid, '00000000-0000-0000-0000-000000224001', '00000000-0000-0000-0000-0000002240a1', 'cancelado', 'sistema', 'sin_producto', timestamptz '2026-10-20 18:45+00' from generate_series(1, 2) i;
insert into restaurantes.plataforma_liquidacion_renglon (lote_id, organization_id, property_id, plataforma, fecha, bruto_centavos, neto_centavos)
values (gen_random_uuid(), '00000000-0000-0000-0000-000000224001', '00000000-0000-0000-0000-0000002240a1', 'rappi', '2026-10-18', 200000, 150000);
insert into restaurantes.sr_resumen_dia (lote_id, organization_id, property_id, dia_negocio, tipo_servicio, tickets, bruta_centavos, descuento_centavos, cancelado_centavos, propina_centavos, neta_centavos, forma_pago)
values (gen_random_uuid(), '00000000-0000-0000-0000-000000224001', '00000000-0000-0000-0000-0000002240a1', '2026-10-18', 'domicilio', 1, 100000, 0, 0, 0, 100000, 'plataforma');
set session_replication_role = origin;
analyze restaurantes.orders;

-- Las reglas que las migraciones 224 y 225 llevan escritas dentro de sus consultas. A1 las compara con cfo_renglones y A2 comprueba que sean, letra por letra, las de cada funcion.
create function public.t_renglones(p_items jsonb) returns table (producto_ref text, precio numeric, cantidad numeric) language sql immutable as $$
  select nullif(pg_catalog.btrim(e.value ->> 'id'), '') as producto_ref,
         case when (e.value ->> 'listPrice') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$' then (e.value ->> 'listPrice')::numeric else (e.value ->> 'price')::numeric end as precio,
         (e.value ->> 'quantity')::numeric as cantidad
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) as e(value)
   where pg_catalog.jsonb_typeof(e.value) = 'object'
     and (e.value ->> 'price') ~ '^[0-9]{1,8}(\.[0-9]{1,6})?$'
     and (e.value ->> 'quantity') ~ '^[0-9]{1,6}$'
$$;

\echo '=== A1. las reglas en linea == cfo_renglones con todas las combinaciones de precio, precio de lista y cantidad ==='
with v(x) as (values ('0'::jsonb), ('12'), ('12.5'), ('12345678'), ('123456789'), ('1.1234567'), ('-1'), ('1e3'), ('null'), ('""'), ('" 5"'), ('"5\n"'), ('"5"'), ('".5"'), ('"5."'), ('"1.2.3"'), ('"1,2"'), ('true'), ('[]'), ('"٣"')),
items as (select jsonb_build_array(jsonb_build_object('id', a.x, 'name', b.x, 'price', a.x, 'listPrice', b.x, 'quantity', c.x)) as j from v a, v b, v c
          union all select x from v union all select '[]' union all select '[1, null, "a", [], {}, {"price": 1}, {"price": 1, "quantity": 2}]' union all select null::jsonb)
select public.t_es('distintos', 0, count(*)::int) from items
 where (select jsonb_agg(to_jsonb(r) - 'nombre') from restaurantes.cfo_renglones(items.j) r) is distinct from (select jsonb_agg(to_jsonb(r)) from public.t_renglones(items.j) r);

\echo '=== A2. Cada funcion lleva esas mismas reglas dentro y ninguna llama a cfo_renglones por pedido ==='
create function public.t_plan(p_sql text) returns text language plpgsql as $$
declare l text; t text := '';
begin
  for l in execute 'explain (verbose, costs off) ' || p_sql loop t := t || l || chr(10); end loop;
  return t;
end $$;
select public.t_es('copias_de_las_reglas', 4, sum((length(c.src) - length(replace(c.src, r.src, ''))) / length(r.src))::int)
  from (select regexp_replace(regexp_replace(prosrc, '\m[bcdo]\.items\M', 'p_items', 'g'), '\s+', ' ', 'g') as src from pg_proc
         where pronamespace = 'restaurantes'::regnamespace and proname in ('agente_propuestas_detectar', 'cfo_pedidos_base', 'cfo_cortesias')) c,
       (select btrim(regexp_replace(prosrc, '\s+', ' ', 'g')) as src from pg_proc where oid = 'public.t_renglones(jsonb)'::regprocedure) r;
select public.t_es('llama_a_la_funcion', 0, count(*)::int) from pg_proc where pronamespace = 'restaurantes'::regnamespace
   and proname in ('agente_propuestas_detectar', 'cfo_pedidos_base', 'cfo_cortesias') and prosrc like '%cfo_renglones%';

\echo '=== B. Cortesias, ventas por hora y cobertura contra la regla escrita de forma directa ==='
begin;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000002240f1', true);
create temp table props on commit drop as select array_agg(property_id order by property_id) as p from restaurantes.branch_detail where organization_id = '00000000-0000-0000-0000-000000224001';
create temp table base on commit drop as select b.* from props, restaurantes.cfo_pedidos_base('00000000-0000-0000-0000-000000224001', props.p, '2026-09-10', '2026-10-21') b;

create temp table esperado_c on commit drop as
select b.property_id, b.dia_negocio, count(distinct b.order_id)::bigint as reposiciones,
       coalesce(sum(round(coalesce(bp.price, pr.price) * x.cantidad * 100)), 0)::bigint as valor, (count(*) filter (where x.cantidad is not null and pr.id is null))::bigint as sin_precio
  from base b
  left join lateral restaurantes.cfo_renglones(b.items) x on true
  left join restaurantes.products pr on pr.organization_id = '00000000-0000-0000-0000-000000224001' and lower(pr.id::text) = lower(x.producto_ref)
  left join restaurantes.branch_products bp on bp.property_id = b.property_id and bp.product_id = pr.id
 where b.es_reposicion and b.status not in ('cancelado', 'por_aprobar')
 group by 1, 2;
select public.t_es('hay_reposiciones', 1, (count(*) > 5)::int) from esperado_c;
select public.t_es('cortesias_distintas', 0, count(*)::int) from (
  (select * from esperado_c except select * from restaurantes.cfo_cortesias('00000000-0000-0000-0000-000000224001', null, '2026-09-10', '2026-10-21'))
  union all
  (select * from restaurantes.cfo_cortesias('00000000-0000-0000-0000-000000224001', null, '2026-09-10', '2026-10-21') except select * from esperado_c)) d;

create temp table esperado_h on commit drop as
select b.property_id, b.dow_negocio, b.hora_local, b.source, count(*)::bigint as pedidos, sum(b.neta_centavos)::bigint as neta from base b where b.es_venta group by 1, 2, 3, 4;
select public.t_es('hay_ventas', 1, (count(*) > 50 and count(*) filter (where source = 'mostrador') > 0)::int) from esperado_h;
select public.t_es('horas_distintas', 0, count(*)::int) from (
  (select * from esperado_h except select * from restaurantes.cfo_ventas_hora('00000000-0000-0000-0000-000000224001', null, '2026-09-10', '2026-10-21'))
  union all
  (select * from restaurantes.cfo_ventas_hora('00000000-0000-0000-0000-000000224001', null, '2026-09-10', '2026-10-21') except select * from esperado_h)) d;

create function pg_temp.cobertura_directa() returns table (pid uuid, mn date, mx date) language sql as $$
  select pr.pid, restaurantes.dia_negocio(pr.pid, min(coalesce(o.promovido_at, o.created_at))), restaurantes.dia_negocio(pr.pid, max(coalesce(o.promovido_at, o.created_at)))
    from props cross join lateral unnest(props.p) as pr(pid)
    left join restaurantes.orders o on o.property_id = pr.pid and o.status <> 'programado' and o.source not in ('rappi', 'uber', 'uber_eats', 'didi')
                                   and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10) not like '0009%'
   group by pr.pid
$$;
select public.t_es('cobertura_de_tres_sucursales', 1, (count(*) = 3 and count(mn) = 2)::int) from pg_temp.cobertura_directa();
select public.t_es('cobertura_distinta', 0, count(*)::int) from pg_temp.cobertura_directa() e
  full join restaurantes.cfo_cobertura('00000000-0000-0000-0000-000000224001', null) c on c.property_id = e.pid
 where (e.mn, e.mx) is distinct from (c.primer_dia, c.ultimo_dia);
-- Extremos que son programados promovidos, y sucursal con solo promovidos.
update restaurantes.orders set promovido_at = '2026-01-05 18:00+00', programado_para = '2026-01-05 19:00+00', status = 'entregado', source = 'web' where id = md5('v400')::uuid;
update restaurantes.orders set promovido_at = '2026-12-05 18:00+00', programado_para = '2026-12-05 19:00+00', status = 'entregado', source = 'web' where id = md5('v401')::uuid;
update restaurantes.orders set property_id = '00000000-0000-0000-0000-0000002240a3' where id = md5('v401')::uuid;
select public.t_es('cobertura_promovidos_distinta', 0, count(*)::int) from pg_temp.cobertura_directa() e
  full join restaurantes.cfo_cobertura('00000000-0000-0000-0000-000000224001', null) c on c.property_id = e.pid
 where (e.mn, e.mx) is distinct from (c.primer_dia, c.ultimo_dia);
select public.t_es('extremos_promovidos', 1, (count(*) filter (where primer_dia = '2026-01-05') = 1 and count(*) filter (where primer_dia = '2026-12-05' and ultimo_dia = '2026-12-05') = 1)::int)
  from restaurantes.cfo_cobertura('00000000-0000-0000-0000-000000224001', null);
rollback;

\echo '=== C. Detector: propuestas esperadas en el minuto 0 y ninguna repetida al correr otra vez ==='
begin;
create temp table nuevas on commit drop as select * from restaurantes.agente_propuestas_detectar('2026-10-20 20:00+00');
select public.t_es('agotado', 1, count(*)::int) from nuevas where tipo = 'agotado';
select public.t_es('retraso', 1, count(*)::int) from nuevas where tipo = 'aviso_retraso';
select public.t_es('promocion', 1, count(*)::int) from nuevas where tipo = 'promocion_borrador';
select public.t_es('conciliacion', 1, count(*)::int) from nuevas where tipo = 'diferencia_conciliacion';
select public.t_es('clave_agotado', 1, count(*)::int) from restaurantes.agente_propuesta
 where clave = 'agotado:00000000-0000-0000-0000-0000002240a1:00000000-0000-0000-0000-000000224101:2026-10-20';
select public.t_es('repetidas', 0, count(*)::int) from restaurantes.agente_propuestas_detectar('2026-10-20 20:00+00');
rollback;
begin;
\echo '=== C2. Fuera de los primeros 5 minutos solo corren agotado y retraso ==='
select public.t_es('ligeras', 2, count(*)::int) from restaurantes.agente_propuestas_detectar('2026-10-20 20:20+00');
rollback;

\echo '=== D. Los indices nuevos sirven a la consulta del detector ==='
begin;
set local enable_seqscan = off;
select public.t_es('indice_retraso', 1, (public.t_plan($q$select o.id from restaurantes.orders o where o.estimated_delivery_at is not null and o.estimated_delivery_at < now() - interval '10 minutes' and o.estimated_delivery_at > now() - interval '3 hours'
  and o.status in ('pending', 'preparando', 'en_camino', 'listo_para_recoger', 'problema')$q$) like '%orders_abiertos_estimada_idx%')::int);
select public.t_es('indice_cancelado', 1, (public.t_plan($q$select e.order_id from restaurantes.order_status_events e where e.to_status = 'cancelado' and e.at >= now() - interval '24 hours' and e.at <= now()$q$)
  like '%order_status_events_cancelado_at_idx%')::int);
rollback;

\echo '=== E. Permisos ==='
select public.t_es('postura_mal', 0, count(*)::int) from pg_proc p where p.pronamespace = 'restaurantes'::regnamespace
   and p.proname in ('agente_propuestas_detectar', 'cfo_pedidos_base', 'cfo_cortesias', 'cfo_ventas_hora', 'cfo_cobertura')
   and (not p.prosecdef or p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c = 'search_path=restaurantes, core, pg_temp'));
select public.t_es('grants_mal', 0, count(*)::int) from pg_proc p where p.pronamespace = 'restaurantes'::regnamespace
   and ((p.proname in ('agente_propuestas_detectar', 'cfo_cortesias', 'cfo_ventas_hora', 'cfo_cobertura') and (not has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')))
     or (p.proname = 'cfo_pedidos_base' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))));

\set ON_ERROR_STOP off
\echo '=== E1. RECHAZADO: una sesion de usuario no corre el detector ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000002240f1', true);
select count(*) as should_fail from restaurantes.agente_propuestas_detectar(now());
rollback;
\echo '=== E2. RECHAZADO: el dueño de otra organizacion no lee la cobertura ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000002240f2', true);
select count(*) as should_fail from restaurantes.cfo_cobertura('00000000-0000-0000-0000-000000224001', null);
rollback;
\echo '=== E3. RECHAZADO: ni las cortesias ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000002240f2', true);
select count(*) as should_fail from restaurantes.cfo_cortesias('00000000-0000-0000-0000-000000224001', null, '2026-10-01', '2026-10-20');
rollback;
\echo '=== E4. RECHAZADO: ni las ventas por hora ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000002240f2', true);
select count(*) as should_fail from restaurantes.cfo_ventas_hora('00000000-0000-0000-0000-000000224001', null, '2026-10-01', '2026-10-20');
rollback;
\echo '=== E5. RECHAZADO: anon ==='
begin;
set local role anon;
select count(*) as should_fail from restaurantes.cfo_cobertura('00000000-0000-0000-0000-000000224001', null);
rollback;
drop function public.t_plan(text);
drop function public.t_renglones(jsonb);
drop function public.t_es(text, integer, integer);
