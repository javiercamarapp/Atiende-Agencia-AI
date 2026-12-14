# verify-clientes-procedencia

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/118_clientes_procedencia.sql`: procedencia de los clientes, relleno desde `import_notas`,
cartera v2 (filtros, segmento del gimnasio, ranking y marcas donde ha pedido) y Rappi/Uber como fuentes de pedido.

- **A. Parser (`procedencia_desde_notas`)**: el formato exacto de la importación histórica (Grupo y PM), apóstrofos y acentos, texto
  recortado con «…», la clave «Procedencia» en medio de otras, Rappi/Uber/Soft Restaurant, duplicados fuera; texto no reconocible, sin
  clave o `null` devuelven `null`; anon 42501.
- **B. Relleno**: cada fila con su propio `import_notas` (la organización B conserva lo suyo), una procedencia fijada antes no se pisa y la
  segunda pasada no cambia ninguna fila (idempotente).
- **C. CHECK de formato**: lista vacía, mayúsculas, espacios, elementos nulos y más de 12 elementos => 23514; un valor válido entra.
- **D. `clientes_cartera_v2`**: filtro por procedencia, segmento `gym` / `sin_gym`, ranking por gasto (los cancelados no suman) y por
  pedidos, marcas de la misma organización, filtro por sucursal; staff de la organización; cross-tenant (cero filas); parámetros
  inválidos 22023; anon 42501.
- **E. `orders.source`**: `rappi` y `uber` entran; un valor desconocido sigue rechazado (23514).

Uso local: `scripts/verify-clientes-procedencia/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`). En CI lo corre
`postgres-real-gate.yml` (autodescubierto). Cada escenario termina con una sola consulta `deberia_ser_N`; las comprobaciones intermedias
usan `t_esperar_error` (SQLSTATE exacto) y `t_exigir` (ERROR si la condición no se cumple).
