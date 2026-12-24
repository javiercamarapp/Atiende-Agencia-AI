// MetaGraphWhatsAppClient — adaptador de producción REAL sobre la Cloud API de
// WhatsApp Business de Meta. Formato estable documentado por Meta desde hace años:
//   POST https://graph.facebook.com/v{version}/{phone_number_id}/messages
//   Authorization: Bearer {WHATSAPP_ACCESS_TOKEN}
//   { messaging_product: "whatsapp", to, type: "text"|"interactive", ... }
//
// Este archivo NUNCA se ejercita contra la red real en tests de este monorepo — los
// tests usan `FakeWhatsAppGraphClient` (fake-graph-client.ts) o inyectan un
// `fetchImpl` falso aquí mismo. Ningún test ni build de este cambio usa un
// WHATSAPP_ACCESS_TOKEN real (ver README.md de este paquete).
//
// Plantillas HSM (rubro 17 de la auditoria, R-27): la politica de Meta exige una plantilla PRE-APROBADA para
// cualquier mensaje que el negocio inicia fuera de la ventana de 24 h (p. ej. el aviso de estado de un pedido de
// voz/web, sin ningun mensaje previo del cliente). `OutboundWhatsAppMessagePayload.template` (../types.ts) lleva
// nombre/idioma/variables y `buildRequestBody` arma `type: "template"` SOLO si el operador declaro esa plantilla
// como aprobada (`approvedTemplates`, variable `WHATSAPP_APPROVED_TEMPLATES` en apps/api). Sin esa declaracion
// (el default) el mensaje sale como texto libre -- el comportamiento anterior: dentro de la ventana de 24 h se
// entrega y fuera Meta lo rechaza con un 4xx de negocio que el dispatcher marca `dead`, nunca `sent` fingido.
// Crear y aprobar la plantilla en el Business Manager de Meta sigue siendo un paso externo (ver README).
import { WhatsAppConfigError, WhatsAppInvalidPayloadError, WhatsAppSendError } from "../errors.ts";
import { DOCUMENT_FILENAME_PATTERN, esUrlHttpsPublica } from "../types.ts";
import type { EnviadoComo, OutboundTemplate, OutboundWhatsAppMessagePayload, WhatsAppGraphClient, WhatsAppSendResult } from "../types.ts";

/** Versión de Graph API por defecto — estable, sin fecha de retiro anunciada al
 *  momento de escribir esto. Sobreescribible vía opción/env sin tocar código. */
export const DEFAULT_GRAPH_API_VERSION = "v21.0";

/** Límite real de Graph API para mensajes interactivos tipo "button". */
export const MAX_INTERACTIVE_BUTTONS = 3;
/** Límite real de Graph API para el título de un botón de respuesta rápida. */
export const MAX_BUTTON_TITLE_LENGTH = 20;
/** Límite real de Graph API para el id de un botón de respuesta rápida. */
export const MAX_BUTTON_ID_LENGTH = 256;

/** Límite real de Graph API para el cuerpo de un mensaje de texto (R11-12b). Más largo = 400 no reintentable; se rechaza ANTES de la red con un error explicado. */
export const MAX_TEXT_BODY_LENGTH = 4096;

export interface MetaGraphWhatsAppClientOptions {
  /** `WHATSAPP_ACCESS_TOKEN` — token de acceso permanente/de sistema de la Meta App
   *  de plataforma (mismo secreto compartido que `WHATSAPP_APP_SECRET`/
   *  `WHATSAPP_VERIFY_TOKEN`, ver apps/api/src/env.ts). Requerido: este cliente
   *  jamás finge un envío sin él (falla explícito en el constructor, fail-closed). */
  readonly accessToken: string;
  readonly apiVersion?: string;
  /** Inyectable para tests — nunca se usa `fetch` global directo en producción
   *  tampoco (mismo criterio testeable que el resto del monorepo), pero el default
   *  real SÍ es el `fetch` global de Node 22+. */
  readonly fetchImpl?: typeof fetch;
  /** Solo para tests (evita tocar `graph.facebook.com` incluso con un fetch real
   *  apuntado a un servidor de prueba local). Default: `https://graph.facebook.com`. */
  readonly baseUrl?: string;
  /** Nombres de las plantillas HSM que el operador declaro APROBADAS por Meta. Solo un mensaje cuya
   *  `template.name` este aqui se envia como `type: "template"`; el resto cae a texto libre. Default: ninguna. */
  readonly approvedTemplates?: Iterable<string>;
}

