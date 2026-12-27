// Alta de plantillas en una cuenta de WhatsApp Business: UNICA escritura es `POST /{WABA_ID}/message_templates`. El lector (`meta-graph-reader.ts`) sigue
// siendo de solo lectura. No envia mensajes ni edita o borra plantillas.
//
// Documentacion de Meta (consultada el 26-dic-2026), bajo https://developers.facebook.com/documentation/business-messaging/whatsapp/ :
//   reference/whatsapp-business-account/message-template-api  campos de la peticion y respuesta { id, status, category }
//   templates/overview      hasta 100 altas por hora por cuenta
//   support/error-codes     190/0/3/10/200-299 permisos · 4, 80007, 130429 limites · 2388019 tope de plantillas · 2388040..2388299 formato
// «Ya existe» (codigo 100, subcodigo 2388024) NO esta en esa lista: se reconoce por el subcodigo y, si Meta no lo manda, por su texto. Quien llama ademas lee
// primero las que hay, asi que este caso solo ocurre si dos procesos dan de alta la misma a la vez.
import { DEFAULT_GRAPH_READER_API_VERSION, redactarSecretos } from "./meta-graph-reader.ts";

const ID_RE = /^\d{5,32}$/;
const SUBCODIGO_YA_EXISTE = 2388024;
const CODIGOS_LIMITE = new Set([4, 17, 32, 613, 80007, 80008, 130429]);

/** `limite`: esperar y seguir despues. `permiso`: token o permisos, ninguna otra va a pasar. `rechazada`: Meta no acepta ESTE cuerpo. `transitorio`: red o 5xx. */
export type TipoErrorPlantilla = "limite" | "permiso" | "rechazada" | "transitorio";

export class MetaTemplateError extends Error {
  readonly tipo: TipoErrorPlantilla;
  readonly httpStatus: number | undefined;
  readonly graphCode: number | undefined;
  readonly graphSubcode: number | undefined;
  constructor(tipo: TipoErrorPlantilla, message: string, info: { readonly httpStatus?: number; readonly graphCode?: number; readonly graphSubcode?: number } = {}) {
    super(message);
    this.name = "MetaTemplateError";
    this.tipo = tipo;
    this.httpStatus = info.httpStatus;
    this.graphCode = info.graphCode;
    this.graphSubcode = info.graphSubcode;
  }
}

export interface MetaTemplateClientOptions {
  readonly accessToken: string;
  readonly apiVersion?: string;
  readonly fetchImpl?: typeof fetch;
  /** Solo pruebas. Default `https://graph.facebook.com`. */
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

export interface AltaPlantilla {
  /** `true` = ya habia una con ese nombre e idioma; no se creo nada. */
  readonly yaExistia: boolean;
  /** Estado que devolvio Meta (normalmente PENDING); `null` si ya existia o no lo dijo. */
  readonly estado: string | null;
}

interface CuerpoError {
  readonly error?: { readonly message?: unknown; readonly code?: unknown; readonly error_subcode?: unknown; readonly error_user_title?: unknown; readonly error_user_msg?: unknown; readonly is_transient?: unknown };
}

const numero = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

function clasificar(status: number, code: number | undefined, transitorio: boolean): TipoErrorPlantilla {
  if (status === 429 || (code !== undefined && CODIGOS_LIMITE.has(code))) return "limite";
  if (status === 401 || code === 190 || code === 0 || code === 3 || code === 10 || (code !== undefined && code >= 200 && code <= 299)) return "permiso";
  if (status >= 500 || transitorio || code === 1 || code === 2) return "transitorio";
  return "rechazada";
}

export class MetaTemplateClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: MetaTemplateClientOptions) {
    if (!opts.accessToken.trim()) throw new MetaTemplateError("permiso", "falta el token de Meta");
    this.base = `${opts.baseUrl ?? "https://graph.facebook.com"}/${opts.apiVersion ?? DEFAULT_GRAPH_READER_API_VERSION}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** Manda UNA plantilla a revision. Lanza `MetaTemplateError` (mensaje redactado) si Meta no la acepta. */
  async crear(wabaId: string, cuerpo: object): Promise<AltaPlantilla> {
    if (!ID_RE.test(wabaId)) throw new MetaTemplateError("rechazada", "waba_id con formato invalido");
    const token = this.opts.accessToken;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/${wabaId}/message_templates`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (err) {
      throw new MetaTemplateError("transitorio", redactarSecretos(`error de red con Meta: ${err instanceof Error ? err.message : String(err)}`, token));
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* sin JSON: decide el estado HTTP */
    }
    if (res.ok) {
      const estado = (json as { status?: unknown } | null)?.status;
      return { yaExistia: false, estado: typeof estado === "string" ? estado : null };
    }
    const e = (json as CuerpoError | null)?.error;
    const code = numero(e?.code);
    const subcode = numero(e?.error_subcode);
    const textos = [e?.message, e?.error_user_title, e?.error_user_msg].filter((t): t is string => typeof t === "string");
    if (subcode === SUBCODIGO_YA_EXISTE || (code === 100 && subcode === undefined && textos.some((t) => /already exists|ya existe/i.test(t)))) return { yaExistia: true, estado: null };
    throw new MetaTemplateError(clasificar(res.status, code, e?.is_transient === true), redactarSecretos(textos[0] ?? `HTTP ${res.status}`, token).slice(0, 300), {
      httpStatus: res.status,
      ...(code !== undefined ? { graphCode: code } : {}),
      ...(subcode !== undefined ? { graphSubcode: subcode } : {}),
    });
  }
}
