// Operacion FICTICIA de la cuenta demo «El Tizón Norteño» (organizacion `demo-cadena`): ~350 clientes y ~90 dias de pedidos, conversaciones, llamadas, aprobaciones,
// cierres, liquidaciones, SoftRestaurant y costos, para que ninguna pantalla se vea vacia al ensenarla. Puro: solo devuelve texto SQL.
//
// Las filas se GENERAN dentro de la base (generate_series + elecciones deterministas con md5 de una semilla), asi el archivo queda compacto. Reglas:
//   * Los pedidos de un dia calendario salen siempre iguales (la semilla es la FECHA); refrescar mueve la ventana de 90 dias y rehace lo «vivo» de hoy.
//   * Solo escribe en `demo-cadena` y solo si esta en restaurantes.demo_organization. Borra solo sus propias filas (identificadores md5 deterministas, o la
//     marca `MARCA_PEDIDO` en la llave de idempotencia de los pedidos).
//   * Nada se envia: sin correos en los pedidos, sin consentimientos, sin canal de WhatsApp y con las colas (messaging_outbox, pos_comanda_outbox) sin pendientes.
//   * order_number se asigna explicito: la secuencia global de folios (compartida con los negocios reales) NO se consume.
import { compactarSql } from "./compactar-sql.ts";
import { APELLIDOS, APERTURAS, CALLES, EXTERNOS, HILOS, NOMBRES, PERSONAL, REFERENCIAS } from "./operacion-datos.ts";

export const SLUG_DEMO = "demo-cadena";
/** Prefijo de `orders.idempotency_key` (64 hex) que identifica un pedido de esta siembra. */
export const MARCA_PEDIDO = "de305eedca5a";
export const DIAS_OPERACION = 90;
export const CLIENTES_OPERACION = 350;

export class OperacionSqlError extends Error {}

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const arr = (xs: readonly string[]): string => `array[${xs.map(q).join(",")}]`;
const filas = (xs: readonly (readonly string[])[]): string => xs.map((f) => `(${f.map(q).join(",")})`).join(",");

const ORG = "pg_temp.o()";

/** Funciones temporales (de la sesion): `o` organizacion, `i` identificador, `r` azar 0-1 y `e` eleccion, deterministas; `z` hora ISO; `x`
 * si la base ya separa la venta de plataformas de la directa (migracion 200): cierres y SoftRestaurant se arman para cuadrar con la version que este puesta. */
const FUNCIONES = `create or replace function pg_temp.o() returns uuid language sql stable as $f$ select id from core.organization where slug = '${SLUG_DEMO}' $f$;
create or replace function pg_temp.i(k text) returns uuid language sql immutable as $f$ select md5('demo-op:' || k)::uuid $f$;
create or replace function pg_temp.r(k text) returns double precision language sql immutable as $f$ select ('x' || substr(md5('tizon:' || k), 1, 8))::bit(32)::bigint / 4294967296.0::double precision $f$;
create or replace function pg_temp.e(k text, a text[]) returns text language sql immutable as $f$ select a[1 + floor(pg_temp.r(k) * cardinality(a))::int] $f$;
create or replace function pg_temp.z(t timestamptz) returns text language sql stable as $f$ select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $f$;
create or replace function pg_temp.x() returns boolean language sql stable as $f$ select prosrc like '%''rappi''%' from pg_proc where oid = 'restaurantes.cfo_pedidos_base(uuid,uuid[],date,date)'::regprocedure $f$;`;

/** Tablas/columnas mas recientes que usa la siembra: si falta alguna, se detiene antes de escribir. */
const ESQUEMA: readonly (readonly [string, string, string])[] = [
  ["restaurantes.demo_organization", "organization_id", "037"], ["restaurantes.order_amendments", "status", "099"], ["restaurantes.orders", "destino_lat", "112"],
  ["restaurantes.orders", "cargo_envio", "115"], ["restaurantes.branch_detail", "envio_base", "115"], ["restaurantes.resumen_settings", "meta_cancelacion_pct", "116"],
  ["restaurantes.plataforma_liquidacion_renglon", "pedido_externo", "117"], ["restaurantes.agente_propuesta", "clave", "117"], ["restaurantes.customers", "procedencia", "118"],
  ["restaurantes.repartidor_externo", "telefono", "119"], ["restaurantes.sr_resumen_dia", "neta_centavos", "083"], ["restaurantes.cierre_reporte", "datos", "041"],
];

/** Guardas: organizacion correcta, marcada como demo, sin canales que envien y sin pedidos ajenos. Lanza (y revierte todo) antes de escribir. */
function guardas(conservarAjenos: boolean): string {
  return `do $guardas$
declare v_org uuid; v_n int; v_txt text;
begin
  select string_agg(t || '.' || c || ' (migracion ' || m || ')', ', ') into v_txt from (values ${filas(ESQUEMA)}) e(t, c, m)
   where not exists (select 1 from information_schema.columns i where i.table_schema || '.' || i.table_name = e.t and i.column_name = e.c);
  if v_txt is not null then raise exception 'demo-operacion: faltan columnas; aplique antes las migraciones: %', v_txt; end if;
  select o.id into v_org from core.organization o join restaurantes.demo_organization d on d.organization_id = o.id and d.activo
   where o.slug = '${SLUG_DEMO}' and o.vertical = 'restaurantes';
  if v_org is null then raise exception 'demo-operacion: la organizacion ${SLUG_DEMO} no existe o no esta marcada en restaurantes.demo_organization; no se escribe nada'; end if;
  if (select count(*) from restaurantes.branch_products b join core.property p on p.id = b.property_id where p.organization_id = v_org) = 0 then
    raise exception 'demo-operacion: ${SLUG_DEMO} no tiene menu; corra antes la siembra base (--emit-sql)'; end if;
  -- Un canal de WhatsApp conectado o la escalera de correos harian que las tareas programadas ENVIEN mensajes a partir de estos datos.
  if exists (select 1 from restaurantes.whatsapp_channel_config where organization_id = v_org) or exists (select 1 from restaurantes.whatsapp_branch_channel where organization_id = v_org) then
    raise exception 'demo-operacion: la demo tiene un numero de WhatsApp conectado; desconectelo antes (los avisos automaticos podrian enviarse)'; end if;
  if exists (select 1 from restaurantes.agent_runtime_settings where organization_id = v_org and avisos_correo_escalera) then
    raise exception 'demo-operacion: la demo tiene encendidos los avisos por correo; apaguelos antes'; end if;
  if exists (select 1 from restaurantes.softrestaurant_config where organization_id = v_org and modo <> 'apagado') then
    raise exception 'demo-operacion: la demo tiene encendida la integracion con SoftRestaurant; apaguela antes'; end if;
  -- Pedidos que no son de esta siembra. No cuentan: las sesiones del widget publico (telefonos 0009) ni las reposiciones nacidas de una solicitud sembrada.
  select count(*), left(string_agg('#' || o.order_number, ', ' order by o.order_number), 200) into v_n, v_txt from restaurantes.orders o
   where o.organization_id = v_org and coalesce(o.idempotency_key, '') not like '${MARCA_PEDIDO}%'
     and right(regexp_replace(o.customer_phone, '\\D', '', 'g'), 10) not like '0009%'
     and not exists (select 1 from restaurantes.solicitud_aprobacion s join restaurantes.orders x on x.id = s.order_id where s.reposicion_order_id = o.id and x.idempotency_key like '${MARCA_PEDIDO}%');
  if v_n > 0 and not ${conservarAjenos} then
    raise exception 'demo-operacion: ${SLUG_DEMO} ya tiene % pedidos que no son de esta siembra (%); no se toca nada. Para conservarlos y seguir, regenere con --conservar-pedidos-ajenos', v_n, v_txt; end if;
end
$guardas$;`;
}

/** Borra SOLO lo sembrado. `tablas append-only` (sr_*, cfo_costo_captura) no admiten DELETE: ver el README. */
function borrarPropio(): string {
  return `-- Pedidos propios (por la marca) y las reposiciones derivadas de sus solicitudes.
create temp table op_viejo on commit drop as
  select o.id, o.customer_phone from restaurantes.orders o where o.organization_id = ${ORG} and o.idempotency_key like '${MARCA_PEDIDO}%';
insert into op_viejo select s.reposicion_order_id, '' from restaurantes.solicitud_aprobacion s join op_viejo v on v.id = s.order_id where s.reposicion_order_id is not null and s.reposicion_order_id not in (select id from op_viejo);
create temp table op_cli_id on commit drop as select pg_temp.i('cli:' || i) as id from generate_series(1, ${CLIENTES_OPERACION}) i;
delete from core.notification n where n.organization_id = ${ORG} and (n.dedupe_key like 'demo-op:%' or n.entidad_id in (select id from op_viejo));
delete from restaurantes.agente_propuesta a where a.organization_id = ${ORG} and (a.clave like 'demo-op:%' or a.payload ->> 'order_id' in (select id::text from op_viejo));
delete from restaurantes.plataforma_liquidacion_lote l where l.organization_id = ${ORG} and l.archivo_nombre like 'demo-operacion-%';
delete from restaurantes.cierre_reporte c where c.organization_id = ${ORG} and c.generado_por = 'sistema'; -- el cron de cierres excluye a las demos: todo lo de «sistema» es de esta siembra
delete from restaurantes.callback_requests c where c.organization_id = ${ORG} and (c.id in (select pg_temp.i('cb:' || i) from generate_series(1, 60) i) or c.customer_phone in (select customer_phone from op_viejo where customer_phone <> ''));
delete from restaurantes.conversation_handoff h where h.organization_id = ${ORG} and h.conversation_id in (select w.id from restaurantes.whatsapp_conversations w where w.organization_id = ${ORG} and w.id in (select pg_temp.i('wa:' || i) from generate_series(1, ${CLIENTES_OPERACION}) i));
delete from restaurantes.whatsapp_conversations w where w.organization_id = ${ORG} and w.id in (select pg_temp.i('wa:' || i) from generate_series(1, ${CLIENTES_OPERACION}) i);
update restaurantes.whatsapp_conversations w set order_id = null where w.organization_id = ${ORG} and w.order_id in (select id from op_viejo);
delete from restaurantes.voice_conversation v where v.organization_id = ${ORG} and v.external_id like 'demo-op-%';
delete from restaurantes.voice_event v where v.organization_id = ${ORG} and v.codigo = 'demo_ficticio';
delete from restaurantes.repartidor_ubicacion u where u.organization_id = ${ORG} and u.user_id in (${PERSONAL.filter((p) => p[2] === "repartidor").map((p) => `pg_temp.i('staff:${p[0]}')`).join(", ")});
delete from restaurantes.orders o where o.organization_id = ${ORG} and o.id in (select id from op_viejo);
delete from restaurantes.repartidor_externo r where r.organization_id = ${ORG} and r.id in (select pg_temp.i('ext:' || i) from generate_series(1, ${EXTERNOS.length}) i);
delete from restaurantes.branch_shift s where s.organization_id = ${ORG} and s.id in (select pg_temp.i('turno:' || p.id || ':' || t) from core.property p, generate_series(1, 2) t where p.organization_id = ${ORG});
delete from restaurantes.solicitud_aprobacion s where s.organization_id = ${ORG} and s.id = pg_temp.i('sol:pausa');
delete from restaurantes.customers c where c.organization_id = ${ORG} and c.id in (select id from op_cli_id) and not exists (select 1 from restaurantes.orders o where o.customer_id = c.id);`;
}

// Renglones por tipo de pedido: arquetipo, orden, categoria, probabilidad, cantidad min/max, precio max. I individual, T tacos, F familia, D desayuno, C cortes, G grande.
const RENGLONES = `('I',1,'Burritos de Harina',.6,1,2,999),('I',2,'Quesadillas y Sincronizadas de Harina',.45,1,2,999),('I',3,'Combos del Día',1,1,2,300),('I',4,'Refrescos y Jugos',.4,1,2,70),('I',5,'Postres Norteños',.15,1,2,999),
('T',1,'Tacos al Carbón',1,3,6,60),('T',2,'Tacos al Carbón',.6,2,5,60),('T',3,'Aguas Frescas y Limonadas',.5,1,2,75),('T',4,'Refrescos y Jugos',.35,1,3,70),('T',5,'Botanas y Entradas',.3,1,1,999),('T',6,'Cervezas',.15,2,4,60),
('F',1,'Charolas y Kilos',1,1,1,900),('F',2,'Papas Asadas y Guarniciones',.7,1,2,999),('F',3,'Tortillas y Salsas para Llevar',.45,1,2,999),('F',4,'Refrescos y Jugos',.75,1,2,999),('F',5,'Paquetes para Compartir',.2,1,1,1300),('F',6,'Postres Norteños',.3,1,3,999),
('D',1,'Desayunos Norteños',1,1,2,999),('D',2,'Caldos y Menudo',.5,1,2,999),('D',3,'Café y Chocolate',.8,1,2,999),('C',1,'Parrilla y Cortes',1,1,2,999),('C',2,'Papas Asadas y Guarniciones',.5,1,1,999),('C',3,'Refrescos y Jugos',.6,1,2,70),('C',4,'Extras del Asador',.35,1,2,999),
('G',1,'Paquetes para Compartir',1,2,3,3000),('G',2,'Refrescos y Jugos',1,4,6,70),('G',3,'Papas Asadas y Guarniciones',1,3,5,999)`;

