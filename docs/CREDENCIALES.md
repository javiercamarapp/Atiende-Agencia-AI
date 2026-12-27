# Credenciales: inventario y estado de integraciones

Qué variable de entorno necesita cada pieza de Atiende. La lista sale del código real (`process.env.*`, `import.meta.env.*`,
`requireEnv(...)`); `apps/api/tests/env-inventory-guard.spec.ts` falla si el código empieza a leer una variable que el inventario no conoce.

**Fuente única de verdad**: `apps/api/src/integrations-status.ts` (`INTEGRATIONS`, `OPERATIONAL_ENV_VARS`, `STARTUP_REQUIRED_ENV_VARS`).
Este documento es la versión en prosa. Para ver el estado de un entorno concreto (solo nombres y booleanos, nunca valores):

- CLI: `npm run verify:env` (`scripts/verify-env/`).
- Panel: superadmin → Operación → Integraciones (`GET /superadmin/integraciones`, solo superadmin de plataforma).

Convención: **Secreta** = nunca debe verse en logs, commits ni PRs. **Arranque** = si falta, `loadApiEnv()`/`buildProductionDeps()` lanzan
y la API entera no arranca. Sin esa marca la variable es opcional: su ausencia degrada esa integración a un 503 o a un estado
"no disponible aún" explícito, nunca a datos falsos.

## Secretos propios (los generas tú)

| Variable | Cómo generarla | Secreta | Habilita | Sin ella | Arranque |
|---|---|:-:|---|---|:-:|
| `JWT_SECRET` | `openssl rand -hex 32` | Sí | Firma y verifica los access/refresh tokens de staff (`routes/auth.ts`) | La API no arranca | **Sí** |
| `VOICE_TOOL_SECRET` | `openssl rand -hex 32` | Sí | Autentica las llamadas entrantes a las herramientas de voz de restaurantes (header `x-atiende-tool-secret`) y la emisión del token por llamada | La API no arranca | **Sí** |
| `INTERNAL_SECRET` | `openssl rand -hex 32` | Sí | Autentica las rutas `/internal/*`: Vercel Cron manda `Authorization: Bearer $CRON_SECRET`; a mano se usa el header `x-atiende-internal-secret` (`http-security.ts::internalOrCronSecretMatches`) | La API no arranca | **Sí** |
| `VOICE_REQUIRE_CALL_TOKEN` | `true` (vacío = apagado) | No | Las herramientas de voz exigen el token por llamada (`x-atiende-call-token`); el secreto solo sirve para emitirlo. Ver `docs/VOZ-PM.md` | Se sigue aceptando el secreto sin token | No |
| `LOGIN_CHOFER_WHATSAPP` | `false` para apagarlo (vacío = encendido) | No | Login del repartidor con celular y código de 6 dígitos por WhatsApp. Se abre solo cuando Meta aprueba la plantilla `codigo_acceso` de alguna cuenta | Se abre al aprobarse la plantilla; mientras tanto la pantalla y los endpoints responden "no disponible aún". El login por correo no cambia | No |
| `ACCESS_TOKEN_TTL_SECONDS` / `REFRESH_TOKEN_TTL_SECONDS` | segundos; default 900 / 2592000 | No | Vida de los tokens de staff | Usa el default | No |
| `SUPERADMIN_MFA_REQUIRED` | `1` o `true` | No | MFA TOTP obligatoria del superadmin: las acciones sensibles exigen step-up aunque el superadmin aún no haya enrolado (403 `mfa_enrollment_required`) y fallan cerrado si la migración `0025` no está aplicada. No la actives hasta que cada superadmin tenga su factor | Step-up solo para quien ya tiene factor | No |
| `SUPERADMIN_MFA_ENCRYPTION_KEY` | `openssl rand -hex 32`, distinta de `JWT_SECRET` | Sí | Cifra (AES-256-GCM) el secreto TOTP de cada superadmin | Se deriva de `JWT_SECRET`; rotar `JWT_SECRET` obliga a re-enrolar | No |
| `ALLOWED_ORIGINS` | lista separada por comas | No | Orígenes de CORS y de la guarda de `Origin` en `/auth/*` y `/superadmin/*` (el origen del `Host` y el de `APP_BASE_URL` siempre pasan) | Default `http://localhost:5173` | No |
| `APP_BASE_URL` | dominio real de `apps/web` | No | Enlaces absolutos en correos (invitaciones, logo) | Default `https://app.atiende.ai` | No |
| `TRUSTED_PROXY_IP_HEADER` | nombre de header en minúsculas, p. ej. `cf-connecting-ip` | No | Header de IP que `http-security.ts::requestActor` toma como primario para el rate-limit. Solo tiene sentido con un proxy confiable delante de Vercel que impida al cliente escribir ese header; hoy no lo hay y se deja sin configurar a propósito | Se usa el último salto de `X-Forwarded-For` (lo agrega Vercel) con `X-Real-IP` de respaldo | No |
| `PUBLIC_DEMO_AGENTS_ENABLED` | `true` (vacío = apagado) | No | Sandbox público de demostración (`/v1/demo-agentes/:solution`), sin organizaciones ni herramientas de negocio. Reusa `OPENROUTER_API_KEY`, `GEMINI_API_KEY` y `DATABASE_URL`; ver `apps/api/src/demo-agents/README.md` | Apagado | No |

