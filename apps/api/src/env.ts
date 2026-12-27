// Configuración leída de variables de entorno — los paquetes de dominio/auth nunca leen
// `process.env` directamente, para quedar testeables sin variables globales.
import { esVersionGraphValida } from "@atiende/whatsapp-gateway";

export interface ApiEnv {
  readonly jwtSecret: string;
  readonly accessTokenTtlSeconds: number;
  readonly refreshTokenTtlSeconds: number;
  /** Secreto compartido de plataforma para las Server Tools de voz (header `x-atiende-tool-secret`): en restaurantes, solo el camino de
   * compatibilidad y la emisión del token por llamada (docs/VOZ-PM.md). */
  readonly voiceToolSecret: string;
  /** Endurecimiento de voz (restaurantes): `true` = las herramientas de voz SOLO aceptan el token por
   * llamada; los secretos (global legado o por sucursal) quedan limitados a emitir ese token. Opcional:
   * ausente/false conserva el camino legado para no romper integraciones existentes. */
  readonly voiceRequireCallToken?: boolean;
  /** Login del repartidor por celular + codigo de WhatsApp (docs/LOGIN-CHOFER-WHATSAPP.md). Lo abre la aprobacion de la plantilla `codigo_acceso` en Meta; `LOGIN_CHOFER_WHATSAPP=false` lo apaga. */
  readonly loginChoferWhatsapp?: boolean;
  /** Solo pruebas: piso de tiempo de respuesta de `POST /auth/login-telefono/solicitar` (nunca se lee del entorno; en produccion rige el valor fijo). */
  readonly loginChoferPisoMs?: number;
  readonly whatsappVerifyToken: string;
  readonly whatsappAppSecret: string;
  /** Token de acceso real de la Meta App de plataforma para ENVIAR mensajes de
   *  WhatsApp vía Graph API (`Authorization: Bearer`, ver
   *  @atiende/whatsapp-gateway::MetaGraphWhatsAppClient) — a diferencia de
   *  `whatsappVerifyToken`/`whatsappAppSecret` (verificación del webhook
   *  ENTRANTE), esta es la pieza que faltaba para el envío SALIENTE real. `null`
   *  cuando no está configurada (mismo criterio honesto que `googleOAuth`): la
   *  ruta `POST /internal/whatsapp/dispatch` responde 503 explícito, nunca finge
   *  un envío sin ella. */
  readonly whatsappAccessToken: string | null;
  /** R-27: nombres de las plantillas HSM de WhatsApp que el operador declaro APROBADAS por Meta
   *  (`WHATSAPP_APPROVED_TEMPLATES`, lista separada por comas). Solo esas se envian como `type: "template"`;
   *  vacia/ausente = todo sale como texto libre (comportamiento anterior). OPCIONAL: ningun fixture la exige. */
  readonly whatsappApprovedTemplates?: readonly string[];
  /** Version de Graph API para ENVIAR por WhatsApp (`WHATSAPP_GRAPH_API_VERSION`, formato `v23.0`). `null`/ausente = el default del cliente
   *  (`DEFAULT_GRAPH_API_VERSION`). Un valor con otra forma se ignora con una advertencia. OPCIONAL: ningun fixture la exige. */
  readonly whatsappGraphApiVersion?: string | null;
  /** Id de la Meta App (`META_APP_ID`): la usan la verificacion de solo lectura y el alta por Embedded Signup. `null` si no existe. OPCIONAL. */
  readonly metaAppId?: string | null;
  /** WABA de la plataforma (`WHATSAPP_WABA_IDS`, lista separada por comas). Vacia si no existe. OPCIONAL. */
  readonly whatsappWabaIds?: readonly string[];
  /** Id de configuracion de Embedded Signup v4 (`WHATSAPP_ES_CONFIG_ID`). `null` si no existe. OPCIONAL. */
  readonly whatsappEsConfigId?: string | null;
  /** Alta autoservicio: id del usuario de sistema de la PLATAFORMA en el Business Manager (`WHATSAPP_SYSTEM_USER_ID`), al que Embedded
   *  Signup le da acceso MANAGE sobre el WABA del restaurante para que la plataforma envie con su token de siempre. `null` si no existe. OPCIONAL. */
  readonly whatsappSystemUserId?: string | null;
  /** Interruptor de Embedded Signup (`WHATSAPP_EMBEDDED_SIGNUP=true`). Apagado (default) = el panel dice «no disponible aún». OPCIONAL. */
  readonly whatsappEmbeddedSignup?: boolean;
  /** Llave AES-256 (32 bytes en base64) de las credenciales de Meta por organizacion (migracion 0090). Ausente = funcion apagada. */
  readonly whatsappCredentialsKey?: string | null;
  readonly whatsappCredentialsKeyVersion?: number;
  /** Secreto compartido para rutas internas invocadas por un scheduler externo
   * (header `x-atiende-internal-secret`, análogo a CRON_SECRET del origen). */
  readonly internalSecret: string;
  readonly allowedOrigins: readonly string[];
  /**
   * Credenciales OAuth de PLATAFORMA de Google (un solo proyecto OAuth). `null`
   * cuando no están configuradas todavía — las rutas que las usan responden 503 en
   * vez de fallar al arrancar.
   */
  readonly googleOAuth: { readonly clientId: string; readonly clientSecret: string; readonly redirectBaseUrl: string } | null;
  /**
   * "Sign in with Google" para staff (`routes/auth-google.ts`) -- REUTILIZA las
   * mismas credenciales de `googleOAuth` de arriba (un solo proyecto OAuth de
   * Google para toda la plataforma, mismo criterio ya documentado ahí), pero con
   * su PROPIA `redirectUri` (`/auth/google/callback`). Las 4 URLs de Google
   * (`authBaseUrl`/`tokenUrl`/`jwksUrl`/`issuer`) son configurables (no
   * constantes hardcodeadas en la ruta) porque las pruebas de integración las apuntan a un servidor OAuth FALSO local (ver
   * `tests/support/fakeGoogleOAuth.ts`), nunca a la red real.
   */
  readonly googleStaffAuth: { readonly authBaseUrl: string; readonly tokenUrl: string; readonly jwksUrl: string; readonly issuer: string };
  /**
   * Credenciales de plataforma para el dispatcher real de correo (Resend).
   * `apiKey: null` cuando no está configurada todavía (estado real de este
   * entorno de desarrollo) — fail-closed explícito: sin ella, cada job de correo
   * falla al enviarse (nunca finge éxito), mismo criterio honesto que
   * `googleOAuth` de arriba.
   */
  readonly resend: { readonly apiKey: string | null; readonly from: string };
  /** Stripe de la SUSCRIPCIÓN de Atiende a sus clientes (`packages/billing`). `secretKey: null` = sin configurar
   * (503 honesto). `webhookSecret` (`whsec_...`) es un secreto DISTINTO de `secretKey` --
   * Stripe lo emite por separado, uno por endpoint de webhook configurado en el
   * dashboard (Developers -> Webhooks), y NO se rota junto con `secretKey`.
   * Usado por `POST /billing/webhook` (`apps/api/src/routes/billing.ts`) vía
   * `@atiende/billing::verificarFirmaWebhookStripe` -- `null` = webhook sin
   * configurar en este entorno, la ruta responde 503 honesto (mismo criterio
   * que `secretKey` de arriba), NUNCA procesa un evento sin firma verificada. */
  readonly stripe: { readonly secretKey: string | null; readonly webhookSecret: string | null };
  /** Hallazgo de auditoría (invitación de staff sin canal de envío real) —
   * origen público real de la app (`apps/web`) para armar el enlace de
   * activación que va DENTRO del correo de invitación (`/aceptar-invitacion?
   * token=...`, ver apps/web/src/App.tsx). Default razonable de este entorno
   * de desarrollo (mismo dominio `.ai` que ya usa `resend.from` arriba) —
   * ninguna ruta lo requiere (`requireEnv`) porque el correo sigue siendo
   * best-effort: un `appBaseUrl` de desarrollo nunca debe tumbar la creación
   * real de la invitación (ver admin-staff.ts). */
  readonly appBaseUrl: string;
  /** MFA obligatoria del superadmin: con `true`, las acciones sensibles exigen un
   *  step-up verificado AUNQUE el superadmin no haya enrolado todavia (en ese caso
   *  responden 403 `mfa_enrollment_required`) y fallan cerrado si la migracion de
   *  MFA no esta aplicada. Sin ella (default), el step-up solo se exige a quien ya
   *  tiene un factor activo -- ningun flujo actual se rompe antes de enrolar.
   *  OPCIONAL: los fixtures de tests no necesitan declararla. */
  readonly superadminMfaRequired?: boolean;
  /** `true` en el ambiente de PRODUCCION (`VERCEL_ENV=production`, o `NODE_ENV=production` si no hay `VERCEL_ENV`). Con el, el step-up
   *  de las acciones sensibles FALLA CERRADO (503) si falta el puerto de 2FA o su migracion, en vez de dejar pasar. OPCIONAL: ausente
   *  = desarrollo/pruebas (se conserva el comportamiento anterior: sin 2FA disponible no se exige nada). */
  readonly production?: boolean;
  /** Material de llave para cifrar el secreto TOTP en reposo (>= 16 caracteres).
   *  Sin ella se deriva de `jwtSecret` (HKDF con etiqueta propia) -- rotar
   *  JWT_SECRET entonces invalida los factores enrolados (hay que re-enrolar), por
   *  eso se recomienda una llave dedicada. OPCIONAL. */
  readonly mfaEncryptionKey?: string;
  /**
   * Credenciales de los proveedores LLM directos que `production/llm-gateway.ts`
   * usa para construir el `LlmGateway` real (ver ese archivo para el detalle del wiring).
   * DELIBERADAMENTE opcionales (nunca `requireEnv`): si un proveedor no tiene
   * TANTO su API key COMO su modelo configurados, ese proveedor simplemente no
   * entra a la escalera -- nunca se inventa un modelo por defecto (adivinar un
   * id de modelo sería fingir una integración que nadie confirmó). Si NINGÚN
   * proveedor queda configurado, `buildProductionLlmGateway` devuelve
   * `undefined` y `production/deps.ts` cae en el mismo `notProductionReady`
   * explícito de siempre -- fail-closed, nunca silencioso.
   */
  /**
   * Backend propio de voz de restaurantes (migración 025). DELIBERADAMENTE opcionales y `?`
   * (nunca `requireEnv`): sin `GEMINI_API_KEY` el adaptador de Gemini no emite sesiones y las
   * rutas de preview responden 503 "voz no configurada"; sin `VOICE_PREVIEW_TOKEN_SECRET` (mínimo
   * 16 caracteres) tampoco se firma el token efímero de preview. Nunca se inventa un valor.
   */
  readonly geminiApiKey?: string | null;
  /** `DEEPGRAM_API_KEY` (STT y TTS de la cascada v2). La usa el worker de voz; aqui solo alimenta el estado honesto de la escalera del panel. Opcional: nunca se inventa. */
  readonly deepgramApiKey?: string | null;
  /** `VOZ_CASCADA_V2_HABILITADA`: interruptor de la cascada v2 (apagado por omision); aqui solo alimenta el estado honesto del panel. */
  readonly cascadaV2Habilitada?: boolean;
  readonly voicePreviewTokenSecret?: string | null;
  readonly llmProviders: {
    /** PROVEEDOR PRIMARIO Y UNICO POR DEFECTO: OpenRouter (`providers/openrouter.ts`). Basta la llave:
     * los modelos por rol salen de la tabla versionada de `production/llm-models.ts` (defaults
     * seguros) y `modelsJson` (variable LLM_MODELS_JSON) los sobreescribe sin redeploy de codigo.
     * `countryOfResidence` es `null` salvo que el operador confirme la ruta real (ver nota de
     * RESIDENCIA en el proveedor); `zdr` activa `provider.zdr` en todas las rutas (requiere habilitar
     * Zero Data Retention en la cuenta de OpenRouter). `sharedBreaker` es el Redis de Upstash para
     * compartir el circuit breaker entre instancias (null = breaker en memoria por instancia). */
    readonly openrouter: {
      readonly apiKey: string;
      readonly countryOfResidence: string | null;
      readonly modelsJson: string | null;
      readonly zdr: boolean;
      readonly sharedBreaker: { readonly url: string; readonly token: string } | null;
      /** Entorno de despliegue (`production`, `preview`, `development`...) que prefija las claves del
       * breaker compartido (`cb:<entorno>:<proveedor>`) para que preview/desarrollo no abran el breaker
       * de produccion cuando comparten el mismo Redis. Opcional: sin el, claves `cb:<proveedor>`. */
      readonly breakerEnv?: string;
    } | null;
    /** LEGADO: integracion directa con OpenAI (`providers/openai.ts`). Solo se usa si NO hay llave de
     * OpenRouter. El proveedor directo de Anthropic se retiro: los modelos Anthropic pasan por
     * OpenRouter (docs/LLM-GATEWAY.md). */
    readonly openai: { readonly apiKey: string; readonly model: string } | null;
  };
}

function requireEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`Falta la variable de entorno ${name}`);
  return value;
}

/** Nombre de entorno apto para una clave de Redis (minusculas, [a-z0-9_-]); `development` si falta. */
export function breakerEnvName(raw: string | undefined): string {
  const clean = (raw ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return clean.length > 0 ? clean.slice(0, 32) : "development";
}

/** `WHATSAPP_GRAPH_API_VERSION`: devuelve la version si cumple `^v\d{2}\.0$`; si no, `null` con una advertencia (nunca rompe el arranque ni imprime el valor). */
export function parseGraphApiVersion(raw: string | undefined): string | null {
  const valor = raw?.trim();
  if (!valor) return null;
  if (esVersionGraphValida(valor)) return valor;
  console.warn("WHATSAPP_GRAPH_API_VERSION ignorada: se espera el formato v23.0; se usa la version por defecto del cliente.");
  return null;
}

export function loadApiEnv(): ApiEnv {
  return {
    jwtSecret: requireEnv("JWT_SECRET"),
    production: (process.env.VERCEL_ENV || process.env.NODE_ENV) === "production",
    superadminMfaRequired: ["1", "true"].includes((process.env.SUPERADMIN_MFA_REQUIRED ?? "").toLowerCase()),
    mfaEncryptionKey: process.env.SUPERADMIN_MFA_ENCRYPTION_KEY || undefined,
    accessTokenTtlSeconds: Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
    refreshTokenTtlSeconds: Number(process.env.REFRESH_TOKEN_TTL_SECONDS ?? 60 * 60 * 24 * 30),
    voiceToolSecret: requireEnv("VOICE_TOOL_SECRET"),
    voiceRequireCallToken: process.env.VOICE_REQUIRE_CALL_TOKEN === "true",
    loginChoferWhatsapp: process.env.LOGIN_CHOFER_WHATSAPP !== "false",
    whatsappVerifyToken: requireEnv("WHATSAPP_VERIFY_TOKEN"),
    whatsappAppSecret: requireEnv("WHATSAPP_APP_SECRET"),
    whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? null,
    whatsappApprovedTemplates: (process.env.WHATSAPP_APPROVED_TEMPLATES ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    whatsappGraphApiVersion: parseGraphApiVersion(process.env.WHATSAPP_GRAPH_API_VERSION),
    metaAppId: process.env.META_APP_ID?.trim() || null,
    whatsappWabaIds: (process.env.WHATSAPP_WABA_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    whatsappEsConfigId: process.env.WHATSAPP_ES_CONFIG_ID?.trim() || null,
    whatsappSystemUserId: process.env.WHATSAPP_SYSTEM_USER_ID?.trim() || null,
    whatsappEmbeddedSignup: process.env.WHATSAPP_EMBEDDED_SIGNUP === "true",
    whatsappCredentialsKey: process.env.WHATSAPP_CREDENTIALS_KEY?.trim() || null,
    whatsappCredentialsKeyVersion: Number(process.env.WHATSAPP_CREDENTIALS_KEY_VERSION ?? 1),
    internalSecret: requireEnv("INTERNAL_SECRET"),
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
    googleOAuth:
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_OAUTH_REDIRECT_BASE_URL
        ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, redirectBaseUrl: process.env.GOOGLE_OAUTH_REDIRECT_BASE_URL }
        : null,
    googleStaffAuth: {
      authBaseUrl: process.env.GOOGLE_STAFF_AUTH_BASE_URL ?? "https://accounts.google.com",
      tokenUrl: process.env.GOOGLE_STAFF_TOKEN_URL ?? "https://oauth2.googleapis.com/token",
      jwksUrl: process.env.GOOGLE_STAFF_JWKS_URL ?? "https://www.googleapis.com/oauth2/v3/certs",
      issuer: process.env.GOOGLE_STAFF_ISSUER ?? "https://accounts.google.com",
    },
    resend: { apiKey: process.env.RESEND_API_KEY ?? null, from: process.env.RESEND_FROM_EMAIL ?? "atiende <notificaciones@atiende.ai>" },
    stripe: { secretKey: process.env.STRIPE_SECRET_KEY ?? null, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? null },
    appBaseUrl: (process.env.APP_BASE_URL ?? "https://app.atiende.ai").replace(/\/+$/, ""),
    geminiApiKey: process.env.GEMINI_API_KEY || null,
    deepgramApiKey: process.env.DEEPGRAM_API_KEY || null,
    cascadaV2Habilitada: ["1", "true", "si", "sí"].includes((process.env.VOZ_CASCADA_V2_HABILITADA ?? "").trim().toLowerCase()),
    voicePreviewTokenSecret: process.env.VOICE_PREVIEW_TOKEN_SECRET || null,
    llmProviders: {
      openrouter: process.env.OPENROUTER_API_KEY
        ? {
            apiKey: process.env.OPENROUTER_API_KEY,
            countryOfResidence: process.env.OPENROUTER_COUNTRY_OF_RESIDENCE ?? null,
            modelsJson: process.env.LLM_MODELS_JSON || null,
            zdr: ["1", "true"].includes((process.env.OPENROUTER_ZDR ?? "").toLowerCase()),
            sharedBreaker:
              process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
                ? { url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN }
                : null,
            breakerEnv: breakerEnvName(process.env.VERCEL_ENV || process.env.NODE_ENV),
          }
        : null,
      openai:
        process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL
          ? { apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL }
          : null,
    },
  };
}