interface GraphApiErrorBody {
  readonly error?: { readonly message?: string; readonly type?: string; readonly code?: number };
}

interface GraphApiSuccessBody {
  readonly messages?: readonly { readonly id: string }[];
}

/** Cuerpo `type: "template"` de la Cloud API: variables del cuerpo como `parameters` de tipo texto, en orden. */
function buildTemplateBody(to: string, template: OutboundTemplate): Record<string, unknown> {
  return {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: template.name,
      language: { code: template.language },
      ...(template.params.length > 0 || template.codigoBoton
        ? {
            components: [
              ...(template.params.length > 0 ? [{ type: "body", parameters: template.params.map((text) => ({ type: "text", text })) }] : []),
              ...(template.codigoBoton ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: template.codigoBoton }] }] : []),
            ],
          }
        : {}),
    },
  };
}

function buildRequestBody(message: OutboundWhatsAppMessagePayload, approvedTemplates: ReadonlySet<string>): Record<string, unknown> {
  if (message.soloPlantilla === true) {
    // Mensaje solo-plantilla (codigo de acceso): o sale como plantilla APROBADA o no sale. Sin degradar a texto, botones ni documento.
    if (!message.template || message.documento || message.solicitarUbicacion === true || (message.buttons && message.buttons.length > 0)) {
      throw new WhatsAppInvalidPayloadError("mensaje solo-plantilla sin plantilla valida");
    }
    if (message.templateApproved !== true && !approvedTemplates.has(message.template.name)) {
      throw new WhatsAppInvalidPayloadError("plantilla_no_aprobada");
    }
    return buildTemplateBody(message.to, message.template);
  }
  if (message.documento) {
    const d = message.documento;
    if ((message.buttons && message.buttons.length > 0) || message.template || message.solicitarUbicacion === true) {
      throw new WhatsAppInvalidPayloadError("el documento no se combina con botones, plantilla ni solicitud de ubicacion");
    }
    if (!esUrlHttpsPublica(d.url)) throw new WhatsAppInvalidPayloadError("el documento exige un enlace https publico de hasta 2048 caracteres");
    if (!DOCUMENT_FILENAME_PATTERN.test(d.filename)) throw new WhatsAppInvalidPayloadError("el nombre del documento debe terminar en .pdf (1-240 caracteres, sin barras ni saltos de linea)");
    if (message.body.length === 0 || message.body.length > 1024) throw new WhatsAppInvalidPayloadError("el pie del documento debe medir de 1 a 1024 caracteres");
    return {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.to,
      type: "document",
      document: { link: d.url, filename: d.filename, caption: message.body },
    };
  }
  if (message.solicitarUbicacion === true) {
    if ((message.buttons && message.buttons.length > 0) || message.template) {
      throw new WhatsAppInvalidPayloadError("la solicitud de ubicacion no se combina con botones ni plantilla");
    }
    if (message.body.length === 0 || message.body.length > 1024) {
      throw new WhatsAppInvalidPayloadError("el texto de la solicitud de ubicacion debe medir de 1 a 1024 caracteres");
    }
    return {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.to,
      type: "interactive",
      interactive: { type: "location_request_message", body: { text: message.body }, action: { name: "send_location" } },
    };
  }
  if (message.template && (message.templateApproved === true || approvedTemplates.has(message.template.name))) {
    return buildTemplateBody(message.to, message.template);
  }
  if (message.buttons && message.buttons.length > 0) {
    if (message.buttons.length > MAX_INTERACTIVE_BUTTONS) {
      throw new WhatsAppInvalidPayloadError(`WhatsApp Graph API acepta máximo ${MAX_INTERACTIVE_BUTTONS} botones, se recibieron ${message.buttons.length}`);
    }
    const normalized = message.buttons.map((button, i) => (typeof button === "string" ? { id: `btn_${i}`, title: button } : button));
    for (const { id, title } of normalized) {
      if (title.length === 0 || title.length > MAX_BUTTON_TITLE_LENGTH) {
        throw new WhatsAppInvalidPayloadError(`título de botón inválido (1-${MAX_BUTTON_TITLE_LENGTH} caracteres): "${title}"`);
      }
      if (id.length === 0 || id.length > MAX_BUTTON_ID_LENGTH) {
        throw new WhatsAppInvalidPayloadError(`id de botón inválido (1-${MAX_BUTTON_ID_LENGTH} caracteres): "${id}"`);
      }
    }
    if (new Set(normalized.map((b) => b.id)).size !== normalized.length) {
      throw new WhatsAppInvalidPayloadError("ids de botón repetidos: Graph API exige ids únicos por mensaje");
    }
    return {
      messaging_product: "whatsapp",
      to: message.to,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: message.body },
        action: { buttons: normalized.map(({ id, title }) => ({ type: "reply", reply: { id, title } })) },
      },
    };
  }
  if (message.body.length > MAX_TEXT_BODY_LENGTH) {
    throw new WhatsAppInvalidPayloadError(`el texto mide ${message.body.length} caracteres y Graph API acepta máximo ${MAX_TEXT_BODY_LENGTH}: debe dividirse antes de encolarse`);
  }
  return { messaging_product: "whatsapp", to: message.to, type: "text", text: { body: message.body, preview_url: false } };
}

