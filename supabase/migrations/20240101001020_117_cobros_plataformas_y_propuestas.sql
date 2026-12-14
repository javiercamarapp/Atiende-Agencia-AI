-- 117 -- Cobros y conciliacion (N4) y Automatizaciones con aprobacion humana (N8) del rediseño de restaurantes (14-dic-2026). Solo AGREGA:
-- ninguna tabla, columna, policy ni funcion existente se borra ni se redefine. Contratos HTTP: apps/api/src/routes/verticals/restaurantes/admin-cobros.ts y admin-propuestas.ts.
--
-- QUE AGREGA (idempotente):
--   1. restaurantes.plataforma_liquidacion_lote: un archivo de liquidacion de Uber Eats, Rappi o DiDi importado A MANO (CSV) para UNA sucursal,
--      con su huella (sha-256 del contenido normalizado, idempotencia), periodo y totales. No hay integracion por API con las plataformas.
--   2. restaurantes.plataforma_liquidacion_renglon: sus renglones (fecha, pedido externo, bruto, comision, ajustes, neto en centavos). NUNCA datos
--      personales del cliente de la plataforma: la importacion rechaza cualquier llave fuera de la lista cerrada y el pedido externo es un
--      codigo corto sin espacios ni arroba. Al importar otro archivo del mismo periodo, los renglones previos se marcan `reemplazado` (no se borran).
--   3. restaurantes.plataforma_liquidacion_importar: alta atomica del lote y sus renglones (owner/admin con alcance a la sucursal) + bitacora.
--   4. restaurantes.cobros_leer: cobros del rango por dia, sucursal y metodo (efectivo/tarjeta/transferencia, de cfo_pedidos_base), mas lo que
--      haya para comparar: cierre del dia (cierre_reporte), SoftRestaurant (sr_resumen_dia vigente) y liquidaciones de plataformas.
--   5. restaurantes.agente_propuesta: cola de propuestas que arma el sistema y que una persona aprueba o rechaza (nada se ejecuta solo).
--   6. restaurantes.agente_propuestas_detectar: detectores de nivel A/B alimentados con datos reales (agotado sugerido, promocion en borrador,
--      aviso de retraso en borrador, fechas especiales sin horario especial, diferencias de conciliacion). Solo sistema; corre en el tick EXISTENTE
--      /internal/restaurantes/promover-programados (sin cron nuevo). Tambien vence las pendientes cuyo plazo paso.
--   7. restaurantes.agente_propuesta_decidir: aprobar o rechazar con bitacora. Regla del dueño: lo que escribe a clientes o mueve dinero necesita
--      confirmacion humana y registro; aprobar un aviso de retraso NO envia nada (WhatsApp aun no esta conectado: queda `envio: no_disponible`).
--      Un agotado aprobado se marca con la funcion existente agotado_marcar (050) hasta el dia siguiente. Nivel C (mueve dinero) no se aprueba
--      aqui: exige verificacion en dos pasos, que esta pantalla todavia no pide.
--
-- Justificacion de seguridad (una por una):
--  * plataforma_liquidacion_lote / _renglon: RLS activa; `revoke all` de public/anon/authenticated; a authenticated solo SELECT por COLUMNA bajo
--    la policy (owner/admin con alcance a ESA sucursal, handoff_actor_en_sucursal(..., true), 028). Sin INSERT/UPDATE/DELETE directos: toda
--    escritura pasa por plataforma_liquidacion_importar (definer). Cross-tenant imposible: la policy compara contra core.membership de la fila.
--  * plataforma_liquidacion_importar: SECURITY DEFINER (escribe en tablas sin DML para authenticated), search_path fijo, revoke de public/anon,
--    grant a authenticated. Exige auth.uid() no nulo (la sesion de sistema no importa) y owner/admin con alcance a la sucursal destino (42501
--    para cualquier otro, sin revelar si la sucursal existe). Entrada validada (22023): plataforma, nombre de archivo sin ruta, huella hexadecimal,
--    1 a 20000 renglones, llaves de una lista cerrada (sin datos de cliente), montos enteros acotados, fechas validas.
--  * cobros_leer: SECURITY DEFINER (usa cfo_pedidos_base, revocada a authenticated), search_path fijo, revoke de public/anon, grant a authenticated.
--    Exige auth.uid() no nulo; el alcance sale de cfo_resolver_sucursales (081: owner/admin con alcance; una sucursal ajena o un staff -> 42501).
--    Solo devuelve sumas por dia/sucursal/metodo: ningun dato personal.
--  * agente_propuesta: RLS activa; `revoke all` de public/anon/authenticated; a authenticated solo SELECT por columna bajo dos policies:
--      - gestores: owner/admin con alcance (propuestas de sucursal) u owner/admin de toda la organizacion (propuestas sin sucursal).
--      - operacion: el staff con alcance a la sucursal ve SOLO los tipos operativos (agotado, aviso_retraso) de esa sucursal.
--    Sin DML directo: las filas las crea agente_propuestas_detectar y las decide agente_propuesta_decidir.
--  * agente_propuestas_detectar: SECURITY DEFINER, search_path fijo, SOLO sistema (auth.uid() nulo; un usuario recibe 42501), revoke de
--    public/anon, grant a authenticated (la sesion de sistema corre con ese rol). Inserta con ON CONFLICT DO NOTHING por (organizacion, tipo,
--    clave): repetir el tick no duplica. Los textos de las propuestas no llevan nombre ni telefono de clientes.
--  * agente_propuesta_decidir: SECURITY DEFINER (actualiza una tabla sin UPDATE para authenticated y escribe la bitacora), search_path fijo,
--    revoke de public/anon, grant a authenticated. Exige auth.uid() no nulo y la MISMA regla de la policy (gestor, o staff para tipos operativos);
--    una propuesta de otra organizacion o inexistente es 42501 (no se revela). Bloquea la fila (FOR UPDATE): dos decisiones simultaneas no se
--    pisan; una ya decidida o vencida es 55000.
--
-- Compatibilidad: el API responde `disponible: false` (lecturas) o 503 (escrituras) contra una base sin esta migracion (42883/42P01/42703).
-- Depende de: 019 (audit_log), 028 (handoff_actor_en_sucursal), 041 (cierre_reporte), 050 (order_status_events, solicitud_aprobacion,
-- agotado_marcar), 081 (cfo_pedidos_base, cfo_resolver_sucursales, cfo_validar_rango, cfo_renglones), 083 (sr_resumen_dia, cfo_config),
-- 031 (branch_hours_exception), 035 (voz_zona_horaria).
--
-- REVERSA (manual, sin datos que conservar fuera de estas tablas):
--   drop function if exists restaurantes.agente_propuesta_decidir(uuid, uuid, text, text);
--   drop function if exists restaurantes.agente_propuestas_detectar(timestamptz);
--   drop function if exists restaurantes.cobros_leer(uuid, uuid[], date, date);
--   drop function if exists restaurantes.plataforma_liquidacion_importar(uuid, uuid, text, text, text, jsonb);
--   drop table if exists restaurantes.agente_propuesta;
--   drop table if exists restaurantes.plataforma_liquidacion_renglon;
--   drop table if exists restaurantes.plataforma_liquidacion_lote;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1-2) Liquidaciones de plataformas (importacion manual)
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists restaurantes.plataforma_liquidacion_lote (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  plataforma text not null check (plataforma in ('uber_eats', 'rappi', 'didi')),
  archivo_nombre text not null check (char_length(archivo_nombre) between 1 and 120 and archivo_nombre !~ '[/\\[:cntrl:]]'),
  huella text not null check (huella ~ '^[0-9a-f]{64}$'),
  periodo_desde date not null,
  periodo_hasta date not null,
  filas integer not null check (filas between 1 and 20000),
  bruto_centavos bigint not null,
  comision_centavos bigint not null,
  ajustes_centavos bigint not null,
  neto_centavos bigint not null,
  importado_por uuid not null references core.staff_user(id) on delete restrict,
  importado_at timestamptz not null default now(),
  check (periodo_hasta >= periodo_desde and periodo_hasta - periodo_desde <= 400),
  unique (organization_id, huella)
);
create index if not exists plataforma_liquidacion_lote_org_idx
  on restaurantes.plataforma_liquidacion_lote (organization_id, property_id, importado_at desc);

