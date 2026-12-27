// Inventario ÚNICO y consultable de qué variables de entorno lee este backend, qué
// integración habilita cada una y si esa integración está configurada en el
// entorno actual. Fuente de verdad reutilizada por CUATRO consumidores (nunca la
// dupliques, actualiza SOLO aquí):
//
//   1. GET /superadmin/integraciones (routes/superadmin-integraciones.ts)
//   2. `npm run verify:env` (scripts/verify-env/verify-env.ts)
//   3. El test guard que impide que este inventario se desactualice
//      (apps/api/tests/env-inventory-guard.spec.ts) — recorre apps/ y packages/
//      buscando lecturas reales de `process.env`/`import.meta.env` y falla si
//      encuentra una variable que no está registrada en `KNOWN_ENV_VARS`.
//   4. docs/CREDENCIALES.md — mantenido a mano (es prosa para humanos), pero debe
//      coincidir con esta lista; si cambias algo aquí, actualiza también ese doc.
//
// REGLA DE ORO — nunca imprimas/registres/devuelvas un VALOR de estas variables.
// Todo lo que sale de este módulo son NOMBRES (de variable) y booleanos.
//
// Todas las funciones de aquí son PURAS: reciben un snapshot ya leído por el
// caller (nunca acceden a `process.env`/`import.meta.env` directamente) — así se
// pueden probar con fixtures arbitrarios, sin variables de entorno reales, y queda
// estructuralmente imposible que este archivo filtre un secreto por accidente (no
// tiene ningún camino de código que toque un valor real salvo para comparar con
// `undefined`/cadena vacía).

/** Snapshot de variables de entorno ya leído por el caller (p.ej. `process.env` en
 *  la ruta HTTP o en el script CLI) — un simple mapa nombre -> valor|undefined. */
export type EnvSnapshot = Readonly<Record<string, string | undefined>>;

export interface IntegrationDefinition {
  readonly id: string;
  readonly nombre: string;
  /** Qué funcionalidad real habilita esta integración (para mostrar en la UI/CLI). */
  readonly habilita: string;
  /** TODAS deben estar presentes (no vacías) para que `configurada` sea `true`. */
  readonly variables: readonly string[];
}

export interface IntegrationStatus {
  readonly id: string;
  readonly nombre: string;
  readonly configurada: boolean;
  /** Solo NOMBRES de las variables que faltan — nunca valores. */
  readonly faltantes: readonly string[];
  readonly habilita: string;
}

function isSet(env: EnvSnapshot, name: string): boolean {
  const value = env[name];
  return value !== undefined && value.trim() !== "";
}