## Base de datos (Supabase Postgres)

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella | Arranque |
|---|---|:-:|---|---|:-:|
| `DATABASE_URL` | Supabase → Project Settings → Database → Connection string, **pooler de transacción** (puerto 6543); el modo sesión se agota con los cold starts de Vercel | Sí | Todo el motor Postgres | `buildProductionDeps()` lanza al arrancar | **Sí** |
| `DATABASE_CA_CERT` | Supabase → Project Settings → Database → SSL Configuration → certificado (PEM; los saltos de línea pueden ir como `\n`) | No | Sustituye a las raíces públicas de Supabase que ya van en el código para **verificar** el certificado del servidor (`docs/runbooks/CERTIFICADO-DE-LA-BASE.md`) | Un anfitrión de Supabase se verifica igual, con las raíces del código; otro proveedor se cifra sin comprobar quién contesta | No |
| `DATABASE_TLS_SIN_VERIFICAR` | `1`, solo en una emergencia | No | Cifra sin comprobar el certificado y lo anota en cada arranque | Operación normal: vacía | No |

Ningún código de servidor lee `SUPABASE_URL`, `SUPABASE_ANON_KEY` ni `SUPABASE_SERVICE_ROLE_KEY`; no se configuran.

## WhatsApp / Meta

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella | Arranque |
|---|---|:-:|---|---|:-:|
| `WHATSAPP_VERIFY_TOKEN` | lo eliges tú al configurar el webhook en Meta for Developers → tu App → WhatsApp → Configuration | Sí | Verificación (`hub.verify_token`) del webhook entrante | La API no arranca | **Sí** |
| `WHATSAPP_APP_SECRET` | Meta for Developers → tu App → Settings → Basic | Sí | Verifica la firma HMAC (`x-hub-signature-256`) de cada webhook entrante | La API no arranca | **Sí** |
| `WHATSAPP_ACCESS_TOKEN` | token del usuario de sistema de la plataforma | Sí | Envío saliente por Graph API (`@atiende/whatsapp-gateway`) | `/internal/whatsapp/dispatch` responde 503 explícito | No |
| `WHATSAPP_APPROVED_TEMPLATES` | nombres de plantillas HSM ya aprobadas por Meta, separados por comas | No | Avisos proactivos fuera de la ventana de 24 h como `type: "template"` | Todo sale como texto libre; fuera de la ventana Meta lo rechaza y el mensaje queda `dead` | No |
| `WHATSAPP_CREDENTIALS_KEY` | `openssl rand -base64 32`, guardada en un gestor de secretos con respaldo | Sí | Cifra (AES-256-GCM) el token y el secreto de app de cada organización que usa su propia app de Meta (migración 0090, `apps/api/src/whatsapp-credenciales/`). El envío elige el token por número remitente y el webhook verifica contra la app dueña del número | Todo sigue con las credenciales de plataforma; la pantalla del superadmin dice "no disponible aún". Perderla vuelve ilegibles las credenciales guardadas (se recapturan) | No |
| `WHATSAPP_CREDENTIALS_KEY_VERSION` | entero, default 1 | No | Versión de la llave escrita en cada sobre cifrado | Usa 1 | No |