// Pedidos «vivos» de hoy: n, sucursal, estado, minutos desde que entro, origen, canal, arquetipo.
const VIVOS = `(1,'mty-obispado','pending',3,'whatsapp','domicilio','T'),(2,'gdl-providencia','pending',6,'voice','domicilio','F'),(3,'cdmx-narvarte','pending',2,'web','recoger','I'),
(4,'mty-obispado','preparando',13,'whatsapp','domicilio','F'),(5,'mty-cumbres','preparando',11,'voice','recoger','T'),(6,'cdmx-narvarte','preparando',12,'rappi','domicilio','I'),(7,'pue-la-paz','preparando',9,'admin','recoger','T'),
(8,'mty-obispado','listo_para_recoger',27,'whatsapp','recoger','I'),(9,'tij-zona-rio','listo_para_recoger',24,'web','recoger','T'),(10,'gdl-providencia','preparando',26,'whatsapp','domicilio','T'),
(11,'mty-obispado','en_camino',38,'whatsapp','domicilio','F'),(12,'cdmx-narvarte','en_camino',64,'voice','domicilio','C'),(13,'tij-zona-rio','en_camino',36,'whatsapp','domicilio','F'),(14,'mty-cumbres','en_camino',44,'whatsapp','domicilio','T'),
(15,'tij-zona-rio','problema',58,'whatsapp','domicilio','I'),(16,'mty-obispado','por_aprobar',5,'whatsapp','domicilio','G'),(17,'gdl-providencia','programado',90,'whatsapp','domicilio','F'),(18,'cdmx-narvarte','programado',45,'web','recoger','D'),
(19,'mty-obispado','entregado',74,'whatsapp','domicilio','T'),(20,'gdl-providencia','entregado',82,'whatsapp','domicilio','C'),(21,'cdmx-narvarte','entregado',91,'voice','domicilio','I'),(22,'mty-cumbres','entregado',96,'admin','recoger','F'),
(23,'tij-zona-rio','entregado',104,'uber','domicilio','T'),(24,'pue-la-paz','entregado',113,'whatsapp','recoger','C'),(25,'mty-obispado','entregado',125,'admin','recoger','I'),(26,'cdmx-narvarte','cancelado',88,'whatsapp','domicilio','T')`;

const SUCURSALES = `create temp table op_suc on commit drop as
select p.id as pid, p.name as nombre, b.slug, coalesce(b.zona_horaria, 'America/Mexico_City') as tz, restaurantes.dia_negocio_corte(p.id) as corte, b.lat::float8 as lat, b.lng::float8 as lng,
       v.lada, v.clientes, v.peso::float8 as peso, v.frac::float8 as frac, v.pref, bp.horario, bp.propina_politica as propina, bp.dias_domicilio, coalesce(bp.pedido_minimo_domicilio, 0) as minimo,
       restaurantes.dia_negocio(p.id, now()) as hoy, pg_temp.i('staff:enc-' || v.pref) as encargado,
       exists (select 1 from restaurantes.branch_products x join restaurantes.products pr on pr.id = x.product_id join restaurantes.categories c on c.id = pr.category_id where x.property_id = p.id and x.is_available and c.name = 'Desayunos Norteños') as desayuna
  from core.property p join restaurantes.branch_detail b on b.property_id = p.id left join restaurantes.branch_policy bp on bp.property_id = p.id
  join (values ('mty-obispado','81',49,.26,.24,'mty1'),('mty-cumbres','81',37,.18,.2,'mty2'),('gdl-providencia','33',70,.17,.24,'gdl'),('cdmx-narvarte','55',75,.18,.26,'cdmx'),('pue-la-paz','222',57,.1,.3,'pue'),('tij-zona-rio','664',62,.13,.24,'tij')) v(slug, lada, clientes, peso, frac, pref) on v.slug = b.slug
 where p.organization_id = ${ORG} and p.status = 'active';`;

const PERSONAL_SQL = `create temp table op_per on commit drop as select * from (values ${filas(PERSONAL)}) v(k, n, r, s);
insert into core.staff_user (id, email, full_name, created_via) select pg_temp.i('staff:' || k), k || '@personal.eltizonnorteno.example', n, 'seed' from op_per v on conflict do nothing;
insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role, perfil_operativo)
select pg_temp.i('staff:' || v.k), ${ORG}, case when v.s = '' then null else array[s.pid] end, 'member', v.r, case when v.k like 'enc-%' then 'encargado' end
  from op_per v left join op_suc s on s.slug = v.s join core.staff_user u on u.id = pg_temp.i('staff:' || v.k) where v.s = '' or s.pid is not null on conflict do nothing;
insert into restaurantes.repartidor_perfil (organization_id, user_id, vehiculo_tipo, placas, disponibilidad, turno)
select ${ORG}, pg_temp.i('staff:' || v.k), case when v.s = 'cdmx-narvarte' then 'bicicleta' else 'moto' end, case when v.s <> 'cdmx-narvarte' then 'DEMO-' || right(md5(v.k), 3) end, 'disponible', 'Comida y cena'
  from op_per v where v.r = 'repartidor' and exists (select 1 from core.membership m where m.user_id = pg_temp.i('staff:' || v.k) and m.organization_id = ${ORG}) on conflict do nothing;
create temp table op_rep on commit drop as select pg_temp.i('staff:' || v.k) as uid, s.pid, row_number() over (partition by s.pid order by v.k) as rn, count(*) over (partition by s.pid) as cnt from op_per v join op_suc s on s.slug = v.s where v.r = 'repartidor';
insert into restaurantes.repartidor_externo (id, organization_id, nombre, telefono, proveedor, activo)
select pg_temp.i('ext:' || v.i), ${ORG}, v.n, s.lada || case length(s.lada) when 2 then '5555' else '555' end || '019' || v.i, v.p, true from (values ${EXTERNOS.map((e, i) => `(${i + 1},${e.map(q).join(",")})`).join(",")}) v(i, n, p, s) join op_suc s on s.slug = v.s on conflict do nothing;
create temp table op_ext on commit drop as select r.id, r.nombre, r.telefono, s.pid from (values ${EXTERNOS.map((e, i) => `(${i + 1},${q(e[2])})`).join(",")}) v(i, s) join op_suc s on s.slug = v.s join restaurantes.repartidor_externo r on r.id = pg_temp.i('ext:' || v.i);`;

const CLIENTES = `-- Telefonos: bloque ficticio 555 01xx de cada lada (00-89 clientes, 90-99 repartidores), sin los numeros de las sucursales.
create temp table op_cli on commit drop as
with libres as (
  select l.lada, t.tel, row_number() over (partition by l.lada order by t.tel) as rn from (select distinct lada from op_suc) l cross join lateral (select l.lada || case length(l.lada) when 2 then '5555' else '555' end || '01' || lpad(n::text, 2, '0') as tel from generate_series(1, 89) n) t
   where t.tel not in (select regexp_replace(coalesce(b.phone, ''), '\\D', '', 'g') from restaurantes.branch_detail b)
), cupo as (
  select s.*, coalesce(sum(s.clientes) over (partition by s.lada order by s.slug desc rows between unbounded preceding and 1 preceding), 0) as antes from op_suc s
), base as (
  select c.pid, c.lat, c.lng, l.tel, l.rn - c.antes as j, c.clientes as m, row_number() over (order by c.slug, l.rn) as i from cupo c join libres l on l.lada = c.lada and l.rn > c.antes and l.rn <= c.antes + c.clientes
), zona as (
  select z.property_id, k.name, coalesce(k.ref_km, 2)::float8 as km, row_number() over (partition by z.property_id order by md5(k.name)) as rn, count(*) over (partition by z.property_id) as cnt
    from restaurantes.branch_delivery_zone z join restaurantes.known_zone k on k.id = z.zone_id where k.organization_id = ${ORG} and k.ref_km is not null
)
select b.pid, b.tel, b.j, b.m, b.i, pg_temp.i('cli:' || b.i) as id, n.a[1 + (b.i * 7) % ${NOMBRES.length}] || ' ' || n.b[1 + (b.i * 11) % ${APELLIDOS.length}] || ' ' || n.b[1 + (b.i * 17 + b.i / ${APELLIDOS.length} + 5) % ${APELLIDOS.length}] as nombre,
       z.name as colonia, z.km, 'Calle ' || pg_temp.e('calle' || b.i, ${arr(CALLES)}) || ' ' || (100 + floor(pg_temp.r('num' || b.i) * 880)::int) || ', Col. ' || z.name || ' (ficticio)' as direccion,
       b.lat + z.km * .86 * sin(2 * pi() * pg_temp.r('ang' || z.name)) / 111 + (pg_temp.r('dy' || b.i) - .5) * .006 as dlat,
       b.lng + z.km * .86 * cos(2 * pi() * pg_temp.r('ang' || z.name)) / (111 * cos(radians(b.lat))) + (pg_temp.r('dx' || b.i) - .5) * .006 as dlng
  from base b cross join (select ${arr(NOMBRES)} as a, ${arr(APELLIDOS)} as b) n join zona z on z.property_id = b.pid and z.rn = 1 + floor(z.cnt * pg_temp.r('col' || b.i))::int;
insert into restaurantes.customers (id, organization_id, phone, name, procedencia, staff_notes, fecha_nacimiento_dia, fecha_nacimiento_mes, created_at)
select c.id, ${ORG}, c.tel, c.nombre, case when c.i % 10 < 3 then array['punto_de_venta'] when c.i % 10 < 5 then array['base_clientes'] end, case when c.i % 23 = 0 then 'Cliente frecuente: prefiere que le llamen al llegar.' end,
       case when c.i % 4 = 0 then 1 + c.i % 28 end, case when c.i % 4 = 0 then 1 + c.i % 12 end, now() from op_cli c on conflict (organization_id, phone) do nothing;
update op_cli c set id = x.id from restaurantes.customers x where x.organization_id = ${ORG} and x.phone = c.tel and x.id <> c.id;`;

