# verify-reportes-ops

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/116_indicadores_solicitudes_disponibilidad.sql`: metas de operación, indicadores, solicitudes y
matriz de disponibilidad por sucursal.

- **A. Metas**: el dueño guarda las tres metas (y `null`); el staff no puede (RLS de 096); fuera de 0-100 es 23514; anon no tiene acceso.
- **B. `ops_indicadores`**: conteos reales del periodo (cancelados y por `sin_producto`, quejas sobre entregados, demoras solo con ambas horas,
  catálogo agotado); el admin acotado ve solo su sucursal y pedir otra es 42501; staff, otra organización y anon 42501; periodo inválido 22023.
- **C. `ops_solicitudes`**: importaciones, cierres (incluido el automático) y exportaciones con quién y estado; nunca filas de otra
  organización; admin acotado, staff, otra organización y anon 42501; tipo inválido 22023.
- **D. `ops_catalogo_matriz`**: productos × sucursales de la organización (staff general la lee); staff acotado, otra organización y anon 42501.

Uso: `scripts/verify-reportes-ops/run.sh` (manual) o `node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-reportes-ops` (gate).
