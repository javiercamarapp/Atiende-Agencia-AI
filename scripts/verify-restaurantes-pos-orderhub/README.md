# verify-restaurantes-pos-orderhub

Verificación contra Postgres real (RLS, GRANT y `auth.uid()` reales) de
`packages/domain-restaurantes/migrations/108_pos_orderhub_xpedidos.sql`: POS Xetux por «OrderHub · Xpedidos».

- **A. Configuración por sucursal** (`pos_orderhub_sucursal_*`): apagada por omisión; solo owner/admin con acceso a la sucursal la lee y la guarda;
  la lectura nunca trae el sobre del token ni la llave completa de Xpedidos; no se activa sin token (23514); guardar sin sobre nuevo conserva
  el anterior; el sobre solo lo devuelve la función de sistema; staff, admin de otra sucursal, otro tenant, sistema y anon reciben 42501; la
  tabla no se lee ni se escribe directo.
- **B. Mapeo de catálogo** (`pos_orderhub_mapa*`): lo guarda owner/admin; lo ve el staff de la sucursal; una importación no pisa una fila
  manual; un producto de otra organización se rechaza (42501); la lectura de sistema solo trae lo emparejado; otra sucursal y otro tenant ven 0.
- **C. Bitácora de envíos** (`pos_orderhub_envio*`): solo el sistema escribe, y solo de un pedido de esa organización y sucursal; el staff de la
  sucursal lee; ajenos y anon no.
- **D.** La guarda interna `pos_orderhub_exigir_admin` no es invocable por `authenticated`.

Uso local: `scripts/verify-restaurantes-pos-orderhub/run.sh` (requiere `initdb`/`pg_ctl`/`psql` en `PATH`). En CI lo corre
`postgres-real-gate.yml` (autodescubierto).