const PEDIDOS_BASE = `-- Cada dia calendario produce siempre los mismos pedidos (semilla = sucursal + fecha + n).
create temp table op_ped on commit drop as
with dias as (
  select s.*, d::date as d, extract(dow from d)::int as dow, 40 * s.peso * (array[1.15,.8,.85,.9,1.0,1.2,1.35])[extract(dow from d)::int + 1] * least(1.2, greatest(.9, 1 + (d::date - date '2026-10-01') * .0009)) as esperado
    from op_suc s cross join lateral generate_series((s.hoy - ${DIAS_OPERACION - 1})::timestamp, s.hoy::timestamp, interval '1 day') d
), turnos as (
  select d.pid, d.d, (t.value ->> 'abre')::time - time '00:00' as abre, (t.value ->> 'cierra')::time - time '00:00' + case when (t.value ->> 'cierra') <= (t.value ->> 'abre') then interval '1 day' else interval '0' end as cierra
    from dias d cross join lateral jsonb_array_elements(d.horario) t where t.value -> 'dias' @> to_jsonb(d.dow)
), cand as (
  select d.*, n, d.slug || ':' || d.d || ':' || n as k from dias d cross join lateral generate_series(1, floor(d.esperado + pg_temp.r('n' || d.slug || d.d))::int) n where exists (select 1 from turnos t where t.pid = d.pid and t.d = d.d)
), hora as (
  select c.*, make_interval(secs => 60 * case when r.a < .42 then 780 + r.b * 165 when r.a < .9 then 1140 + r.b * 180 when r.a < .95 then 960 + r.b * 180 else 540 + r.b * 210 end) as h, r.b
    from cand c cross join lateral (select pg_temp.r(c.k || 'h') as a, pg_temp.r(c.k || 'm') as b) r
), local as (
  select h.*, case when exists (select 1 from turnos t where t.pid = h.pid and t.d = h.d and h.h between t.abre + interval '5 min' and t.cierra - interval '25 min') then h.h
                   else (select t.abre + interval '10 min' + h.b * (least(t.cierra - t.abre, interval '14 hours') - interval '45 min') from turnos t where t.pid = h.pid and t.d = h.d order by t.abre limit 1) end as hl
    from hora h
), todo as (
  select k, pid, d, dow, frac, dias_domicilio, desayuna, slug, extract(epoch from hl) / 3600 as hr, (d::timestamp + hl) at time zone tz as creado, null::int as vivo, null::text as f_est, null::text as f_src, null::text as f_can, null::text as f_arq from local
  union all
  select 'vivo:' || v.n, s.pid, s.hoy, extract(dow from s.hoy)::int, s.frac, s.dias_domicilio, s.desayuna, s.slug, 14, now() - make_interval(mins => v.hace), v.n, v.est, v.src, v.can, v.arq
    from (values ${VIVOS}) v(n, slug, est, hace, src, can, arq) join op_suc s on s.slug = v.slug
), src as (
  select t.*, coalesce(t.f_src, case when r.x < .46 then 'whatsapp' when r.x < .6 then 'voice' when r.x < .8 then 'admin' when r.x < .87 then 'web' when r.x < .945 then 'rappi' else 'uber' end) as source, pg_temp.r(t.k || 'cap') as cap, pg_temp.r(t.k || 'est') as re, pg_temp.r(t.k || 'arq') as ra
    from todo t cross join lateral (select pg_temp.r(t.k || 'src') as x) r
   where t.vivo is not null or t.creado < now() - interval '130 minutes'
), can as (
  select s.*, coalesce(s.f_can, case when s.source in ('rappi', 'uber') then 'domicilio' when s.source = 'admin' and s.cap < .62 then 'recoger' when s.dias_domicilio is not null and not (s.dow = any (s.dias_domicilio)) then 'recoger'
              when pg_temp.r(s.k || 'can') < s.frac then 'recoger' else 'domicilio' end) as canal from src s
)
select c.k, pg_temp.i('ped:' || c.k) as id, c.pid, c.d, c.dow, c.slug, c.creado, c.vivo, c.source, c.canal, c.source in ('rappi', 'uber') as app,
       case when c.source = 'admin' then case when c.canal = 'recoger' and (c.cap < .62 or c.vivo is not null) then 'mostrador' else 'llamada' end end as captura,
       coalesce(c.f_est, case when c.re < .042 then 'cancelado' when c.canal = 'recoger' and c.re < .065 then 'no_recogido' else 'entregado' end) as est,
       coalesce(c.f_arq, case when c.hr < 12 and c.desayuna then 'D' when c.ra < .38 then 'I' when c.ra < .7 then 'T' when c.ra < .88 then 'F' when c.ra < .985 then 'C' else 'G' end) as arq,
       pg_temp.r(c.k || 'pago') as rp, null::uuid as cid, null::text as cnombre, ''::text as ctel, null::text as dir, null::float8 as km, null::float8 as dlat, null::float8 as dlng, null::text as pago, 0::numeric as envio, 0::numeric as comida, 0::numeric as descto, 0::numeric as total,
       null::text as promo, null::jsonb as items, null::numeric as propina, null::bigint as folio, null::uuid as rep, null::timestamptz as t_acepta, null::timestamptz as t_listo, null::timestamptz as t_sale, null::timestamptz as t_fin, null::timestamptz as t_prom, null::timestamptz as programado, null::text as motivo
  from can c;
create unique index on op_ped (k); create index on op_ped (cid); analyze op_ped;
-- Folios explicitos y crecientes por dia: no consumen la secuencia global.
update op_ped p set folio = x.f from (select k, (d - date '2026-01-01')::bigint * 100 + case when vivo is null then row_number() over (partition by d, vivo is null order by creado, k) else 70 + vivo end as f from op_ped) x where x.k = p.k;
-- Cliente: pocos muy frecuentes y muchos ocasionales; la cartera crece con el tiempo y una parte dejo de pedir. Plataformas y casi la mitad del mostrador van sin cliente.
update op_ped p set cid = c.id, cnombre = c.nombre, ctel = c.tel, dir = case when p.canal = 'domicilio' then c.direccion end, km = c.km, dlat = c.dlat, dlng = c.dlng
  from (select o.k, o.pid, j.j - case when j.j % 8 = 5 and o.d > s.hoy - 38 then 1 else 0 end as j
          from op_ped o join op_suc s on s.pid = o.pid cross join lateral (select 1 + floor(greatest(5, s.clientes * (.62 + .38 * (o.d - s.hoy + ${DIAS_OPERACION}) / ${DIAS_OPERACION}.0)) * power(pg_temp.r(o.k || 'cli'), 1.35))::int as j) j
         where not o.app and not (coalesce(o.captura, '') = 'mostrador' and pg_temp.r(o.k || 'anon') < .45)) x join op_cli c on c.pid = x.pid and c.j = greatest(1, x.j)
 where p.k = x.k;
update op_ped set cnombre = case source when 'rappi' then 'Cliente de Rappi' when 'uber' then 'Cliente de Uber Eats' else 'Cliente de mostrador' end where cnombre is null;
update op_ped p set dir = 'Entrega de la plataforma' where app;
-- La distancia cobrada sale del pedido y no del cliente (que cambia al mover la ventana): asi el monto de un dia pasado nunca cambia. Lo vivo si usa la del domicilio.
update op_ped set km = round((.8 + 5 * pg_temp.r(k || 'km'))::numeric, 1) where vivo is null or km is null;
update op_ped p set pago = case when app then null when rp < .46 then 'efectivo' when rp < .88 then 'tarjeta' else 'transferencia' end,
       envio = case when canal = 'domicilio' and not app then round((25 + 6 * greatest(0, ceil(km - 2)))::numeric, 2) else 0 end;`;

const RENGLONES_SQL = `create temp table op_ren on commit drop as
with def(arq, o, cat, prob, qa, qb, pmax) as (values ${RENGLONES}),
catalogo as (
  select b.property_id as pid, f.arq, f.o, pr.id, pr.name, b.price, f.cat, row_number() over (partition by b.property_id, f.arq, f.o order by md5(pr.name)) as rn, count(*) over (partition by b.property_id, f.arq, f.o) as cnt
    from def f join restaurantes.categories c on c.name = f.cat and c.organization_id = ${ORG} join restaurantes.products pr on pr.category_id = c.id join restaurantes.branch_products b on b.product_id = pr.id and b.is_available and b.price <= f.pmax
), elegidos as (
  select p.k, p.canal, f.o, p.pid, p.arq, f.qa + floor(pg_temp.r(p.k || 'q' || f.o) * (f.qb - f.qa + 1))::int as cant
    from op_ped p join def f on f.arq = p.arq where pg_temp.r(p.k || 's' || f.o) < f.prob and (f.cat <> 'Cervezas' or p.canal = 'recoger')
)
select e.k, min(e.o) as o, c.id, c.name, c.price, c.cat, sum(e.cant)::int as cant, null::numeric as lista, null::text as promo
  from elegidos e join catalogo c on c.pid = e.pid and c.arq = e.arq and c.o = e.o and c.rn = 1 + floor(c.cnt * power(pg_temp.r(e.k || 'p' || e.o), 1.7))::int group by e.k, c.id, c.name, c.price, c.cat;
-- Pedido minimo a domicilio: se piden mas piezas hasta alcanzarlo.
update op_ren r set cant = r.cant * x.f from (select r2.k, ceil(max(s.minimo) / sum(r2.price * r2.cant))::int as f from op_ren r2 join op_ped p on p.k = r2.k join op_suc s on s.pid = p.pid where p.canal = 'domicilio' group by r2.k) x where x.k = r.k and x.f > 1;
-- Jueves 2x1 de arrachera: dos piezas pagadas y dos de cortesia (precio 0 con precio de lista), como las guarda el sistema.
insert into op_ren select p.k, 90 + g, pr.id, pr.name, case g when 0 then b.price else 0 end, 'Tacos al Carbón', 2, case g when 1 then b.price end, case g when 1 then m.code end
  from op_ped p join restaurantes.promotions m on m.organization_id = ${ORG} and m.code = 'JUEVES2X1CARBON' and m.is_active join restaurantes.products pr on pr.id = m.product_ids[1] join restaurantes.branch_products b on b.product_id = pr.id and b.property_id = p.pid cross join generate_series(0, 1) g
 where p.dow = 4 and not p.app and p.vivo is null and p.arq in ('T', 'I') and pg_temp.r(p.k || 'dosxuno') < .55 and not exists (select 1 from op_ren z where z.k = p.k and z.id = pr.id);
create index on op_ren (k); analyze op_ren;
update op_ped p set comida = x.s, promo = x.promo, items = x.items from (
  select r.k, sum(r.price * r.cant) as s, max(r.promo) as promo, jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'price', r.price, 'quantity', r.cant)
           || case when r.cat = 'Tacos al Carbón' then jsonb_build_object('tortilla', case when pg_temp.r(r.k || 'tor') < .6 then 'harina' else 'maiz' end) else '{}' end
           || case when r.lista is not null then jsonb_build_object('listPrice', r.lista, 'courtesy', true, 'promoCode', r.promo) else '{}' end order by r.o) as items from op_ren r group by r.k) x where x.k = p.k;
delete from op_ped where items is null;
-- Martes de recoger (10 %) y domingo regio (15 % en Monterrey desde su minimo): el descuento va en el total y en la nota.
update op_ped p set promo = m.code, descto = round(p.comida * m.value / 100, 2) from restaurantes.promotions m
 where m.organization_id = ${ORG} and m.is_active and m.type = 'percentage' and not p.app and p.promo is null and p.vivo is null and p.comida >= coalesce(m.min_order_total, 0) and p.dow = any (m.days_of_week) and p.canal = any (m.channels)
   and m.code in ('MARTESRECOGE10', 'DOMINGOREGIO15') and (m.property_ids is null or p.pid = any (m.property_ids));
-- El envio va tambien como renglon SIN id: el detalle suma, y los reportes de platillos lo ignoran.
update op_ped set total = comida - descto + envio, items = items || case when envio > 0 then jsonb_build_array(jsonb_build_object('id', '', 'name', 'Envío a domicilio', 'price', envio, 'quantity', 1)) else '[]' end;
update op_ped p set propina = round(p.comida * (case when pg_temp.r(p.k || 'pr') < .3 then .15 else .1 end)::numeric, 0) from op_suc s
 where s.pid = p.pid and not p.app and p.est <> 'cancelado' and pg_temp.r(p.k || 'prop') < .42 and (s.propina = 'siempre' or (s.propina = 'solo_tarjeta' and p.pago = 'tarjeta'));`;

const TIEMPOS = `update op_ped p set t_acepta = p.creado + make_interval(secs => 60 * (1 + 4 * x.a)), t_listo = p.creado + make_interval(secs => 60 * (11 + 13 * x.b + case when extract(hour from p.creado at time zone 'America/Mexico_City') in (14, 20, 21) then 5 else 0 end))
  from (select k, pg_temp.r(k || 'ta') as a, pg_temp.r(k || 'tl') as b from op_ped) x where x.k = p.k;
update op_ped p set t_sale = case when canal = 'domicilio' then t_listo + make_interval(secs => 60 * (2 + 6 * pg_temp.r(k || 'ts'))) end;
update op_ped p set t_fin = case when canal = 'domicilio' then t_sale + make_interval(secs => 60 * (7 + 2.6 * km + 11 * pg_temp.r(k || 'tf'))) else t_listo + make_interval(secs => 60 * (4 + 20 * pg_temp.r(k || 'tf'))) end,
       t_prom = case when canal = 'domicilio' then creado + interval '55 min' end;
-- Lo vivo nunca queda en el futuro: cada paso ya cumplido se recorta a «hace un momento».
update op_ped set t_acepta = least(t_acepta, now() - interval '9 min' + (creado - now()) * 0), t_listo = least(t_listo, now() - interval '7 min'), t_sale = least(t_sale, now() - interval '5 min'), t_fin = least(t_fin, now() - interval '2 min') where vivo is not null and est not in ('pending', 'por_aprobar', 'programado');
update op_ped set t_acepta = greatest(t_acepta, creado + interval '20 seconds') where vivo is not null;
update op_ped set t_listo = null where vivo is not null and (est in ('pending', 'por_aprobar', 'programado') or (est = 'preparando' and vivo <> 10));
update op_ped set t_sale = null where vivo is not null and est not in ('en_camino', 'problema', 'entregado');
update op_ped set t_fin = null where vivo is not null and est not in ('entregado', 'cancelado');
update op_ped set t_acepta = null where est in ('pending', 'por_aprobar', 'programado');
update op_ped set motivo = case when r < .34 then 'cliente_desistio' when r < .6 then 'sin_producto' when r < .76 then 'fuera_de_zona' when r < .86 then 'duplicado' else 'otro' end, t_fin = t_acepta + interval '4 min', t_listo = null, t_sale = null
  from (select k as kk, pg_temp.r(k || 'mot') as r from op_ped) x where x.kk = k and est = 'cancelado';
update op_ped set t_fin = t_listo + interval '75 min' where est = 'no_recogido';
update op_ped set est = 'completado' where est = 'entregado' and t_fin < now() - interval '72 hours';
update op_ped p set programado = case vivo when 17 then ((s.hoy + 1)::timestamp + interval '14 hours 30 min') at time zone s.tz else date_trunc('hour', now()) + interval '4 hours' end, t_prom = null from op_suc s where s.pid = p.pid and p.est = 'programado';
-- Reparto: repartidores propios (65 %) o externos; las plataformas llevan el suyo. El pedido 10 esta listo y sin repartidor.
update op_ped p set rep = r.uid from op_rep r where r.pid = p.pid and p.canal = 'domicilio' and not p.app and p.t_sale is not null and (p.vivo is not null or pg_temp.r(p.k || 'rep') < .65) and r.rn = 1 + floor(r.cnt * pg_temp.r(p.k || 'cual'))::int;`;

