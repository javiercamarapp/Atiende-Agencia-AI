# @atiende/voice-worker — worker de telefonía de voz (restaurantes)

Proceso de **larga vida** (Node) que atiende las llamadas reales de Los Taquitos de PM: recibe el SIP de LiveKit, puentea el audio y conduce el
`ControladorLlamada` que ya vive en `@atiende/domain-restaurantes` / `@atiende/voice-core`. Una llamada termina creando el pedido y el cliente con el
**mismo motor** que WhatsApp (`invokeAgentTool` → `createOrder` → `upsertCustomer`). El stack de PM es la **cascada v2** (STT y TTS de ElevenLabs, cerebro por
OpenRouter, Deepgram de respaldo; ver «Stack de voz de PM»); no usa la plataforma de agentes de ElevenLabs. Vercel no sirve para esto
(audio continuo por WebSocket): vive en un host de procesos largos (ver «Dónde vive el proceso»).

## Estado honesto

| Pieza | Estado |
|---|---|
| Lógica de la llamada (DNIS, token, privacidad, escalera, puente de audio, cierre con costo y latencia) | Hecha y probada de punta a punta **sin red** (telefonía falsa + proveedor guionado + la API real en proceso) |
| Adaptador `LiveKitTelefonia` (`@livekit/rtc-node`) | Compila contra el SDK oficial; la lectura de atributos SIP está probada. **No se ha probado contra un servidor LiveKit real** (no hay cuenta ni número) |
| Protocolo de Gemini Live y TTS/STT de OpenRouter | Heredados de `voice-core`: probados contra dobles, **no** contra las APIs reales |
| Imagen Docker | Etapas **replicadas con node** (`npm ci --workspace` + bundle de ~396 kB + instalación de runtime + arranque con `/salud` 503); sin `docker build` (daemon apagado); el binario nativo de LiveKit para Linux no se verificó |
| Despliegue | `fly.toml` (Dallas, una máquina siempre encendida, latido en `/salud`) y `scripts/voz/desplegar-worker.sh` (ensayo por omisión; stack `cascada-v2` por omisión, `--stack=gemini` para el anterior), probados contra un `fly` falso; **nunca se ha desplegado contra una cuenta real** |
| Preflight | `npm run voz:preflight` (`scripts/voz/preflight.ts`): dice qué falta antes de desplegar, solo con nombres. El worker repite lo esencial en `/salud` (`motivos` = no atiende; `avisos` = atiende, pero conviene saberlo) |
| Audios pregrabados | Generador y verificador (`--verificar`) probados con `fetch` falso; **los 15 WAV no existen todavía** (los genera Javier con su llave, una sola vez; viven en `assets/*.wav`, ignorados por git, y viajan en la imagen) |

Sin configuración completa el worker **arranca igual**, registra los motivos (nombres de variables, nunca valores), responde **503 en `/salud`** y **no
contesta llamadas**: nunca atiende a medias.

## Cómo funciona una llamada

1. LiveKit crea una sala por llamada (regla de despacho SIP con prefijo `llamada-`); el worker la encuentra, entra y se suscribe al audio del llamante.
2. **DNIS → sucursal**: el número marcado (`sip.trunkPhoneNumber`) se busca en `VOICE_DNIS_MAP`. Un número desconocido se cuelga sin tocar nada.
3. **Teléfono** del llamante solo del SIP From (`extraerTelefonoSipFrom`) y solo si es **confiable** (`telefono-llamante.ts`): un From vacío, anónimo o que es un número puente, una línea de la sucursal
   (`numerosSucursal`) o el número del encabezado de desvío (`Diversion` / `History-Info`) NO es del cliente (un desvío puede re-originar la llamada). En ese caso no se emite token: el agente **pide el
   teléfono, lo repite en grupos y lo registra** con `confirmar_telefono_llamante` (herramienta solo del worker, una vez por llamada; mientras tanto ninguna otra herramienta corre); recién entonces se emite el token.
