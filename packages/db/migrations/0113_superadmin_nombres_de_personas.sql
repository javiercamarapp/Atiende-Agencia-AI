-- 0113 -- Bitácora de seguridad de la plataforma: el nombre de quien hizo cada cosa, en vez de su identificador.
--
-- QUE HACE (aditivo, una función de lectura): superadmin_nombres_personas(caller, ids) devuelve nombre y correo enmascarado de las personas pedidas.
-- La usa GET /superadmin/seguridad/bitacora para resolver a quien actuó.
--
-- Justificación de seguridad:
--  * SECURITY DEFINER porque la RLS de core.staff_user solo deja leer el propio registro. `search_path` fijo y tablas calificadas.
--  * Caller-binding (auth.uid() = p_caller_id) y superadmin real, igual que core.list_superadmin_security_events (0025): cualquier otro, cero filas.
--  * El correo sale siempre enmascarado (core.mask_email, 0053). Tope de 500 ids por llamada (el tope de la bitácora).
--  * Sin EXECUTE para public ni anon; a authenticated porque el motor conecta siempre con ese rol.
--
-- Compatibilidad con la base SIN migrar: el TypeScript atrapa 42883 en SAVEPOINT y la pantalla muestra el identificador corto, como antes.
-- Orden de despliegue: cualquiera. REVERSA: drop function if exists core.superadmin_nombres_personas(uuid, uuid[]);
create or replace function core.superadmin_nombres_personas(p_caller_id uuid, p_ids uuid[])
returns table (user_id uuid, nombre text, correo_enmascarado text)
language plpgsql stable security definer set search_path = core, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() <> p_caller_id or not core.is_platform_superadmin(p_caller_id) then
    return;
  end if;
  return query
    select su.id, nullif(btrim(su.full_name), ''), core.mask_email(su.email)
    from core.staff_user su
    where su.id = any (p_ids[1:500]);
end;
$$;
revoke all on function core.superadmin_nombres_personas(uuid, uuid[]) from public, anon;
grant execute on function core.superadmin_nombres_personas(uuid, uuid[]) to authenticated;
comment on function core.superadmin_nombres_personas(uuid, uuid[]) is
  'Nombre y correo enmascarado de personas, para la bitácora de seguridad de la plataforma. Solo el propio superadmin; cero filas para los demás.';