const ESCRIBIR_PEDIDOS = `insert into restaurantes.orders (id, organization_id, property_id, customer_id, customer_name, customer_phone, customer_address, branch, total, status, items, source, notes, payment_method, idempotency_key, order_number, created_at, delivered_at,
  assigned_repartidor_id, estimated_delivery_at, incident_note, canal, propina, hora_recogida, programado_para, salio_at, listo_at, capturado_por, canal_captura, indicaciones_entrega, paga_con, cobrado_monto, aviso_whatsapp,
  pago_transferencia_estado, destino_lat, destino_lng, destino_fuente, destino_at, cargo_envio, envio_distancia_km, envio_con_lluvia)
select p.id, ${ORG}, p.pid, p.cid, p.cnombre, p.ctel, p.dir, s.nombre, p.total, p.est, p.items, p.source,
       concat_ws(E'\\n', case when pg_temp.r(p.k || 'nota') < .22 then pg_temp.e(p.k || 'notat', array['Salsa aparte, por favor.', 'Sin cebolla.', 'Término medio.', 'Con todo.', 'Limones extra.']) end, case when p.promo is not null then 'Promoción aplicada: ' || p.promo || ' (-$' || to_char(case when p.descto > 0 then p.descto else (select sum(r.lista * r.cant) from op_ren r where r.k = p.k and r.lista is not null) end, 'FM999990.00') || ').' end,
         case p.canal when 'recoger' then 'Canal: recoger en sucursal.' else 'Canal: domicilio.' end, case when p.propina > 0 then 'Propina: $' || p.propina || ' (no incluida en el total).' end,
         case when p.envio > 0 then 'Envío a domicilio: $' || p.envio || ' (' || p.km || ' km). Total con envío: $' || p.total || '.' end),
       p.pago, '${MARCA_PEDIDO}' || right(md5(p.k), 20) || md5('b' || p.k), p.folio, p.creado, case when p.est in ('entregado', 'completado') then p.t_fin end,
       p.rep, p.t_prom, case when p.vivo = 15 then 'El cliente no contesta y el timbre no funciona; el repartidor espera afuera.' end, p.canal, p.propina, case when p.vivo in (8, 9) then now() + interval '50 min' end, p.programado,
       p.t_sale, p.t_listo, case when p.captura is not null then s.encargado end, p.captura, case when p.canal = 'domicilio' and not p.app and pg_temp.r(p.ctel || 'ref') < .5 then pg_temp.e(p.ctel || 'reft', ${arr(REFERENCIAS)}) end,
       case when p.pago = 'efectivo' and p.canal = 'domicilio' then ceil((p.total + 1) / 100) * 100 end, case when p.pago = 'efectivo' and p.canal = 'domicilio' and p.est in ('entregado', 'completado') then p.total end, false,
       case when p.pago = 'transferencia' then case when p.est in ('entregado', 'completado', 'cancelado', 'no_recogido') then 'verificado' when p.vivo % 2 = 0 then 'por_verificar' else 'pendiente' end end,
       case when p.canal = 'domicilio' and not p.app then p.dlat end, case when p.canal = 'domicilio' and not p.app then p.dlng end, case when p.canal = 'domicilio' and not p.app then 'cliente_ubicacion' end, case when p.canal = 'domicilio' and not p.app then p.creado end,
       case when p.envio > 0 then p.envio end, case when p.envio > 0 then p.km end, case when p.envio > 0 then false end
  from op_ped p join op_suc s on s.pid = p.pid;
-- El disparador de orders apunto un evento con la hora de la siembra: se sustituye por la linea de tiempo real de cada pedido.
delete from restaurantes.order_status_events e using op_ped p where e.order_id = p.id;
insert into restaurantes.order_status_events (order_id, organization_id, property_id, from_status, to_status, actor, motivo, at)
select p.id, ${ORG}, p.pid, v.de, v.a, case v.q when 1 then case when p.source in ('whatsapp', 'voice') then 'agente' else 'sistema' end when 2 then 'staff:' || s.encargado when 4 then coalesce('staff:' || p.rep, 'staff:' || s.encargado) else 'sistema' end, v.m, v.t
  from op_ped p join op_suc s on s.pid = p.pid cross join lateral (values
    (null, case when p.est = 'programado' then 'programado' else 'pending' end, 1, null, p.creado, true), ('pending', 'por_aprobar', 1, 'pedido_grande', p.creado + interval '2 seconds', p.est = 'por_aprobar'),
    ('pending', 'preparando', 2, null, p.t_acepta, p.t_acepta is not null), ('preparando', 'cancelado', 2, p.motivo, p.t_fin, p.est = 'cancelado'),
    ('preparando', 'listo_para_recoger', 2, null, p.t_listo, p.canal = 'recoger' and p.t_listo is not null), ('preparando', 'en_camino', 2, null, p.t_sale, p.t_sale is not null),
    ('en_camino', 'problema', 4, 'cliente_no_contesta', now() - interval '3 min', p.est = 'problema'), ('listo_para_recoger', 'no_recogido', 3, 'limpieza_no_recogido', p.t_fin, p.est = 'no_recogido'),
    (case p.canal when 'recoger' then 'listo_para_recoger' else 'en_camino' end, 'entregado', case p.canal when 'recoger' then 2 else 4 end, null, p.t_fin, p.est in ('entregado', 'completado')),
    ('entregado', 'completado', 3, 'limpieza_entregado', p.t_fin + interval '72 hours', p.est = 'completado')) v(de, a, q, m, t, si) where v.si;
insert into restaurantes.asignacion_reparto (order_id, organization_id, property_id, repartidor_externo_id, nombre, telefono, primera_asignacion_at, asignado_at, desempate_hasta, asignado_por)
select p.id, ${ORG}, p.pid, e.id, e.nombre, e.telefono, p.t_listo, p.t_listo, p.t_listo + interval '1 min', s.encargado from op_ped p join op_suc s on s.pid = p.pid join op_ext e on e.pid = p.pid where p.canal = 'domicilio' and not p.app and p.t_sale is not null and p.rep is null;
-- Posicion del repartidor: ocho puntos en linea recta de la sucursal al domicilio.
insert into restaurantes.repartidor_ubicacion (organization_id, property_id, user_id, order_id, lat, lng, precision_m, velocidad_mps, recorded_at, received_at)
select ${ORG}, p.pid, p.rep, p.id, s.lat + (p.dlat - s.lat) * g / 10.0, s.lng + (p.dlng - s.lng) * g / 10.0, 8 + g, 6.5, t.t, t.t from op_ped p join op_suc s on s.pid = p.pid cross join generate_series(1, 8) g cross join lateral (select now() - make_interval(secs => 5 + (8 - g) * 35) as t) t where p.est in ('en_camino', 'problema') and p.rep is not null;
update restaurantes.promotions m set times_used = x.n from (select promo, count(*)::int as n from op_ped where promo is not null and est <> 'cancelado' group by 1) x where m.organization_id = ${ORG} and m.code = x.promo;`;

const CLIENTES_CIERRE = `insert into restaurantes.customer_addresses (customer_id, label, address, is_default, access_notes, colonia, property_id, last_used_at, times_used, created_at)
select c.id, 'Casa', c.direccion, true, case when pg_temp.r(c.tel || 'ref') < .5 then pg_temp.e(c.tel || 'reft', ${arr(REFERENCIAS)}) end, c.colonia, c.pid, max(p.creado), count(p.k)::int, coalesce(min(p.creado), now())
  from op_cli c left join op_ped p on p.cid = c.id and p.canal = 'domicilio' group by c.i, c.id, c.direccion, c.tel, c.colonia, c.pid on conflict (customer_id, address) do nothing;
insert into restaurantes.customer_pedido_cierre (order_id, organization_id, customer_id, applied_at) select id, ${ORG}, cid, t_fin from op_ped where cid is not null and est in ('entregado', 'completado');
insert into restaurantes.customer_preferences (organization_id, customer_id, kind, value, source, times_seen, first_seen_at, last_seen_at)
select ${ORG}, g.cid, g.kind, g.value, 'pedido', g.n, g.a, g.b from (
  select p.cid, v.kind, v.value, count(*)::int as n, min(p.creado) as a, max(p.creado) as b, row_number() over (partition by p.cid, v.kind order by count(*) desc, v.value) as rn
    from op_ped p join op_suc s on s.pid = p.pid cross join lateral (values ('pago', p.pago), ('canal', p.canal), ('sucursal', s.nombre), ('tortilla', (select e ->> 'tortilla' from jsonb_array_elements(p.items) e where e ? 'tortilla' limit 1))) v(kind, value)
   where p.cid is not null and v.value is not null and p.est in ('entregado', 'completado') group by p.cid, v.kind, v.value) g where g.rn = 1 and g.n >= 3 on conflict do nothing;
-- Contadores del cliente = sus pedidos en la base (sin contar cancelados), nunca un numero inventado.
update restaurantes.customers c set order_count = coalesce(x.n, 0), last_order_at = x.b, created_at = coalesce(x.a, now() - interval '100 days'), updated_at = coalesce(x.b, c.updated_at)
  from op_cli o left join (select customer_id, count(*) filter (where status <> 'cancelado')::int as n, min(created_at) as a, max(created_at) as b from restaurantes.orders where organization_id = ${ORG} and customer_id is not null group by 1) x on x.customer_id = o.id where c.id = o.id;`;

