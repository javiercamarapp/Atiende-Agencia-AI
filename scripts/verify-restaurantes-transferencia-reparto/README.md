# verify-restaurantes-transferencia-reparto

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/108_pago_transferencia_y_solicitud_reparto.sql`.

- **A. Pago por transferencia**: el CHECK de `payment_method` sigue rechazando valores desconocidos; el estado del pago solo cambia por sus
  funciones (un UPDATE directo de `authenticated` da 42501 aunque 007 conceda UPDATE de tabla); el sistema marca `pendiente` y `por_verificar`
  (nunca `verificado`) solo en su organización; solo una persona owner/admin/staff con alcance a la sucursal verifica; otra sucursal, chofer,
  otro tenant, sistema y anon no (42501); un pedido sin transferencia da 22023.
- **B. Datos para transferencia**: solo el dueño de toda la organización guarda (cuenta o marca de su organización); el equipo y el sistema
  leen; chofer, otro tenant y anon no; la tabla no se toca directo.
- **C. Solicitud de reparto**: solo el sistema encola, una por pedido y solo pedidos de la organización; la lee el equipo con alcance a la
  sucursal; staff de otra sucursal, chofer y otro tenant ven 0 filas; anon nada.

Datos 100 % ficticios. Uso local: `scripts/verify-restaurantes-transferencia-reparto/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`).
En CI lo corre `postgres-real-gate.yml` (autodescubierto).
