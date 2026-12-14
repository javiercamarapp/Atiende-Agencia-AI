# verify-restaurantes-tarifa-envio

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/115_tarifa_envio_distancia.sql`: costo de envío por distancia.

- **T. Tarifa en `branch_detail`**: owner y admin con alcance a la sucursal la escriben; admin acotado a otra sucursal, staff, repartidor y
  otra organización no (0 filas, la policy de la 065 filtra); anon 42501; CHECK de no negativos, tarifa completa (base, km incluidos y precio
  por km juntos), recargo o máximo sin tarifa y km máximo menor que los incluidos (23514).
- **L. Lluvia (`lluvia_cambiar` + `branch_lluvia`)**: owner, admin y staff con alcance la prenden o apagan y queda quién y cuándo; staff de
  otra sucursal, repartidor, admin fuera de su sucursal, otra organización, sesión de sistema y anon 42501; nadie escribe la tabla directo;
  la leen el sistema y el equipo con alcance.
- **O. Envío del pedido (`sistema_pedido_envio_registrar` + trigger `orders_envio_guarda`)**: solo el sistema, una sola vez y dentro de su
  organización; un usuario no lo registra ni lo cambia con UPDATE directo (42501); montos inválidos 22023; anon 42501.

Uso local: `scripts/verify-restaurantes-tarifa-envio/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`). En CI lo corre
`postgres-real-gate.yml` (autodescubierto). Cada escenario termina con una sola consulta `deberia_ser_N`; las comprobaciones intermedias
usan `t_esperar_error` (SQLSTATE exacto) y `t_exigir` (ERROR si la condición no se cumple).