create table if not exists restaurantes.plataforma_liquidacion_renglon (
  id uuid primary key default gen_random_uuid(),
  lote_id uuid not null references restaurantes.plataforma_liquidacion_lote(id) on delete cascade,
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid not null references core.property(id) on delete cascade,
  plataforma text not null check (plataforma in ('uber_eats', 'rappi', 'didi')),
  -- Codigo del pedido en la plataforma: corto, sin espacios ni arroba (no cabe un nombre ni un correo). Nulo si el archivo no lo trae.
  pedido_externo text check (pedido_externo is null or pedido_externo ~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$'),
  fecha date not null,
  bruto_centavos bigint not null check (bruto_centavos between -100000000000 and 100000000000),
  comision_centavos bigint not null default 0 check (comision_centavos between -100000000000 and 100000000000),
  ajustes_centavos bigint not null default 0 check (ajustes_centavos between -100000000000 and 100000000000),
  neto_centavos bigint not null check (neto_centavos between -100000000000 and 100000000000),
  estado text not null default 'vigente' check (estado in ('vigente', 'reemplazado'))
);
create index if not exists plataforma_liquidacion_renglon_lote_idx on restaurantes.plataforma_liquidacion_renglon (lote_id);
create index if not exists plataforma_liquidacion_renglon_vigente_idx
  on restaurantes.plataforma_liquidacion_renglon (organization_id, property_id, fecha) where estado = 'vigente';

alter table restaurantes.plataforma_liquidacion_lote enable row level security;
alter table restaurantes.plataforma_liquidacion_renglon enable row level security;
revoke all on table restaurantes.plataforma_liquidacion_lote from public, anon, authenticated;
revoke all on table restaurantes.plataforma_liquidacion_renglon from public, anon, authenticated;
-- Lectura por columna para owner/admin (la policy acota a su organizacion y sucursales); sin DML directo (lo escribe la funcion definer).
grant select (id, organization_id, property_id, plataforma, archivo_nombre, huella, periodo_desde, periodo_hasta, filas, bruto_centavos,
              comision_centavos, ajustes_centavos, neto_centavos, importado_por, importado_at)
  on restaurantes.plataforma_liquidacion_lote to authenticated;
grant select (id, lote_id, organization_id, property_id, plataforma, pedido_externo, fecha, bruto_centavos, comision_centavos, ajustes_centavos,
              neto_centavos, estado)
  on restaurantes.plataforma_liquidacion_renglon to authenticated;

-- Policy: owner/admin de ESA organizacion con alcance a ESA sucursal (las liquidaciones son dinero: el staff no las ve).
drop policy if exists "gestores leen las liquidaciones de sus sucursales" on restaurantes.plataforma_liquidacion_lote;
create policy "gestores leen las liquidaciones de sus sucursales" on restaurantes.plataforma_liquidacion_lote for select to authenticated
  using (restaurantes.handoff_actor_en_sucursal(organization_id, property_id, true));
drop policy if exists "gestores leen los renglones de liquidacion de sus sucursales" on restaurantes.plataforma_liquidacion_renglon;
create policy "gestores leen los renglones de liquidacion de sus sucursales" on restaurantes.plataforma_liquidacion_renglon for select to authenticated
  using (restaurantes.handoff_actor_en_sucursal(organization_id, property_id, true));

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Importar un archivo de liquidacion
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.plataforma_liquidacion_importar(
  p_organization_id uuid, p_property_id uuid, p_plataforma text, p_archivo_nombre text, p_huella text, p_renglones jsonb
)
returns table (lote_id uuid, creado boolean, filas integer, periodo_desde date, periodo_hasta date, neto_centavos bigint)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  c_llaves constant text[] := array['pedido_externo', 'fecha', 'bruto_centavos', 'comision_centavos', 'ajustes_centavos', 'neto_centavos'];
  v_total integer;
  v_mala integer;
  v_lote restaurantes.plataforma_liquidacion_lote;
  v_id uuid;
  v_desde date;
  v_hasta date;
  v_bruto bigint;
  v_comision bigint;
  v_ajustes bigint;
  v_neto bigint;
begin
  if auth.uid() is null then
    raise exception 'plataforma_liquidacion_importar: requiere un usuario autenticado' using errcode = '42501';
  end if;
  if p_organization_id is null or p_property_id is null or not restaurantes.handoff_actor_en_sucursal(p_organization_id, p_property_id, true) then
    raise exception 'plataforma_liquidacion_importar: sin acceso a la sucursal' using errcode = '42501';
  end if;
  if p_plataforma is null or p_plataforma not in ('uber_eats', 'rappi', 'didi') then
    raise exception 'plataforma_liquidacion_importar: plataforma invalida' using errcode = '22023';
  end if;
  if p_archivo_nombre is null or char_length(p_archivo_nombre) not between 1 and 120 or p_archivo_nombre ~ '[/\\[:cntrl:]]' then
    raise exception 'plataforma_liquidacion_importar: nombre de archivo invalido (1 a 120 caracteres, sin ruta)' using errcode = '22023';
  end if;
  if p_huella is null or p_huella !~ '^[0-9a-f]{64}$' then
    raise exception 'plataforma_liquidacion_importar: huella invalida' using errcode = '22023';
  end if;
  if p_renglones is null or jsonb_typeof(p_renglones) <> 'array' then
    raise exception 'plataforma_liquidacion_importar: se esperaba un arreglo de renglones' using errcode = '22023';
  end if;
  v_total := jsonb_array_length(p_renglones);
  if v_total < 1 or v_total > 20000 then
    raise exception 'plataforma_liquidacion_importar: entre 1 y 20000 renglones' using errcode = '22023';
  end if;

  -- Idempotencia: el mismo archivo (misma huella) devuelve el lote existente; dos peticiones simultaneas se serializan.
  perform pg_advisory_xact_lock(hashtextextended('plataforma_liquidacion:' || p_organization_id::text || ':' || p_huella, 0));
  select l.* into v_lote from restaurantes.plataforma_liquidacion_lote l where l.organization_id = p_organization_id and l.huella = p_huella;
  if found then
    if v_lote.property_id <> p_property_id or v_lote.plataforma <> p_plataforma then
      raise exception 'plataforma_liquidacion_importar: ese archivo ya se importo para otra sucursal o plataforma' using errcode = '22023';
    end if;
    return query select v_lote.id, false, v_lote.filas, v_lote.periodo_desde, v_lote.periodo_hasta, v_lote.neto_centavos;
    return;
  end if;
  -- Un archivo a la vez por sucursal y plataforma (dos periodos que se enciman no se pisan a medias).
  perform pg_advisory_xact_lock(hashtextextended('plataforma_liquidacion_sucursal:' || p_property_id::text || ':' || p_plataforma, 0));

  -- Todo o nada: una llave fuera de la lista (nombre, telefono, direccion del cliente...) o un valor mal formado aborta antes de escribir.
  select t.ord::integer into v_mala
    from jsonb_array_elements(p_renglones) with ordinality t(x, ord)
   where jsonb_typeof(t.x) <> 'object'
      or exists (select 1 from jsonb_object_keys(t.x) k where k <> all (c_llaves))
      or coalesce(t.x ->> 'fecha', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(t.x -> 'bruto_centavos') is distinct from 'number' or (t.x ->> 'bruto_centavos') !~ '^-?[0-9]{1,11}$'
      or jsonb_typeof(t.x -> 'neto_centavos') is distinct from 'number' or (t.x ->> 'neto_centavos') !~ '^-?[0-9]{1,11}$'
      or (t.x ? 'comision_centavos' and (jsonb_typeof(t.x -> 'comision_centavos') <> 'number' or (t.x ->> 'comision_centavos') !~ '^-?[0-9]{1,11}$'))
      or (t.x ? 'ajustes_centavos' and (jsonb_typeof(t.x -> 'ajustes_centavos') <> 'number' or (t.x ->> 'ajustes_centavos') !~ '^-?[0-9]{1,11}$'))
      or (t.x ? 'pedido_externo' and jsonb_typeof(t.x -> 'pedido_externo') <> 'null'
          and (jsonb_typeof(t.x -> 'pedido_externo') <> 'string' or (t.x ->> 'pedido_externo') !~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$'))
   order by t.ord
   limit 1;
  if v_mala is not null then
    raise exception 'plataforma_liquidacion_importar: el renglon % no es valido (llaves permitidas: %; sin datos de cliente)', v_mala, array_to_string(c_llaves, ', ')
      using errcode = '22023';
  end if;
  begin
    select min((x ->> 'fecha')::date), max((x ->> 'fecha')::date),
           sum((x ->> 'bruto_centavos')::bigint), sum(coalesce((x ->> 'comision_centavos')::bigint, 0)),
           sum(coalesce((x ->> 'ajustes_centavos')::bigint, 0)), sum((x ->> 'neto_centavos')::bigint)
      into v_desde, v_hasta, v_bruto, v_comision, v_ajustes, v_neto
      from jsonb_array_elements(p_renglones) x;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception 'plataforma_liquidacion_importar: fecha inexistente en el archivo' using errcode = '22023';
  end;
  if v_desde < date '2000-01-01' or v_hasta > (now() at time zone 'UTC')::date + 1 or v_hasta - v_desde > 400 then
    raise exception 'plataforma_liquidacion_importar: el periodo debe estar entre el 2000 y hoy, de a lo mucho 400 dias' using errcode = '22023';
  end if;

  insert into restaurantes.plataforma_liquidacion_lote (organization_id, property_id, plataforma, archivo_nombre, huella, periodo_desde, periodo_hasta,
                                                       filas, bruto_centavos, comision_centavos, ajustes_centavos, neto_centavos, importado_por)
  values (p_organization_id, p_property_id, p_plataforma, p_archivo_nombre, p_huella, v_desde, v_hasta, v_total, v_bruto, v_comision, v_ajustes,
          v_neto, auth.uid())
  returning id into v_id;

  -- Lo vigente de esa sucursal y plataforma dentro del periodo nuevo queda reemplazado (se marca, no se borra).
  update restaurantes.plataforma_liquidacion_renglon r set estado = 'reemplazado'
   where r.organization_id = p_organization_id and r.property_id = p_property_id and r.plataforma = p_plataforma
     and r.estado = 'vigente' and r.fecha between v_desde and v_hasta;

  insert into restaurantes.plataforma_liquidacion_renglon (lote_id, organization_id, property_id, plataforma, pedido_externo, fecha,
                                                          bruto_centavos, comision_centavos, ajustes_centavos, neto_centavos)
  select v_id, p_organization_id, p_property_id, p_plataforma, nullif(x ->> 'pedido_externo', ''), (x ->> 'fecha')::date,
         (x ->> 'bruto_centavos')::bigint, coalesce((x ->> 'comision_centavos')::bigint, 0), coalesce((x ->> 'ajustes_centavos')::bigint, 0),
         (x ->> 'neto_centavos')::bigint
    from jsonb_array_elements(p_renglones) x;

  insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
  values (p_organization_id, auth.uid(), 'cobros.liquidacion_importada', 'configuracion', v_id, p_plataforma, null,
          left('filas=' || v_total || ';desde=' || v_desde || ';hasta=' || v_hasta || ';neto_centavos=' || v_neto, 500));

  return query select v_id, true, v_total, v_desde, v_hasta, v_neto;
end;
$$;
revoke all on function restaurantes.plataforma_liquidacion_importar(uuid, uuid, text, text, text, jsonb) from public, anon;
grant execute on function restaurantes.plataforma_liquidacion_importar(uuid, uuid, text, text, text, jsonb) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4) Lectura de cobros (solo sumas)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.cobros_leer(p_organization_id uuid, p_props uuid[], p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_props uuid[];
begin
  if auth.uid() is null then
    raise exception 'cobros_leer: requiere un usuario autenticado' using errcode = '42501';
  end if;
  perform restaurantes.cfo_validar_rango(p_desde, p_hasta);
  v_props := restaurantes.cfo_resolver_sucursales(p_organization_id, p_props);
  return jsonb_build_object(
    'sucursales', to_jsonb(v_props),
    -- Cobros de pedidos de Atiende que son venta, por dia de negocio, sucursal, metodo y canal de entrada.
    'metodos', (
      select coalesce(jsonb_agg(jsonb_build_object('dia', m.dia, 'property_id', m.property_id, 'metodo', m.metodo, 'source', m.source,
                                                   'pedidos', m.pedidos, 'cobrado_centavos', m.cobrado, 'propina_centavos', m.propina)
                                order by m.dia, m.property_id, m.metodo, m.source), '[]'::jsonb)
        from (select b.dia_negocio as dia, b.property_id, coalesce(b.payment_method, 'sin_dato') as metodo, b.source,
                     count(*) as pedidos, sum(b.neta_centavos) as cobrado, sum(b.propina_centavos) as propina
                from restaurantes.cfo_pedidos_base(p_organization_id, v_props, p_desde, p_hasta) b
               where b.es_venta
               group by 1, 2, 3, 4) m),
    -- Cierre del dia guardado (041): la version vigente por sucursal y fecha.
    'cierres', (
      select coalesce(jsonb_agg(jsonb_build_object('dia', c.fecha_inicio, 'property_id', c.property_id,
                                                   'ventas_centavos', case when (c.datos ->> 'ventas_centavos') ~ '^-?[0-9]{1,15}$' then (c.datos ->> 'ventas_centavos')::bigint end,
                                                   'pedidos', case when (c.datos ->> 'pedidos') ~ '^[0-9]{1,9}$' then (c.datos ->> 'pedidos')::bigint end)
                                order by c.fecha_inicio, c.property_id), '[]'::jsonb)
        from restaurantes.cierre_reporte c
       where c.organization_id = p_organization_id and c.property_id = any (v_props) and c.tipo = 'dia'
         and c.fecha_inicio between p_desde and p_hasta),
    -- SoftRestaurant vigente (083), por dia, sucursal y forma de pago.
    'softrestaurant', (
      select coalesce(jsonb_agg(jsonb_build_object('dia', s.dia, 'property_id', s.property_id, 'forma_pago', s.forma_pago,
                                                   'tickets', s.tickets, 'neta_centavos', s.neta) order by s.dia, s.property_id, s.forma_pago), '[]'::jsonb)
        from (select r.dia_negocio as dia, r.property_id, r.forma_pago, sum(r.tickets)::bigint as tickets, sum(r.neta_centavos)::bigint as neta
                from restaurantes.sr_resumen_dia r
               where r.organization_id = p_organization_id and r.property_id = any (v_props) and r.estado = 'vigente'
                 and r.dia_negocio between p_desde and p_hasta
               group by 1, 2, 3) s),
    -- Liquidaciones de plataformas importadas (vigentes).
    'plataformas', (
      select coalesce(jsonb_agg(jsonb_build_object('dia', p.dia, 'property_id', p.property_id, 'plataforma', p.plataforma, 'filas', p.filas,
                                                   'bruto_centavos', p.bruto, 'comision_centavos', p.comision, 'ajustes_centavos', p.ajustes,
                                                   'neto_centavos', p.neto) order by p.dia, p.property_id, p.plataforma), '[]'::jsonb)
        from (select r.fecha as dia, r.property_id, r.plataforma, count(*) as filas, sum(r.bruto_centavos) as bruto,
                     sum(r.comision_centavos) as comision, sum(r.ajustes_centavos) as ajustes, sum(r.neto_centavos) as neto
                from restaurantes.plataforma_liquidacion_renglon r
               where r.organization_id = p_organization_id and r.property_id = any (v_props) and r.estado = 'vigente'
                 and r.fecha between p_desde and p_hasta
               group by 1, 2, 3) p),
    'lotes_importados', (
      select count(*) from restaurantes.plataforma_liquidacion_lote l
       where l.organization_id = p_organization_id and l.property_id = any (v_props))
  );
end;
$$;
revoke all on function restaurantes.cobros_leer(uuid, uuid[], date, date) from public, anon;
grant execute on function restaurantes.cobros_leer(uuid, uuid[], date, date) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5) Cola de propuestas
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists restaurantes.agente_propuesta (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  property_id uuid references core.property(id) on delete cascade,
  tipo text not null check (tipo in ('agotado', 'promocion_borrador', 'aviso_retraso', 'fecha_especial', 'diferencia_conciliacion')),
  -- A: operativa, sin efecto fuera del panel; B: borrador que una persona termina; C: mueve dinero (exige verificacion en dos pasos).
  nivel text not null check (nivel in ('A', 'B', 'C')),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada', 'vencida', 'aplicada')),
  clave text not null check (clave ~ '^[A-Za-z0-9_.:-]{1,160}$'),
  titulo text not null check (char_length(titulo) between 1 and 200),
  -- Solo codigos, cifras y nombres de producto o sucursal: nunca nombre, telefono ni direccion de un cliente.
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4000),
  evidencia jsonb not null default '{}'::jsonb check (jsonb_typeof(evidencia) = 'object' and octet_length(evidencia::text) <= 4000),
  resultado jsonb check (resultado is null or (jsonb_typeof(resultado) = 'object' and octet_length(resultado::text) <= 2000)),
  propuesta_at timestamptz not null default now(),
  vence_at timestamptz not null,
  decidida_por uuid references core.staff_user(id) on delete set null,
  decidida_at timestamptz,
  motivo text check (motivo is null or char_length(motivo) <= 300),
  check (vence_at > propuesta_at),
  check ((estado in ('aprobada', 'rechazada', 'aplicada')) = (decidida_at is not null)),
  unique (organization_id, tipo, clave)
);
create index if not exists agente_propuesta_org_estado_idx on restaurantes.agente_propuesta (organization_id, estado, propuesta_at desc);
create index if not exists agente_propuesta_pendiente_vence_idx on restaurantes.agente_propuesta (vence_at) where estado = 'pendiente';

alter table restaurantes.agente_propuesta enable row level security;
revoke all on table restaurantes.agente_propuesta from public, anon, authenticated;
-- Lectura por columna bajo las dos policies de abajo; sin DML directo (lo hacen las funciones definer).
grant select (id, organization_id, property_id, tipo, nivel, estado, clave, titulo, payload, evidencia, resultado, propuesta_at, vence_at,
              decidida_por, decidida_at, motivo)
  on restaurantes.agente_propuesta to authenticated;

-- Gestores: owner/admin con alcance a la sucursal; si la propuesta no tiene sucursal, solo owner/admin de toda la organizacion (028 con null).
drop policy if exists "gestores leen las propuestas de su alcance" on restaurantes.agente_propuesta;
create policy "gestores leen las propuestas de su alcance" on restaurantes.agente_propuesta for select to authenticated
  using (restaurantes.handoff_actor_en_sucursal(organization_id, property_id, true));
-- Operacion: el staff con alcance a la sucursal ve y decide SOLO agotados y avisos de retraso de esa sucursal.
drop policy if exists "staff lee las propuestas operativas de su sucursal" on restaurantes.agente_propuesta;
create policy "staff lee las propuestas operativas de su sucursal" on restaurantes.agente_propuesta for select to authenticated
  using (tipo in ('agotado', 'aviso_retraso') and property_id is not null
         and restaurantes.handoff_actor_en_sucursal(organization_id, property_id, false));

-- ═══════════════════════════════════════════════════════════════════════════
-- 6) Detectores (solo sistema)
-- ═══════════════════════════════════════════════════════════════════════════
-- Los detectores ligeros (agotado, retraso) corren en cada tick; los pesados (promocion, fechas, conciliacion) solo en el primer tick de cada
-- hora UTC (minuto < 5): el tick es cada 5 minutos, asi que corren una vez por hora sin estado extra. Topes por corrida para acotar el costo.
create or replace function restaurantes.agente_propuestas_detectar(p_ahora timestamptz)
returns table (propuesta_id uuid, organization_id uuid, property_id uuid, tipo text, nivel text)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_ahora timestamptz := coalesce(p_ahora, now());
  v_pesados boolean := extract(minute from (coalesce(p_ahora, now()) at time zone 'UTC')) < 5;
begin
  if auth.uid() is not null then
    raise exception 'agente_propuestas_detectar: solo la sesion de sistema' using errcode = '42501';
  end if;

  -- Vencer lo que nadie decidio a tiempo (no se ejecuta nada).
  update restaurantes.agente_propuesta ap set estado = 'vencida'
   where ap.estado = 'pendiente' and ap.vence_at <= v_ahora;

  -- a) Agotado sugerido: el mismo producto en 2 o mas pedidos cancelados por falta de producto en las ultimas 24 h, y aun disponible.
  return query
  with ids as (
    select e.order_id from restaurantes.order_status_events e
     where e.to_status = 'cancelado' and e.motivo like '%sin_producto%' and e.at >= v_ahora - interval '24 hours' and e.at <= v_ahora
    union
    select s.order_id from restaurantes.solicitud_aprobacion s
     where s.tipo = 'cancelacion' and s.motivo_resolucion = 'sin_producto' and s.order_id is not null
       and s.resuelta_at >= v_ahora - interval '24 hours' and s.resuelta_at <= v_ahora
  ), canc as (
    select o.id as order_id, o.organization_id, o.property_id, o.items
      from ids join restaurantes.orders o on o.id = ids.order_id
     where o.status = 'cancelado'
  ), prod as (
    select c.organization_id, c.property_id, r.producto_ref::uuid as product_id, count(distinct c.order_id) as pedidos
      from canc c
      cross join lateral restaurantes.cfo_renglones(c.items) r
     where r.producto_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     group by 1, 2, 3
    having count(distinct c.order_id) >= 2
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select p.organization_id, p.property_id, 'agotado', 'A',
           'agotado:' || p.property_id || ':' || p.product_id || ':' || (v_ahora at time zone restaurantes.voz_zona_horaria(p.property_id))::date,
           left('Marcar agotado por hoy: ' || pr.name, 200),
           jsonb_build_object('product_id', p.product_id, 'producto', left(pr.name, 120)),
           jsonb_build_object('pedidos_cancelados_sin_producto', p.pedidos, 'ventana_horas', 24),
           v_ahora, v_ahora + interval '12 hours'
      from prod p
      join restaurantes.products pr on pr.id = p.product_id and pr.organization_id = p.organization_id
      join restaurantes.branch_products bp on bp.property_id = p.property_id and bp.product_id = p.product_id and bp.is_available
     limit 200
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- b) Aviso de retraso en BORRADOR: pedidos abiertos 10+ minutos despues de su hora estimada (sin datos del cliente en el texto).
  return query
  with tarde as (
    select o.id, o.organization_id, o.property_id, o.order_number,
           floor(extract(epoch from (v_ahora - o.estimated_delivery_at)) / 60)::integer as minutos
      from restaurantes.orders o
     where o.estimated_delivery_at is not null
       and o.estimated_delivery_at < v_ahora - interval '10 minutes'
       and o.estimated_delivery_at > v_ahora - interval '3 hours'
       and o.status in ('pending', 'preparando', 'en_camino', 'listo_para_recoger', 'problema')
     limit 500
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select t.organization_id, t.property_id, 'aviso_retraso', 'A', 'retraso:' || t.id,
           left('Avisar retraso del pedido #' || t.order_number, 200),
           jsonb_build_object('order_id', t.id, 'order_number', t.order_number, 'minutos_tarde', t.minutos,
                              'borrador', 'Hola, tu pedido #' || t.order_number || ' viene con unos ' || t.minutos
                                          || ' minutos de retraso. Te avisamos en cuanto salga. Gracias por tu paciencia.'),
           jsonb_build_object('minutos_tarde', t.minutos),
           v_ahora, v_ahora + interval '1 hour'
      from tarde t
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  if not v_pesados then
    return;
  end if;

  -- c) Promocion en BORRADOR: producto disponible sin ventas en 14 dias que si se vendio 3+ veces en los 46 dias previos (tope 3 por sucursal y semana).
  return query
  with vendidos as (
    select o.organization_id, o.property_id, r.producto_ref::uuid as product_id,
           count(*) filter (where o.created_at >= v_ahora - interval '14 days') as recientes,
           count(*) filter (where o.created_at < v_ahora - interval '14 days') as previos
      from restaurantes.orders o
      cross join lateral restaurantes.cfo_renglones(o.items) r
     where o.created_at >= v_ahora - interval '60 days' and o.created_at < v_ahora
       and o.status not in ('cancelado', 'no_recogido', 'por_aprobar', 'programado')
       and r.producto_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     group by 1, 2, 3
  ), candidatos as (
    select v.*, pr.name, row_number() over (partition by v.property_id order by v.previos desc, v.product_id) as rn
      from vendidos v
      join restaurantes.products pr on pr.id = v.product_id and pr.organization_id = v.organization_id
      join restaurantes.branch_products bp on bp.property_id = v.property_id and bp.product_id = v.product_id and bp.is_available
     where v.recientes = 0 and v.previos >= 3
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select c.organization_id, c.property_id, 'promocion_borrador', 'B',
           'promo:' || c.property_id || ':' || c.product_id || ':' || to_char(v_ahora at time zone 'UTC', 'IYYY-IW'),
           left('Borrador de promoción: ' || c.name, 200),
           jsonb_build_object('product_id', c.product_id, 'producto', left(c.name, 120), 'descuento_sugerido_pct', 10),
           jsonb_build_object('ventas_ultimos_14_dias', 0, 'ventas_dias_15_a_60', c.previos),
           v_ahora, v_ahora + interval '7 days'
      from candidatos c
     where c.rn <= 3
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- d) Fechas especiales de Mexico en los proximos 2 a 10 dias de la sucursal sin horario especial (puente) cargado ese dia.
  return query
  with fechas(mes, dia, nombre) as (
    values (1, 6, 'Día de Reyes'), (2, 14, 'San Valentín'), (4, 30, 'Día del Niño'), (5, 10, 'Día de las Madres'), (9, 15, 'Noche Mexicana'),
           (11, 2, 'Día de Muertos'), (12, 12, 'Día de la Virgen de Guadalupe'), (12, 24, 'Nochebuena'), (12, 31, 'Fin de año')
  ), suc as (
    select bd.organization_id, bd.property_id, (v_ahora at time zone restaurantes.voz_zona_horaria(bd.property_id))::date as hoy
      from restaurantes.branch_detail bd
  ), proximas as (
    select s.organization_id, s.property_id, d::date as fecha, f.nombre
      from suc s
      cross join lateral generate_series(s.hoy + 2, s.hoy + 10, interval '1 day') d
      join fechas f on f.mes = extract(month from d)::integer and f.dia = extract(day from d)::integer
     where not exists (select 1 from restaurantes.branch_hours_exception x
                        where x.property_id = s.property_id and d::date between x.fecha_desde and x.fecha_hasta)
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select p.organization_id, p.property_id, 'fecha_especial', 'A', 'fecha:' || p.property_id || ':' || p.fecha,
           left(p.nombre || ' (' || to_char(p.fecha, 'DD/MM') || '): revisar horario y promociones', 200),
           jsonb_build_object('fecha', p.fecha, 'nombre', p.nombre),
           jsonb_build_object('horario_especial_cargado', false),
           v_ahora, greatest(p.fecha::timestamp at time zone 'UTC', v_ahora + interval '1 hour')
      from proximas p
     limit 500
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;

  -- e) Diferencia de conciliacion: liquidaciones de plataformas (bruto) contra la forma de pago «plataforma» de SoftRestaurant, por sucursal y dia,
  --    en los ultimos 30 dias, cuando ambas existen y la diferencia pasa el umbral verde del CFO (cfo_config 083; 50 MXN y 1 % por omision).
  return query
  with liq as (
    select r.organization_id, r.property_id, r.fecha as dia, sum(r.bruto_centavos) as liq
      from restaurantes.plataforma_liquidacion_renglon r
     where r.estado = 'vigente' and r.fecha >= (v_ahora at time zone 'UTC')::date - 30
     group by 1, 2, 3
  ), sr as (
    select s.organization_id, s.property_id, s.dia_negocio as dia, sum(s.neta_centavos) as sr
      from restaurantes.sr_resumen_dia s
     where s.estado = 'vigente' and s.forma_pago = 'plataforma' and s.dia_negocio >= (v_ahora at time zone 'UTC')::date - 30
     group by 1, 2, 3
  ), dif as (
    select l.organization_id, l.property_id, l.dia, l.liq, s.sr, abs(l.liq - s.sr) as diferencia,
           greatest(coalesce(cc.sr_cuadre_verde_centavos, 5000), round(abs(s.sr) * coalesce(cc.sr_cuadre_verde_pct, 1) / 100.0)) as umbral
      from liq l
      join sr s on s.organization_id = l.organization_id and s.property_id = l.property_id and s.dia = l.dia
      left join restaurantes.cfo_config cc on cc.organization_id = l.organization_id
  ), ins as (
    insert into restaurantes.agente_propuesta (organization_id, property_id, tipo, nivel, clave, titulo, payload, evidencia, propuesta_at, vence_at)
    select d.organization_id, d.property_id, 'diferencia_conciliacion', 'B', 'conc:' || d.property_id || ':' || d.dia,
           left('Revisar diferencia de plataformas del ' || to_char(d.dia, 'DD/MM'), 200),
           jsonb_build_object('dia', d.dia, 'liquidaciones_centavos', d.liq, 'softrestaurant_centavos', d.sr, 'diferencia_centavos', d.liq - d.sr),
           jsonb_build_object('umbral_centavos', d.umbral),
           v_ahora, v_ahora + interval '14 days'
      from dif d
     where d.diferencia > d.umbral
     limit 500
    on conflict (organization_id, tipo, clave) do nothing
    returning id, organization_id, property_id, tipo, nivel
  )
  select ins.id, ins.organization_id, ins.property_id, ins.tipo, ins.nivel from ins;
