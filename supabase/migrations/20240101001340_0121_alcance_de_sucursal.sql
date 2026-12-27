-- 0121 -- Quien tiene acceso limitado a unas sucursales no cambia lo que vale para toda la organizacion ni la credencial de personal de otras.
--
-- QUE HACE: dos funciones de trigger y sus triggers. No cambia firmas ni datos.
--   1. core.exigir_alcance_organizacion: en core.retention_policy, core.purge_hold y core.privacy_notice_version (una decision por organizacion), rechaza la
--      escritura de una persona cuya membresia en ESA organizacion esta limitada a sucursales (property_ids no nulo).
--   2. core.exigir_alcance_sobre_persona: en core.chofer_login_telefono (el celular con el que entra un repartidor), exige que las sucursales de quien
--      escribe cubran las de la persona. Cada quien sigue pudiendo con lo suyo.
--
-- Justificacion de seguridad:
--  * La API ya lo rechaza con un mensaje claro (admin-scope.ts y privacidad-org.ts); el trigger lo sostiene para cualquier otra via, sin reescribir las
--    funciones que ya comprueban rol y organizacion.
--  * La sesion de sistema (auth.uid() nulo) y quien no es miembro de esa organizacion (superadmin de plataforma) no cambian: su permiso lo decide la funcion
--    que escribe. Un borrado en cascada (se elimina la cuenta o la organizacion) no se bloquea: ya no hay membresia que comparar.
--  * SECURITY DEFINER con search_path fijo porque leen core.membership; no se conceden a nadie: solo las ejecuta el trigger.
--
-- Compatibilidad: no depende del codigo. Orden de despliegue: cualquiera.
--
-- REVERSA: drop trigger alcance_organizacion_trg en las tres tablas y alcance_sobre_persona_trg en core.chofer_login_telefono; drop de las dos funciones.

create function core.exigir_alcance_organizacion()
returns trigger
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_org uuid := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
begin
  if auth.uid() is not null and exists (
    select 1 from core.membership m where m.organization_id = v_org and m.user_id = auth.uid() and m.property_ids is not null
  ) then
    raise exception 'tu acceso esta limitado a algunas sucursales: esto lo cambia quien tiene acceso a todas' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function core.exigir_alcance_organizacion() from public, anon, authenticated;

create function core.exigir_alcance_sobre_persona()
returns trigger
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  v_org uuid := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
  v_persona uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_mias uuid[];
begin
  if auth.uid() is not null and auth.uid() <> v_persona then
    select m.property_ids into v_mias from core.membership m where m.organization_id = v_org and m.user_id = auth.uid();
    if v_mias is not null and exists (
      select 1 from core.membership p where p.organization_id = v_org and p.user_id = v_persona and not coalesce(p.property_ids <@ v_mias, false)
    ) then
      raise exception 'solo puedes gestionar a personal de tus sucursales' using errcode = 'P0001';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function core.exigir_alcance_sobre_persona() from public, anon, authenticated;

create trigger alcance_organizacion_trg before insert or update or delete on core.retention_policy
  for each row execute function core.exigir_alcance_organizacion();
create trigger alcance_organizacion_trg before insert or update or delete on core.purge_hold
  for each row execute function core.exigir_alcance_organizacion();
create trigger alcance_organizacion_trg before insert on core.privacy_notice_version
  for each row execute function core.exigir_alcance_organizacion();
create trigger alcance_sobre_persona_trg before insert or update or delete on core.chofer_login_telefono
  for each row execute function core.exigir_alcance_sobre_persona();
