-- 223 -- Foto real de cada platillo, subida desde el panel.
--
-- restaurantes.products.image_url existe desde la 001, pero no habia forma de llenarla: el panel pintaba un cuadro gris en todos los platillos.
--
-- QUE HACE (solo agrega):
--   1. restaurantes.product_photo: los bytes de cada foto ya recortada por el navegador (cuadrada, sin metadatos). Guarda el historial: cambiar o
--      quitar la foto no borra la anterior.
--   2. restaurantes.guardar_foto_producto(...): guarda la foto y la pone en products.image_url, en un solo paso.
--   3. restaurantes.foto_producto_publica(id): los bytes de una foto SOLO mientras sea la foto vigente de su platillo.
--   4. restaurantes.fotos_producto_listo(): la API pregunta si esta base ya tiene la 223 (sin ella el panel no ofrece subir fotos).
--
-- POR QUE EN LA BASE Y NO EN UN BUCKET: los logos (113) los sube un script con la llave de servicio, desde la terminal del dueño. Aqui sube una persona
-- desde el panel, y la API no tiene (ni debe tener) esa llave: brincaria toda la seguridad por fila. Con 640x640 y 400 KB de tope, un menu de 300 platillos
-- ocupa unos 20 MB. Las defensas son las mismas que en la 113: solo PNG, JPEG o WebP (nunca SVG), tope de peso, y nadie escribe por fuera de la funcion.
--
-- Justificacion de seguridad:
--  * product_photo: RLS activa SIN politicas y sin GRANT a nadie. Solo la tocan las funciones de abajo.
--  * guardar_foto_producto: SECURITY DEFINER porque la tabla no concede nada. Exige auth.uid() con rol owner/admin de ESA organizacion y alcance general (el
--    catalogo es de toda la cuenta, misma regla que assertAdminGeneral), y que el platillo sea de esa organizacion. Repite tipo, peso y medidas que ya valido la API.
--    Topes: 50 fotos por platillo y 150 MB por cuenta (con historial).
--  * foto_producto_publica: el menu es publico, igual que el nombre y el precio del platillo (014). Solo entrega la foto vigente: una que se quito o se cambio
--    deja de servirse. El id es aleatorio, no se puede recorrer.
--  * EXECUTE solo para authenticated (la sesion de la API). Nada para public ni anon.
--
-- Compatibilidad: codigo viejo con base nueva sigue igual; codigo nuevo con base vieja recibe 42883 y dice «no disponible aun».
--
-- REVERSA: update restaurantes.products set image_url = null where image_url like '/v1/restaurantes/fotos-producto/%'; drop de las tres funciones. La tabla
-- puede quedarse.

create table restaurantes.product_photo (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organization(id) on delete cascade,
  product_id uuid not null references restaurantes.products(id) on delete cascade,
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  lado integer not null check (lado between 200 and 1280),
  content bytea not null check (octet_length(content) between 64 and 409600),
  created_by uuid references core.staff_user(id) on delete set null,
  created_at timestamptz not null default now()
);
create index product_photo_product_idx on restaurantes.product_photo (product_id, created_at desc);
create index product_photo_org_idx on restaurantes.product_photo (organization_id);

alter table restaurantes.product_photo enable row level security;
revoke all on restaurantes.product_photo from public, anon, authenticated;

comment on table restaurantes.product_photo is
  'Fotos de platillos (cuadradas, sin metadatos). La vigente es la que apunta products.image_url; las demas son historial. Solo via funciones.';

create function restaurantes.guardar_foto_producto(p_organization_id uuid, p_product_id uuid, p_content_type text, p_lado integer, p_content_base64 text)
returns text
language plpgsql
security definer
set search_path = restaurantes, core, pg_temp
as $$
declare
  v_content bytea;
  v_id uuid;
  v_url text;
begin
  if auth.uid() is null or not exists (
    select 1 from core.membership m
    where m.user_id = auth.uid() and m.organization_id = p_organization_id
      and m.vertical_role in ('owner', 'admin') and m.property_ids is null
  ) then
    raise exception 'guardar_foto_producto: sin acceso a este catalogo' using errcode = '42501';
  end if;

  -- Bloquea el platillo: dos fotos a la vez no dejan a medias cual es la vigente.
  perform 1 from restaurantes.products p where p.id = p_product_id and p.organization_id = p_organization_id for update;
  if not found then
    raise exception 'guardar_foto_producto: platillo no encontrado' using errcode = 'P0002';
  end if;

  if p_content_base64 is null or length(p_content_base64) > 560000 then
    raise exception 'guardar_foto_producto: la foto pesa demasiado' using errcode = '22023';
  end if;
  v_content := decode(p_content_base64, 'base64');
  -- El tipo declarado debe ser el de los bytes.
  if not coalesce(case p_content_type
       when 'image/png' then substring(v_content from 1 for 8) = '\x89504e470d0a1a0a'::bytea
       when 'image/jpeg' then substring(v_content from 1 for 3) = '\xffd8ff'::bytea
       when 'image/webp' then substring(v_content from 1 for 4) = 'RIFF'::bytea and substring(v_content from 9 for 4) = 'WEBP'::bytea
     end, false) then
    raise exception 'guardar_foto_producto: el archivo no es la imagen que dice ser' using errcode = '22023';
  end if;
  -- Freno a un catalogo que creceria sin fin (el historial se conserva). El tope por cuenta cuida el disco, que comparten todas: cualquiera puede abrir una
  -- cuenta de prueba y dar de alta platillos sin limite. Dos fotos a la vez de la misma cuenta se cuentan una tras otra.
  if (select count(*) from restaurantes.product_photo f where f.product_id = p_product_id) >= 50 then
    raise exception 'guardar_foto_producto: este platillo ya cambio de foto demasiadas veces' using errcode = '54000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurantes.product_photo:' || p_organization_id::text, 0));
  if (select coalesce(sum(octet_length(f.content)), 0) from restaurantes.product_photo f where f.organization_id = p_organization_id) + octet_length(v_content) > 157286400 then
    raise exception 'guardar_foto_producto: esta cuenta llego a su tope de fotos (150 MB)' using errcode = '54000';
  end if;

  insert into restaurantes.product_photo (organization_id, product_id, content_type, lado, content, created_by)
  values (p_organization_id, p_product_id, p_content_type, p_lado, v_content, auth.uid())
  returning id into v_id;
  v_url := '/v1/restaurantes/fotos-producto/' || v_id::text;
  update restaurantes.products p set image_url = v_url, updated_at = now() where p.id = p_product_id;
  return v_url;
end;
$$;
revoke all on function restaurantes.guardar_foto_producto(uuid, uuid, text, integer, text) from public, anon;
grant execute on function restaurantes.guardar_foto_producto(uuid, uuid, text, integer, text) to authenticated;

create function restaurantes.foto_producto_publica(p_id uuid)
returns table (content_type text, content_base64 text)
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$
  select f.content_type, encode(f.content, 'base64')
  from restaurantes.product_photo f
  join restaurantes.products p on p.id = f.product_id and p.organization_id = f.organization_id
  where f.id = p_id and p.image_url = '/v1/restaurantes/fotos-producto/' || f.id::text;
$$;
revoke all on function restaurantes.foto_producto_publica(uuid) from public, anon;
grant execute on function restaurantes.foto_producto_publica(uuid) to authenticated;

create function restaurantes.fotos_producto_listo()
returns boolean
language sql
stable
security definer
set search_path = restaurantes, core, pg_temp
as $$ select true; $$;
revoke all on function restaurantes.fotos_producto_listo() from public, anon;
grant execute on function restaurantes.fotos_producto_listo() to authenticated;