**Pendiente antes de conectar el primer número (decide el dueño):** `vercel.json` manda `Cross-Origin-Opener-Policy: same-origin`, que separa la página de las
ventanas emergentes de otro origen. El alta con Meta abre una y espera su respuesta, así que con ese valor lo esperable es que el panel nunca reciba el resultado.
El cambio es ese valor por `same-origin-allow-popups` en `vercel.json` y en `apps/api/tests/vercel-headers.spec.ts`: conserva el aislamiento ante páginas que abran
el panel y solo permite hablar con las ventanas que el panel abre. Sin probar todavía con una cuenta real.

Campos del webhook a los que la app de Meta debe estar suscrita (todos llegan al mismo webhook firmado, `/v1/restaurantes/whatsapp/webhook`):

| Campo | Para qué |
|---|---|
| `messages` | Mensajes de clientes y estados de entrega (`delivered`, `read`, `failed`) |
| `message_template_status_update` | Plantilla aprobada, rechazada, pausada o deshabilitada. Sin él lo descubre la tarea programada, hasta 30 minutos después |
| `account_update` | El negocio desconectó su número (aviso en la campana). Meta lo exige para el registro integrado |
| `smb_message_echoes` | Lo que el personal contesta desde la app del celular: el agente se calla en ese chat |

No hace falta suscribir `history` ni `smb_app_state_sync`: Atiende no pide el historial ni los contactos del celular y descarta esos avisos.

### Conectar un número

Configuración → WhatsApp (un número para toda la cuenta) o las reglas de la sucursal (un número por sucursal). La ventana de Meta admite un número nuevo o uno que ya
se usa en la app WhatsApp Business del celular («coexistencia»): en ese caso el número no se registra con PIN y la app sigue funcionando. Al terminar, las plantillas
del catálogo se mandan solas a revisión (`docs/PLANTILLAS-META.md`). El registro integrado exige que la app de Meta de la plataforma esté dada de alta como
**proveedor de tecnología** (Tech Provider), con la empresa verificada y acceso avanzado a `whatsapp_business_management` y `whatsapp_business_messaging`.

### Multinúmero y alta de números (opcionales)

| Variable | De dónde sale | Para qué sirve | Si falta |
|---|---|---|---|
| `WHATSAPP_GRAPH_API_VERSION` | versión con forma `v27.0` (la vigente al 26-dic-2026; el default del cliente es v21.0) | Versión de Graph API del cliente | Default del cliente; un valor mal formado se ignora con advertencia |
| `META_APP_ID` | Meta for Developers → tu App → Settings → Basic | Comprobar la suscripción de la app a la WABA; Embedded Signup | La verificación marca "app no verificada" |
| `WHATSAPP_WABA_IDS` | WhatsApp Manager (varias, separadas por comas) | WABAs que revisa por defecto la verificación | Hay que pasar `--waba` al script |
| `WHATSAPP_ES_CONFIG_ID` | Facebook Login for Business → Configuraciones → variante «WhatsApp Embedded Signup», producto Cloud API (v4: Meta retiró v2 y v3 el 15-oct-2026) | Alta de números por Embedded Signup | Esa vía no está disponible |
| `WHATSAPP_SYSTEM_USER_ID` | Business Manager → Usuarios del sistema → el dueño de `WHATSAPP_ACCESS_TOKEN` | Embedded Signup le da acceso MANAGE sobre la WABA del restaurante; no se guardan tokens de clientes | Embedded Signup no está disponible |
| `WHATSAPP_EMBEDDED_SIGNUP` | `true` | Interruptor de "Conectar mi número con Meta" en el panel | El panel dice "no disponible aún" con lo que falta |

Verificación de solo lectura (no envía nada): `scripts/verificar-meta-whatsapp/` (lee el token solo de `WHATSAPP_ACCESS_TOKEN`).

## Agente de WhatsApp de restaurantes: interruptores

Todas opcionales, sin secretos, leídas por `packages/domain-restaurantes/src/whatsapp/` y `apps/api/src/production/deps.ts`.