4. `POST /internal/restaurantes/voz/llamada/contexto` (secreto interno): interruptor de la sucursal, instrucción del agente (perfil de PM + sucursal marcada, con las reglas H1-H18 al final)
   y gasto de voz del mes. Después, **en paralelo**: la conversación, el aviso de privacidad y `POST .../voice/call-token` (secreto de la sucursal: el token por llamada). El modelo nunca decide la sucursal;
   el teléfono sale del From confiable o de lo que el cliente dicta y confirma. Modo de entrada y aviso de tope corren en segundo plano (no retrasan el saludo: el arranque bajó de ~800 a ~335 ms con 150 ms por viaje).
5. `evaluarInicioLlamada`: si la sucursal está **deshabilitada** (`voz_config.habilitado = false`) o el gasto del mes alcanzó el **tope mensual**, no se abre
   sesión con el proveedor: se dice el pregrabado (`saludo_respaldo_*` según la hora de Mérida, o `tope_mensual`) y se deja un callback.
6. **Aviso de privacidad** (migración 030): el worker pide el guion de apertura (`privacidad/apertura`, que además guarda la evidencia de entrega) y le pide al
   agente decirlo tal cual; la primera respuesta clara del cliente sobre la grabación se manda a `consentimiento-grabacion`. Sin un «sí» claro la llamada se
   atiende **sin guardar la transcripción** (lo hace cumplir la base).
7. Escalera en el orden de `VOZ_ESCALERA` (PM: cascada v2 → cascada OpenRouter → persona/buzón; por omisión, Gemini Live primero) (`crearEscaleraPlataforma`). Si un escalón cae a media llamada, el siguiente continúa **sin volver a
   saludar** (recibe un resumen redactado de lo dicho).
