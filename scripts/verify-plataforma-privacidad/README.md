# verify-plataforma-privacidad

> **Actualización 21-dic-2026 (Atiende solo restaurantes):** la migración 0107 borró los esquemas hoteles, despachos, licitaciones
> y citas. Los escenarios y fixtures que los ejercitaban se quitaron de `assertions.sql`; lo que queda prueba lo mismo sobre
> `restaurantes` y `core`. Lo que este documento cuenta de esas verticales es historia (ver `scripts/verify-verticales-retiro/`).

Verificación contra Postgres real de `packages/db/migrations/0036_plataforma_arco_retencion_aviso.sql`
(privacidad de plataforma: ARCO unificado, retención por organización, bloqueo y registro de purgas, aviso versionado).
Plazos de referencia: `apps/api/src/privacidad/plazos.ts`.

- `run.sh` -- manual, con `initdb`/`pg_ctl`/`psql` locales.
- El gate de CI (`scripts/verify-real-postgres-ci/run-gate.mjs`) la descubre sola (tiene `bootstrap.sql`,
  `post-migrations.sql` y `assertions.sql`).

Cubre: owner/admin vs member, cross-tenant, superadmin real vs restringido a finanzas, caller-binding, anon,
sesión de sistema, rangos de retención, bloqueo previo a purga, protección de titulares con ARCO abierta, registro
sin PII, append-only, tablas sin acceso directo y funciones definer con `search_path` fijo.