| Variable | Default | Efecto |
|---|---|---|
| `RESTAURANTES_GEOCERCAS` | apagada (solo `1` la enciende) | En el perfil de taquería, la cobertura de reparto se decide por polígono con el pin del cliente (`geocercas.ts`) |
| `PM_URL_FACTURACION` | sin valor | Enlace https de facturación en línea del negocio; sin él el agente no inventa uno y escala la factura a una persona |
| `WHATSAPP_CONTEXTO_PRECARGADO` | apagada (`1` enciende) | El servidor hace antes de la primera vuelta las lecturas de cliente y producto y se las entrega al modelo |
| `WHATSAPP_CIERRE_UNA_VUELTA` | **encendida** (ausente o vacía) | Ante un "sí" a un resumen vigente, el servidor confirma y crea el pedido con lo ya cotizado y el modelo solo redacta (1 llamada en vez de 3). Se apaga con `0`, `false`, `off` o `no` |
| `WHATSAPP_LLM_HEDGE_MS` | apagada | Con un valor (≥ 1500 ms, probado con `5500`): si el modelo primario tarda más, se lanza en paralelo la misma petición al alterno y gana el primero; las herramientas nunca se repiten |
| `WHATSAPP_PROMPT_PREFIJO_ESTABLE` | apagada (`1`, `true`, `on`, `si`) | Mueve fecha, hora y saludo al final del prompt para que el prefijo sea idéntico entre turnos y aproveche la caché del proveedor |
| `WHATSAPP_TURNO_ASINCRONO` | apagada (`1`, `true`, `on`, `si`) | Turno asíncrono del webhook para **todas** las organizaciones (sin ella solo para las que tienen `cerebro_v2`): el webhook responde 200 a Meta al confirmar el mensaje y el turno corre después con `waitUntil` de Vercel y 60 s de vida (`maxDuration` 60) en vez de cortarse a los 18 s; el barredor `/internal/restaurantes/whatsapp/turnos-huerfanos` retoma los turnos que mueran (`docs/CRONS.md`). Fuera de Vercel el turno se espera antes de responder |
| `WHATSAPP_RAFAGA_SILENCIO_MS` | 2500 (acepta 500-10000) | Ventana de silencio de la espera de ráfagas deslizante del turno asíncrono: se repite solo si llegó otro mensaje del mismo teléfono, sin pasar de `replyDebounceSeconds` del agente. El camino síncrono conserva la espera fija |
| `CEREBRO_V2_LUNA_ESFUERZO` | `low` (`none`, `minimal` o `low`) | Esfuerzo de razonamiento de GPT-6 Luna en el cerebro v2 (solo organizaciones con `cerebro_v2`); perilla para medir latencia sin cambiar código |
| `PM_PEDIDO_GRANDE_TOTAL_MXN` | sin umbral | Perfil PM. Decisión de Omar (9-nov-2026): ningún pedido queda en espera. Si se configura (entero 500-20000), un pedido por arriba de ese total queda `por_aprobar` con aviso a la sucursal |
| `PM_PEDIDO_GRANDE_KG` | sin umbral | Igual que el anterior, por kilos (entero 1-500) |
| `PM_PEDIDO_GRANDE_SIN_HISTORIAL_EFECTIVO_MXN` | sin umbral | Igual, por total de un número sin historial que paga en efectivo (entero 500-20000). **Debe quedar vacía** por la decisión del 9-nov; no la usa el aviso informativo |
| `PM_PEDIDO_GRANDE_AVISO_MXN` | 2500 | Monto del aviso in-app `restaurantes.pedido.grande` (no retiene el pedido) cuando un número sin historial paga en efectivo por arriba de este total; todo pedido de más de $4,000 o 5 kg avisa igual. `off`/`0`/`no` = sin aviso |

## Google

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella |
|---|---|:-:|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs & Services → Credentials | Sí (secret) | "Iniciar sesión con Google" de staff (`routes/auth-google.ts`) | Login con Google deshabilitado |
| `GOOGLE_OAUTH_REDIRECT_BASE_URL` | tu dominio (registrado como redirect URI del proyecto OAuth) | No | ídem | ídem |
| `GOOGLE_STAFF_AUTH_BASE_URL` / `GOOGLE_STAFF_TOKEN_URL` / `GOOGLE_STAFF_JWKS_URL` / `GOOGLE_STAFF_ISSUER` | no se tocan en producción | No | Solo apuntan las pruebas a un OAuth falso local | URLs reales de Google |