function conversaciones(): string {
  const hilos = HILOS.map((h, i) => `(${i + 1},${q(h.estado)},${h.motivo === null ? "null" : q(h.motivo)},${h.hace},${arr(h.m)})`).join(",\n");
  return `create temp table op_hilo on commit drop as
select h.*, c.id as cid, c.i, c.tel, c.pid, s.encargado from (values ${hilos}) h(n, estado, motivo, hace, m)
  join (select c.*, row_number() over (order by (select count(*) from op_ped p where p.cid = c.id and p.source = 'whatsapp'), md5(c.tel)) as rn from op_cli c where not exists (select 1 from op_ped v where v.cid = c.id and v.vivo is not null)) c on c.rn = h.n join op_suc s on s.pid = c.pid;
insert into restaurantes.whatsapp_conversations (id, organization_id, phone, property_id, messages, status, created_at, updated_at)
select pg_temp.i('wa:' || h.i), ${ORG}, h.tel, h.pid, (select jsonb_agg(jsonb_build_object('role', case when o % 2 = 1 then 'user' else 'assistant' end, 'content', t, 'at', pg_temp.z(x.t0 + make_interval(secs => (o - 1) * 47)))
         || case when o % 2 = 1 then '{}'::jsonb when h.estado <> 'agente' and h.n > 2 and o >= 4 then jsonb_build_object('autor', 'humano', 'staffId', h.encargado) else '{"autor":"agente"}' end order by o) from unnest(h.m) with ordinality u(t, o)),
       case when h.hace < 200 then 'active' else 'abandoned' end, x.t0, x.t0 + make_interval(secs => (cardinality(h.m) - 1) * 47) from op_hilo h cross join lateral (select now() - make_interval(mins => h.hace) as t0) x on conflict (organization_id, phone) do nothing;
-- Un hilo por cada cliente que ha pedido por WhatsApp (el de su ultimo pedido), escrito a partir de lo que realmente pidio.
insert into restaurantes.whatsapp_conversations (id, organization_id, phone, property_id, messages, status, order_id, created_at, updated_at)
select pg_temp.i('wa:' || c.i), ${ORG}, c.tel, p.pid, (select jsonb_agg(jsonb_build_object('role', case when o % 2 = 1 then 'user' else 'assistant' end, 'content', t, 'at', pg_temp.z(p.creado - make_interval(secs => (8 - o) * 38)))
         || case when o % 2 = 1 then '{}'::jsonb else '{"autor":"agente"}' end || case when o = 8 then '{"pedidoCreado":true}'::jsonb else '{}' end order by o) from unnest(array[
         pg_temp.e(p.k || 'ap', ${arr(APERTURAS)}), 'Hola, bienvenido a El Tizón Norteño, sucursal ' || p.nombre || '. Con gusto le tomo su pedido. ¿Qué le preparo?', 'Me da ' || r.lista || ', por favor',
         case p.canal when 'recoger' then 'Muy bien. ¿Es para recoger en sucursal o se lo llevamos a domicilio?' else 'Anotado. ¿A qué dirección se lo enviamos?' end, case p.canal when 'recoger' then 'Paso por él' else replace(c.direccion, ' (ficticio)', '') end,
         'Le confirmo: ' || r.lista || case when p.envio > 0 then ', más envío de $' || p.envio else '' end || '. Total: $' || p.total || '. ¿Cómo desea pagar?', case p.pago when 'efectivo' then 'En efectivo' when 'tarjeta' then 'Con tarjeta' else 'Por transferencia' end,
         case p.est when 'por_aprobar' then 'Gracias. Por el tamaño del pedido, la sucursal lo revisa y le confirma por aquí en unos minutos.' when 'programado' then 'Listo, su pedido #' || p.folio || ' quedó programado. Le avisamos si hay algún cambio.' else 'Listo, su pedido #' || p.folio || ' quedó registrado. ' || case p.canal when 'recoger' then 'Lo tendremos listo en unos 20 minutos.' else 'Llega en 40 a 55 minutos aproximadamente.' end end]) with ordinality u(t, o)),
       case when p.est in ('entregado', 'completado', 'cancelado', 'no_recogido') then 'completed' else 'active' end, p.id, p.creado - interval '266 seconds', p.creado
  from (select distinct on (p.cid) p.*, s.nombre from op_ped p join op_suc s on s.pid = p.pid where p.source = 'whatsapp' and p.cid is not null order by p.cid, p.creado desc) p join op_cli c on c.id = p.cid
  cross join lateral (select string_agg(x.cant || ' × ' || replace(x.name, ' (individual)', ''), ', ' order by x.o) as lista from op_ren x where x.k = p.k and x.lista is null) r on conflict (organization_id, phone) do nothing;
insert into restaurantes.conversation_handoff (id, organization_id, property_id, canal, conversation_id, estado, solicitado_por, motivo, solicitada_at, ultimo_cliente_at, tomada_por, tomada_at, devuelta_at, cerrada_at, ultima_humana_at, created_at, updated_at)
select pg_temp.i('toma:' || h.n), ${ORG}, h.pid, 'whatsapp', w.id, h.estado, 'agente', h.motivo, x.t + interval '2 min', w.updated_at, case when h.estado <> 'pendiente' then h.encargado end, case when h.estado <> 'pendiente' then x.t + interval '3 min' end,
       case when h.estado = 'devuelta' then x.t + interval '18 min' end, case when h.estado = 'cerrada' then x.t + interval '22 min' end, case when h.estado = 'tomada' then now() - interval '1 min' end, x.t + interval '2 min', now()
  from op_hilo h join restaurantes.whatsapp_conversations w on w.id = pg_temp.i('wa:' || h.i) cross join lateral (select now() - make_interval(mins => h.hace) as t) x where h.estado <> 'agente';
insert into restaurantes.conversation_handoff (id, organization_id, property_id, canal, conversation_id, estado, solicitado_por, motivo, solicitada_at, ultimo_cliente_at, tomada_por, tomada_at, cerrada_at, created_at, updated_at)
select pg_temp.i('toma2:' || c.i), ${ORG}, w.property_id, 'whatsapp', w.id, 'cerrada', 'agente', pg_temp.e('mh' || c.i, array['cambio al pedido', 'pide hablar con una persona', 'duda sobre el cobro', 'indicaciones de entrega']), w.created_at + interval '2 min', w.updated_at, s.encargado, w.created_at + interval '4 min', w.created_at + interval '15 min', w.created_at + interval '2 min', w.created_at + interval '15 min'
  from op_cli c join restaurantes.whatsapp_conversations w on w.id = pg_temp.i('wa:' || c.i) join op_suc s on s.pid = w.property_id where w.status = 'completed' and c.i % 9 = 0;
insert into restaurantes.conversation_note (organization_id, property_id, handoff_id, autor_id, texto, created_at)
select h.organization_id, h.property_id, h.id, h.tomada_por, 'Se atendió por el chat y el cliente quedó conforme.', h.cerrada_at from restaurantes.conversation_handoff h where h.organization_id = ${ORG} and h.estado = 'cerrada' and h.cerrada_at is not null and h.tomada_por in (select encargado from op_suc) on conflict do nothing;`;
}

const VOZ = `-- Llamadas ATENDIDAS en el pasado (la voz de la demo sigue deshabilitada: no se crea ninguna llamada real). Una por pedido de voz y, a veces, otra sin pedido.
create temp table op_voz on commit drop as
select p.k, 'pedido_creado'::text as res, p.id as oid, p.pid, p.cid, p.ctel, p.cnombre, p.creado - make_interval(secs => 60 + x.seg) as ini, x.seg as d, p.canal, p.total, p.folio, p.dir, p.envio from op_ped p cross join lateral (select 95 + floor(pg_temp.r(p.k || 'dur') * 130)::int as seg) x where p.source = 'voice'
union all
select p.k || ':x', case when pg_temp.r(p.k || 'esc') < .5 then 'escalado' else 'abandonado' end, null, p.pid, p.cid, p.ctel, p.cnombre, p.creado - interval '26 min', 25 + floor(pg_temp.r(p.k || 'dur2') * 60)::int, p.canal, 0, null, null, 0 from op_ped p where p.source = 'voice' and pg_temp.r(p.k || 'otra') < .24 and p.vivo is null;
insert into restaurantes.voice_conversation (id, organization_id, property_id, external_id, canal, proveedor, voice_id, caller_hash, started_at, ended_at, duration_s, costo_estimado_micro_usd, latencia_p95_ms, resultado, order_id, created_at, recording_consent, modo_entrada, franja)
select pg_temp.i('voz:' || v.k), ${ORG}, v.pid, 'demo-op-' || md5(v.k), 'llamada', 'gemini-3.8-live', 'Kore', encode(sha256(convert_to(v.ctel, 'UTF8')), 'hex'), v.ini, v.ini + make_interval(secs => v.d), v.d, v.d * 550, 820 + floor(pg_temp.r(v.k || 'lat') * 780)::int, v.res, v.oid, v.ini, 'otorgado',
       case when pg_temp.r(v.k || 'modo') < .7 then 'desborde' else 'total' end, case when h.h < 12 then 'manana' when h.h < 18 then 'tarde' else 'noche' end from op_voz v join op_suc s on s.pid = v.pid cross join lateral (select extract(hour from v.ini at time zone s.tz) as h) h;
insert into restaurantes.voice_turn (conversation_id, organization_id, seq, rol, texto, duracion_ms, latencia_ms, created_at)
select pg_temp.i('voz:' || v.k), ${ORG}, o - 1, case when o % 2 = 1 then 'agente' else 'cliente' end, t, 1800 + 45 * length(t), case when o % 2 = 1 then 700 + floor(pg_temp.r(v.k || 'l' || o) * 600)::int end, v.ini + make_interval(secs => (o - 1) * v.d / 9.0)
  from op_voz v cross join lateral (select string_agg(r.cant || ' de ' || replace(r.name, ' (individual)', ''), ', ' order by r.o) as lista from op_ren r where r.k = v.k and r.lista is null) r
  cross join lateral unnest(case v.res when 'pedido_creado' then array['Gracias por llamar a El Tizón Norteño. Esta llamada puede grabarse para mejorar el servicio. ¿Qué le preparamos?', 'Quiero ' || r.lista, 'Perfecto. ¿A nombre de quién?', split_part(v.cnombre, ' ', 1), case v.canal when 'recoger' then '¿Pasa por él a la sucursal?' else '¿A qué dirección se lo llevamos?' end,
       case v.canal when 'recoger' then 'Sí, paso por él' else 'A ' || replace(v.dir, ' (ficticio)', '') end, 'Son ' || replace(v.total::text, '.00', '') || ' pesos' || case when v.envio > 0 then ' con el envío incluido' else '' end || '. ¿Lo confirmo?', 'Sí, por favor', 'Listo, su pedido es el ' || v.folio || '. Gracias por llamar.']
     when 'escalado' then array['Gracias por llamar a El Tizón Norteño. ¿En qué le ayudo?', 'Quiero hablar con el encargado', 'Con gusto. Dejo su número anotado para que le devuelvan la llamada.', 'Gracias'] else array['Gracias por llamar a El Tizón Norteño. ¿Qué le preparamos?', 'Perdón, marco al rato'] end) with ordinality u(t, o) where v.ini > now() - interval '28 days';
insert into restaurantes.voice_event (organization_id, property_id, conversation_id, tipo, herramienta, latencia_ms, codigo, ocurrido_at)
select ${ORG}, v.pid, pg_temp.i('voz:' || v.k), 'tool_call', h.h, 180 + floor(pg_temp.r(v.k || h.h) * 520)::int, 'demo_ficticio', v.ini + interval '20 seconds' from op_voz v cross join (values ('buscar_menu'), ('crear_pedido')) h(h) where v.res = 'pedido_creado' and v.ini > now() - interval '62 days';
insert into restaurantes.voice_event (organization_id, property_id, tipo, proveedor, codigo, ocurrido_at) select ${ORG}, s.pid, 'error_proveedor', 'gemini', 'demo_ficticio', now() - make_interval(days => 3 + n * 6) from generate_series(1, 5) n join op_suc s on s.slug = (array['mty-obispado','gdl-providencia','cdmx-narvarte','tij-zona-rio','mty-cumbres'])[n];
-- Llamadas por devolver: las que el agente de voz escalo.
insert into restaurantes.callback_requests (id, organization_id, property_id, customer_name, customer_phone, reason, message, source, created_at, status, assigned_to, assigned_at, taken_at, resolved_at, resolved_by, resolution_note)
select pg_temp.i('cb:' || v.n), ${ORG}, v.pid, v.cnombre, v.ctel, pg_temp.e('mot' || v.n, array['hablar_con_encargado', 'duda_de_pedido', 'cotizacion_evento', 'queja']), pg_temp.e('msj' || v.n, array['Pide que le llame el encargado de la sucursal.', 'Quiere saber si alcanzan a preparar un pedido grande para el fin de semana.', 'Tiene una duda sobre su cuenta de la semana pasada.', 'Le gustaría apartar una mesa para diez personas.']), case when v.n % 3 = 0 then 'whatsapp' else 'voice' end, x.t,
       x.st, case when x.st <> 'nuevo' then s.encargado end, case when x.st <> 'nuevo' then x.t + interval '6 min' end, case when x.st <> 'nuevo' then x.t + interval '9 min' end, case when x.st = 'resuelto' then x.t + interval '35 min' end, case when x.st = 'resuelto' then s.encargado end, case when x.st = 'resuelto' then 'Se le devolvió la llamada y quedó atendido.' end
  from (select v.*, row_number() over (order by v.ini desc) as n from op_voz v where v.res = 'escalado' and v.cid is not null) v join op_suc s on s.pid = v.pid
  cross join lateral (select case when v.n <= 3 then 'nuevo' when v.n <= 5 then 'en_curso' else 'resuelto' end as st, case when v.n <= 5 then now() - make_interval(mins => (array[7, 16, 28, 41, 66])[v.n]) else v.ini + interval '1 min' end as t) x where v.n <= 24;
insert into restaurantes.callback_attempt (organization_id, property_id, callback_request_id, resultado, nota, proximo_intento_at, autor_id, created_at)
select c.organization_id, c.property_id, c.id, case when c.status = 'resuelto' then 'contactado' else 'no_contesto' end, case when c.status = 'resuelto' then 'Atendido por teléfono.' else 'No contestó; se intenta más tarde.' end, case when c.status = 'en_curso' then now() + interval '30 min' end, c.assigned_to, c.created_at + interval '20 min'
  from restaurantes.callback_requests c where c.organization_id = ${ORG} and c.id in (select pg_temp.i('cb:' || i) from generate_series(1, 24) i) and c.status <> 'nuevo';`;