/** Codigos de Graph API de «no pude traer o procesar el archivo»: 131052 (descarga del medio), 131053 (subida del medio), 131055/131056 no aplican; ademas los de forma. */
const CODIGOS_DE_MEDIO = new Set([100, 131008, 131009, 131052, 131053]);

/** `true` si el mensaje era un documento y Meta lo rechazo por el ARCHIVO o su forma (4xx no reintentable): se degrada UNA vez a texto con el enlace. */
function esRechazoDeDocumento(body: Record<string, unknown>, err: unknown): boolean {
  if (body.type !== "document") return false;
  if (!(err instanceof WhatsAppSendError) || err.retryable) return false;
  const info = err.info;
  return info?.httpStatus !== undefined && info.httpStatus >= 400 && info.httpStatus < 500 && info.graphCode !== undefined && CODIGOS_DE_MEDIO.has(info.graphCode);
}

/** Tipo real del cuerpo que se mando a Meta (para explicar despues un fallo de entrega). El documento no tiene valor propio (ver `EnviadoComo`): devuelve `undefined`. */
function enviadoComoDe(body: Record<string, unknown>): EnviadoComo | undefined {
  if (body.type === "document") return undefined;
  if (body.type === "template") return "plantilla";
  if (body.type === "interactive") {
    const tipo = (body.interactive as { type?: unknown } | undefined)?.type;
    return tipo === "location_request_message" ? "ubicacion" : "botones";
  }
  return "texto";
}

/** Codigos de Graph API que dicen «la FORMA del mensaje no vale» (100 = parametro invalido, 131008 = falta un parametro, 131009 = valor de parametro invalido). */
const CODIGOS_DE_FORMATO = new Set([100, 131008, 131009]);

/** `true` si el mensaje era de botones, Meta lo rechazo por su forma (4xx) y no es un fallo de proveedor: se reintenta UNA vez como texto. */
function esRechazoDeFormatoDeBotones(body: Record<string, unknown>, err: unknown): boolean {
  if (body.type !== "interactive" || (body.interactive as { type?: unknown } | undefined)?.type !== "button") return false;
  if (!(err instanceof WhatsAppSendError) || err.retryable) return false;
  const info = err.info;
  return info?.httpStatus !== undefined && info.httpStatus >= 400 && info.httpStatus < 500 && info.graphCode !== undefined && CODIGOS_DE_FORMATO.has(info.graphCode);
}

/** Tope de cada envio a Graph API. El drenado inline corre dentro de la transaccion del turno (funcion de 60 s): un Meta colgado no puede retenerla. */
export const ENVIO_META_TIMEOUT_MS = 8_000;
/** Prefijo del motivo (`error_class` del outbox) de un envio cuyo resultado se desconoce. */
export const MOTIVO_ENVIO_INCIERTO = "envio_incierto";

