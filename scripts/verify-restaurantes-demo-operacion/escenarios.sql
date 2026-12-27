-- Escenarios contra Postgres REAL de la OPERACION ficticia de la demo (packages/domain-restaurantes/src/seed/demo-cuenta/operacion-sql.ts).
-- assertions.sql es GENERADO a partir de este archivo (ver construir-assertions.ts); no editar assertions.sql a mano.
-- La siembra base y la operacion quedan aplicadas (con commit) antes de los escenarios; cada escenario corre en su `begin; ... rollback;`.
\set ON_ERROR_STOP off
\pset pager off

-- <<SIEMBRA>>
create or replace function public.op_correr(p text) returns void language plpgsql as $fn$ begin execute (select cuerpo from public.op_sql where nombre = p); end $fn$;
-- La misma siembra «dentro de N dias» (cambia el reloj del cuerpo): para probar el refresco en otra fecha.
create or replace function public.op_correr_en(p_dias int) returns void language plpgsql as $fn$ begin execute (select replace(cuerpo, 'now()', format('(now()+interval ''%s days'')', p_dias)) from public.op_sql where nombre = 'operacion'); end $fn$;
create or replace function public.op_org() returns uuid language sql stable as $fn$ select id from core.organization where slug = 'demo-cadena' $fn$;
-- Historia sembrada (mas de un dia atras, para no depender del minuto en que corre): conteo, dinero e identidad de cada pedido.
create or replace function public.op_huella() returns text language sql stable as $fn$
  select concat_ws('|', count(*), sum(total), md5(string_agg(o.id::text || o.status || o.total || coalesce(o.customer_id::text, '-'), ',' order by o.id)),
    (select count(*) from restaurantes.customers where organization_id = public.op_org()), (select count(*) from restaurantes.cfo_costo_captura where organization_id = public.op_org()),
    (select count(*) from restaurantes.sr_resumen_dia where organization_id = public.op_org()), (select count(*) from restaurantes.cierre_reporte where organization_id = public.op_org()),
    (select count(*) from restaurantes.plataforma_liquidacion_renglon where organization_id = public.op_org()), (select count(*) from core.membership where organization_id = public.op_org()))
    from restaurantes.orders o where o.organization_id = public.op_org() and o.created_at < now() - interval '4 days' $fn$;

-- Vecina: otra organizacion con datos y un mensaje por enviar; nada de esto debe cambiar. Su pedido toma el folio 1 de la secuencia global.
insert into core.organization (id, vertical, name, slug) values ('00000000-0000-0000-0000-00000000be01', 'restaurantes', 'Fonda vecina', 'fonda-vecina');
insert into core.property (id, organization_id, name) values ('00000000-0000-0000-0000-00000000be02', '00000000-0000-0000-0000-00000000be01', 'Centro');
insert into restaurantes.branch_detail (property_id, organization_id, slug) values ('00000000-0000-0000-0000-00000000be02', '00000000-0000-0000-0000-00000000be01', 'centro');
insert into restaurantes.customers (id, organization_id, phone, name, order_count) values ('00000000-0000-0000-0000-00000000be03', '00000000-0000-0000-0000-00000000be01', '8155550150', 'Cliente vecino', 7);
insert into restaurantes.orders (id, organization_id, property_id, customer_id, customer_name, customer_phone, total, items) values
  ('00000000-0000-0000-0000-00000000be04', '00000000-0000-0000-0000-00000000be01', '00000000-0000-0000-0000-00000000be02', '00000000-0000-0000-0000-00000000be03', 'Cliente vecino', '8155550150', 99, '[]');
insert into restaurantes.messaging_outbox (organization_id, channel, event_type, dedupe_key, payload) values ('00000000-0000-0000-0000-00000000be01', 'whatsapp', 'x', 'x', '{}');
insert into core.staff_user (id, email, full_name) values ('00000000-0000-0000-0000-00000000be05', 'dueno.prueba@demo-cadena.example', 'Dueno de prueba');
create table public.op_vecina as select md5(string_agg(t, '~' order by t)) as h from (
  select o::text as t from restaurantes.orders o where organization_id = '00000000-0000-0000-0000-00000000be01' union all select c::text from restaurantes.customers c where organization_id = '00000000-0000-0000-0000-00000000be01'
  union all select m::text from restaurantes.messaging_outbox m where organization_id = '00000000-0000-0000-0000-00000000be01' union all select b::text from restaurantes.branch_detail b where organization_id = '00000000-0000-0000-0000-00000000be01') x;

