# verify-caller-binding-fase3

Verificación, contra un Postgres **real**, de la Fase 3 del hallazgo «caller binding»: función `security definer` con `grant execute ... to
authenticated` y un parámetro plano de identidad/alcance sin atar a la sesión (`auth.uid()`). Cubre
`packages/db/migrations/0017_caller_binding_fase3.sql` y `packages/domain-restaurantes/migrations/018_restaurantes_caller_binding_fase3.sql`:

- `core.find_staff_by_email` / `find_staff_by_id` / `find_memberships_by_user_id`: solo sesión de sistema (login, refresh, magic link, Google).
- `core.find_staff_for_org_admin` / `core.is_staff_org_member_for_org_admin`: exigen `auth.uid()` owner/admin de la organización y devuelven
  solo id, correo y nombre, nunca `password_hash`.
- `restaurantes.enqueue_staff_order_notification`: sesión de sistema sin restricción (checkout); una sesión real exige membership en
  `p_organization_id`.
- `restaurantes.increment_promotion_uses`: solo sesión de sistema.

## Qué demuestra

Un escenario POSITIVO (el caller legítimo sigue funcionando igual) y uno NEGATIVO (el hueco que el fix cierra) por función, más:

- Un admin nunca busca ni verifica staff de OTRA organización, un miembro sin rango de admin es rechazado y `password_hash` no existe en el
  tipo de retorno (escenario 13, estructural).
- Un caller de la organización A no inyecta una notificación en la bandeja de la organización B.
- `anon` no ejecuta ninguna, y el recorrido SQL completo de login funciona bajo sesión de sistema (escenario 8).

## Orden de despliegue

Cualquiera. `PostgresCoreRepository.findStaffForOrgAdmin`/`isStaffOrgMember` capturan `42883` y caen al camino anterior aplicando en
TypeScript la misma restricción (`packages/db/tests/postgres-core-repository-org-admin-fallback.spec.ts`).

## Cómo correrlo

El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`, `.github/workflows/postgres-real-gate.yml`) descubre esta carpeta solo.
A mano: `scripts/verify-caller-binding-fase3/run.sh` (levanta un Postgres efímero con `initdb`/`pg_ctl`/`psql`), o contra uno ya arrancado:

```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-caller-binding-fase3
```
