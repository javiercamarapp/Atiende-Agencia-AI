-- 0125 -- Cada visita a la demo publica tiene su propio telefono ficticio, y un pedido ya pagado por transferencia vuelve a revisarse si su total sube.
--
-- QUE HACE (aditivo; usa tablas de restaurantes, ya creadas cuando corre esta migracion en supabase/migrations):
--   1. restaurantes.demo_widget_sesion + restaurantes.demo_widget_telefono: guarda la huella completa (HMAC de 256 bits) de la sesion del widget y le asigna un
--      telefono del rango reservado 0009 que nadie mas tiene. Antes el telefono se calculaba a partir de la sesion y dos visitas podian compartirlo. La
--      sesion vence a las 24 h sin uso o a los 7 dias; vencida, la misma sesion recibe otro telefono y empieza de cero.
--   2. Disparador orders_transferencia_revisar_diferencia: si sube el total de un pedido pagado por transferencia que ya estaba «verificado», el pago regresa a
--      «pendiente» en el mismo UPDATE. Una persona vuelve a verificarlo con la funcion de siempre (108). Cubre cualquier via que suba el total, no solo
--      los agregados.
--
-- Justificacion de seguridad:
--   * demo_widget_sesion: RLS sin policies y sin GRANT; solo la funcion la toca. Guarda huella y telefono ficticio, nada que identifique a la persona.
--   * demo_widget_telefono: SECURITY DEFINER, search_path fijo, solo la sesion de sistema (auth.uid() nulo) y solo organizaciones marcadas como demo (42501).
--     No borra conversaciones: un telefono con rastro (conversacion, cliente o pedido) no se vuelve a asignar.
--   * El disparador no concede nada: solo puede quitar un «verificado», nunca ponerlo. La guarda de la 108 sigue rechazando el cambio directo de esa columna.
--
-- Compatibilidad: sin esta migracion la demo sigue calculando el telefono como antes (42883) y la aceptacion de un agregado avisa en pantalla que la diferencia
--   esta por cobrar. Cualquier orden.
--
-- REVERSA: drop trigger orders_transferencia_revisar_diferencia on restaurantes.orders; drop function restaurantes.orders_transferencia_revisar_diferencia();
--   drop function restaurantes.demo_widget_telefono(uuid, text); drop table restaurantes.demo_widget_sesion;

create table restaurantes.demo_widget_sesion (
  organization_id uuid not null references core.organization(id) on delete cascade,
  sesion_hash text not null check (sesion_hash ~ '^[0-9a-f]{64}$'),
  phone text not null check (phone ~ '^\+520009[0-9]{6}$'),
  creada_en timestamptz not null default now(),
  usada_en timestamptz not null default now(),
  primary key (organization_id, sesion_hash),
  unique (organization_id, phone)
);
create index demo_widget_sesion_usada_idx on restaurantes.demo_widget_sesion (usada_en);
alter table restaurantes.demo_widget_sesion enable row level security;
revoke all on restaurantes.demo_widget_sesion from public, anon, authenticated, service_role;

create function restaurantes.demo_widget_telefono(p_organization_id uuid, p_sesion_hash text)
returns text
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_phone text;
begin
  if auth.uid() is not null then
    raise exception 'demo_widget_telefono: solo la sesion de sistema' using errcode = '42501';
  end if;
  if not exists (select 1 from restaurantes.demo_organization d where d.organization_id = p_organization_id) then
    raise exception 'demo_widget_telefono: la organizacion no es demo' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurantes.demo_widget_sesion:' || p_organization_id::text, 0));

  update restaurantes.demo_widget_sesion s set usada_en = now()
   where s.organization_id = p_organization_id and s.sesion_hash = p_sesion_hash
     and s.usada_en > now() - interval '24 hours' and s.creada_en > now() - interval '7 days'
  returning s.phone into v_phone;
  if v_phone is not null then
    return v_phone;
  end if;

  -- La vencida deja libre su llave; ademas, limpieza acotada de vencidas de otras visitas.
  delete from restaurantes.demo_widget_sesion s where s.organization_id = p_organization_id and s.sesion_hash = p_sesion_hash;
  delete from restaurantes.demo_widget_sesion s where (s.organization_id, s.sesion_hash) in (
    select x.organization_id, x.sesion_hash from restaurantes.demo_widget_sesion x where x.usada_en < now() - interval '7 days' limit 50);

  for i in 1..50 loop
    v_phone := '+520009' || lpad(floor(random() * 1000000)::int::text, 6, '0');
    continue when exists (select 1 from restaurantes.demo_widget_sesion s where s.organization_id = p_organization_id and s.phone = v_phone)
      or exists (select 1 from restaurantes.whatsapp_conversations w where w.organization_id = p_organization_id and w.phone = v_phone)
      or exists (select 1 from restaurantes.customers cu where cu.organization_id = p_organization_id and cu.phone in (v_phone, right(v_phone, 10)))
      or exists (select 1 from restaurantes.orders o where o.organization_id = p_organization_id and o.customer_phone in (v_phone, right(v_phone, 10)));
    insert into restaurantes.demo_widget_sesion (organization_id, sesion_hash, phone) values (p_organization_id, p_sesion_hash, v_phone);
    return v_phone;
  end loop;
  raise exception 'demo_widget_telefono: no hay telefonos de demo libres' using errcode = '54000';
end;
$$;
revoke all on function restaurantes.demo_widget_telefono(uuid, text) from public, anon;
grant execute on function restaurantes.demo_widget_telefono(uuid, text) to authenticated;

create function restaurantes.orders_transferencia_revisar_diferencia()
returns trigger
language plpgsql
set search_path = restaurantes, pg_temp
as $$
begin
  if new.payment_method = 'transferencia' and old.pago_transferencia_estado = 'verificado' and new.pago_transferencia_estado = 'verificado'
     and new.total > old.total then
    new.pago_transferencia_estado := 'pendiente';
  end if;
  return new;
end;
$$;
revoke all on function restaurantes.orders_transferencia_revisar_diferencia() from public, anon, authenticated;
create trigger orders_transferencia_revisar_diferencia before update of total on restaurantes.orders
  for each row execute function restaurantes.orders_transferencia_revisar_diferencia();