8. Al colgar: se registran los turnos, el **costo por escalón** (`core.usage_cost_event`, calculado en el servidor desde los tramos), la **latencia de voz a voz**
   por respuesta (evento `latencia_voz`) y el cierre de la conversación. Si el proceso muere antes de cerrar, el barrido de llamadas huérfanas de la API (QA lote C,
   PR #415) cierra la conversación: **no se duplica aquí**.

Logs solo con `eventoSinPII` (lista cerrada de campos; la llamada se correlaciona por un hash opaco). Nunca se registra texto del cliente, teléfono, nombre ni dirección.

## Variables de entorno

| Variable | Obligatoria | Qué es |
|---|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | sí | Proyecto de LiveKit (Cloud o autoalojado) |
| `ATIENDE_API_URL` | sí | URL base de la API de Atiende (la del despliegue en Vercel) |
| `INTERNAL_SECRET` | sí | El mismo de la API: registra conversaciones, costos y contexto |
| `GEMINI_API_KEY` y/o `OPENROUTER_API_KEY` | al menos una (PM: `OPENROUTER_API_KEY`) | Gemini Live y/o las cascadas (misma llave del texto). El stack de PM no usa `GEMINI_API_KEY` |
| `ELEVENLABS_API_KEY` | no (sí para el stack de PM) | Cascada v2 con **ElevenLabs**: STT Scribe v2 Realtime (keyterms = platillos del menú de la sucursal) y TTS `eleven_v4_turbo` (voz Regina por omisión; la sucursal elige su voz telefónica en *Agente de voz → Voz*). El TTS descuenta créditos del plan de ElevenLabs. Sin ella la cascada v2 usa solo Deepgram |
| `DEEPGRAM_API_KEY` | no (recomendada) | Deepgram Nova-3 (STT) y Aura-2 es-MX (TTS). Con ElevenLabs queda como **respaldo automático** de cada etapa: si ElevenLabs no abre o se cae a media llamada, la etapa pasa a Deepgram sin colgar |
| `VOZ_CASCADA_V2_HABILITADA` | no (sí para PM) | Interruptor de la cascada v2 (`1`/`true`/`si`); apagado por omisión. Si `VOZ_ESCALERA` pide `cascada-v2` y esto está apagado (o falta la llave de STT/TTS u OpenRouter), el escalón se salta y `/salud` lo dice en `avisos` |
| `VOZ_ESCALERA` | no | Orden de la escalera (escalones separados por coma: `gemini-3.8-live`, `cascada-v2`, `cascada-openrouter`). Por omisión el de la plataforma (Gemini Live primero). **PM: `cascada-v2,cascada-openrouter`** (cascada, no voz a voz) |
| `VOZ_RUIDO` | no | Cancelación de ruido de LiveKit sobre el audio del cliente: `ninguno` (por omisión, **y lo recomendado**), `krisp-telefonia` (Krisp BVC telefónico) o `krisp` (NC estándar). Cambia el audio de TODAS las llamadas del worker. **No la enciendas**: la medición del 8-nov-2026 (r3, `scripts/voz-medicion-real-audio/e2e-livekit.ts`) encontró que con `krisp-telefonia` y plática de fondo el worker dejaba de oír al cliente (13 cuelgues en 30 llamadas; sin Krisp, 0); encendida, `/salud` lo avisa. Requiere LiveKit Cloud; si el módulo nativo no carga se atiende sin filtro (evento `ruido_no_disponible`) |
| `VOZ_CEREBRO_DOS_NIVELES` | no | `1` = cascada v2 con GPT-6 Luna (preciso), Gemini 3.5 Flash-Lite (saludo y cortesía) y petición de respaldo Haiku 5.5 si no hay primer token en 2.5 s (con frase de espera). Apagado por omisión (el cerebro sigue siendo Sonnet 5.5). Solo aplica al puerto LLM de OpenRouter |
| `VOZ_LLM_PROVEEDORES_ZDR` | no | Proveedores ZDR de OpenRouter para el cerebro de voz (por omisión `google-vertex,amazon-bedrock,azure`; GPT-6 Luna solo tiene ZDR en Azure) |
| `VOZ_CIERRE_SERVIDOR` | no | Bandera del PR #854 (el servidor lee el resumen y cierra el pedido). **Ese PR está abierto: el worker de `main` todavía no la lee**; el script de despliegue ya la sube si trae valor |
| `VOICE_COSTO_MAX_LLAMADA_USD` | no | Tope de costo por llamada (por omisión US$0.50; máximo 20). El costo es el REAL de `usageMetadata` |
| `VOICE_VAD_SILENCIO_MS`, `VOICE_VAD_SENSIBILIDAD_FIN` | no | VAD de Gemini: silencio que cierra el turno (100-3000, por omisión 500) y sensibilidad de fin (`alta`, `baja`, `omitir`) |
| `GEMINI_BACKEND`, `VERTEX_PROJECT`, `VERTEX_LOCATION`, `VERTEX_SERVICE_ACCOUNT_JSON` | no | `GEMINI_BACKEND=vertex` mueve el escalón 1 a Vertex AI (cuenta de servicio; sin verificar; **no activar** hasta ~10 restaurantes) |
| `VOICE_DNIS_MAP` | sí | JSON `{ "<número>": { "orgSlug", "organizationId", "propertyId", "branchSlug", "secretoEnv", "topeMensualUsd"?, "modoEntrada"?, "numerosSucursal"? } }` (`numerosSucursal`: líneas de la sucursal que desvían al puente). `secretoEnv` **nombra** la variable que trae el secreto de la sucursal (nunca va en el JSON) |
| `<secretoEnv>` | sí, una por sucursal | Secreto de la sucursal (`POST /v1/restaurantes/:propertyId/admin/config/sucursales/:branchId/voz/secreto`, se muestra una vez) |
| `VOICE_TOPE_MENSUAL_USD` | no | Tope de gasto de voz **de plataforma** por organización y mes. **Sin valor (o `sin_tope`) = sin tope**: ninguna llamada se corta por gasto y `/salud` lo muestra en `avisos` (decisión de Omar, Ola 4 H4). Para poner un tope: un número en USD (p. ej. `100`). Un `topeMensualUsd` en la tabla DNIS lo sobreescribe por organización |
| `VOICE_ROOM_PREFIX` | no | Prefijo de las salas SIP (por defecto `llamada-`) |
| `VOICE_ASSETS_DIR` | no | Carpeta de los pregrabados (por defecto `assets/`) |
| `PORT` | no | Puerto de `/salud` (por defecto 8080) |

Ejemplo (sin valores reales):

```
VOICE_DNIS_MAP={"+529990000000":{"orgSlug":"los-taquitos-de-pm","organizationId":"<uuid>","propertyId":"<uuid>","branchSlug":"fco-montejo","secretoEnv":"VOICE_SECRET_FCO","modoEntrada":"desborde"}}
VOICE_SECRET_FCO=<secreto de la sucursal>
```

`modoEntrada`: `desborde` (desvío condicional del conmutador: toda llamada que llega es una que el personal no contestó), `total` o `prueba`. Si la llamada trae un
encabezado de desvío (`Diversion` / `History-Info`) se marca `desborde` (salvo `prueba`). Alimenta el KPI «ventas recuperadas» del panel de voz.

## Stack de voz de PM (6-nov-2026)

Cascada (no voz a voz), decidida con la medición de `PRUEBAS-STT-TTS-NOV.md`:

- **STT:** ElevenLabs Scribe v2 Realtime con los platillos del menú como `keyterms`; respaldo Deepgram Nova-3 con keyterms.
- **Turnos:** VAD del servidor con 0.55 s de silencio, ventana mínima de 0.4 s antes de cerrar el turno (si el cliente sigue hablando se junta) y commit forzado a los
  3.0 s con texto congelado. Es el equivalente a min/max endpointing 0.4/3.0 y Silero `min_silence_duration` 0.55 de LiveKit Agents: este worker no usa el
  framework de Agents (puente propio con `@livekit/rtc-node`), así que el detector de turnos multilingüe de LiveKit y la interrupción adaptativa **no** aplican;
  el barge-in es el de la cascada (se corta con el primer parcial con texto, no con un `SpeechStarted` aislado).
- **TTS:** ElevenLabs `eleven_v4_turbo` en streaming PCM 24 kHz; respaldo Deepgram Aura-2 es-MX.
- **Cerebro (`VOZ_CEREBRO_DOS_NIVELES=1`):** OpenRouter (ZDR) con dos niveles: `google/gemini-3.5-flash-lite` para el saludo y la cortesía sin pedido en juego, `openai/gpt-6-luna`
  (esfuerzo `low`) para todo lo demás (o el modelo elegido en *Ajustes del agente*, que solo ofrece modelos con retención cero). Plazo de **2.5 s** al primer token: vencido, se dice una frase corta de espera
  y se lanza en paralelo `anthropic/claude-haiku-5.5`; gana el primero que hable.
- **Ruido:** sin cancelación (`VOZ_RUIDO` sin valor = `ninguno`). El plan original era Krisp BVC telefónico; la medición del 8-nov-2026 dijo no encenderlo (ver la tabla de variables).
- **Telefonía:** sin cambios (Twilio MX SIP -> LiveKit).

Variables para encenderlo: `ELEVENLABS_API_KEY`, `DEEPGRAM_API_KEY`, `OPENROUTER_API_KEY`, `VOZ_CASCADA_V2_HABILITADA=1`, `VOZ_ESCALERA=cascada-v2,cascada-openrouter`
y `VOZ_CEREBRO_DOS_NIVELES=1` (opt-in: sin ella el cerebro es Sonnet 5.5 sin plazo). `scripts/voz/desplegar-worker.sh` sube las tres banderas encendidas si no vienen en el
entorno y se niega a desplegar si alguna viene apagada. **`VOZ_RUIDO` se deja sin valor.** Latencia: última medición p50 ≈ 7.6 s contra una meta de 4 s (fuente y condiciones en `docs/VOZ-ACTIVACION.md`, sección 6). La voz telefónica por sucursal necesita la migración 103 (`branch_voice_config.tts_voice_id`); sin ella se usa Regina.

## Pasos para la primera llamada real

Todo el recorrido de las 7 sucursales, con quién hace cada paso (dueño o equipo técnico), cada llave, comando y verificación, está en **`docs/VOZ-ACTIVACION.md`**. Resumen: pregrabados
(`npm run voz:pregrabados`, luego `-- --verificar`) -> secreto de voz por sucursal -> `npm run voz:livekit` y `npm run voz:twilio` (ensayo y `--ejecutar`) -> `VOICE_DNIS_MAP` (una fila por sucursal) ->
`npm run voz:preflight -- --sucursales=7` -> `bash scripts/voz/desplegar-worker.sh --sucursales=7 --ejecutar` -> llamadas de prueba -> `VOICE_REQUIRE_CALL_TOKEN=true` -> desvío condicional.

## Dónde vive el proceso

Es un proceso Node normal que **consulta las salas** de LiveKit y entra a las de su prefijo; no usa el framework `@livekit/agents`. **Decisión: Fly.io, región `dfw`**, **una sola máquina siempre encendida**
(`fly.toml`: sin servicio HTTP público, reinicio siempre, health check de `/salud`). Dos instancias tomarían la misma sala: el script despliega con `--ha=false`. `/salud` da 200 solo si el worker está configurado
**y** el último sondeo de LiveKit es de hace menos de 60 s; si el sondeo lleva 2 minutos mudo y no hay llamadas, el proceso sale con error y Fly lo reinicia (las health checks de Fly solo informan).

- Despliegue: `bash scripts/voz/desplegar-worker.sh` (ensayo: solo nombres de secretos y pasos) y `--ejecutar`. Valida con el preflight antes de tocar Fly; los valores salen del entorno o de
  `--archivo-env=<ruta fuera del repo>` y viajan por entrada estándar a `fly secrets import`, nunca como argumentos.
- Otros hosts de contenedor (Railway, Cloud Run con instancia mínima 1) sirven con `docker build -f apps/voice-worker/Dockerfile -t atiende-voice-worker .` desde la raíz.
- Si algún día se migra a Vertex, Cloud Run en `us-central1` queda junto al modelo.

## Comandos

```
npm run voz:preflight -- --sucursales=7     # qué falta para desplegar (solo nombres); sale con 1 si falta algo
bash scripts/voz/desplegar-worker.sh        # ensayo del despliegue en Fly (--ejecutar para aplicar; --stack=gemini para el camino anterior)
npm run voz:livekit / npm run voz:twilio    # idempotentes; ensayo por omisión, --ejecutar para aplicar
npm run voz:pregrabados -- --verificar      # comprueba los 15 WAV sin llave ni costo
npm run bundle -w @atiende/voice-worker     # dist/main.mjs (los SDK de LiveKit quedan fuera; dist/package.json fija sus versiones)
npm run start  -w @atiende/voice-worker     # node dist/main.mjs
npm run voz:pregrabados -- --tope-usd=0.25  # desde la raíz: genera assets/*.wav una sola vez
npx vitest run apps/voice-worker --maxWorkers=2
node scripts/verify-real-postgres-ci/run-gate.mjs scripts/verify-restaurantes-voz-worker   # SQL contra Postgres real
```

## Huecos conocidos

- Latencia **por llamada** (p50/p95 de una conversación) solo queda en el log y como eventos ligados a la conversación; la vista por llamada en Conversaciones es el
  siguiente paso. El KPI por día sí está en el panel.
- El costo del escalón de Gemini sale de `usageMetadata` (real, `costo_estimado = false`); su forma (por turno o acumulada) está **sin verificar** y se concilia contra la primera factura (`docs/VOZ-ACTIVACION.md`, anexo A).
- El turno del cliente (`x-atiende-call-turn`) **sí se reenvía** a la API en cada herramienta (cascada y Gemini Live): lo fija el controlador de la llamada (contador monótono de hablas inteligibles del cliente; el modelo no lo elige) y lo pone `transporteHttp`. Así el servidor rechaza `confirmar_resumen` en el mismo turno en que se cotizó (`confirmacion_mismo_turno`) y lo acepta en uno posterior; sin la cabecera (WhatsApp, workers anteriores) no cambia nada. **Sin verificar en llamada real**: si la transcripción del cliente llega a la sesión DESPUÉS de la herramienta, esa confirmación se rechaza por «mismo turno» (falla segura: el modelo vuelve a preguntar y la siguiente llega con el turno ya contado); conviene medirlo en la primera llamada real.
- No se detecta ruido ni «no entendido» desde el audio (la máquina los admite, pero nadie los emite todavía); el silencio, el reloj, el barge-in y el DTMF sí.
- WhatsApp Calling API como segundo canal de voz: idea de los informes 13/18, **no se construyó**.
