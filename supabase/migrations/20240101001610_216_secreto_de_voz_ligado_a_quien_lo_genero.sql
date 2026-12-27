-- 216 -- El secreto de voz de una sucursal deja de servir cuando quien lo genero ya no puede administrarla.
--
-- QUE HACE (solo agrega: columnas nuevas, dos triggers y mismas firmas en las funciones):
--   1. restaurantes.voice_branch_secret: revoked_at (cuando dejo de servir) y previous_by (quien genero el secreto anterior, que vive una ventana de gracia).
--   2. Trigger en core.membership: al darse de baja, dejar de ser owner/admin o perder la sucursal, se revocan los secretos que esa persona genero, sin ventana de
--      gracia, y se avisa en el panel a owner/admin para que generen otro. Cubre cualquier via (panel, superadmin, borrado de la cuenta), no solo la ruta de baja.
--   3. Trigger en la propia tabla: si se pierde quien lo genero (cuenta borrada), tambien se revoca.
--   4. verify_voice_branch_secret (026) y voz_turno_resolver_secreto (191): un secreto revocado no coincide con nada.
--   5. rotate_voice_branch_secret (026): generar otro limpia la revocacion, un secreto revocado no conserva ventana de gracia, y el actor debe tener ESA sucursal en su
--      alcance (la API ya lo exige; aqui lo sostiene la base).
--   6. Al aplicar, revoca los secretos cuyo autor ya no administra la sucursal.
--
-- Justificacion de seguridad:
--  * Las tres funciones conservan SECURITY DEFINER, search_path fijo, sus comprobaciones y su EXECUTE (nada para public ni anon).
--  * Las dos funciones de trigger son SECURITY DEFINER porque voice_branch_secret no concede nada a nadie; no se otorgan: solo las ejecuta el trigger.
--  * El aviso va en su propio bloque: si no se puede emitir, la baja y la revocacion siguen. No lleva secreto, pista ni nombre de nadie.
--  * Revocar no borra la fila: queda quien y cuando.
--
-- Compatibilidad: codigo viejo y nuevo funcionan con y sin ella (mismas firmas; un secreto revocado responde como cualquier secreto que no coincide).
--
-- REVERSA: drop de los dos triggers y sus funciones, y volver a crear las tres funciones con su cuerpo anterior (026 y 191). Las columnas pueden quedarse.

alter table restaurantes.voice_branch_secret
  add column revoked_at timestamptz,
  add column previous_by uuid references core.staff_user(id) on delete set null;

