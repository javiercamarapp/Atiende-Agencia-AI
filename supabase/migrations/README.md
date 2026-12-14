# Migraciones consolidadas para la Supabase CLI

Los archivos `.sql` de esta carpeta son **copias byte-idénticas** de las migraciones reales, renombradas para la Supabase CLI
(`supabase db push` exige `supabase/migrations/<prefijo>_<nombre>.sql` con prefijos estrictamente crecientes). Las fuentes vivas son:

- `packages/db/migrations/` (esquema `core`: tenancy, auth, superadmin, notificaciones, costos, salud, privacidad)
- `packages/domain-restaurantes/migrations/` (esquema `restaurantes`)

**La fuente canónica es el paquete.** Esta carpeta es solo el espejo que la CLI aplica en orden de nombre.

## Espejos sin paquete fuente

La carpeta conserva los espejos de migraciones cuyos paquetes ya no existen (verticales y servicios retirados). **No se borran ni se
editan**: la base real ya las tiene registradas en `supabase_migrations.schema_migrations` y una base nueva las necesita para llegar al
mismo esquema que producción (migraciones posteriores de `core` pueden depender de objetos que crearon). La lista vive en
`scripts/verify-migration-versions/espejos-retirados.json`; el verificador los acepta sin fuente y sigue exigiendo que todos los demás
espejos coincidan con su paquete.

## Cuántas hay

No escribas un conteo en ningún documento: se desactualiza y `packages/db/tests/docs-migration-count-guard.spec.ts` lo impide. Usa:

```
ls supabase/migrations/*.sql | wc -l
```

Hay prefijos sin usar (por ejemplo `20240101000126` y `20240101000134`): son timestamps saltados, no archivos borrados. El verificador
exige orden estrictamente creciente y sin duplicados, no contigüidad.

## Agregar una migración

1. Créala en `packages/<paquete>/migrations/NNN_nombre.sql` con el siguiente número **interno** libre de ese paquete.
2. Cópiala aquí, sin cambiar un byte, con el **siguiente prefijo libre** de esta carpeta (`ls supabase/migrations/ | sort | tail -1`).
   Ramas paralelas pueden elegir el mismo prefijo: si al traer `main` aparecen dos archivos con el mismo, renumera el tuyo antes de fusionar.
3. Corre `npm run verify:migration-versions`: falla si dos archivos comparten prefijo o si un espejo diverge de su fuente. Corre también
   como paso propio de `postgres-real-gate.yml`, antes de levantar Postgres.
4. Agrega su `scripts/verify-<tema>/` (positivo, negativo, cross-tenant, anon) si crea GRANTs, policies o funciones `security definer`;
   el gate de Postgres real lo descubre solo (`docs/DEPLOY.md`, «Gates de CI»).
5. El código que la usa debe funcionar contra la base sin ella (`docs/DEPLOY.md`, «Compatibilidad con la base sin migrar»).

## Reglas de SQL

- Nunca `using (true)` ni `GRANT` a `anon`; `GRANT` por columna cuando solo se escriben algunas.
- Toda función `security definer` con `set search_path` fijo y `revoke` de `public`. Las de superadmin exigen `auth.uid() = p_caller_id`;
  las de solo sistema, `auth.uid() is null`. Cada GRANT, policy o función lleva su justificación de seguridad en un comentario.
- Si una migración ata una función existente a `auth.uid()` y el código que la llama cambia en el mismo PR, **despliega el código antes**
  de aplicarla (`docs/DEPLOY.md`).

## Renumerar después de aplicar

Si una migración ya aplicada en una base real se renombra (colisión de prefijo), la CLI la vería como nueva. Antes de `supabase db push`,
borra el registro viejo de `supabase_migrations.schema_migrations` (por `version` y nombre) para que la CLI la re-registre con el prefijo
nuevo. Un DDL sin `if not exists` fallará de forma explícita (`relation already exists`) si se intenta reaplicar sobre una base que ya la
tiene, en vez de corromper datos.

## Detalle por migración

El comentario de cabecera de cada archivo SQL explica qué cierra, sus dependencias y su justificación de seguridad. Pasos de despliegue
específicos (índices concurrentes, orden código/migración): `docs/DEPLOY.md`. Reversas manuales conocidas: `docs/ROLLBACK.md`.