const APROBACIONES = `insert into restaurantes.solicitud_aprobacion (id, organization_id, property_id, tipo, estado, order_id, detalle, solicitada_at)
select pg_temp.i('sol:' || p.k), ${ORG}, p.pid, v.tipo, 'pendiente', p.id, v.det::jsonb, now() - make_interval(mins => v.hace) from (values (16, 'pedido_grande', '{"motivo":"monto_alto"}', 4), (4, 'cancelacion', '{"origen":"cliente","estado":"preparando","motivo":"cliente_desistio"}', 3), (19, 'compensacion', '{"subtipo":"faltante"}', 8), (20, 'compensacion', '{"subtipo":"frio"}', 6)) v(n, tipo, det, hace) join op_ped p on p.vivo = v.n;
create temp table op_sol on commit drop as
select p.*, s.encargado, case when p.arq = 'G' then 'pedido_grande' when p.est = 'cancelado' then 'cancelacion' else 'compensacion' end as tipo, row_number() over (partition by p.arq = 'G', p.est = 'cancelado' order by p.creado desc) as n
  from op_ped p join op_suc s on s.pid = p.pid where p.vivo is null and not p.app and p.cid is not null and (p.arq = 'G' or (p.est = 'cancelado' and pg_temp.r(p.k || 'sc') < .35) or (p.est in ('entregado', 'completado') and pg_temp.r(p.k || 'sq') < .017));
-- Dos quejas se compensaron reponiendo el producto: un pedido de $0 a cocina, con la misma forma que crea el sistema.
insert into restaurantes.orders (id, organization_id, property_id, customer_id, customer_name, customer_phone, customer_address, branch, total, status, items, source, notes, canal, idempotency_key, order_number, created_at, delivered_at, aviso_whatsapp)
select pg_temp.i('repo:' || x.k), ${ORG}, x.pid, x.cid, x.cnombre, x.ctel, x.dir, s.nombre, 0, case when x.t_fin < now() - interval '74 hours' then 'completado' else 'entregado' end, jsonb_build_array(jsonb_set(x.items -> 0, '{price}', '0')), 'admin', 'Reposicion sin costo del pedido #' || x.folio || '.', x.canal, '${MARCA_PEDIDO}' || right(md5('r' || x.k), 20) || md5('rb' || x.k), (x.d - date '2026-01-01')::bigint * 100 + 97 + x.n, x.t_fin + interval '30 min', x.t_fin + interval '65 min', false
  from op_sol x join op_suc s on s.pid = x.pid where x.tipo = 'compensacion' and x.n <= 2 and x.t_fin < now() - interval '3 hours';
update restaurantes.order_status_events e set at = o.created_at, actor = 'sistema' from restaurantes.orders o where o.id = e.order_id and o.id in (select pg_temp.i('repo:' || k) from op_sol);
insert into restaurantes.solicitud_aprobacion (id, organization_id, property_id, tipo, estado, order_id, detalle, decision, motivo_resolucion, reposicion_order_id, solicitada_at, resuelta_at, resuelta_por)
select pg_temp.i('sol:' || x.k), ${ORG}, x.pid, x.tipo, 'resuelta', x.id, case x.tipo when 'pedido_grande' then '{"motivo":"monto_alto"}' when 'cancelacion' then jsonb_build_object('origen', 'cliente', 'estado', 'preparando', 'motivo', x.motivo) else jsonb_build_object('subtipo', pg_temp.e(x.k || 'sub', array['faltante', 'tarde', 'frio', 'equivocado'])) end,
       case x.tipo when 'pedido_grande' then 'aprobar' when 'cancelacion' then 'cancelar' else case when r.id is not null then 'reponer_producto' else 'sin_compensacion' end end, case when x.tipo = 'cancelacion' then x.motivo end, r.id,
       coalesce(case when x.tipo = 'compensacion' then x.t_fin end, x.creado) + interval '1 min', coalesce(case when x.tipo = 'compensacion' then x.t_fin end, x.creado) + interval '6 min', x.encargado from op_sol x left join restaurantes.orders r on r.id = pg_temp.i('repo:' || x.k);
insert into restaurantes.solicitud_aprobacion (id, organization_id, property_id, tipo, estado, detalle, decision, solicitada_at, resuelta_at, resuelta_por) select pg_temp.i('sol:pausa'), ${ORG}, s.pid, 'pausa_sucursal', 'resuelta', '{"motivo":"saturacion"}', 'descartar', now() - interval '9 days', now() - interval '9 days' + interval '7 min', s.encargado from op_suc s where s.slug = 'gdl-providencia';
-- Agregados por validar: dos pendientes (vencen solos a los 20 min: refresque la demo justo antes de presentarla) y el historial.
insert into restaurantes.order_amendments (id, organization_id, property_id, order_id, status, channel, items_added, total_before, total_added, total_after, customer_note, requested_at)
select pg_temp.i('agr:' || p.k), ${ORG}, p.pid, p.id, 'pendiente', case p.source when 'voice' then 'voice' else 'whatsapp' end, jsonb_build_array(jsonb_build_object('id', c.id, 'name', c.name, 'price', c.price, 'quantity', 2)), p.total, c.price * 2, p.total + c.price * 2, '¿Todavía alcanzo a agregarlo?', now() - make_interval(secs => 60 + p.vivo * 9)
  from op_ped p cross join lateral (select pr.id, pr.name, b.price from restaurantes.branch_products b join restaurantes.products pr on pr.id = b.product_id join restaurantes.categories k on k.id = pr.category_id where b.property_id = p.pid and b.is_available and k.name = 'Aguas Frescas y Limonadas' order by pr.name limit 1) c where p.vivo in (4, 5);
insert into restaurantes.order_amendments (id, organization_id, property_id, order_id, status, channel, items_added, total_before, total_added, total_after, requested_at, first_seen_at, decided_at, decided_by, reject_reason, escalation_level)
select pg_temp.i('agr:' || x.k), ${ORG}, x.pid, x.id, x.st, case x.source when 'voice' then 'voice' else 'whatsapp' end, jsonb_build_array(x.u), x.total - case when x.st = 'aceptado' then x.m else 0 end, x.m, x.total + case when x.st = 'aceptado' then 0 else x.m end, x.creado + interval '2 min', x.creado + interval '3 min', x.creado + case when x.st = 'vencido' then interval '20 min' else interval '5 min' end,
       case when x.st <> 'vencido' then x.encargado end, case when x.st = 'rechazado' then pg_temp.e(x.k || 'rr', array['ya_salio_de_cocina', 'producto_agotado']) end, case when x.st = 'vencido' then 2 else 0 end
  from (select p.*, s.encargado, e.u, (e.u ->> 'price')::numeric * (e.u ->> 'quantity')::int as m, case when pg_temp.r(p.k || 'as') < .68 then 'aceptado' when pg_temp.r(p.k || 'as') < .9 then 'rechazado' else 'vencido' end as st from op_ped p join op_suc s on s.pid = p.pid cross join lateral (select p.items -> (select max(o)::int - 1 from jsonb_array_elements(p.items) with ordinality q(j, o) where j ->> 'id' <> '' and not j ? 'courtesy') as u) e
         where p.vivo is null and p.source in ('whatsapp', 'voice') and p.est in ('entregado', 'completado') and p.descto = 0 and jsonb_array_length(p.items) > 2 and pg_temp.r(p.k || 'ag') < .02) x;
insert into restaurantes.order_amendment_events (amendment_id, organization_id, property_id, event_type, actor_kind, actor_user_id, created_at)
select a.id, a.organization_id, a.property_id, v.t, case when v.u is null then case v.t when 'creado' then 'agente' else 'sistema' end else 'usuario' end, v.u, v.at from restaurantes.order_amendments a cross join lateral (values ('creado', null::uuid, a.requested_at), (nullif(a.status, 'pendiente'), a.decided_by, a.decided_at)) v(t, u, at) where a.organization_id = ${ORG} and a.order_id in (select id from op_ped) and v.t is not null;`;