-- Unica via de revocacion. Solo toca los secretos de sucursales que esa persona ya NO administra (se comprueba contra su membresia actual).
create function restaurantes.revocar_secretos_de_voz_de(p_organization_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  r record;
begin
  for r in
    select s.property_id,
           (s.rotated_by = p_user_id and s.revoked_at is null) as vigente_suyo
    from restaurantes.voice_branch_secret s
    where s.organization_id = p_organization_id
      and (s.rotated_by = p_user_id or s.previous_by = p_user_id)
      and not exists (
        select 1 from core.membership m
        where m.organization_id = p_organization_id and m.user_id = p_user_id
          and m.vertical_role in ('owner', 'admin')
          and (m.property_ids is null or s.property_id = any (m.property_ids))
      )
    for update of s
  loop
    update restaurantes.voice_branch_secret s
    set revoked_at = case when r.vigente_suyo then now() else s.revoked_at end,
        previous_hash = case when s.previous_by = p_user_id then null else s.previous_hash end,
        previous_valid_until = case when s.previous_by = p_user_id then null else s.previous_valid_until end,
        previous_by = case when s.previous_by = p_user_id then null else s.previous_by end
    where s.property_id = r.property_id;

    -- Si se esta borrando la organizacion completa no hay a quien avisar.
    if r.vigente_suyo and exists (select 1 from core.organization o where o.id = p_organization_id) then
      begin
        perform core.emit_notification(
          p_organization_id, r.property_id, 'restaurantes.voz.secreto_revocado', 'salud', 'atencion',
          'Las llamadas de una sucursal necesitan un secreto nuevo',
          'Quien generó el secreto del agente de voz ya no administra la sucursal, así que dejó de servir. Genera uno nuevo con soporte de Atiende para que las llamadas se sigan atendiendo.',
          '/restaurantes/{orgSlug}/agente-voz', 'sucursal', r.property_id,
          'restaurantes.voz.secreto_revocado:' || r.property_id::text || ':' || to_char(now(), 'YYYYMMDDHH24MISS'),
          null, interval '14 days');
      exception when others then
        raise warning 'secreto de voz revocado sin aviso (%).', sqlstate;
      end;
    end if;
  end loop;
end;
$$;
revoke all on function restaurantes.revocar_secretos_de_voz_de(uuid, uuid) from public, anon, authenticated;

create function restaurantes.membresia_revoca_secretos_de_voz()
returns trigger
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  perform restaurantes.revocar_secretos_de_voz_de(old.organization_id, old.user_id);
  return null;
end;
$$;
revoke all on function restaurantes.membresia_revoca_secretos_de_voz() from public, anon, authenticated;

create trigger restaurantes_revoca_secretos_de_voz_trg
  after delete or update of vertical_role, property_ids on core.membership
  for each row execute function restaurantes.membresia_revoca_secretos_de_voz();

-- Cuenta borrada: la llave foranea deja rotated_by (o previous_by) en nulo. Sin autor conocido el secreto tampoco sirve.
create function restaurantes.voz_secreto_sin_autor()
returns trigger
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if old.rotated_by is not null and new.rotated_by is null then
    new.revoked_at := coalesce(new.revoked_at, now());
  end if;
  if old.previous_by is not null and new.previous_by is null then
    new.previous_hash := null;
    new.previous_valid_until := null;
  end if;
  return new;
end;
$$;
revoke all on function restaurantes.voz_secreto_sin_autor() from public, anon, authenticated;

create trigger voz_secreto_sin_autor_trg before update of rotated_by, previous_by on restaurantes.voice_branch_secret
  for each row execute function restaurantes.voz_secreto_sin_autor();

create or replace function restaurantes.verify_voice_branch_secret(p_organization_id uuid, p_secret_hash text)
returns uuid
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_property uuid;
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.verify_voice_branch_secret: solo la sesion de sistema (auth.uid() es NULL).'
      using errcode = '42501';
  end if;
  if p_organization_id is null or p_secret_hash is null or p_secret_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select s.property_id into v_property
  from restaurantes.voice_branch_secret s
  where s.organization_id = p_organization_id
    and ((s.secret_hash = p_secret_hash and s.revoked_at is null) or (s.previous_hash = p_secret_hash and s.previous_valid_until > now()))
  limit 1;
  return v_property;
end;
$$;

create or replace function restaurantes.voz_turno_resolver_secreto(p_secret_hash text)
returns table (organization_id uuid, property_id uuid)
language plpgsql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
begin
  if auth.uid() is not null then
    raise exception 'restaurantes.voz_turno_resolver_secreto: solo la sesion de sistema (auth.uid() es NULL).'
      using errcode = '42501';
  end if;
  if p_secret_hash is null or p_secret_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;
  return query
    select s.organization_id, s.property_id
    from restaurantes.voice_branch_secret s
    where (s.secret_hash = p_secret_hash and s.revoked_at is null)
       or (s.previous_hash = p_secret_hash and s.previous_valid_until > now())
    order by (s.secret_hash = p_secret_hash) desc
    limit 1;
end;
$$;

create or replace function restaurantes.rotate_voice_branch_secret(
  p_organization_id uuid,
  p_property_id uuid,
  p_secret_hash text,
  p_secret_hint text,
  p_grace_seconds integer
)
returns timestamptz
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_grace integer := least(greatest(coalesce(p_grace_seconds, 0), 0), 86400);
  v_rotated_at timestamptz := now();
begin
  if v_actor is null then
    raise exception 'restaurantes.rotate_voice_branch_secret: requiere un actor autenticado (auth.uid() es NULL).'
      using errcode = '28000';
  end if;
  -- FOR SHARE: una baja simultanea de este actor espera a que el secreto exista (y entonces lo revoca), o esta funcion ya no lo ve como owner/admin.
  perform 1
  from core.membership m
  where m.organization_id = p_organization_id and m.user_id = v_actor
    and m.vertical_role in ('owner', 'admin')
    and (m.property_ids is null or p_property_id = any (m.property_ids))
  for share;
  if not found then
    raise exception 'restaurantes.rotate_voice_branch_secret: el actor no es owner/admin de la sucursal.'
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from core.property p
    where p.id = p_property_id and p.organization_id = p_organization_id and p.vertical = 'restaurantes'
  ) then
    raise exception 'restaurantes.rotate_voice_branch_secret: la sucursal no pertenece a la organizacion.'
      using errcode = '42501';
  end if;
  if p_secret_hash is null or p_secret_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'restaurantes.rotate_voice_branch_secret: hash invalido (se espera sha256 hex).'
      using errcode = '22023';
  end if;

  insert into restaurantes.voice_branch_secret as s (property_id, organization_id, secret_hash, secret_hint, rotated_at, rotated_by)
  values (p_property_id, p_organization_id, p_secret_hash, left(coalesce(nullif(p_secret_hint, ''), '?'), 8), v_rotated_at, v_actor)
  on conflict (property_id) do update
    set previous_hash = case when s.revoked_at is null then s.secret_hash end,
        previous_valid_until = case when s.revoked_at is null then v_rotated_at + make_interval(secs => v_grace) end,
        previous_by = case when s.revoked_at is null then s.rotated_by end,
        revoked_at = null,
        secret_hash = excluded.secret_hash,
        secret_hint = excluded.secret_hint,
        rotated_at = excluded.rotated_at,
        rotated_by = excluded.rotated_by;
  return v_rotated_at;
end;
$$;

-- Lo que ya existe: secretos de quien hoy no administra la sucursal.
update restaurantes.voice_branch_secret s
set revoked_at = now(), previous_hash = null, previous_valid_until = null
where s.revoked_at is null
  and not exists (
    select 1 from core.membership m
    where m.organization_id = s.organization_id and m.user_id = s.rotated_by
      and m.vertical_role in ('owner', 'admin')
      and (m.property_ids is null or s.property_id = any (m.property_ids))
  );
