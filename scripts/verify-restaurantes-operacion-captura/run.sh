#!/usr/bin/env bash
# Panel del operador contra un Postgres LOCAL real, en dos partes:
#   1. assertions.sql: `pedido_captura_registrar` (198) y el origen de captura en Estadísticas (199) con RLS, GRANT y auth.uid() reales. Es lo que corre el gate
#      de CI (`run-gate.mjs`).
#   2. apps/api/tests/restaurantes-operacion-panel-pg-real.spec.ts: las RUTAS HTTP con el motor de producción y los repositorios de Postgres, de punta a
#      punta: cotizar, capturar, reintentar, listo, salir, entregar, deshacer, problema, turno y Estadísticas; con cajero, repartidor y otra sucursal.
#
# Requiere `initdb`/`pg_ctl`/`psql` en PATH y las dependencias de node del repo. Cluster efímero en un puerto ALTO (nunca 5432): VERIFY_PGPORT para elegirlo.
# No toca ninguna base existente ni dato real.
#
# Uso:  scripts/verify-restaurantes-operacion-captura/run.sh
set -euo pipefail

for bin in initdb pg_ctl psql node; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "verify-restaurantes-operacion-captura: falta '$bin' en PATH." >&2
    exit 1
  fi
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
WORKDIR="$(mktemp -d /tmp/pgcapt.XXXXXX)"
PGPORT="${VERIFY_PGPORT:-$(( (RANDOM % 5000) + 56000 ))}"
if [ "$PGPORT" -le 55000 ]; then
  echo "verify-restaurantes-operacion-captura: VERIFY_PGPORT debe ser > 55000 (recibido $PGPORT)." >&2
  exit 1
fi
PGDATA="$WORKDIR/pgdata"
LOG="$WORKDIR/postgres.log"

cleanup() {
  pg_ctl -D "$PGDATA" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

echo "==> initdb en $PGDATA"
initdb -D "$PGDATA" -U postgres --no-locale --encoding=UTF8 >/dev/null

echo "==> arrancando Postgres efímero en el puerto $PGPORT"
pg_ctl -D "$PGDATA" -l "$LOG" -o "-p $PGPORT -k $WORKDIR -c listen_addresses=127.0.0.1" start >/dev/null

PSQL=(psql -q -h "$WORKDIR" -p "$PGPORT" -U postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -d postgres -c "create database atiende_verify;" >/dev/null
PSQL_DB=("${PSQL[@]}" -d atiende_verify)

echo "==> mock mínimo de plataforma (auth.uid()/roles) + TODAS las migraciones reales de supabase/migrations/ en orden"
"${PSQL_DB[@]}" -f "$HERE/bootstrap.sql" >/dev/null 2>&1
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  "${PSQL_DB[@]}" -f "$f" >/dev/null 2>&1 || { echo "falló la migración $f" >&2; exit 1; }
done
"${PSQL_DB[@]}" -f "$HERE/post-migrations.sql" >/dev/null

echo "==> 1/2 escenarios SQL (assertions.sql)"
echo ""
SALIDA="$WORKDIR/assertions.out"
psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d atiende_verify -f "$HERE/assertions.sql" 2>&1 | tee "$SALIDA"
if grep -q "ERROR:" "$SALIDA"; then echo "FALLO: hay escenarios con ERROR" >&2; exit 1; fi

echo ""
echo "==> 2/2 la ruta HTTP real contra este Postgres (rol authenticated + auth.uid() del staff)"
cd "$REPO_ROOT"
VERIFY_PGURL="postgres://postgres@127.0.0.1:$PGPORT/atiende_verify" npx vitest run apps/api/tests/restaurantes-operacion-panel-pg-real.spec.ts --maxWorkers=2

echo ""
echo "==> listo: en la parte 1 ningún escenario debe mostrar ERROR y cada *_deberia_ser_N debe valer N; la parte 2 debe pasar completa."
