# verify-solo-restaurantes

Guarda contra Postgres **real** de que la base solo sirve a restaurantes. Está escrita como **lista permitida**, para que falle si vuelve
cualquier otro giro sin tener que nombrarlo:

- **A**: los únicos esquemas de producto son `core`, `restaurantes` y `mcp_cfdi`; ninguna función, policy, vista, `search_path` ni tabla de
  `supabase_realtime` usa un esquema fuera de esa lista.
- **B**: las funciones de `core` que leen datos del producto existen con su firma; las `security definer` lo son con `search_path` fijo; las
  internas no son ejecutables por `authenticated` ni `anon`.
- **C**: cada función corre en la sesión que le toca y solo devuelve restaurantes; con un giro desconocido (`otro_giro`, valor inventado)
  responde una razón honesta (`sin_fuente`, `sin_whatsapp`, `no_aplica`) o `22023`, nunca `42P01`.
- **D**: `anon` rebota, un usuario normal no ve nada ni se hace pasar por superadmin y las de sistema rechazan una sesión real.
- **E**: `core.system_run_retention_purge` corre completa para todas las clases de `core.retention_class` y deja una fila por corrida.

Los CHECK de `vertical` y las cuentas archivadas los cubre `scripts/verify-organizaciones-archivadas/`.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano, contra un Postgres ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-solo-restaurantes
```