const CONCILIACION = `-- Cierres del dia y de la semana calculados en bloque con las formulas de restaurantes.cierre_agregados (el verify exige que coincidan con ella).
create temp table op_cie on commit drop as
with b as (
  select s.pid, s.tz, s.hoy, o.status as e, o.source, o.total, extract(epoch from o.delivered_at - o.created_at) / 60.0 as mins, ((o.created_at at time zone s.tz) - s.corte)::date as d
    from restaurantes.orders o join op_suc s on s.pid = o.property_id where o.organization_id = ${ORG} and o.status <> 'programado' and not (pg_temp.x() and o.source in ('rappi', 'uber')) and right(regexp_replace(o.customer_phone, '\\D', '', 'g'), 10) not like '0009%'
), p as (
  select 'dia' as tipo, d as f, b.*, e not in ('cancelado', 'no_recogido', 'por_aprobar') as v from b where d < hoy and d > hoy - ${DIAS_OPERACION}
  union all select 'semana', date_trunc('week', d::timestamp)::date, b.*, e not in ('cancelado', 'no_recogido', 'por_aprobar') from b where date_trunc('week', d::timestamp)::date between hoy - ${DIAS_OPERACION - 1} and hoy - 7
), g as (
  select tipo, pid, f, tz, count(*) filter (where v) as n, coalesce(round(sum(total) filter (where v) * 100), 0)::bigint as c, count(*) filter (where e = 'problema') as pr, count(*) filter (where e = 'cancelado') as ca, coalesce(round(sum(total) filter (where e = 'cancelado') * 100), 0)::bigint as cc,
         count(*) filter (where e = 'no_recogido') as nr, count(*) as t, count(mins) filter (where e in ('entregado', 'completado')) as en, avg(mins) filter (where e in ('entregado', 'completado')) as pm,
         percentile_cont(.5) within group (order by mins) filter (where e in ('entregado', 'completado')) as p50, percentile_cont(.9) within group (order by mins) filter (where e in ('entregado', 'completado')) as p90 from p group by 1, 2, 3, 4
)
select g.*, (select jsonb_agg(jsonb_build_object('canal', k, 'pedidos', x.a, 'ventas_centavos', x.b, 'cancelados', x.c) order by k) from unnest(array['web', 'whatsapp', 'voice', 'admin']) k
         cross join lateral (select count(*) filter (where v) as a, coalesce(round(sum(total) filter (where v) * 100), 0) as b, count(*) filter (where e = 'cancelado') as c from p where p.tipo = g.tipo and p.pid = g.pid and p.f = g.f and p.source = k) x) as canales from g;
insert into restaurantes.cierre_reporte (id, organization_id, property_id, tipo, fecha_inicio, fecha_fin, zona_horaria, datos, generado_por, generado_at)
select pg_temp.i('cierre:' || g.pid || g.tipo || g.f), ${ORG}, g.pid, g.tipo, g.f, g.f + x.k, g.tz, jsonb_build_object('pedidos', g.n, 'ventas_centavos', g.c, 'ticket_promedio_centavos', round(g.c::numeric / nullif(g.n, 0))::bigint, 'con_problema', g.pr, 'cancelados', g.ca, 'cancelados_centavos', g.cc, 'no_recogidos', g.nr,
         'cancelacion_pct', round(g.ca * 100.0 / nullif(g.n + g.ca, 0), 1), 'por_canal', g.canales, 'tiempos', jsonb_build_object('entregados', g.en, 'promedio_min', round(g.pm::numeric, 1), 'mediana_min', round(g.p50::numeric, 1), 'p90_min', round(g.p90::numeric, 1)),
         'pedidos_totales_incl_cancelados', g.t, 'version', 1, 'comparativo', jsonb_build_object('fecha_inicio', g.f - 7, 'fecha_fin', g.f - 7 + x.k, 'pedidos', coalesce(a.n, 0), 'ventas_centavos', coalesce(a.c, 0)))
         || case when g.tipo = 'semana' then jsonb_build_object('por_dia', (select jsonb_agg(jsonb_build_object('fecha', g.f + i, 'pedidos', coalesce(y.n, 0), 'ventas_centavos', coalesce(y.c, 0)) order by i) from generate_series(0, 6) i left join op_cie y on y.tipo = 'dia' and y.pid = g.pid and y.f = g.f + i)) else '{}' end,
       'sistema', ((g.f + x.k + 1)::timestamp + interval '2 hours 20 min') at time zone g.tz
  from op_cie g cross join lateral (select case g.tipo when 'dia' then 0 else 6 end as k) x left join op_cie a on a.tipo = g.tipo and a.pid = g.pid and a.f = g.f - 7 on conflict do nothing;
-- DIFERENCIA INTENCIONAL 1: un cierre quedo $180 abajo de lo cobrado (un pedido se capturo despues de cerrar).
update restaurantes.cierre_reporte c set datos = jsonb_set(c.datos, '{ventas_centavos}', to_jsonb((c.datos ->> 'ventas_centavos')::bigint - 18000)) from op_suc s where s.slug = 'mty-obispado' and c.property_id = s.pid and c.tipo = 'dia' and c.fecha_inicio = s.hoy - 3 and (c.datos ->> 'ventas_centavos')::bigint > 18000;
-- Liquidaciones semanales de Rappi y Uber Eats: un renglon por pedido de plataforma, con el mismo importe.
create temp table op_liq on commit drop as select p.pid, s.pref, s.hoy, case p.source when 'uber' then 'uber_eats' else 'rappi' end as plat, date_trunc('week', p.d::timestamp)::date as sem, p.d, p.folio, (p.total * 100)::bigint as bruto, round(p.total * 100 * case p.source when 'uber' then .28 else .25 end)::bigint as com, row_number() over (order by p.d desc, p.folio) as n
  from op_ped p join op_suc s on s.pid = p.pid where p.app and p.est in ('entregado', 'completado') and date_trunc('week', p.d::timestamp)::date + 7 <= s.hoy;
-- DIFERENCIA INTENCIONAL 2: la plataforma liquido $65 menos en un pedido reciente.
update op_liq set bruto = bruto - 6500, com = com where n = (select min(n) from op_liq where bruto > 20000);
insert into restaurantes.plataforma_liquidacion_lote (id, organization_id, property_id, plataforma, archivo_nombre, huella, periodo_desde, periodo_hasta, filas, bruto_centavos, comision_centavos, ajustes_centavos, neto_centavos, importado_por, importado_at)
select pg_temp.i('liq:' || pid || plat || sem), ${ORG}, pid, plat, 'demo-operacion-' || pref || '-' || plat || '-' || sem || '.csv', encode(sha256(convert_to('demo-op' || pid || plat || sem, 'UTF8')), 'hex'), min(d), max(d), count(*), sum(bruto), sum(com), 0, sum(bruto - com), pg_temp.i('staff:coord'), least(now(), (sem + 8)::timestamp at time zone 'America/Mexico_City') from op_liq group by pid, pref, plat, sem;
insert into restaurantes.plataforma_liquidacion_renglon (lote_id, organization_id, property_id, plataforma, pedido_externo, fecha, bruto_centavos, comision_centavos, ajustes_centavos, neto_centavos)
select pg_temp.i('liq:' || pid || plat || sem), ${ORG}, pid, plat, case plat when 'rappi' then 'RP-' else 'UE-' end || folio, d, bruto, com, 0, bruto - com from op_liq;
-- SoftRestaurant: domicilio y para llevar iguales a los pedidos, mas el comedor (que Atiende no ve). Tabla de solo agregar: si un dia cambio, el renglon viejo se marca «reemplazado».
create temp table op_sr on commit drop as
select p.pid, p.d, case when p.app and pg_temp.x() then 'otro' when p.canal = 'domicilio' then 'domicilio' else 'para_llevar' end as serv, coalesce(p.pago, 'plataforma') as forma, count(*) filter (where v.v)::bigint as tickets, coalesce(sum((p.total + p.descto) * 100) filter (where v.v), 0)::bigint as bruta, coalesce(sum(p.descto * 100) filter (where v.v), 0)::bigint as descu,
       coalesce(sum(p.total * 100) filter (where p.est = 'cancelado'), 0)::bigint as canc, coalesce(sum(p.propina * 100) filter (where v.v), 0)::bigint as prop, coalesce(sum(p.total * 100) filter (where v.v), 0)::bigint as neta
  from op_ped p join op_suc s on s.pid = p.pid cross join lateral (select p.est not in ('cancelado', 'no_recogido', 'por_aprobar', 'programado') as v) v where p.d < s.hoy and p.d >= s.hoy - ${DIAS_OPERACION} + 1 group by 1, 2, 3, 4
union all
select x.pid, x.d, 'comedor', f.f, greatest(1, x.m * f.p / 31000)::bigint, (x.m * f.p)::bigint, 0, 0, (x.m * f.p * .07)::bigint, (x.m * f.p)::bigint
  from (select o.pid, o.d, round(sum(o.total) * 100 * (.42 + .22 * pg_temp.r('com' || o.slug || o.d))::numeric, -2) as m from op_ped o join op_suc s on s.pid = o.pid where o.d < s.hoy and o.d >= s.hoy - ${DIAS_OPERACION} + 1 group by o.pid, o.slug, o.d) x cross join (values ('efectivo', .42), ('tarjeta', .58)) f(f, p)
union all -- dia de descanso de la sucursal: el reporte trae el renglon en cero
select s.pid, s.hoy - g, 'comedor', 'efectivo', 0, 0, 0, 0, 0, 0 from op_suc s cross join generate_series(1, ${DIAS_OPERACION - 1}) g where not exists (select 1 from op_ped p where p.pid = s.pid and p.d = s.hoy - g);
-- DIFERENCIA INTENCIONAL 3 (una por mes): en Monterrey Obispado faltaron $240 de domicilio en el punto de venta.
update op_sr r set neta = neta - 24000, bruta = bruta - 24000 from op_suc s where s.pid = r.pid and s.slug = 'mty-obispado' and r.serv = 'domicilio' and r.forma = 'tarjeta' and r.neta > 30000 and (r.d - date '2026-01-01') % 28 = 5;
create temp table op_sr_dia on commit drop as
with viejo as (select r.property_id as pid, r.dia_negocio as d, md5(string_agg(concat_ws('|', r.tipo_servicio, r.forma_pago, r.tickets, r.bruta_centavos, r.descuento_centavos, r.cancelado_centavos, r.propina_centavos, r.neta_centavos), ',' order by r.tipo_servicio, r.forma_pago)) as h, bool_and(l.nombre_archivo like 'demo-operacion-%') as propio
                 from restaurantes.sr_resumen_dia r join restaurantes.sr_import_lote l on l.id = r.lote_id where r.organization_id = ${ORG} and r.estado = 'vigente' group by 1, 2),
     nuevo as (select pid, d, md5(string_agg(concat_ws('|', serv, forma, tickets, bruta, descu, canc, prop, neta), ',' order by serv, forma)) as h from op_sr group by 1, 2)
select coalesce(n.pid, v.pid) as pid, coalesce(n.d, v.d) as d, n.pid is not null and v.pid is null or (n.h <> v.h and v.propio) as poner, coalesce(v.propio, false) and (n.pid is null or n.h <> v.h) as quitar from nuevo n full join viejo v on v.pid = n.pid and v.d = n.d;
update restaurantes.sr_resumen_dia r set estado = 'reemplazado' from op_sr_dia x where x.quitar and r.organization_id = ${ORG} and r.property_id = x.pid and r.dia_negocio = x.d and r.estado = 'vigente';
update restaurantes.sr_import_lote l set estado = 'reemplazado' where l.organization_id = ${ORG} and l.estado = 'aplicado' and l.nombre_archivo like 'demo-operacion-%' and not exists (select 1 from restaurantes.sr_resumen_dia r where r.lote_id = l.id and r.estado = 'vigente');
create temp table op_lote on commit drop as select x.pid, gen_random_uuid() as id, min(x.d) as a, max(x.d) as b, (select count(*) from op_sr r join op_sr_dia y on y.pid = r.pid and y.d = r.d and y.poner where r.pid = x.pid)::int as n from op_sr_dia x where x.poner group by x.pid;
insert into restaurantes.sr_import_lote (id, organization_id, property_id, huella, tipo, nombre_archivo, fecha_min, fecha_max, renglones, aceptados, rechazados, created_by)
select l.id, ${ORG}, l.pid, encode(sha256(convert_to('demo-op-sr' || l.id, 'UTF8')), 'hex'), 'resumen_servicio', 'demo-operacion-sr-' || s.pref || '-' || l.b || '.xlsx', l.a, l.b, l.n, l.n, 0, pg_temp.i('staff:coord') from op_lote l join op_suc s on s.pid = l.pid;
insert into restaurantes.sr_resumen_dia (lote_id, organization_id, property_id, dia_negocio, tipo_servicio, forma_pago, tickets, bruta_centavos, descuento_centavos, cancelado_centavos, propina_centavos, iva_centavos, neta_centavos)
select l.id, ${ORG}, r.pid, r.d, r.serv, r.forma, r.tickets, r.bruta, r.descu, r.canc, r.prop, r.neta - round(r.neta / 1.16)::bigint, r.neta from op_sr r join op_sr_dia x on x.pid = r.pid and x.d = r.d and x.poner join op_lote l on l.pid = r.pid;
-- Comandas ya CONFIRMADAS por el punto de venta (ultimos 14 dias): ninguna pendiente de enviar.
insert into restaurantes.pos_comanda_outbox (organization_id, property_id, order_id, idempotency_key, estado, modo, payload, intentos, folio, capturado_por, capturado_en, nota_captura, creado_en, actualizado_en)
select ${ORG}, p.pid, p.id, 'demo-op:' || p.k, x.e, 'activo', jsonb_build_object('folio', p.folio, 'total', p.total), 1, case when x.e = 'confirmada' then 'SR-' || p.folio end, case when x.e <> 'confirmada' then s.encargado end, case when x.e <> 'confirmada' then p.creado + interval '4 min' end, case when x.e <> 'confirmada' then 'Capturada a mano en caja.' end, p.creado + interval '5 seconds', p.creado + interval '4 min'
  from op_ped p join op_suc s on s.pid = p.pid cross join lateral (select case when pg_temp.r(p.k || 'pos') < .04 then 'capturada_manual' else 'confirmada' end as e) x where not p.app and p.est in ('entregado', 'completado') and p.d > s.hoy - 14;`;

