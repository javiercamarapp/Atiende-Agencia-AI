#!/usr/bin/env bash
# Verificación manual, opt-in, contra un Postgres LOCAL real (mismo patrón que scripts/verify-restaurantes-venta-directa/run.sh). Prueba que
# packages/domain-restaurantes/migrations/203_zona_horaria_sin_recorrer_catalogo.sql da EXACTAMENTE lo mismo que las funciones que reemplaza.
# Uso:  scripts/verify-restaurantes-zona-horaria/run.sh
set -euo pipefail
for bin in initdb pg_ctl psql; do
  command -v "$bin" >/dev/null 2>&1 || { echo "verify-restaurantes-zona-horaria: falta '$bin' en PATH" >&2; exit 1; }
done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
WORKDIR="$(mktemp -d)"
PGPORT=55823
cleanup() { pg_ctl -D "$WORKDIR/pgdata" -m fast stop >/dev/null 2>&1 || true; rm -rf "$WORKDIR"; }
trap cleanup EXIT
initdb -D "$WORKDIR/pgdata" -U postgres --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$WORKDIR/pgdata" -l "$WORKDIR/postgres.log" -o "-p $PGPORT -k $WORKDIR" start >/dev/null
psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d postgres -qc "create database atiende_verify;"
DB=(psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d atiende_verify -v ON_ERROR_STOP=1 -q)
export PGOPTIONS="-c client_min_messages=warning"
"${DB[@]}" -f "$HERE/bootstrap.sql" >/dev/null
M203=""
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  case "$f" in *_203_zona_horaria_sin_recorrer_catalogo.sql) M203="$f"; continue ;; esac
  "${DB[@]}" -f "$f" >/dev/null
done
"${DB[@]}" -f "$HERE/post-migrations.sql" >/dev/null
echo "==> sin la 203: se guarda lo que responden las funciones anteriores"
"${DB[@]}" -f "$HERE/antes.sql"
echo "==> con la 203 (dos veces: es repetible)"
"${DB[@]}" -f "$M203" >/dev/null
"${DB[@]}" -f "$M203" >/dev/null
"${DB[@]}" -f "$HERE/assertions.sql"
echo "==> LISTO: mismo resultado, sin recorrer el catálogo"