function esTiempoAgotado(err: unknown): boolean {
  const nombre = (err as { name?: unknown } | null)?.name;
  return nombre === "TimeoutError" || nombre === "AbortError";
}

export class MetaGraphWhatsAppClient implements WhatsAppGraphClient {
  private readonly accessToken: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly approvedTemplates: ReadonlySet<string>;

  constructor(opts: MetaGraphWhatsAppClientOptions) {
    if (!opts.accessToken || opts.accessToken.trim().length === 0) {
      // Fail-closed en el constructor: nunca se construye un cliente "medio
      // configurado" que finja poder enviar y falle recién al primer request real.
      throw new WhatsAppConfigError("MetaGraphWhatsAppClient requiere WHATSAPP_ACCESS_TOKEN — sin él no hay integración real, nunca se finge un envío.");
    }
    this.accessToken = opts.accessToken;
    this.apiVersion = opts.apiVersion ?? DEFAULT_GRAPH_API_VERSION;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = opts.baseUrl ?? "https://graph.facebook.com";
    this.approvedTemplates = new Set(opts.approvedTemplates ?? []);
  }

  async sendMessage(message: OutboundWhatsAppMessagePayload): Promise<WhatsAppSendResult> {
    if (!message.to || !message.phoneNumberId || !message.body) {
      throw new WhatsAppInvalidPayloadError("mensaje saliente incompleto: faltan to/phoneNumberId/body");
    }

    const body = buildRequestBody(message, this.approvedTemplates);
    const url = `${this.baseUrl}/${this.apiVersion}/${message.phoneNumberId}/messages`;
    try {
      const enviadoComo = enviadoComoDe(body);
      return { providerMessageId: await this.post(url, body), ...(enviadoComo ? { enviadoComo } : {}) };
    } catch (err) {
      // Degradacion a texto del documento: si Meta no puede traer el PDF (enlace caido, tipo no valido) el cliente recibe el pie con el enlace en vez de quedarse sin menu.
      if (message.documento && esRechazoDeDocumento(body, err)) {
        const enlace = message.documento.fallbackUrl && esUrlHttpsPublica(message.documento.fallbackUrl) ? message.documento.fallbackUrl : message.documento.url;
        const texto = { messaging_product: "whatsapp", to: message.to, type: "text", text: { body: `${message.body}\n${enlace}`.slice(0, 4096), preview_url: true } };
        return { providerMessageId: await this.post(url, texto), enviadoComo: "texto" };
      }
      // Degradacion a texto (B03): si Meta rechaza un mensaje de botones por su FORMA (parametro invalido: cuerpo de mas de 1024 caracteres, canal o version que no admite
      // interactivos), el cliente recibe el mismo texto sin botones en vez de quedarse sin respuesta. Solo para esos codigos de formato: un numero invalido, el token o
      // un fallo transitorio siguen su camino (reintento / dead) sin duplicar la llamada.
      if (esRechazoDeFormatoDeBotones(body, err)) {
        const texto = { messaging_product: "whatsapp", to: message.to, type: "text", text: { body: message.body, preview_url: false } };
        return { providerMessageId: await this.post(url, texto), enviadoComo: "texto" };
      }
      throw err;
    }
  }