## Resend (correo transaccional)

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella |
|---|---|:-:|---|---|
| `RESEND_API_KEY` | Resend → API Keys | Sí | Drena el canal `email` del outbox de restaurantes | Ningún job se reclama: quedan `pending` sin quemar intentos. Con la llave, un rechazo de Resend falla explícito (nunca se marca `sent` sin aceptación real) |
| `RESEND_FROM_EMAIL` | remitente verificado en Resend | No | Encabezado `From:` | Default `atiende <notificaciones@atiende.ai>` |

## Alertas salientes (todas opcionales)

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella |
|---|---|:-:|---|---|
| `ALERTAS_EMAIL_DESTINATARIOS` | correos separados por comas | No | Aviso por correo (reusa `RESEND_API_KEY`) cuando un cron falla o el resumen diario detecta una alerta crítica | Canal apagado |
| `ALERTAS_WEBHOOK_URL` | receptor propio (solo `https`, nunca hosts privados ni loopback) | Sí (la URL suele llevar token) | POST JSON de la alerta | Canal apagado |
| `ALERTAS_WEBHOOK_SECRETO` | `openssl rand -hex 32` | Sí | Firma HMAC-SHA256 en `X-Atiende-Signature` sobre `<X-Atiende-Timestamp>.<cuerpo>` | El webhook sale sin firma |
| `SENTRY_DSN` | Sentry → Project Settings → Client Keys | Sí | Evento por la API HTTP de envelopes (sin SDK) | Sentry apagado |
| `ALERTAS_LIMITE_POR_HORA` | entero 1 a 60 | No | Máximo de avisos por (tipo, destino) por hora | 2 |

Los datos sensibles (correos, teléfonos, tokens, JWT, URIs con credenciales) se redactan antes de salir por cualquier canal. El piso por
hora usa Upstash Redis si está configurado; sin Redis cuenta por instancia serverless. Si Redis falla, el aviso sale (fail-open).

## Stripe (suscripción de Atiende)

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella |
|---|---|:-:|---|---|
| `STRIPE_SECRET_KEY` | Stripe → Developers → API keys | Sí | Checkout de la suscripción (`POST /billing/checkout`) | 503 explícito, nunca un cobro fingido |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → tu endpoint (`whsec_...`, uno por endpoint, no rota con la llave) | Sí | Verifica la firma de `POST /billing/webhook` | 503 explícito; nunca procesa un evento sin firma verificada |

## Voz de restaurantes

API (`apps/api`):

| Variable | Dónde se obtiene | Secreta | Habilita | Sin ella |
|---|---|:-:|---|---|
| `GEMINI_API_KEY` | Google AI Studio → API keys | Sí | Token efímero de un solo uso para la vista previa de voz del panel; la llave nunca sale del servidor | 503 "voz no configurada"; configuración y conversaciones siguen disponibles |
| `VOICE_PREVIEW_TOKEN_SECRET` | mínimo 16 caracteres (`openssl rand -hex 32`) | Sí | Firma (HMAC-SHA256) el token de vista previa ligado a organización, sucursal y sesión | El mismo 503 |
| `DEEPGRAM_API_KEY` | Deepgram Console → API Keys | Sí | Escalón `cascada-v2` (STT Nova-3 y TTS Aura-2 en streaming). En la API solo alimenta el estado honesto del panel | El panel dice "no disponible aún" y la escalera salta el escalón |
| `VOZ_CASCADA_V2_HABILITADA` | `1` para encender | No | Interruptor de la cascada v2; apagado aunque exista la llave hasta pasar `scripts/voz-cascada-v2-smoke` | La escalera salta el escalón |
| `ELEVENLABS_API_KEY` | ElevenLabs → API keys | Sí | Solo la lee el worker: STT y TTS de la llamada telefónica, con Deepgram de respaldo por etapa | La cascada v2 usa solo Deepgram |

