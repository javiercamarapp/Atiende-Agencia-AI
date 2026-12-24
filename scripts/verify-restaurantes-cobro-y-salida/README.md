# verify-restaurantes-cobro-y-salida

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/196_transferencia_no_llego_y_cobro_del_pedido.sql` y de las marcas «listo» y «salió» que escribe el panel.

- **A. Transferencia que no llegó**: la marca una persona owner/admin/staff con alcance a la sucursal y devuelve el estado anterior; otra sucursal,
  repartidor, otro tenant, sistema y anon no (42501); un pedido sin transferencia da 22023; el UPDATE directo sigue rechazado; si el cliente vuelve a
  avisar, el pedido regresa a `por_verificar`; después se puede marcar verificada.
- **B. Cobro del pedido**: solo el sistema guarda «paga con» e indicaciones, una sola vez y solo en pedidos de la organización; montos fuera de rango
  22023; el mensaje al grupo de repartidores (`reparto_datos_mensaje`) los recibe.
- **C. Listo y salió**: el UPDATE del panel fija `salio_at` y `listo_at`; «Listo» a domicilio (`marcar_listo`, 092) alimenta los avisos «listo sin
  repartidor» y «no ha salido», el tiempo de preparación (`ops_indicadores`) y el de entrega (`mapas_resumen_en_vivo`).

Datos 100 % ficticios. Uso local: `scripts/verify-restaurantes-cobro-y-salida/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`).
En CI lo corre `postgres-real-gate.yml` (autodescubierto).