// ─────────────────────────────────────────────────────────────────────────────
// Catálogo de integraciones — un renglón por integración de docs/CREDENCIALES.md.
// Agrupa "secretos propios" (JWT/cron/etc., que Javier genera él mismo) igual que
// las credenciales de terceros: ambas son cosas que este backend LEE de env, la
// única diferencia es de dónde sale el valor (generado vs. copiado de un panel).
// ─────────────────────────────────────────────────────────────────────────────
export const INTEGRATIONS: readonly IntegrationDefinition[] = [
  // ---- secretos propios (obligatorios para arrancar la API, ver env.ts::requireEnv) ----
  {
    id: "auth-jwt-staff",
    nombre: "JWT de sesión de staff (secreto propio)",
    habilita: "Firma y verificación de access/refresh tokens de staff (routes/auth.ts). Sin esto, loadApiEnv() lanza y la API entera no arranca.",
    variables: ["JWT_SECRET"],
  },
  {
    id: "voice-tool-secret",
    nombre: "Server Tools de voz (secreto propio)",
    habilita:
      "Autentica llamadas ENTRANTES a las herramientas de voz (header x-atiende-tool-secret) de restaurantes (camino de compatibilidad y emisión del token por llamada). Restaurantes no requiere ya una API key de ElevenLabs (ver docs/CREDENCIALES.md). Sin esto, loadApiEnv() lanza y la API entera no arranca.",
    variables: ["VOICE_TOOL_SECRET"],
  },
  {
    id: "internal-cron-secret",
    nombre: "Rutas internas de scheduler (secreto propio)",
    habilita:
      "Autentica las ~17 rutas /internal/* que Vercel Cron invoca a diario (Authorization: Bearer $CRON_SECRET) o que se llaman a mano (header x-atiende-internal-secret). Sin esto, loadApiEnv() lanza y la API entera no arranca.",
    variables: ["INTERNAL_SECRET"],
  },
  {
    id: "database",
    nombre: "Base de datos (Supabase Postgres)",
    habilita: "El motor Postgres completo (todas las rutas de negocio). Sin esto, buildProductionDeps() lanza al arrancar — no es un 503 por ruta, es el proceso entero.",
    variables: ["DATABASE_URL"],
  },

  // ---- WhatsApp / Meta ----
  {
    id: "whatsapp-meta",
    nombre: "WhatsApp / Meta",
    habilita:
      "Verificación del webhook ENTRANTE de WhatsApp (verify token + firma HMAC del app secret, restaurantes) y envío SALIENTE real vía Graph API (POST/GET /internal/whatsapp/dispatch). WHATSAPP_VERIFY_TOKEN/WHATSAPP_APP_SECRET son obligatorias para arrancar la API (requireEnv); WHATSAPP_ACCESS_TOKEN es opcional — sin ella, el dispatcher de salida queda sin configurar y esa ruta responde 503 explícito.",
    variables: ["WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_ACCESS_TOKEN"],
  },



  {
    id: "whatsapp-credenciales-por-organizacion",
    nombre: "WhatsApp — credenciales de Meta por organización (llave de cifrado)",
    habilita:
      "Varias apps de Meta a la vez (migración 0090): token de usuario de sistema y secreto de app de cada organización cifrados con AES-256-GCM en reposo; el envío elige el token por el número remitente y el webhook verifica la firma contra la app correcta (whatsapp-credenciales/, docs/WHATSAPP-CREDENCIALES-POR-ORGANIZACION.md). Opcional: sin WHATSAPP_CREDENTIALS_KEY todo sigue con WHATSAPP_ACCESS_TOKEN/WHATSAPP_APP_SECRET de plataforma y la pantalla del superadmin responde 'no disponible'. Perder la llave vuelve ilegibles las credenciales guardadas (se vuelven a capturar).",
    variables: ["WHATSAPP_CREDENTIALS_KEY"],
  },

  // ---- Google ----
  {
    id: "google-staff-login",
    nombre: "Google OAuth — \"Iniciar sesión con Google\" de staff",
    habilita: "Login de staff vía Google (routes/auth-google.ts).",
    variables: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_BASE_URL"],
  },

  // ---- Resend / correo ----
  {
    id: "resend-correo",
    nombre: "Resend (correo transaccional)",
    habilita:
      "Envío real de correo — drena el canal 'email' de messaging_outbox de restaurantes. Sin RESEND_API_KEY, ningún job se reclama (queda 'pending' intacto, cero intentos quemados, ver fix a2b); con la key configurada, cada job falla explícito si Resend lo rechaza (nunca se marca 'sent' sin que Resend lo haya aceptado de verdad).",
    variables: ["RESEND_API_KEY"],
  },

  // ---- Alertas salientes (PL-04) ----
  {
    id: "alertas-correo",
    nombre: "Alertas salientes por correo (Resend)",
    habilita:
      "Aviso por correo a los destinatarios de ALERTAS_EMAIL_DESTINATARIOS (lista separada por comas) cuando un cron falla o el resumen diario detecta una alerta critica de salud. Reusa RESEND_API_KEY. Piso por hora por tipo y destino (ALERTAS_LIMITE_POR_HORA, default 2) y datos sensibles redactados. Sin estas variables no se envia nada.",
    variables: ["RESEND_API_KEY", "ALERTAS_EMAIL_DESTINATARIOS"],
  },
  {
    id: "alertas-webhook",
    nombre: "Alertas salientes por webhook generico",
    habilita:
      "POST JSON a ALERTAS_WEBHOOK_URL (solo https, nunca hacia hosts privados), firmado con HMAC-SHA256 en X-Atiende-Signature si hay ALERTAS_WEBHOOK_SECRETO. Mismo piso por hora y redaccion que el canal de correo. Sin la URL no se envia nada.",
    variables: ["ALERTAS_WEBHOOK_URL"],
  },
  {
    id: "sentry",
    nombre: "Sentry (alertas, opcional)",
    habilita:
      "Evento a Sentry via su API HTTP de envelopes -- sin SDK ni dependencia nueva. Solo si SENTRY_DSN esta definido y es un DSN https valido; con piso por hora y datos sensibles redactados. Sin DSN queda apagado.",
    variables: ["SENTRY_DSN"],
  },

  // ---- Envio de restaurantes ----
  {
    id: "google-routes",
    nombre: "Google Routes (km del envío a domicilio)",
    habilita:
      "Cobra el envío con los km reales de la ruta más corta por calles (Routes API, computeRoutes, sin casetas). Solo recibe las coordenadas de la sucursal y del destino. Sin la llave, o si Google no contesta en 2.5 s, se usa la distancia estimada (línea recta por 1.3).",
    variables: ["GOOGLE_MAPS_API_KEY"],
  },

  // ---- Stripe ----
  {
    id: "stripe",
    nombre: "Stripe (suscripción SaaS de Atiende)",
    habilita:
      "Checkout/webhook de la suscripción SaaS de Atiende a sus organizaciones clientes (POST /billing/checkout, /billing/webhook). STRIPE_SECRET_KEY habilita el checkout; STRIPE_WEBHOOK_SECRET el webhook.",
    variables: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  },


  // ---- Voz de restaurantes (Gemini 3.8 Live; respaldo cascada OpenRouter) ----
  {
    id: "voz-gemini-live",
    nombre: "Voz de restaurantes — Gemini 3.8 Live (preview del panel)",
    habilita:
      "Emisión de la sesión de preview de voz del panel (POST /v1/restaurantes/:propertyId/admin/voz/preview/sesion): GEMINI_API_KEY pide a Gemini un token efímero de un solo uso (la llave nunca sale del servidor) y VOICE_PREVIEW_TOKEN_SECRET (mínimo 16 caracteres, lo generas tú) firma el token propio ligado a organización+sucursal+sesión. Sin cualquiera de las dos, la ruta responde 503 \"voz no configurada\" (nunca un falso éxito); la configuración de voz y las conversaciones siguen disponibles. La escalera de voz de la plataforma (@atiende/voice-core) usa además OPENROUTER_API_KEY (la misma del texto, ver \"llm-openrouter\") para la cascada de respaldo STT -> LLM -> TTS cuando Gemini falla o no hay GEMINI_API_KEY.",
    variables: ["GEMINI_API_KEY", "VOICE_PREVIEW_TOKEN_SECRET"],
  },
  {
    id: "voz-cascada-v2",
    nombre: "Voz de restaurantes — cascada v2 en streaming (Deepgram STT y TTS + LLM por OpenRouter)",
    habilita:
      "Escalón `cascada-v2` de la escalera de voz de la plataforma (@atiende/voice-core): Deepgram Nova-3 (STT en streaming por WebSocket) -> LLM por OpenRouter -> Deepgram Aura-2 (TTS en streaming, voz femenina mexicana). La corre el worker de voz (Fly) con UNA sola DEEPGRAM_API_KEY para el STT y el TTS, más OPENROUTER_API_KEY (ver \"llm-openrouter\"). Sin ella la escalera salta ese escalón y sigue con Gemini Live o la cascada de respaldo. VOZ_CASCADA_V2_HABILITADA es el interruptor (apagado por omisión): aunque exista la llave, el escalón no abre hasta que alguien lo encienda tras la prueba real (scripts/voz-cascada-v2-smoke).",
    variables: ["DEEPGRAM_API_KEY", "VOZ_CASCADA_V2_HABILITADA"],
  },
  {
    id: "voz-elevenlabs",
    nombre: "Voz de restaurantes — ElevenLabs (Scribe v2 Realtime + eleven_v4_turbo) en la cascada v2",
    habilita:
      "Stack de voz elegido para la llamada telefónica (6-nov-2026): el worker de voz (Fly) usa ELEVENLABS_API_KEY para el STT Scribe v2 Realtime (keyterms del menú de la sucursal) y el TTS eleven_v4_turbo con voz mexicana (Regina por omisión; la sucursal elige su voz telefónica en el panel). Deepgram (DEEPGRAM_API_KEY) queda como respaldo automático de cada etapa. El TTS descuenta créditos del plan de ElevenLabs. Sin la llave la cascada v2 usa solo Deepgram; la API no la lee.",
    variables: ["ELEVENLABS_API_KEY"],
  },

  // ---- Proveedores LLM ----
  {
    id: "llm-openrouter",
    nombre: "Proveedor LLM — OpenRouter (primario y único por defecto)",
    habilita:
      "Entra a la escalera de LlmGateway (Pregúntale a tus datos, turn handlers de WhatsApp, extractores, borradores y conciliación) con SOLO la llave: los modelos por rol salen de apps/api/src/production/llm-models.ts y LLM_MODELS_JSON (opcional, aparte) los sobreescribe sin redeploy de código. Ver docs/LLM-GATEWAY.md. ZDR obligatorio en el gateway de texto (la voz va aparte). Sin llave, el Copiloto/data-chat responde en modo sin IA y los turn handlers quedan notProductionReady.",
    variables: ["OPENROUTER_API_KEY"],
  },
  {
    id: "llm-openai",
    nombre: "Proveedor LLM — OpenAI directo (LEGADO)",
    habilita: "YA NO enciende el LLM (sin ZDR garantizado): sin OPENROUTER_API_KEY el gateway queda en modo sin IA.",
    variables: ["OPENAI_API_KEY", "OPENAI_MODEL"],
  },

  // ---- Redis distribuido (Upstash) ----
  {
    id: "redis-ratelimit",
    nombre: "Rate limiting distribuido (Upstash Redis)",
    habilita:
      "Límites de tasa COMPARTIDOS entre instancias serverless (packages/core-ratelimit, sí está conectado — ver rateLimit() en varias rutas). Sin estas variables, cada instancia cuenta localmente en memoria (sigue protegiendo, pero no de forma global).",
    variables: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
  },



];

