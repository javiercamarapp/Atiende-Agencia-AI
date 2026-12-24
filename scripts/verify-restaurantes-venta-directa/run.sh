#!/usr/bin/env bash
# Verificación manual, opt-in, contra un Postgres LOCAL real (mismo patrón que scripts/verify-cobros-propuestas/run.sh). Prueba
# packages/domain-restaurantes/migrations/200_venta_directa_sin_plataformas.sql antes y después de aplicarla.
# Uso:  scripts/verify-restaurantes-venta-directa/run.sh
set -euo pipefail
for bin in initdb pg_ctl psql; do
  command -v "$bin" >/dev/null 2>&1 || { echo "verify-restaurantes-venta-directa: falta '$bin' en PATH" >&2; exit 1; }
done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
WORKDIR="$(mktemp -d)"
PGPORT=55819
cleanup() { pg_ctl -D "$WORKDIR/pgdata" -m fast stop >/dev/null 2>&1 || true; rm -rf "$WORKDIR"; }
trap cleanup EXIT
initdb -D "$WORKDIR/pgdata" -U postgres --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$WORKDIR/pgdata" -l "$WORKDIR/postgres.log" -o "-p $PGPORT -k $WORKDIR" start >/dev/null
psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d postgres -qc "create database atiende_verify;"
DB=(psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d atiende_verify -v ON_ERROR_STOP=1 -q)
export PGOPTIONS="-c client_min_messages=warning"
"${DB[@]}" -f "$HERE/bootstrap.sql" >/dev/null
M200=""
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  case "$f" in *_200_venta_directa_sin_plataformas.sql) M200="$f"; continue ;; esac
  "${DB[@]}" -f "$f" >/dev/null
done
"${DB[@]}" -f "$HERE/post-migrations.sql" >/dev/null
"${DB[@]}" -f "$HERE/fixtures.sql" >/dev/null
echo "==> sin la 200: las consultas del código"
"${DB[@]}" -v con200=0 -f "$HERE/assertions.sql"
echo "==> con la 200 (dos veces: es repetible)"
"${DB[@]}" -f "$M200" >/dev/null
"${DB[@]}" -f "$M200" >/dev/null
"${DB[@]}" -v con200=1 -f "$HERE/assertions.sql"
echo "==> LISTO: todo cuadra"
