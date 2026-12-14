# verify-reparto-fase1

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/119_reparto_fase1.sql`.

- **A. Configuración de reparto**: solo owner/admin de toda la organización guarda; staff y otro tenant 42501; fuera de rango 22023; el equipo la
  lee, otro tenant ve 0 filas; anon no ejecuta ni lee (42501).
- **B. Repartidores externos**: alta por owner; teléfono repetido 23505; datos inválidos 22023; el equipo lee la lista; otro tenant 0 filas.
- **C. Asignación**: un repartidor por pedido (llave primaria `order_id` + candado del pedido); repetir es idempotente; dentro de la ventana de
  desempate se cambia; pasada la ventana 23505; liberar deja bitácora; staff de otra sucursal, chofer, otro tenant y anon 42501; pedido para
  recoger o repartidor de otra organización 22023; la asignación no la ve staff de otra sucursal ni otro tenant.
- **D. Datos del mensaje**: sin permiso de la organización no salen nombre ni dirección del cliente; con permiso sí; otra sucursal y otro tenant 42501.
- **E. Avisos de reparto**: solo sistema; listo sin repartidor y sin salir; para recoger nunca; asignado deja de ser «sin repartidor».
- **F. Vigilancia del agente**: sin canal no hay candidatos; con canal y un mensaje sin procesar sí; estado solo para el equipo.
- **G. Umbrales de escalación**: solo sistema.

Datos 100 % ficticios. Uso local: `scripts/verify-reparto-fase1/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`).
En CI lo corre `postgres-real-gate.yml` (autodescubierto).