/**
 * Variables de entorno reales que este backend/frontend lee pero que NO son
 * "credenciales de una integración por pegar" — configuración operativa con
 * default razonable, o URLs de override solo usadas en tests. Registradas aquí
 * ÚNICAMENTE para que el test guard (apps/api/tests/env-inventory-guard.spec.ts)
 * las reconozca como "ya inventariadas" — no aparecen en `computeIntegrationsStatus`
 * porque no tiene sentido reportarlas como "faltante" (nunca bloquean nada).
 */
export const OPERATIONAL_ENV_VARS: readonly string[] = [
  "ACCESS_TOKEN_TTL_SECONDS",
  "REFRESH_TOKEN_TTL_SECONDS",
  "ALLOWED_ORIGINS",
  "APP_BASE_URL",
  // `http-security.ts::requestActor` -- opt-in explícito para confiar en un
  // header de IP de un proxy real (ej. Cloudflare) delante de Vercel. Sin
  // configurar en este despliegue a propósito (Vercel directo, sin proxy
  // confiable, ver docs/CREDENCIALES.md) -- nunca bloquea nada, solo cambia de
  // qué header se deriva el actor del rate-limit.
  "TRUSTED_PROXY_IP_HEADER",
  // `env.ts::breakerEnvName` -- entorno de despliegue que Vercel inyecta (`production`/`preview`/`development`);
  // prefija las claves del circuit breaker compartido (`cb:<entorno>:<modelo>`) para que preview no abra el
  // breaker de produccion. No es una credencial; sin el, cae a NODE_ENV y luego a `development`.
  "VERCEL_ENV",
  // `env.ts::voiceRequireCallToken` -- opt-in ("true") para que las tools de voz de restaurantes
  // exijan el token por llamada. Apagado por defecto; nunca bloquea el arranque.
  "VOICE_REQUIRE_CALL_TOKEN",
  // `env.ts::loginChoferWhatsapp` -- `false` apaga el login del repartidor por celular + codigo de WhatsApp (docs/CREDENCIALES.md).
  // Sin ella lo abre la aprobacion de la plantilla `codigo_acceso` en Meta; nunca bloquea el arranque.
  "LOGIN_CHOFER_WHATSAPP",
  // Sandbox público de marketing: opt-in literal true; sin organizaciones ni herramientas.
  "PUBLIC_DEMO_AGENTS_ENABLED",
  // R-27 -- plantillas HSM de WhatsApp declaradas aprobadas por Meta (lista separada por comas); vacia = todo
  // sale como texto libre. Opcional, nunca bloquea el arranque.
  "WHATSAPP_APPROVED_TEMPLATES",
  // WhatsApp multinumero (paquete 01): version de Graph API, id de la Meta App, WABA de la plataforma y config de Embedded Signup v4.
  // Todas opcionales; nunca bloquean el arranque.
  "WHATSAPP_GRAPH_API_VERSION",
  "META_APP_ID",
  "WHATSAPP_WABA_IDS",
  "WHATSAPP_ES_CONFIG_ID",
  // Alta autoservicio: Embedded Signup por sucursal (usuario de sistema de la plataforma + interruptor). Opcionales.
  "WHATSAPP_SYSTEM_USER_ID",
  "WHATSAPP_EMBEDDED_SIGNUP",
  // MFA del superadmin (ver docs/CREDENCIALES.md): ambas son opcionales y nunca
  // bloquean el arranque.
  "SUPERADMIN_MFA_REQUIRED",
  "SUPERADMIN_MFA_ENCRYPTION_KEY",
  "RESEND_FROM_EMAIL",
  // PL-04 alertas salientes: opcionales, nunca bloquean el arranque (ver integraciones
  // "alertas-correo", "alertas-webhook" y "sentry" arriba).
  "ALERTAS_WEBHOOK_SECRETO",
  "ALERTAS_LIMITE_POR_HORA",
  // Credenciales de Meta por organizacion (0090) -- version de la llave (default 1), escrita en cada sobre para la rotacion futura.
  "WHATSAPP_CREDENTIALS_KEY_VERSION",
  "OPENROUTER_COUNTRY_OF_RESIDENCE",
  // Gateway LLM: modelos por rol (JSON); OPENROUTER_ZDR ya no apaga nada (ZDR obligatorio en todas las rutas). Ver docs/LLM-GATEWAY.md.
  "LLM_MODELS_JSON",
  "OPENROUTER_ZDR",
  // Tope diario de mediciones de ruta de pago (cifra; sin definir, 1,000).
  "GOOGLE_ROUTES_MAX_DIA",
  // Certificado de la autoridad del proveedor de Postgres (publico): sustituye a las raices de Supabase que ya van en el codigo. Opcional.
  "DATABASE_CA_CERT",
  // Emergencia: "1" cifra sin comprobar al servidor (docs/runbooks/CERTIFICADO-DE-LA-BASE.md). Vacia en operacion normal.
  "DATABASE_TLS_SIN_VERIFICAR",
  // Overrides de test/desarrollo únicamente (apuntan a un servidor OAuth falso
  // local en tests/support/fakeGoogleOAuth.ts) — con default a las URLs reales
  // de Google si se dejan vacías, ver apps/api/src/env.ts.
  "GOOGLE_STAFF_AUTH_BASE_URL",
  "GOOGLE_STAFF_TOKEN_URL",
  "GOOGLE_STAFF_JWKS_URL",
  "GOOGLE_STAFF_ISSUER",
  // apps/web (Vite) — tiene default de desarrollo razonable, nunca bloquea nada.
  "VITE_API_BASE_URL",
  // Cerebro v2 de WhatsApp (PM): esfuerzo de razonamiento de Luna (none|minimal|low; ausente = low). Perilla de medicion, no es credencial.
  "CEREBRO_V2_LUNA_ESFUERZO",
  // Hedging de la llamada al modelo del agente de WhatsApp de restaurantes (ms; documentado en docs/CREDENCIALES.md). No es credencial.
  "WHATSAPP_LLM_HEDGE_MS",
  // Turno asincrono del webhook de WhatsApp de restaurantes para TODAS las organizaciones (1/true/on/si); sin ella solo las de cerebro_v2. No es credencial.
  "WHATSAPP_TURNO_ASINCRONO",
  // Ventana de silencio (ms, 500-10000; ausente = 2500) de la espera de rafagas deslizante del turno asincrono de WhatsApp de restaurantes. No es credencial.
  "WHATSAPP_RAFAGA_SILENCIO_MS",
  // Pedido grande (perfil PM, decision de Omar 9-nov): SIN espera por omision. Cada espera se activa solo con su umbral (vacio = sin umbral):
  // total (MXN), kilos y total de un numero sin historial que paga en efectivo. No son credenciales.
  "PM_PEDIDO_GRANDE_TOTAL_MXN",
  "PM_PEDIDO_GRANDE_KG",
  "PM_PEDIDO_GRANDE_SIN_HISTORIAL_EFECTIVO_MXN",
  // Monto informativo (MXN; ausente = 2500; off/0/no = sin aviso) del aviso in-app `restaurantes.pedido.grande` (sin espera). No es credencial.
  "PM_PEDIDO_GRANDE_AVISO_MXN",
];

