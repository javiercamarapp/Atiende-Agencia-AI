# verify-mapas

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/112_mapas_rastreo_busqueda.sql`: destino del pedido, ubicación del repartidor, lecturas del panel
de mapas y buscador global. Contrato HTTP: `docs/MAPAS-Y-RASTREO.md`.

- **A. Destino (`pedido_destino_fijar`)**: el sistema y el staff con alcance a la sucursal lo fijan; una fuente menos precisa no pisa a una
  más precisa; staff de otra sucursal, repartidor, otra organización (42501 o `false` con su propia organización) y anon no; coordenadas,
  punto 0,0 o fuente inválidos 22023; el CHECK de la tabla rechaza un punto sin fuente (23514).
- **B. Ubicación (`repartidor_ubicacion_registrar` + RLS)**: el chofer con pedido asignado o en turno registra; un segundo ping en menos de
  10 s es `muy_frecuente` y no se guarda; fuera de turno, pedido ajeno, sucursal sin alcance, otra organización, staff y anon 42501; nadie
  suplanta `user_id` ni escribe `received_at` con un INSERT directo; tabla append-only; lectura solo para el gestor con alcance y el propio
  chofer; CHECK de punto 0,0 y de ping viejo (23514).
- **C. Purga (`repartidor_ubicacion_purgar`)**: solo la sesión de sistema; lotes acotados; borra lo de más de 7 días y conserva lo reciente.
- **D-H. Lecturas del panel** (en vivo, resumen en vivo, línea de tiempo, mapa de calor, buscador): alcance por sucursal (staff acotado),
  `null` en lugar de datos inventados (chofer sin ubicación, promedio sin entregas), teléfono enmascarado, comodines escapados, cross-tenant,
  repartidor y anon 42501.
- **I. Link de Maps guardado (`pedido_destino_maps_url_guardado`)**: lo leen el sistema y el gestor de la organización; otra organización,
  repartidor y anon no.

Uso local: `scripts/verify-mapas/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`). En CI lo corre `postgres-real-gate.yml`
(autodescubierto). Cada escenario termina con una sola consulta `deberia_ser_N`; las comprobaciones intermedias usan `t_esperar_error`
(SQLSTATE exacto) y `t_exigir` (ERROR si la condición no se cumple).
