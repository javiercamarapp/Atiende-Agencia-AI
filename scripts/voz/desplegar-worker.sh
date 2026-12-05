#!/usr/bin/env bash
# Despliega apps/voice-worker en Fly.io: valida TODO antes de tocar Fly (preflight), crea la app si no existe, carga las llaves como secretos de Fly (desde VARIABLES DE
# ENTORNO o un archivo fuera del repo; nunca en argumentos ni en el repo) y hace `fly deploy`. Por omision es un ENSAYO (--dry-run): valida y muestra SOLO nombres de
# secretos y pasos, sin tocar Fly. Con --ejecutar aplica. Ver docs/VOZ-ACTIVACION.md.
#
#   bash scripts/voz/desplegar-worker.sh                          # ensayo, stack cascada-v2 (el de PM)
#   bash scripts/voz/desplegar-worker.sh --sucursales=7           # ensayo; exige una fila de VOICE_DNIS_MAP por sucursal
#   bash scripts/voz/desplegar-worker.sh --archivo-env=/ruta/voz.env # lee NOMBRE=valor de un archivo FUERA del repo (el entorno gana)
#   bash scripts/voz/desplegar-worker.sh --stack=gemini           # el camino anterior (Gemini Live)
#   bash scripts/voz/desplegar-worker.sh --ejecutar               # necesita `fly` instalado y FLY_API_TOKEN (o `fly auth login`)
#
# Stack (--stack o VOZ_STACK; por omision cascada-v2):
#   cascada-v2  STT ElevenLabs Scribe -> LLM por OpenRouter (dos niveles, proveedores ZDR) -> TTS ElevenLabs; Deepgram de respaldo.
#               Obligatorias: LIVEKIT_URL LIVEKIT_API_KEY LIVEKIT_API_SECRET ATIENDE_API_URL INTERNAL_SECRET VOICE_DNIS_MAP OPENROUTER_API_KEY ELEVENLABS_API_KEY
#                             + una variable por sucursal con el secreto que nombra `secretoEnv` dentro de VOICE_DNIS_MAP
#               Recomendada:  DEEPGRAM_API_KEY (respaldo de STT/TTS)
#               Banderas (si no vienen, se suben encendidas): VOZ_CASCADA_V2_HABILITADA=1 VOZ_ESCALERA=cascada-v2,cascada-openrouter VOZ_CEREBRO_DOS_NIVELES=1
#               Opcionales:   VOZ_LLM_PROVEEDORES_ZDR (por omision los de la plataforma)
#   gemini      Obligatorias: las seis comunes + GEMINI_API_KEY + los secretos de sucursal.
#               Opcionales:   OPENROUTER_API_KEY GEMINI_BACKEND VERTEX_PROJECT VERTEX_LOCATION VERTEX_SERVICE_ACCOUNT_JSON
# Opcionales en ambos: VOICE_TOPE_MENSUAL_USD VOICE_COSTO_MAX_LLAMADA_USD VOZ_RUIDO (dejalo sin valor = ninguno) VOZ_CIERRE_SERVIDOR
#                      VOZ_SUCURSALES_ESPERADAS (igual que --sucursales) FLY_APP (por omision atiende-voice-worker) FLY_ORG
# La validacion vive en scripts/voz/preflight.ts (tambien `npm run voz:preflight`).
set -euo pipefail

EJECUTAR=0
PREFLIGHT_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --ejecutar) EJECUTAR=1 ;;
    --dry-run) EJECUTAR=0 ;;
    --stack=*|--sucursales=*|--archivo-env=*) PREFLIGHT_ARGS+=("$arg") ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "Argumento desconocido: $arg (usa --ejecutar, --dry-run, --stack=, --sucursales= o --archivo-env=)" >&2; exit 2 ;;
  esac
done

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP="${FLY_APP:-atiende-voice-worker}"
ASSETS="${VOZ_ASSETS_DIR:-$RAIZ/apps/voice-worker/assets}"
FLY_BIN="${FLY_BIN:-fly}"

command -v node >/dev/null 2>&1 || { echo "No se encontro \`node\` (22.6 o mayor): la validacion previa corre con node." >&2; exit 1; }
# El preflight imprime el reporte (solo nombres) y sale con 1 si falta algo y con 2 si un argumento no es valido: aqui se corta ANTES de tocar Fly.
preflight() { NODE_NO_WARNINGS=1 node --experimental-strip-types "$RAIZ/scripts/voz/preflight.ts" "--assets=$ASSETS" ${PREFLIGHT_ARGS[@]+"${PREFLIGHT_ARGS[@]}"} "$@"; }
preflight

echo "App de Fly: $APP (region dfw, 1 maquina siempre encendida)"
echo "Pasos:"
echo "  1. fly status -a $APP (si la app no existe: fly apps create $APP)"
echo "  2. fly secrets import -a $APP --stage (los valores viajan por la entrada estandar, nunca por argumentos ni por la terminal)"
echo "  3. fly deploy --config apps/voice-worker/fly.toml --ha=false --strategy immediate (la imagen lleva los 15 pregrabados)"
echo "  4. fly scale count 1 -a $APP y fly status -a $APP"

if [ "$EJECUTAR" -ne 1 ]; then
  echo "ENSAYO: no se toco Fly. Para aplicar: bash scripts/voz/desplegar-worker.sh --ejecutar"
  exit 0
fi

command -v "$FLY_BIN" >/dev/null 2>&1 || { echo "No se encontro \`$FLY_BIN\`: instalalo (https://fly.io/docs/flyctl/install/) y entra con \`fly auth login\` o FLY_API_TOKEN." >&2; exit 1; }

cd "$RAIZ"
if ! "$FLY_BIN" status -a "$APP" >/dev/null 2>&1; then
  echo "Creando la app $APP..."
  "$FLY_BIN" apps create "$APP" ${FLY_ORG:+--org "$FLY_ORG"}
fi

# Los valores salen del preflight directo a la entrada estandar de `fly secrets import`, nunca como argumentos (se verian en `ps` y en el historial).
preflight --emitir-secretos | "$FLY_BIN" secrets import -a "$APP" --stage

"$FLY_BIN" deploy --config apps/voice-worker/fly.toml --dockerfile apps/voice-worker/Dockerfile --ignorefile apps/voice-worker/Dockerfile.dockerignore -a "$APP" --ha=false --strategy immediate
"$FLY_BIN" scale count 1 -a "$APP" --yes
"$FLY_BIN" status -a "$APP"
echo "Listo. El worker no expone servicio publico: comprueba el latido con \`$FLY_BIN checks list -a $APP\` (salud en 200) y \`$FLY_BIN logs -a $APP\` (busca worker_escuchando)."
