-- 0115: los mensajes sin entregar se listan del mas reciente al mas viejo.
--
-- Por que: la pantalla Operacion -> Salud pide a lo mas 100 filas y la funcion devolvia las 100 MAS VIEJAS. Un mensaje `dead` nunca se borra solo, asi que
-- los vencidos (que ya no se reintentan) ocupaban la lista y tapaban a los recientes, los unicos que todavia sirven.
--
-- Copia exacta de la ultima definicion (0105); el UNICO cambio es `asc` -> `desc` en el orden final. Misma firma, mismo volumen y mismas columnas.
-- Seguridad: sin cambios. `security definer` con search_path fijo; solo responde a un superadmin de plataforma atado a su propia sesion
-- (`auth.uid() = p_caller_id`), a cualquier otro le devuelve 0 filas. EXECUTE solo a `authenticated`; nunca a `anon`.
-- Compatible hacia atras: el API reordena la respuesta, asi que funciona igual con o sin esta migracion.
-- Reversa: volver a crear la funcion con el texto de la 0105.
CREATE OR REPLACE FUNCTION core.list_outbox_mensajes_muertos_for_superadmin(p_caller_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(queue_name text, id uuid, organization_id uuid, organization_name text, channel text, event_type text, error text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
  with authorized as (
    select (auth.uid() is not null and auth.uid() = p_caller_id and core.is_platform_superadmin(p_caller_id)) as ok
  ),
  unioned as (
    select 'restaurantes'::text as queue_name, m.id, m.organization_id, m.channel, m.event_type, m.last_error_class as error, m.created_at from restaurantes.messaging_outbox m where m.status = 'dead'
  )
  select u.queue_name, u.id, u.organization_id, o.name, u.channel, u.event_type, u.error, u.created_at
  from unioned u
  join core.organization o on o.id = u.organization_id
  where (select ok from authorized)
  order by u.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$function$;

revoke all on function core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer) from public, anon;
grant execute on function core.list_outbox_mensajes_muertos_for_superadmin(uuid, integer) to authenticated;
