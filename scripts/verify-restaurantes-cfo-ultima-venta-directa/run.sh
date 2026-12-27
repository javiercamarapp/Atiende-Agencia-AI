#!/usr/bin/env bash
# Verificación manual, opt-in, contra un Postgres LOCAL real (mismo patrón que scripts/verify-restaurantes-venta-directa/run.sh). Prueba que
# packages/domain-restaurantes/migrations/204_cobertura_de_venta_directa.sql toma las fechas de la venta directa.
# Uso:  scripts/verify-restaurantes-cfo-ultima-venta-directa/run.sh
set -euo pipefail
for bin in initdb pg_ctl psql; do
  command -v "$bin" >/dev/null 2>&1 || { echo "verify-restaurantes-cfo-ultima-venta-directa: falta '$bin' en PATH" >&2; exit 1; }
done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
WORKDIR="$(mktemp -d)"
PGPORT=55824
cleanup() { pg_ctl -D "$WORKDIR/pgdata" -m fast stop >/dev/null 2>&1 || true; rm -rf "$WORKDIR"; }
trap cleanup EXIT
initdb -D "$WORKDIR/pgdata" -U postgres --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$WORKDIR/pgdata" -l "$WORKDIR/postgres.log" -o "-p $PGPORT -k $WORKDIR" start >/dev/null
psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d postgres -qc "create database atiende_verify;"
DB=(psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d atiende_verify -v ON_ERROR_STOP=1 -q)
export PGOPTIONS="-c client_min_messages=warning"
"${DB[@]}" -f "$HERE/bootstrap.sql" >/dev/null
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do "${DB[@]}" -f "$f" >/dev/null; done
"${DB[@]}" -f "$HERE/post-migrations.sql" >/dev/null
"${DB[@]}" -f "$HERE/assertions.sql"
echo "==> LISTO: la última venta es la directa"