select public.op_correr('base');
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values ('00000000-0000-0000-0000-00000000be05', public.op_org(), 'owner', 'owner');
select public.op_correr('operacion');
create table public.op_huella1 as select public.op_huella() as h;

\echo '=== 1. Volumen: 350 clientes, mas de 3000 pedidos, 6 sucursales con pedidos y todos los estados vivos de hoy ==='
begin;
select ((select count(*) from restaurantes.customers where organization_id = public.op_org()) = 350 and (select count(*) from restaurantes.orders where organization_id = public.op_org()) between 3000 and 5000
  and (select count(distinct property_id) from restaurantes.orders where organization_id = public.op_org()) = 6
  and (select count(distinct status) from restaurantes.orders where organization_id = public.op_org()) = 11)::int as volumen_deberia_ser_1;
rollback;

\echo '=== 2. Segunda corrida: la historia queda identica (mismos pedidos, montos y conteos) y SoftRestaurant y los costos no se duplican ==='
begin;
select public.op_correr('operacion');
select ((select h from public.op_huella1) = public.op_huella())::int as misma_huella_deberia_ser_1;
rollback;

\echo '=== 3. Cuadre: total de cada pedido = renglones - descuento de la nota (el envio es un renglon), y cada precio es el del menu de esa sucursal ==='
begin;
select count(*)::int as pedidos_descuadrados_deberia_ser_0 from restaurantes.orders o
  cross join lateral (select sum((e ->> 'price')::numeric * (e ->> 'quantity')::int) as s, coalesce(sum((e ->> 'price')::numeric * (e ->> 'quantity')::int) filter (where e ->> 'id' = ''), 0) as envio from jsonb_array_elements(o.items) e) r
 where o.organization_id = public.op_org() and (o.total <> r.s - case when o.notes ~ 'aplicada: (MARTES|DOMINGO)' then substring(o.notes from '\(-\$([0-9.]+)\)')::numeric else 0 end or coalesce(o.cargo_envio, 0) <> r.envio);
rollback;

\echo '=== 4. Precios reales del menu de la sucursal (sin contar el envio ni las cortesias) ==='
begin;
select count(*)::int as precios_inventados_deberia_ser_0 from restaurantes.orders o cross join lateral jsonb_array_elements(o.items) e
 where o.organization_id = public.op_org() and e ->> 'id' <> '' and not e ? 'courtesy' and o.total > 0
   and not exists (select 1 from restaurantes.branch_products b where b.property_id = o.property_id and b.product_id = (e ->> 'id')::uuid and b.price = (e ->> 'price')::numeric);
rollback;

\echo '=== 5. Contadores de cada cliente = sus pedidos; nadie tiene consentimiento de mercadotecnia ni correo ==='
begin;
select ((select count(*) from restaurantes.customers c where c.organization_id = public.op_org() and (c.order_count <> (select count(*) from restaurantes.orders o where o.customer_id = c.id and o.status <> 'cancelado') or c.last_order_at is distinct from (select max(created_at) from restaurantes.orders o where o.customer_id = c.id)))
  + (select count(*) from restaurantes.marketing_consentimiento where organization_id = public.op_org()) + (select count(*) from restaurantes.orders where organization_id = public.op_org() and customer_email is not null))::int as clientes_mal_deberia_ser_0;
rollback;

\echo '=== 6. Colas de envio: cero mensajes y cero comandas pendientes de la demo ==='
begin;
select ((select count(*) from restaurantes.messaging_outbox where organization_id = public.op_org()) + (select count(*) from restaurantes.pos_comanda_outbox where organization_id = public.op_org() and estado not in ('confirmada', 'capturada_manual')))::int as por_enviar_deberia_ser_0;
rollback;

