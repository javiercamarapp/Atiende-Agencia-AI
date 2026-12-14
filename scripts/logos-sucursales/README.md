# logos-sucursales

Sube el logo de cada sucursal al bucket público `logos-sucursales` (lo crea la migración 113) y escribe el SQL que guarda su URL en
`restaurantes.branch_detail.logo_url`. **No aplica SQL**: deja `logos-sucursales.sql` junto al manifiesto para revisarlo y correrlo a mano.

1. Aplica la migración 113 (`packages/domain-restaurantes/migrations/113_logo_sucursal.sql`).
2. Escribe un manifiesto **fuera del repo** (es público): `[{ "orgSlug": "...", "branchSlug": "...", "archivo": "/ruta/logo.png" }]`.
3. Ensayo (no sube nada): `node --experimental-strip-types scripts/logos-sucursales/subir-logos.ts --manifiesto <ruta.json>`.
4. Subida: exporta `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en la terminal y repite con `--subir`.
5. Revisa y aplica el SQL generado.

Formatos: PNG, JPEG o WebP de hasta 1 MiB, reconocidos por sus bytes. El SVG se rechaza (puede llevar script): usa la versión PNG.
Sin logo, la interfaz pinta un monograma con la inicial del negocio.