/** Unión de toda variable "conocida" por este inventario (integraciones +
 *  operativas) — usada por el test guard para decidir si una lectura de env
 *  encontrada en el código ya está documentada. */
export const KNOWN_ENV_VARS: ReadonlySet<string> = new Set([...INTEGRATIONS.flatMap((i) => i.variables), ...OPERATIONAL_ENV_VARS]);

/** Variables cuya ausencia hace que la API entera no arranque (`loadApiEnv()`/
 *  `buildProductionDeps()` lanzan) — usada por `verify:env` para decidir el código
 *  de salida. Lista corta y explícita a propósito (ver apps/api/src/env.ts::requireEnv
 *  y apps/api/src/production/deps.ts para la fuente real de cada una). */
export const STARTUP_REQUIRED_ENV_VARS: readonly string[] = ["JWT_SECRET", "VOICE_TOOL_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET", "INTERNAL_SECRET", "DATABASE_URL"];

/** Calcula el estado de cada integración a partir de un snapshot de env ya leído
 *  por el caller. Nunca lanza, nunca devuelve un valor — solo nombres y booleanos. */
export function computeIntegrationsStatus(env: EnvSnapshot): IntegrationStatus[] {
  return INTEGRATIONS.map((def) => {
    const faltantes = def.variables.filter((name) => !isSet(env, name));
    return { id: def.id, nombre: def.nombre, configurada: faltantes.length === 0, faltantes, habilita: def.habilita };
  });
}

/** Nombres (nunca valores) de las variables obligatorias para arrancar que faltan
 *  en `env`. Vacío = la API arranca sin problema (con respecto a env; sigue
 *  pudiendo fallar por otras razones, p.ej. DATABASE_URL apuntando a un host
 *  inalcanzable). */
export function missingStartupVars(env: EnvSnapshot): string[] {
  return STARTUP_REQUIRED_ENV_VARS.filter((name) => !isSet(env, name));
}
