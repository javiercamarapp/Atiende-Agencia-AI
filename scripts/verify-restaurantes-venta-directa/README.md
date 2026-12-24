# verify-restaurantes-venta-directa

Prueba la migración 200 contra PostgreSQL real, con todas las migraciones del repositorio.

- Los pedidos de Rappi y Uber no cuentan en Estadísticas, cierre del día, Inicio ni indicadores.
- El renglón «Pedido histórico (WhatsApp)» no sale como platillo, y su venta sí cuenta.
- Sin la 200, las consultas del código ya filtran lo que pueden.
- Firmas y permisos no cambian.

Uso: `scripts/verify-restaurantes-venta-directa/run.sh`. Termina con error si algo no cuadra.
