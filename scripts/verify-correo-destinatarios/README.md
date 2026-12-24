# verify-correo-destinatarios

Verificación contra Postgres REAL (RLS, GRANT y `auth.uid()` reales) de `packages/db/migrations/0114_correo_destinatarios.sql`: a quién se le escribe un correo
de aviso y si una conversación ya sale por la escalera de correos.

Cubre: owner/admin de la organización pedida (y solo ella), preferencia apagada por tipo o por canal guardada con la función real del panel, alcance por sucursal,
roles opcionales, demo y archivada en cero, conteo de la última hora por persona, no duplicar con la escalera, y el rechazo de una persona autenticada (42501), de `anon`
(42501) y de parámetros inválidos (22023).

Se corre solo en el gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs` descubre este directorio) o a mano con `./run.sh`.
