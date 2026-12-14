-- 113 -- Logo por sucursal (rediseño estilo Skipper, 14-dic-2026).
--
-- Cada negocio de una cuenta tiene su propia marca (p. ej. una cuenta con tres negocios): la barra superior, el selector de sucursal y En vivo
-- muestran el logo de la sucursal activa; sin logo se pinta un monograma (nunca una imagen inventada).
--
-- QUE HACE (aditivo e idempotente):
--   1. restaurantes.branch_detail.logo_url: URL https del logo (null = sin logo). CHECK cerrado: solo https y como mucho 500 caracteres, para que
--      nadie guarde `javascript:` ni `data:` ni un texto arbitrario que la interfaz fuera a usar como src.
--   2. Bucket publico `logos-sucursales` de Supabase Storage (solo si el esquema storage existe: en el Postgres de pruebas no existe y el bloque
--      no hace nada). Lo llena `scripts/logos-sucursales/` con la llave de servicio; tope de 1 MiB y solo PNG, JPEG o WebP.
--
-- Justificacion de seguridad:
--  * logo_url: no se concede nada nuevo. branch_detail ya es de lectura publica (001: el detalle de sucursal lo ve el sitio de pedidos) y el UPDATE
--    de authenticated ya existe con sus policies de gestion (007); la columna nueva hereda ambos. No es PII: es la marca publica del negocio.
--  * Bucket: publico SOLO para leer (el logo se muestra a cualquiera, como el nombre del negocio). No se crea ninguna policy sobre storage.objects,
--    asi que anon y authenticated no pueden subir, cambiar ni borrar: solo la llave de servicio (el script) escribe. Sin SVG (puede llevar script).
--  * Sin funciones nuevas, sin GRANT nuevos, sin policies nuevas: no hay superficie que verificar mas alla del CHECK (lo cubre el test del
--    repositorio y la columna se lee con respaldo 42703 contra la base sin migrar).

alter table restaurantes.branch_detail add column if not exists logo_url text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'branch_detail_logo_url_https' and conrelid = 'restaurantes.branch_detail'::regclass
  ) then
    alter table restaurantes.branch_detail
      add constraint branch_detail_logo_url_https check (logo_url is null or (logo_url ~ '^https://[^\s]+$' and length(logo_url) <= 500));
  end if;
end
$$;

comment on column restaurantes.branch_detail.logo_url is
  'Logo publico de la sucursal (https, <= 500). Null = sin logo: la interfaz pinta un monograma. Lo llena scripts/logos-sucursales/.';

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('logos-sucursales', 'logos-sucursales', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end
$$;
