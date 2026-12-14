# verify-cobros-propuestas

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/117_cobros_plataformas_y_propuestas.sql`: liquidaciones de plataformas importadas a mano,
lectura de cobros y cola de propuestas con aprobación humana. Contrato HTTP: `apps/api/src/routes/verticals/restaurantes/admin-cobros.ts`
y `admin-propuestas.ts`.

- **A. Liquidaciones (`plataforma_liquidacion_importar` + RLS)**: owner y admin con alcance importan; la misma huella no duplica; llaves de
  cliente, códigos con arroba, plataforma, fecha inexistente y montos como texto 22023 sin escribir nada; staff, admin sin alcance, otra
  organización y anon 42501; sin DML directo; el staff y otra organización no ven los lotes; un segundo archivo del periodo reemplaza.
- **B. Cobros (`cobros_leer`)**: el owner ve las sumas por método y las liquidaciones; staff, otra organización, sucursal ajena y anon 42501.
- **C. Detectores (`agente_propuestas_detectar`)**: solo sistema; agotado sugerido (dos cancelaciones `sin_producto`), aviso de retraso sin
  nombre del cliente, idempotente; fechas especiales solo donde no hay puente; diferencia de conciliación contra SoftRestaurant «plataforma».
- **D. Lectura y decisión (`agente_propuesta` + `agente_propuesta_decidir`)**: el staff ve y decide solo las operativas de su sucursal;
  aprobar un agotado lo marca; aprobar un aviso NO lo envía (`envio: no_disponible`); bitácora; decidir dos veces, nivel C y vencida 55000;
  decisión inválida 22023; otra sucursal, otra organización y anon 42501.

Uso: `scripts/verify-cobros-propuestas/run.sh` (requiere `initdb`, `pg_ctl` y `psql`). El gate `postgres-real-gate.yml` lo descubre solo.