end;
$$;
revoke all on function restaurantes.agente_propuestas_detectar(timestamptz) from public, anon;
grant execute on function restaurantes.agente_propuestas_detectar(timestamptz) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7) Decidir una propuesta
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function restaurantes.agente_propuesta_decidir(p_organization_id uuid, p_id uuid, p_decision text, p_motivo text)
returns table (id uuid, estado text, resultado jsonb)
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
#variable_conflict use_column
declare
  v_p restaurantes.agente_propuesta;
  v_estado text;
  v_resultado jsonb;
  v_hoy date;
  v_marcado boolean;
begin
  if auth.uid() is null then
    raise exception 'agente_propuesta_decidir: requiere un usuario autenticado' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('aprobar', 'rechazar') then
    raise exception 'agente_propuesta_decidir: decision invalida' using errcode = '22023';
  end if;
  if p_motivo is not null and char_length(p_motivo) > 300 then
    raise exception 'agente_propuesta_decidir: el motivo admite hasta 300 caracteres' using errcode = '22023';
  end if;
  select ap.* into v_p from restaurantes.agente_propuesta ap where ap.id = p_id and ap.organization_id = p_organization_id for update;
  if not found or not (
       restaurantes.handoff_actor_en_sucursal(v_p.organization_id, v_p.property_id, true)
       or (v_p.tipo in ('agotado', 'aviso_retraso') and v_p.property_id is not null
           and restaurantes.handoff_actor_en_sucursal(v_p.organization_id, v_p.property_id, false))) then
    raise exception 'agente_propuesta_decidir: sin acceso a la propuesta' using errcode = '42501';
  end if;
  if v_p.estado = 'pendiente' and v_p.vence_at <= now() then
    update restaurantes.agente_propuesta ap set estado = 'vencida' where ap.id = v_p.id;
    v_p.estado := 'vencida';
  end if;
  if v_p.estado <> 'pendiente' then
    raise exception 'agente_propuesta_decidir: la propuesta ya no esta pendiente (%)', v_p.estado using errcode = '55000';
  end if;
  if p_decision = 'aprobar' and v_p.nivel = 'C' then
    raise exception 'agente_propuesta_decidir: una propuesta que mueve dinero exige verificacion en dos pasos' using errcode = '55000';
  end if;

  if p_decision = 'rechazar' then
    v_estado := 'rechazada';
    v_resultado := null;
  elsif v_p.tipo = 'agotado' then
    v_hoy := (now() at time zone restaurantes.voz_zona_horaria(v_p.property_id))::date;
    v_marcado := restaurantes.agotado_marcar(v_p.organization_id, v_p.property_id, (v_p.payload ->> 'product_id')::uuid, v_hoy + 1);
    v_estado := case when v_marcado then 'aplicada' else 'aprobada' end;
    v_resultado := jsonb_build_object('agotado_hasta', v_hoy + 1, 'marcado', v_marcado);
  elsif v_p.tipo = 'aviso_retraso' then
    -- Escribe a un cliente: aprobar deja el borrador confirmado, pero NO se envia (WhatsApp aun no esta conectado a este flujo).
    v_estado := 'aprobada';
    v_resultado := jsonb_build_object('envio', 'no_disponible', 'motivo', 'whatsapp_no_conectado');
  elsif v_p.tipo = 'promocion_borrador' then
    v_estado := 'aprobada';
    v_resultado := jsonb_build_object('siguiente_paso', 'crear_promocion');
  elsif v_p.tipo = 'fecha_especial' then
    v_estado := 'aprobada';
    v_resultado := jsonb_build_object('siguiente_paso', 'revisar_horario');
  else
    v_estado := 'aprobada';
    v_resultado := jsonb_build_object('revisada', true);
  end if;

  update restaurantes.agente_propuesta ap
     set estado = v_estado, resultado = v_resultado, decidida_por = auth.uid(), decidida_at = now(), motivo = nullif(btrim(p_motivo), '')
   where ap.id = v_p.id;

  insert into restaurantes.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, campo, antes, despues)
  values (v_p.organization_id, auth.uid(), 'automatizacion.propuesta_' || v_estado, 'configuracion', v_p.id, v_p.tipo, 'pendiente',
          left(v_estado || coalesce(';' || v_resultado::text, ''), 500));

  return query select v_p.id, v_estado, v_resultado;
end;
$$;
revoke all on function restaurantes.agente_propuesta_decidir(uuid, uuid, text, text) from public, anon;
grant execute on function restaurantes.agente_propuesta_decidir(uuid, uuid, text, text) to authenticated;