const CONFIGURACION = `-- Configuracion que solo se pone si el dueno no tiene la suya (nunca se pisa). El autopiloto queda con plazos largos para que la demo no se «cierre» sola a media presentacion.
insert into restaurantes.autopiloto_config (property_id, organization_id, aprobacion_minutos, handoff_regreso_minutos, no_recogido_minutos, completado_horas) select pid, ${ORG}, 240, 240, 720, 72 from op_suc on conflict do nothing;
insert into restaurantes.resumen_settings (organization_id, minutos_por_conversacion, meta_pedidos_ia_pct, meta_ingresos_ia_pct, meta_cancelacion_pct, meta_queja_pct, meta_demora_pct) values (${ORG}, 6, 65, 60, 5, 5, 15) on conflict do nothing;
insert into restaurantes.cfo_config (organization_id, comision_terminal_pct) values (${ORG}, 2.9) on conflict do nothing;
insert into restaurantes.datos_transferencia (id, organization_id, texto) select pg_temp.i('transferencia'), ${ORG}, 'Banco Ficticio del Norte. Titular: El Tizón Norteño (cuenta de demostración; no transfiera dinero).' where not exists (select 1 from restaurantes.datos_transferencia where organization_id = ${ORG} and property_id is null);
update restaurantes.branch_detail b set envio_base = 25, envio_km_incluidos = 2, envio_precio_km_adicional = 6 from op_suc s where b.property_id = s.pid and b.envio_base is null;
insert into restaurantes.branch_shift (id, organization_id, property_id, nombre, dias, inicia, termina) select pg_temp.i('turno:' || s.pid || ':' || t.n), ${ORG}, s.pid, t.nom, '{0,1,2,3,4,5,6}', t.a, t.b from op_suc s cross join (values (1, 'Turno de comida', time '08:00', time '16:30'), (2, 'Turno de cena', time '16:30', time '23:30')) t(n, nom, a, b) on conflict do nothing;
insert into restaurantes.branch_shift_member (shift_id, property_id, organization_id, user_id, orden) select t.id, t.property_id, ${ORG}, s.encargado, 1 from op_suc s join restaurantes.branch_shift t on t.property_id = s.pid and t.id in (pg_temp.i('turno:' || s.pid || ':1'), pg_temp.i('turno:' || s.pid || ':2')) on conflict do nothing;
insert into restaurantes.branch_shift_member (shift_id, property_id, organization_id, user_id, orden) select t.id, t.property_id, ${ORG}, pg_temp.i('staff:coord'), 2 from op_suc s join restaurantes.branch_shift t on t.property_id = s.pid and t.id = pg_temp.i('turno:' || s.pid || ':2') on conflict do nothing;
-- Costos del mes (tabla de solo agregar: una vez por mes y concepto; si el dueno capturo el suyo, se respeta), en proporcion a lo que vende cada sucursal.
insert into restaurantes.cfo_costo_captura (id, organization_id, property_id, mes, concepto, monto_centavos, pct, nota, created_by)
select pg_temp.i('costo:' || s.pid || m || c.c), ${ORG}, s.pid, m::date, c.c, case when c.c <> 'food_cost_objetivo_pct' then round(x.base * c.p * (.96 + .08 * pg_temp.r(s.slug || m || c.c))::numeric, -4)::bigint end, case when c.c = 'food_cost_objetivo_pct' then 31 end, 'Dato ficticio de la demo', pg_temp.i('staff:coord')
  from op_suc s cross join generate_series(date_trunc('month', s.hoy::timestamp) - interval '3 months', date_trunc('month', s.hoy::timestamp), interval '1 month') m
  cross join lateral (select sum(r.neta)::numeric * 30 / greatest(1, count(distinct r.d)) as base from op_sr r where r.pid = s.pid) x
  cross join (values ('food_cost_objetivo_pct', 0), ('nomina', .2), ('renta', .08), ('servicios', .035), ('marketing', .012), ('mantenimiento', .01), ('otros', .012)) c(c, p) on conflict do nothing;
-- Automatizaciones: propuestas en espera de una persona (el detector del sistema agrega las suyas; ninguna ejecuta nada sola).
insert into restaurantes.agente_propuesta (id, organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
select pg_temp.i('prop:retraso'), ${ORG}, p.pid, 'aviso_retraso', 'A', 'demo-op:retraso', 'Avisar retraso del pedido #' || p.folio, jsonb_build_object('order_id', p.id, 'order_number', p.folio, 'minutos_tarde', 9, 'borrador', 'Hola, tu pedido #' || p.folio || ' viene con unos minutos de retraso. Gracias por tu paciencia.'), '{"minutos_tarde":9}'::jsonb, now() - interval '2 min', now() + interval '3 hours' from op_ped p where p.vivo = 12
union all
select pg_temp.i('prop:promo' || s.slug), ${ORG}, s.pid, 'promocion_borrador', 'B', 'demo-op:promo:' || s.slug, 'Borrador de promoción: ' || c.name, jsonb_build_object('product_id', c.id, 'producto', c.name, 'descuento_sugerido_pct', 10), '{"ventas_ultimos_14_dias":0,"ventas_dias_15_a_60":4}'::jsonb, now() - interval '5 hours', now() + interval '6 days'
  from op_suc s cross join lateral (select pr.id, pr.name from restaurantes.branch_products b join restaurantes.products pr on pr.id = b.product_id join restaurantes.categories k on k.id = pr.category_id where b.property_id = s.pid and b.is_available and k.name = 'Postres Norteños' and not exists (select 1 from op_ren r join op_ped p on p.k = r.k where r.id = pr.id and p.pid = s.pid and p.d > s.hoy - 14) order by pr.name limit 1) c where s.slug in ('pue-la-paz', 'tij-zona-rio')
on conflict do nothing;
-- Campana: avisos de ejemplo solo para los duenos y administradores que YA tienen acceso a la demo (en pantalla, sin correo).
insert into core.notification (id, staff_user_id, vertical, titulo, cuerpo, entidad_tipo, entidad_id, created_at, organization_id, tipo, categoria, severidad, enlace, dedupe_key, expires_at)
select pg_temp.i('notif:' || m.user_id || v.n), m.user_id, 'restaurantes', v.t, v.c, v.et, v.eid, now() - make_interval(mins => v.hace), ${ORG}, v.tipo, v.cat, v.sev, '/restaurantes/${SLUG_DEMO}/' || v.ruta, 'demo-op:' || v.n, now() + interval '3 days'
  from core.membership m cross join (values
    (1, 'Un pedido grande espera su aprobación', 'Revise la pestaña Por aprobar: apruebe o rechace con un clic.', 'solicitud_aprobacion', pg_temp.i('sol:vivo:16'), 4, 'restaurantes.aprobacion.pedido_grande', 'aprobaciones', 'atencion', 'pedidos'),
    (2, 'Un cliente pide hablar con una persona', 'El agente derivó una conversación a atención humana.', 'conversation_handoff', pg_temp.i('toma:1'), 7, 'restaurantes.handoff.solicitado', 'agentes', 'atencion', 'conversaciones'),
    (3, 'Una queja espera su decisión de compensación', 'Elija sin compensación, reponer producto o descuento en el próximo pedido.', 'solicitud_aprobacion', pg_temp.i('sol:vivo:19'), 8, 'restaurantes.aprobacion.compensacion', 'aprobaciones', 'atencion', 'pedidos'),
    (4, 'Un repartidor reportó un problema con un pedido', 'Revise el pedido marcado con problema.', 'order', pg_temp.i('ped:vivo:15'), 3, 'restaurantes.pedido.incidencia_repartidor', 'operacion', 'atencion', 'pedidos'),
    (5, 'Un cliente dejó un contacto para devolverle la llamada', 'El agente anotó una solicitud de contacto pendiente.', 'callback_request', pg_temp.i('cb:1'), 7, 'restaurantes.callback.pendiente', 'agentes', 'atencion', 'conversaciones'),
    (6, 'El agente tiene una propuesta para revisar', 'Revísela en Automatizaciones y apruebe o rechace.', null, null, 300, 'restaurantes.automatizacion.propuesta_nueva', 'aprobaciones', 'atencion', 'agentes/automatizaciones')) v(n, t, c, et, eid, hace, tipo, cat, sev, ruta)
 where m.organization_id = ${ORG} and m.vertical_role in ('owner', 'admin') on conflict do nothing;`;

/** Comprobaciones dentro de la transaccion: cualquier descuadre o cola con pendientes revierte todo. */
function comprobacion(): string {
  return `do $comprobar$
declare v_org uuid := ${ORG}; v_mal text;
begin
  select string_agg(m, '; ') into v_mal from (values
    ('hay pedidos cuyo total no es renglones - descuento + envio', exists (select 1 from op_ped p join restaurantes.orders o on o.id = p.id where o.total <> p.comida - p.descto + p.envio or o.total + p.descto <> (select sum((e ->> 'price')::numeric * (e ->> 'quantity')::int) from jsonb_array_elements(o.items) e))),
    ('hay conversaciones mal formadas', exists (select 1 from restaurantes.whatsapp_conversations w cross join lateral jsonb_array_elements(w.messages) e where w.organization_id = v_org and w.id in (select pg_temp.i('wa:' || i) from generate_series(1, ${CLIENTES_OPERACION}) i) and (jsonb_typeof(e) <> 'object' or e ->> 'content' is null or e ->> 'role' is null))),
    ('faltan clientes', (select count(*) from op_cli) <> ${CLIENTES_OPERACION}),
    ('muy pocos pedidos', (select count(*) from op_ped) < 2500),
    ('contadores de clientes descuadrados', exists (select 1 from op_cli c join restaurantes.customers x on x.id = c.id where x.order_count <> (select count(*) from restaurantes.orders o where o.customer_id = x.id and o.status <> 'cancelado') or x.last_order_at is distinct from (select max(created_at) from restaurantes.orders o where o.customer_id = x.id))),
    ('hay mensajes por enviar', exists (select 1 from restaurantes.messaging_outbox where organization_id = v_org and status in ('pending', 'processing', 'failed'))),
    ('hay comandas por enviar', exists (select 1 from restaurantes.pos_comanda_outbox where organization_id = v_org and estado not in ('confirmada', 'capturada_manual'))),
    ('hay pedidos sembrados con correo', exists (select 1 from restaurantes.orders where organization_id = v_org and customer_email is not null and idempotency_key like '${MARCA_PEDIDO}%')),
    ('hay consentimientos de mercadotecnia', exists (select 1 from restaurantes.marketing_consentimiento k join op_cli c on c.id = k.customer_id where k.estado = 'otorgado')),
    ('hay telefonos fuera del bloque ficticio', exists (select 1 from op_cli where tel !~ '^(81|33|55)555501[0-9]{2}$' and tel !~ '^(222|664)55501[0-9]{2}$'))
  ) x(m, si) where si;
  if v_mal is not null then raise exception 'demo-operacion: la comprobacion fallo, se revierte todo: %', v_mal; end if;
end
$comprobar$;`;
}

/** Tablas que se informan al final (y en el verify). */
export const TABLAS_OPERACION: readonly string[] = [
  "customers", "orders", "order_status_events", "whatsapp_conversations", "conversation_handoff", "voice_conversation", "voice_turn", "callback_requests", "solicitud_aprobacion", "order_amendments", "repartidor_externo", "asignacion_reparto",
  "repartidor_ubicacion", "cierre_reporte", "plataforma_liquidacion_lote", "plataforma_liquidacion_renglon", "sr_resumen_dia", "pos_comanda_outbox", "cfo_costo_captura", "branch_shift", "agente_propuesta", "customer_preferences", "messaging_outbox",
];

export interface OpcionesOperacion {
  /** Si la demo ya tiene pedidos que no son de la siembra: conservarlos y seguir (por omision se aborta). */
  readonly conservarAjenos?: boolean;
}

/** Cuerpo sin begin/commit. */
export function renderOperacionCuerpo(o: OpcionesOperacion = {}): string {
  return ["set local statement_timeout = '300s'; set local lock_timeout = '20s'; set local jit = off; set local search_path = restaurantes, core, public;", FUNCIONES, guardas(o.conservarAjenos === true), borrarPropio(), SUCURSALES, PERSONAL_SQL, CLIENTES, PEDIDOS_BASE, RENGLONES_SQL, TIEMPOS, ESCRIBIR_PEDIDOS, APROBACIONES, CLIENTES_CIERRE, conversaciones(), VOZ, CONCILIACION, CONFIGURACION, comprobacion()].join("\n\n");
}

export function renderOperacionArchivoSql(o: OpcionesOperacion = {}): string {
  const cabecera = `-- OPERACION FICTICIA de la cuenta demo «El Tizón Norteño» (${SLUG_DEMO}). GENERADO por scripts/seed-demo-cuenta (--emit-sql-operacion); no editar a mano.
-- La version comentada vive en packages/domain-restaurantes/src/seed/demo-cuenta/operacion-sql.ts.
-- Pegar COMPLETO en el SQL Editor de Supabase (rol postgres). Una sola transaccion: si algo falla, no cambia nada. Requiere la siembra base ya aplicada.
-- Repetible: volver a correrlo reemplaza SOLO lo sembrado y ancla las fechas a hoy (hagalo unos minutos antes de cada presentacion).
-- Todo es inventado (telefonos 555 01xx, correos .example). No toca otras organizaciones ni deja mensajes, correos ni comandas por enviar.
`;
  return `${cabecera}begin;\n${compactarSql(renderOperacionCuerpo(o), "restaurantes")}\ncommit;
-- RESULTADO: filas de la demo por tabla. messaging_outbox debe ser 0.
select t as tabla, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from restaurantes.%I where organization_id = %L', t, o.id), false, true, '')))[1]::text::int as filas
  from core.organization o, unnest('{${TABLAS_OPERACION.join(",")}}'::text[]) with ordinality u(t, n) where o.slug = '${SLUG_DEMO}' order by n;
`;
}

/** Retira SOLO lo sembrado (deja la demo como recien creada por la siembra base, salvo las tablas de solo agregar; ver README). */
export function renderOperacionLimpiezaSql(): string {
  const staff = PERSONAL.map((p) => `pg_temp.i('staff:${p[0]}')`).join(", ");
  return `-- LIMPIEZA de la operacion ficticia de ${SLUG_DEMO}: borra solo lo sembrado. No toca el menu, las sucursales ni otras organizaciones.
begin;
${FUNCIONES}

${guardas(true)}

${borrarPropio()}
-- Tablas de solo agregar: no admiten DELETE. SoftRestaurant se marca reemplazado (deja de contar); los costos ficticios se quedan con su nota «Dato ficticio de la demo».
update restaurantes.sr_resumen_dia r set estado = 'reemplazado' from restaurantes.sr_import_lote l where l.id = r.lote_id and r.estado = 'vigente' and l.organization_id = ${ORG} and l.nombre_archivo like 'demo-operacion-%';
update restaurantes.sr_import_lote l set estado = 'reemplazado' where l.organization_id = ${ORG} and l.estado = 'aplicado' and l.nombre_archivo like 'demo-operacion-%';
delete from restaurantes.datos_transferencia where organization_id = ${ORG} and id = pg_temp.i('transferencia');
update restaurantes.promotions set times_used = 0 where organization_id = ${ORG} and code in ('JUEVES2X1CARBON', 'MARTESRECOGE10', 'DOMINGOREGIO15');
-- El personal ficticio pierde el acceso a la demo; su ficha queda porque los costos y archivos historicos la citan.
delete from core.membership m where m.organization_id = ${ORG} and m.user_id in (${staff});
commit;
select (select count(*) from restaurantes.orders where organization_id = ${ORG} and idempotency_key like '${MARCA_PEDIDO}%') as pedidos_sembrados, (select count(*) from restaurantes.customers where organization_id = ${ORG}) as clientes;
`;
}
