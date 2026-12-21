# verify-verticales-retiro

Verificación contra Postgres **real** del retiro de las verticales hoteles, despachos, licitaciones y citas (decisión de Javier del
21-dic-2026: Atiende es solo restaurantes). Cubre las migraciones:

- `packages/db/migrations/0105_core_sin_lecturas_verticales_retiradas.sql`: 14 funciones de core dejan de leer esos esquemas (misma
  firma, mismos permisos) y se quitan las 4 que solo servían a verticales retiradas.
- `packages/db/migrations/0106_limpieza_orgs_demo_retiradas.sql`: borra los datos de las 5 organizaciones demo retiradas en `core` y
  `restaurantes`, conserva su fila de `core.organization` y sus bitácoras inmutables, y las deja `suspended`.
- `packages/db/migrations/0107_retiro_esquemas_verticales.sql`: `drop schema ... cascade` de los 4 esquemas.

El gate (`scripts/verify-real-postgres-ci/run-gate.mjs`) descubre esta carpeta solo y aplica **todas** las migraciones antes de
`assertions.sql`:

- **A**: los 4 esquemas no existen; ninguna función, policy, vista ni `search_path` los menciona; las 4 funciones quitadas ya no
  existen; el CHECK de `core.organization.vertical` sigue aceptando los valores retirados (filas históricas); ninguna tabla retirada
  queda en `supabase_realtime`.
- **B**: las 14 funciones existen con su firma; las 13 `security definer` lo siguen siendo con `search_path` fijo; las internas no
  son ejecutables por `authenticated` ni `anon`; ninguna de superadmin o sistema es ejecutable por `anon`.
- **C**: cada función corre en la sesión que le toca y solo devuelve restaurantes; con una vertical retirada responde con una razón
  honesta (`sin_fuente`, `sin_whatsapp`, `no_aplica`) o con `22023`, nunca con `42P01`.
- **D**: `anon` rebota, un usuario normal no ve nada ni se hace pasar por superadmin, las de sistema rechazan una sesión real (42501)
  y las internas no son ejecutables por `authenticated`.

La limpieza de datos de la 0106 necesita datos sembrados **antes** de aplicarla, cosa que el gate no hace. Para eso está
`prueba-limpieza-0106.sh` (manual, Postgres local efímero con `initdb`): siembra las 5 organizaciones demo retiradas y dos de
restaurantes, aplica la 0106 y la 0107 dos veces cada una y comprueba qué se borró, qué se conservó y que restaurantes no se tocó.

Correr el gate de esta carpeta (con un Postgres local ya arrancado):

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-verticales-retiro
```
