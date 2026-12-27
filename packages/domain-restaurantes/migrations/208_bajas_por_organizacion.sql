-- 208: una BAJA recibida por la app de Meta PROPIA de una organizacion vale solo para esa organizacion.
--
-- Por que: core.supresion_contacto (0043) es la lista de toda la plataforma. Una organizacion con app propia firma sus webhooks con su propio secreto, asi que lo que
-- entra por ahi es palabra de esa organizacion, no de la plataforma: no debe agregar ni quitar bajas de las demas. Las bajas que entran por la app de Atiende, y todas
-- las que ya estan guardadas, siguen en la lista de la plataforma y valen para todas; no se mueve ni se borra ninguna fila.
--
-- Al enviar se consultan las dos: quien pidio la baja por cualquiera de las dos vias no recibe mensajes proactivos.
--
-- Justificacion de seguridad:
--   * restaurantes.supresion_organizacion: RLS habilitado SIN policies y `revoke all`: nadie la lee ni la escribe directo. Guarda la huella SHA-256 del telefono (la
--     misma de core.supresion_contacto), nunca el numero.
--   * Las tres funciones: security definer, search_path fijo, solo la sesion de sistema (auth.uid() nulo; si no, 42501) y siempre con organizacion: ninguna toca una fila
--     de otra ni la lista de la plataforma. EXECUTE a authenticated (el rol de la API), revocado a public y anon.
--
-- Compatibilidad: con el codigo viejo no cambia nada; el codigo nuevo contra la base sin esta migracion (42883) guarda la BAJA en la lista de la plataforma, como antes, y
-- no quita ninguna.
--
-- Reversa: drop function restaurantes.baja_organizacion_registrar(uuid, text, text), restaurantes.baja_organizacion_quitar(uuid, text),
--   restaurantes.baja_organizacion_vigente(uuid, text); drop table restaurantes.supresion_organizacion.
create table restaurantes.supresion_organizacion (
  organization_id uuid not null references core.organization(id) on delete cascade,
  valor_hash text not null check (valor_hash ~ '^[0-9a-f]{64}$'),
  origen text not null check (origen ~ '^[a-z0-9_.:-]{1,60}$'),
  creado_en timestamptz not null default now(),
  primary key (organization_id, valor_hash)
);
alter table restaurantes.supresion_organizacion enable row level security;
revoke all on restaurantes.supresion_organizacion from public, anon, authenticated, service_role;

-- `true` si la baja es nueva.
create or replace function restaurantes.baja_organizacion_registrar(p_organization_id uuid, p_valor_hash text, p_origen text)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_filas integer;
begin
  if auth.uid() is not null then
    raise exception 'baja_organizacion_registrar: solo la sesion de sistema' using errcode = '42501';
  end if;
  insert into restaurantes.supresion_organizacion (organization_id, valor_hash, origen)
  values (p_organization_id, p_valor_hash, p_origen)
  on conflict (organization_id, valor_hash) do nothing;
  get diagnostics v_filas = row_count;
  return v_filas > 0;
end;
$$;

-- ALTA: quita solo la baja que esa persona dio a esta organizacion. `true` si habia una.
create or replace function restaurantes.baja_organizacion_quitar(p_organization_id uuid, p_valor_hash text)
returns boolean
language plpgsql
security definer
set search_path = restaurantes, pg_temp
as $$
declare
  v_filas integer;
begin
  if auth.uid() is not null then
    raise exception 'baja_organizacion_quitar: solo la sesion de sistema' using errcode = '42501';
  end if;
  delete from restaurantes.supresion_organizacion s where s.organization_id = p_organization_id and s.valor_hash = p_valor_hash;
  get diagnostics v_filas = row_count;
  return v_filas > 0;
end;
$$;

create or replace function restaurantes.baja_organizacion_vigente(p_organization_id uuid, p_valor_hash text)
returns boolean
language plpgsql
stable
security definer
set search_path = restaurantes, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'baja_organizacion_vigente: solo la sesion de sistema' using errcode = '42501';
  end if;
  return exists (select 1 from restaurantes.supresion_organizacion s where s.organization_id = p_organization_id and s.valor_hash = p_valor_hash);
end;
$$;

revoke all on function restaurantes.baja_organizacion_registrar(uuid, text, text) from public, anon;
grant execute on function restaurantes.baja_organizacion_registrar(uuid, text, text) to authenticated;
revoke all on function restaurantes.baja_organizacion_quitar(uuid, text) from public, anon;
grant execute on function restaurantes.baja_organizacion_quitar(uuid, text) to authenticated;
revoke all on function restaurantes.baja_organizacion_vigente(uuid, text) from public, anon;
grant execute on function restaurantes.baja_organizacion_vigente(uuid, text) to authenticated;
