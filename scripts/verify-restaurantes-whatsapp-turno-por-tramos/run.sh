#!/usr/bin/env bash
# Verificacion contra un Postgres LOCAL efimero con TODAS las migraciones reales (ver README.md).
# Uso: scripts/verify-restaurantes-whatsapp-turno-por-tramos/run.sh
set -euo pipefail

for bin in initdb pg_ctl psql; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "verify-restaurantes-whatsapp-turno-por-tramos: falta '$bin' en PATH (instala Postgres)." >&2
    exit 1
  fi
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
WORKDIR="$(mktemp -d /tmp/pgtramos.XXXXXX)"
PGPORT="${VERIFY_PGPORT:-$(( (RANDOM % 5000) + 56000 ))}"
PGDATA="$WORKDIR/pgdata"

cleanup() {
  pg_ctl -D "$PGDATA" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

initdb -D "$PGDATA" -U postgres --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$PGDATA" -l "$WORKDIR/postgres.log" -o "-p $PGPORT -k $WORKDIR -c listen_addresses=127.0.0.1" -w start >/dev/null
PSQL=(psql -X -q -h "$WORKDIR" -p "$PGPORT" -U postgres -v ON_ERROR_STOP=1)

echo "==> mock minimo de plataforma + migraciones reales, sin y con la 217"
"${PSQL[@]}" -d postgres -c "create database sin_217;"
"${PSQL[@]}" -d sin_217 -f "$HERE/bootstrap.sql" >/dev/null 2>&1
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  case "$f" in *_217_whatsapp_turno_por_tramos.sql) continue ;; esac
  "${PSQL[@]}" -d sin_217 -f "$f" >/dev/null 2>&1 || { echo "fallo la migracion $f" >&2; exit 1; }
done
"${PSQL[@]}" -d sin_217 -f "$HERE/post-migrations.sql" >/dev/null
"${PSQL[@]}" -d postgres -c "create database con_217 template sin_217;" -c "create database sql_217 template sin_217;"
for db in con_217 sql_217; do "${PSQL[@]}" -d "$db" -f "$REPO_ROOT"/packages/domain-restaurantes/migrations/217_whatsapp_turno_por_tramos.sql >/dev/null; done

echo "==> 1/3 escenarios SQL"
psql -X -h "$WORKDIR" -p "$PGPORT" -U postgres -d sql_217 -f "$HERE/assertions.sql"

cd "$REPO_ROOT"
SPEC=apps/api/tests/restaurantes-whatsapp-turno-por-tramos-pg-real.spec.ts
echo "==> 2/3 el webhook real con la 217"
VERIFY_PGURL="postgres://postgres@127.0.0.1:$PGPORT/con_217" npx vitest run "$SPEC" --maxWorkers=1
echo "==> 3/3 el webhook real sin la 217"
VERIFY_SIN_217=1 VERIFY_PGURL="postgres://postgres@127.0.0.1:$PGPORT/sin_217" npx vitest run "$SPEC" --maxWorkers=1