\echo '=== 7. La organizacion vecina queda byte a byte igual y la secuencia global de folios no se consumio ==='
begin;
select ((select h from public.op_vecina) = (select md5(string_agg(t, '~' order by t)) from (
  select o::text as t from restaurantes.orders o where organization_id = '00000000-0000-0000-0000-00000000be01' union all select c::text from restaurantes.customers c where organization_id = '00000000-0000-0000-0000-00000000be01'
  union all select m::text from restaurantes.messaging_outbox m where organization_id = '00000000-0000-0000-0000-00000000be01' union all select b::text from restaurantes.branch_detail b where organization_id = '00000000-0000-0000-0000-00000000be01') x)
  and (select last_value from restaurantes.orders_order_number_seq) = (select order_number from restaurantes.orders where id = '00000000-0000-0000-0000-00000000be04'))::int as vecina_intacta_deberia_ser_1;
rollback;

\echo '=== 8. Los cierres coinciden con la funcion del sistema (cierre_agregados), salvo la unica diferencia intencional ==='
begin;
select count(*)::int as cierres_distintos_deberia_ser_1 from restaurantes.cierre_reporte c cross join lateral (select restaurantes.dia_negocio_corte(c.property_id) as k) z
 where c.organization_id = public.op_org() and (c.datos - 'version' - 'comparativo' - 'por_dia') <> restaurantes.cierre_agregados(c.organization_id, c.property_id, (c.fecha_inicio::timestamp + z.k) at time zone c.zona_horaria, ((c.fecha_fin + 1)::timestamp + z.k) at time zone c.zona_horaria);
rollback;

\echo '=== 9. Liquidaciones: cada renglon corresponde a un pedido de plataforma con el mismo importe, salvo la unica diferencia intencional ==='
begin;
select count(*)::int as liquidaciones_distintas_deberia_ser_1 from restaurantes.plataforma_liquidacion_renglon r left join restaurantes.orders o on o.organization_id = r.organization_id and o.order_number = split_part(r.pedido_externo, '-', 2)::bigint and o.source = case r.plataforma when 'rappi' then 'rappi' else 'uber' end
 where r.organization_id = public.op_org() and (o.id is null or (o.total * 100)::bigint <> r.bruto_centavos);
rollback;

\echo '=== 10. Pantallas, en la sesion del dueno (RLS y permisos reales): Inicio, Estadisticas, Conciliacion, Conversaciones, Voz, En vivo y Solicitudes traen datos ==='
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000be05', true);
select ((restaurantes.ops_indicadores(public.op_org(), null, current_date - 6, current_date) ->> 'entregados')::int > 20
  and jsonb_array_length(restaurantes.cobros_leer(public.op_org(), null, current_date - 29, current_date) -> 'plataformas') > 5 and jsonb_array_length(restaurantes.cobros_leer(public.op_org(), null, current_date - 29, current_date) -> 'softrestaurant') > 100
  and (select sum(pedidos) from restaurantes.cfo_ventas_diarias(public.op_org(), null, current_date - 29, current_date)) > 800
  and (select sum(x.n) from (select count(*) as n from core.property p cross join lateral restaurantes.bandeja_conversaciones(public.op_org(), p.id, 'pendiente', 'whatsapp', 50, 0) b where p.organization_id = public.op_org()) x) = 2
  and (select sum(k.llamadas) from core.property p cross join lateral restaurantes.voz_kpis_diarios(public.op_org(), p.id, current_date - 29, current_date) k where p.organization_id = public.op_org()) > 50
  and (restaurantes.mapas_resumen_en_vivo(public.op_org(), null) ->> 'pedidos_en_camino')::int = 4 and jsonb_array_length(restaurantes.mapas_resumen_en_vivo(public.op_org(), null) -> 'repartidores_en_ruta') = 4
  and (select count(*) from restaurantes.solicitud_aprobacion where estado = 'pendiente') = 4 and (select count(*) from restaurantes.ops_solicitudes(public.op_org(), null, null, null, 500)) > 100)::int as pantallas_con_datos_deberia_ser_1;
rollback;

