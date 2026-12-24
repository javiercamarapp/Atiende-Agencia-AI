#!/usr/bin/env bash
# Verificación manual, opt-in, contra un Postgres LOCAL real. Ejercita
# packages/domain-restaurantes/migrations/017_restaurantes_sistema_whatsapp_channel_config.sql bajo sesión de sistema (ver README.md).
# Requiere `initdb`/`pg_ctl`/`psql` en PATH; sin ellos falla explícito.
#
# Uso:
#   scripts/verify-flujos-sistema-2/run.sh
#   FLUJOS_SISTEMA_2_SKIP_FIX=1 scripts/verify-flujos-sistema-2/run.sh   (omite esa migración: reproduce el estado ANTES del fix)
#
# OJO (bug real): la función `is_skip_file` de abajo usa `local` para su variable de
# bucle (`sf`, nunca `f`) -- un `for f in ...` DENTRO de una función de bash reasigna
# PERMANENTEMENTE la `$f` del scope que la llamó (bash no da scope de bloque a la
# variable de un `for`, solo `local` lo hace explícito a nivel de función) -- sin
# `local`/un nombre distinto, el bucle principal de aplicación de migraciones de abajo
# quedaría "pegado" al ÚLTIMO valor de SKIP_FILES para el resto de la corrida.
set -euo pipefail

for bin in initdb pg_ctl psql; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "verify-flujos-sistema-2: falta '$bin' en PATH — instala Postgres localmente para correr esta verificación (opcional, no bloquea npm test)." >&2
    exit 1
  fi
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
WORKDIR="$(mktemp -d)"
PGPORT=55462
PGDATA="$WORKDIR/pgdata"
LOG="$WORKDIR/postgres.log"
SKIP_FIX="${FLUJOS_SISTEMA_2_SKIP_FIX:-0}"
SKIP_FILES=(
  "20240101000140_017_restaurantes_sistema_whatsapp_channel_config.sql"
)

cleanup() {
  pg_ctl -D "$PGDATA" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

is_skip_file() {
  # OJO: usa `sf` (nunca `f`) como variable de este `for` -- ver el comentario de
  # cabecera de este archivo. `local` es obligatorio aquí.
  local base="$1"
  local sf
  for sf in "${SKIP_FILES[@]}"; do
    [[ "$base" == "$sf" ]] && return 0
  done
  return 1
}

echo "==> initdb en $PGDATA"
initdb -D "$PGDATA" -U postgres --no-locale --encoding=UTF8 >/dev/null

echo "==> arrancando Postgres efímero en el puerto $PGPORT"
pg_ctl -D "$PGDATA" -l "$LOG" -o "-p $PGPORT -k $WORKDIR" start >/dev/null

PSQL=(psql -h "$WORKDIR" -p "$PGPORT" -U postgres -v ON_ERROR_STOP=1)

"${PSQL[@]}" -d postgres -c "create database atiende_verify_2;" >/dev/null
PSQL_DB=(psql -h "$WORKDIR" -p "$PGPORT" -U postgres -d atiende_verify_2)

echo "==> aplicando el mock mínimo de plataforma (auth.uid()/roles/schema usage)"
"${PSQL_DB[@]}" -v ON_ERROR_STOP=1 -f "$HERE/bootstrap.sql" >/dev/null

if [[ "$SKIP_FIX" == "1" ]]; then
  echo "==> FLUJOS_SISTEMA_2_SKIP_FIX=1 — aplicando TODAS las migraciones EXCEPTO el fix (reproduce el estado ANTES del fix)"
else
  echo "==> aplicando TODAS las migraciones reales de supabase/migrations/ en orden"
fi
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  base="$(basename "$f")"
  if [[ "$SKIP_FIX" == "1" ]] && is_skip_file "$base"; then
    echo "    (omitida: $base)"
    continue
  fi
  "${PSQL_DB[@]}" -v ON_ERROR_STOP=1 -f "$f" >/dev/null
done

echo "==> otorgando USAGE de schema a authenticated/anon (lo haría la plataforma Supabase, ver post-migrations.sql)"
"${PSQL_DB[@]}" -v ON_ERROR_STOP=1 -f "$HERE/post-migrations.sql" >/dev/null

echo "==> corriendo fixtures + escenarios de flujos de sistema (ver assertions.sql)"
echo ""
"${PSQL_DB[@]}" -f "$HERE/assertions.sql"

echo ""
echo "==> listo — revisa arriba: los escenarios marcados \"deberia_ser_N\"/\"should_fail\" deben terminar en N filas o ERROR (correcto), el resto debe devolver filas/RETURNING reales."