Worker de telefonía (`apps/voice-worker`, desplegado en Fly, no en Vercel): `ATIENDE_API_URL`, `INTERNAL_SECRET` (el mismo de la API),
`VOICE_DNIS_MAP` (número marcado → organización, sucursal y secreto), `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`,
`GEMINI_API_KEY` y/o `OPENROUTER_API_KEY`, y opcionales `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY`, `VOICE_TOPE_MENSUAL_USD` (sin valor no hay
tope y el worker lo avisa en `/salud`), `VOICE_COSTO_MAX_LLAMADA_USD`, `VOZ_LLM_PROVEEDORES_ZDR`, `GEMINI_BACKEND`/`VERTEX_*` y `VOICE_VAD_*`.
Detalle y orden de activación: `apps/voice-worker/README.md` y `docs/VOZ-PM.md`.

## Proveedores de LLM (OpenRouter)

Alimentan `LlmGateway` (`apps/api/src/production/llm-gateway.ts`): agente de WhatsApp y "Chatea con tus datos". Basta `OPENROUTER_API_KEY`;
los modelos por rol salen de `apps/api/src/production/llm-models.ts` y `LLM_MODELS_JSON` los sobreescribe sin desplegar código.
Arquitectura, roles, privacidad y costos: `docs/LLM-GATEWAY.md`.

| Variable | Dónde se obtiene | Secreta | Nota |
|---|---|:-:|---|
| `OPENROUTER_API_KEY` | openrouter.ai (fija un límite de gasto y la política de datos al crearla) | Sí | Sin ella el agente de WhatsApp queda `notProductionReady` (503 honesto) y el chat de datos responde sin IA |
| `LLM_MODELS_JSON` | JSON `{"roles": {...}}` | No | Una ruta inválida se ignora (`llm_models_json_invalid`) y el rol conserva su escalera |
| `OPENROUTER_ZDR` | — | No | Ya no cambia nada: el gateway de texto exige Zero Data Retention siempre (habilítalo en la cuenta antes de desplegar) |
| `OPENROUTER_COUNTRY_OF_RESIDENCE` | ISO 3166-1 alpha-2 | No | Alimenta un gate de residencia que ningún caller activa hoy |
| `OPENAI_API_KEY` + `OPENAI_MODEL` | — | No | Legado: ya no encienden el LLM (sin ZDR garantizado) |

## Rutas de Google (costo de envío por km)

| Variable | Dónde se obtiene | Secreta | Nota |
|---|---|:-:|---|
| `GOOGLE_MAPS_API_KEY` | Google Cloud → Routes API | Sí | Mide los km por calles al cobrar un envío. Sin ella se usa la estimación. Fija también una cuota diaria en la consola |
| `GOOGLE_ROUTES_MAX_DIA` | entero | No | Mediciones de pago por día en toda la plataforma (1,000 por omisión). Al llegar se usa la estimación |

## Redis distribuido (Upstash, opcional)

| Variable | Dónde se obtiene | Habilita | Sin ella |
|---|---|---|---|
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Upstash → tu base Redis → REST API | Rate limiting compartido entre instancias (`packages/core-ratelimit`), circuit breaker de modelos y piso por hora de alertas | Los topes de entrada se comparten por la base (migración 0122); sin ella, y para el resto de topes, cada instancia cuenta en memoria |

La concurrencia de una misma conversación de WhatsApp no depende de Redis: la serializa una lease atómica en Postgres
(`claim_whatsapp_conversation`).

## apps/web (Vite, en tiempo de build)

| Variable | Habilita | Sin ella |
|---|---|---|
| `VITE_API_BASE_URL` | Base URL con la que el bundle llama a `apps/api` | Default `http://localhost:8787` en dev; rutas relativas en producción (mismo dominio) |
| `VITE_DISENO_LEGADO` | Interruptor de emergencia temporal: `1` exacto vuelve el panel al diseño anterior en el siguiente build | Diseño actual |

Estas variables las lee Vite al compilar: cambiarlas en Vercel solo surte efecto en el siguiente build.

## Vercel (convención de la plataforma)

| Variable | Dónde | Nota |
|---|---|---|
| `CRON_SECRET` | Vercel → Project → Settings → Environment Variables, **con el mismo valor que `INTERNAL_SECRET`** | Vercel Cron la manda como `Authorization: Bearer $CRON_SECRET`. Sin ella, o con otro valor, cada cron recibe 401 y no deja latido. Ver `docs/CRONS.md` |

`scripts/verify-real-postgres-ci/run-gate.mjs` lee `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD` para levantar el Postgres efímero de CI; es
configuración de la herramienta, no de la app.