\echo '=== 11. Tareas programadas (sesion de sistema), dentro de dos dias: no encolan ningun mensaje de la demo ==='
begin;
select restaurantes.promover_pedidos_programados(null, now() + interval '2 days', 30, null) is not null as promovidos;
select count(*) as tomas from restaurantes.handoffs_devolver_vencidos(now() + interval '2 days', 200);
select count(*) as propuestas from restaurantes.agente_propuestas_detectar(now() + interval '2 days');
select (select count(*) from restaurantes.messaging_outbox where organization_id = public.op_org()) + (select count(*) from restaurantes.reparto_avisos_candidatos(now() + interval '30 minutes') r where r.organization_id = public.op_org())
  + (select count(*) from restaurantes.avisos_para_correo(now() + interval '1 hour', 10) a where a.organization_id = public.op_org()) + (select count(*) from restaurantes.whatsapp_silencio_candidatos(now()) w where w.organization_id = public.op_org()) + (select count(*) from restaurantes.cierre_sucursales_sistema() c where c.organization_id = public.op_org()) as envios_deberia_ser_0;
rollback;

\echo '=== 12. RECHAZADO: hay un pedido en la demo que no es de la siembra ==='
begin;
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, items) select public.op_org(), p.id, 'Captura a mano', '8155550199', 50, '[]' from core.property p where p.organization_id = public.op_org() limit 1;
select public.op_correr('operacion') as should_fail;
rollback;

\echo '=== 13. RECHAZADO: la organizacion no esta marcada como demo ==='
begin;
delete from restaurantes.demo_organization where organization_id = public.op_org();
select public.op_correr('operacion') as should_fail;
rollback;

\echo '=== 14. RECHAZADO: la demo tiene un numero de WhatsApp conectado (los avisos automaticos podrian salir) ==='
begin;
insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values (public.op_org(), '100000000000001');
select public.op_correr('operacion') as should_fail;
rollback;

\echo '=== 15. Limpieza: retira todo lo sembrado, conserva el menu, el dueno y la vecina ==='
begin;
select public.op_correr('limpiar');
select ((select count(*) from restaurantes.orders where organization_id = public.op_org()) + (select count(*) from restaurantes.customers where organization_id = public.op_org()) + (select count(*) from restaurantes.whatsapp_conversations where organization_id = public.op_org())
  + (select count(*) from restaurantes.voice_conversation where organization_id = public.op_org()) + (select count(*) from restaurantes.cierre_reporte where organization_id = public.op_org()) + (select count(*) from restaurantes.sr_resumen_dia where organization_id = public.op_org() and estado = 'vigente')
  + (select count(*) from core.notification where organization_id = public.op_org()) + abs((select count(*) from restaurantes.products where organization_id = public.op_org()) - 289) + abs((select count(*) from core.membership where organization_id = public.op_org()) - 1)
  + abs((select count(*) from restaurantes.orders where organization_id = '00000000-0000-0000-0000-00000000be01') - 1))::int as restos_deberia_ser_0;
rollback;

\echo '=== 16. Refrescar cinco dias despues: los pedidos de los dias que siguen en la ventana conservan identidad, monto y resultado, y SoftRestaurant solo reemplaza lo que salio de ella o era «hoy» ==='
begin;
create temp table antes as select id, total, replace(status, 'entregado', 'completado') as e from restaurantes.orders where organization_id = public.op_org() and created_at between now() - interval '80 days' and now() - interval '2 days'
  and coalesce(notes, '') not like 'Reposicion sin costo%'; -- las 2 reposiciones salen de las quejas mas recientes: cambian con la fecha
select public.op_correr_en(5);
select ((select count(*) from antes) > 2500 and not exists (select 1 from antes a where not exists (select 1 from restaurantes.orders o where o.id = a.id and o.total = a.total and replace(o.status, 'entregado', 'completado') = a.e))
  and (select count(*) from restaurantes.sr_resumen_dia where organization_id = public.op_org() and estado = 'reemplazado') < 300 and (select count(*) from restaurantes.orders where organization_id = public.op_org() and created_at < now() - interval '86 days') = 0)::int as refresco_estable_deberia_ser_1;
rollback;
