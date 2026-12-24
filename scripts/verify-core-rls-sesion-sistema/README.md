# verify-core-rls-sesion-sistema

Verificación contra Postgres **real** de `packages/db/migrations/0015_core_rls_sesion_sistema.sql`. Las policies de SELECT de
`core.organization` y `core.property` exigían `auth.uid()` no nulo; bajo **sesión de sistema**
(`packages/db/src/managed-postgres-engine.ts::withAppSession({ userId: null })`: checkout público, voz, webhooks de WhatsApp, crons y
dispatchers) `auth.uid()` es siempre `NULL`, así que toda lectura o JOIN contra esas tablas devolvía **cero filas en silencio**.

## El fix

Las dos policies agregan `auth.uid() is null or` delante de la regla que ya existía. Sin cambios de GRANT ni de TypeScript.

- **`core.organization` / `core.property` llevan el escape hatch**: son catálogo sin PII (id, nombre, slug, estado), mismo perfil que
  `restaurantes.categories/products/branch_detail`.
- **`core.membership` / `core.staff_user` NO**: exponen la estructura de la plataforma y `password_hash`. Un flujo de sistema que necesite un
  dato de ahí usa una función `security definer` acotada. Los escenarios 14-15 son la guarda de regresión.

## Qué demuestra

1. La sesión de sistema resuelve organización + sucursal por slug y enumera organizaciones activas.
2. Recorrido SQL completo del checkout público: organización por slug, sucursal, `create_order_idempotent()`; repetir la misma
   `idempotency_key` devuelve el mismo pedido.
3. Aislamiento cross-tenant: el staff de B sigue sin ver nada de A; el de A sigue viendo lo suyo.
4. `anon` sigue sin acceso (`permission denied`).
5. `core.membership` y `core.staff_user` siguen devolviendo cero filas bajo sesión de sistema.

`CORE_RLS_SKIP_FIX=1 scripts/verify-core-rls-sesion-sistema/run.sh` aplica todo menos esa migración y reproduce el estado anterior al fix.

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-core-rls-sesion-sistema/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-core-rls-sesion-sistema
```
