# verify-restaurantes-operacion-captura

Comprueba el panel del operador contra Postgres real (RLS, GRANT y `auth.uid()` reales).

1. `assertions.sql`: `restaurantes.pedido_captura_registrar` (migración 198) y el origen de captura en Estadísticas (migración 199). Positivos, rechazos, otra
   sucursal, otra organización y `anon`. Lo corre el gate de CI (`run-gate.mjs`).
2. `apps/api/tests/restaurantes-operacion-panel-pg-real.spec.ts`: las rutas HTTP con el motor de producción, de punta a punta. Se omite sin `VERIFY_PGURL`.

```
scripts/verify-restaurantes-operacion-captura/run.sh
```