  /**
   * Marca como LEIDO el mensaje del cliente y muestra «escribiendo...» (Cloud API: `status: "read"` + `typing_indicator`; Meta lo quita al enviar la
   * respuesta o a los ~25 s). Lo usa el turno asincrono del webhook de restaurantes: el 200 a Meta sale antes del turno y el cliente debe ver que se le
   * atiende. Best-effort para quien llama: lanza ante cualquier fallo (sin el token ni el cuerpo de Meta en el mensaje) y quien llama lo ignora.
   * Tope de 3 s: nunca debe comerse el tiempo del turno.
   */
  async marcarLeidoYEscribiendo(a: { readonly phoneNumberId: string; readonly messageId: string }): Promise<void> {
    if (!a.phoneNumberId || !a.messageId) throw new WhatsAppInvalidPayloadError("indicador de escritura incompleto: faltan phoneNumberId/messageId");
    const url = `${this.baseUrl}/${this.apiVersion}/${a.phoneNumberId}/messages`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.accessToken}` },
        body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: a.messageId, typing_indicator: { type: "text" } }),
        signal: AbortSignal.timeout(3_000),
      });
    } catch {
      throw new WhatsAppSendError("fallo de red al marcar leido / escribiendo", true, { proveedor: true });
    }
    if (!response.ok) throw new WhatsAppSendError(`Graph API respondió ${response.status} al marcar leido / escribiendo`, response.status === 429 || response.status >= 500, { proveedor: false, httpStatus: response.status });
  }

  /** POST a Graph API; devuelve el id del mensaje o lanza `WhatsAppSendError` clasificado (reintentable o no). */
  private async post(url: string, body: Record<string, unknown>): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.accessToken}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(ENVIO_META_TIMEOUT_MS),
      });
    } catch (err) {
      // Tope agotado sin respuesta: la peticion salio y Meta pudo haberla aceptado. Graph API no tiene llave de idempotencia, asi que reintentar a ciegas
      // duplicaria el mensaje al cliente: resultado INCIERTO, no reintentable (mismo criterio que un 2xx sin id). Queda `dead` con este motivo y una
      // persona decide si lo reenvia (superadmin -> Operacion -> Salud).
      if (esTiempoAgotado(err)) throw new WhatsAppSendError(`${MOTIVO_ENVIO_INCIERTO}: Graph API no respondio en ${ENVIO_META_TIMEOUT_MS} ms`, false, { proveedor: true, incierto: true });
      // Fallo de red (DNS, conexión rechazada) — siempre reintentable,
      // nunca es culpa del mensaje en sí.
      throw new WhatsAppSendError(`fallo de red al llamar Graph API: ${err instanceof Error ? err.message : String(err)}`, true, { proveedor: true });
    }

    if (!response.ok) {
      let parsed: GraphApiErrorBody | null = null;
      try {
        parsed = (await response.json()) as GraphApiErrorBody;
      } catch {
        /* body no era JSON válido, se reporta solo el status */
      }
      const detail = parsed?.error?.message ?? "(sin detalle)";
      // 429 (rate limit) y 5xx son transitorios del lado de Meta — reintentables.
      // 4xx de negocio (número inválido, plantilla no aprobada, token revocado,
      // etc.) son errores permanentes de ESTE mensaje/configuración — reintentar
      // sin cambiar nada solo repite el mismo error, así que se marca no
      // reintentable (el dispatcher lo manda a `dead` de inmediato).
      const retryable = response.status === 429 || response.status >= 500;
      const graphCode = typeof parsed?.error?.code === "number" ? parsed.error.code : undefined;
      // Solo cuenta como falla del PROVEEDOR (base de la alerta de proveedor caido) lo que no es culpa del mensaje: 429, 5xx y el token invalido (190).
      // Un 4xx causado por el mensaje (numero invalido, parametro de plantilla malo) no es proveedor caido: se informa httpStatus/graphCode sin la marca.
      const proveedor = retryable || graphCode === 190;
      throw new WhatsAppSendError(`Graph API respondió ${response.status}: ${detail}`, retryable, { proveedor, httpStatus: response.status, ...(graphCode !== undefined ? { graphCode } : {}) });
    }

    let success: GraphApiSuccessBody;
    try {
      success = (await response.json()) as GraphApiSuccessBody;
    } catch (err) {
      throw new WhatsAppSendError(`Graph API respondió 2xx con body no-JSON: ${err instanceof Error ? err.message : String(err)}`, false);
    }

    const providerMessageId = success.messages?.[0]?.id;
    if (!providerMessageId) {
      // Un 2xx sin id de mensaje es una respuesta rara/inesperada de Meta — no se
      // finge éxito sin evidencia real de que el mensaje se aceptó.
      throw new WhatsAppSendError("Graph API respondió 2xx sin messages[0].id", false);
    }
    return providerMessageId;
  }
}
