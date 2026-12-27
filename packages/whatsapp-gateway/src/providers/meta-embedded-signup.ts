// WhatsApp Embedded Signup (Meta): el restaurante conecta SU numero desde el panel. El navegador corre el flujo de Meta (SDK de
// Facebook, `config_id`) y devuelve un `code` de un solo uso + `waba_id` + `phone_number_id`; este cliente hace, del lado del
// servidor, los pasos documentados por Meta para un Tech Provider:
//   1) canjear el `code` por el token de integracion del negocio (`/oauth/access_token`, con el App Secret);
//   2) comprobar que el `phone_number_id` pertenece a ese WABA (`/{waba}/phone_numbers`);
//   3) dar acceso al usuario de sistema de la PLATAFORMA sobre el WABA (`/{waba}/assigned_users`, tarea MANAGE): asi la plataforma
//      envia con su token de siempre (`WHATSAPP_ACCESS_TOKEN`) y NO guarda tokens de clientes;
//   4) suscribir la app a los webhooks del WABA (`/{waba}/subscribed_apps`);
//   5) registrar el numero en la Cloud API con un PIN de verificacion en dos pasos (`/{phone}/register`). Se OMITE con un numero que se sigue usando en la app
//      WhatsApp Business del celular («coexistencia»): ya esta registrado y Meta pide saltar este paso
//      (.../embedded-signup/onboarding-business-app-users, consultado el 26-dic-2026).
// En coexistencia no se pide la sincronizacion de contactos ni de historial (`/{phone}/smb_app_data`): la plataforma no usa esos datos.
// El token del negocio vive SOLO en memoria durante esta llamada: nunca se devuelve, se guarda ni se registra. Todo mensaje de error
// pasa por `redactarSecretos` (token exacto, `Bearer`, `access_token=`, `client_secret=`, cadenas `EA...`).
import { redactarSecretos } from "./meta-graph-reader.ts";

export type PasoEmbeddedSignup = "canje" | "numeros" | "asignar_usuario" | "suscribir" | "registrar";

export class EmbeddedSignupError extends Error {
  readonly paso: PasoEmbeddedSignup;
  readonly httpStatus: number | undefined;
  readonly graphCode: number | undefined;
  constructor(paso: PasoEmbeddedSignup, message: string, info: { readonly httpStatus?: number; readonly graphCode?: number } = {}) {
    super(message);
    this.name = "EmbeddedSignupError";
    this.paso = paso;
    this.httpStatus = info.httpStatus;
    this.graphCode = info.graphCode;
  }
}

export interface MetaEmbeddedSignupClientOptions {
  readonly appId: string;
  readonly appSecret: string;
  readonly apiVersion?: string;
  readonly fetchImpl?: typeof fetch;
  /** Solo pruebas. Default `https://graph.facebook.com`. */
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

export interface NumeroWaba {
  readonly id: string;
  readonly displayPhoneNumber: string | null;
  readonly verifiedName: string | null;
  /** El numero se usa en la app WhatsApp Business del celular. */
  readonly enAppDelCelular: boolean;
}

export interface ConexionEmbeddedSignup {
  readonly phoneNumberId: string;
  readonly wabaId: string;
  readonly displayPhoneNumber: string | null;
  readonly verifiedName: string | null;
  /** Coexistencia: el numero sigue en la app del celular y NO se registro con PIN. */
  readonly coexistencia: boolean;
}

const ID_RE = /^\d{5,32}$/;

export class MetaEmbeddedSignupClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: MetaEmbeddedSignupClientOptions) {
    if (!opts.appId || !opts.appSecret) throw new Error("MetaEmbeddedSignupClient: falta appId o appSecret.");
    this.base = `${opts.baseUrl ?? "https://graph.facebook.com"}/${opts.apiVersion ?? "v21.0"}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async pedir<T>(paso: PasoEmbeddedSignup, url: string, init: RequestInit, token?: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000) });
    } catch (err) {
      throw new EmbeddedSignupError(paso, redactarSecretos(`error de red con Meta: ${err instanceof Error ? err.message : String(err)}`, token));
    }
    const texto = await res.text().catch(() => "");
    let cuerpo: unknown = null;
    try {
      cuerpo = texto ? JSON.parse(texto) : null;
    } catch {
      cuerpo = null;
    }
    if (!res.ok) {
      const e = (cuerpo as { error?: { message?: string; code?: number } } | null)?.error;
      const mensaje = redactarSecretos(e?.message ?? `HTTP ${res.status}`, token).slice(0, 300);
      throw new EmbeddedSignupError(paso, mensaje, { httpStatus: res.status, ...(typeof e?.code === "number" ? { graphCode: e.code } : {}) });
    }
    return cuerpo as T;
  }

  /** Paso 1: `code` (un solo uso, minutos de vida) -> token de integracion del negocio. */
  async canjearCodigo(code: string): Promise<string> {
    const url = new URL(`${this.base}/oauth/access_token`);
    url.searchParams.set("client_id", this.opts.appId);
    url.searchParams.set("client_secret", this.opts.appSecret);
    url.searchParams.set("code", code);
    const r = await this.pedir<{ access_token?: unknown }>("canje", url.toString(), { method: "GET" }, this.opts.appSecret);
    if (typeof r?.access_token !== "string" || r.access_token.length < 10) throw new EmbeddedSignupError("canje", "Meta no devolvio un token de integracion.");
    return r.access_token;
  }

  async numerosDelWaba(tokenNegocio: string, wabaId: string): Promise<NumeroWaba[]> {
    const leer = (campos: string) =>
      this.pedir<{ data?: Array<{ id?: unknown; display_phone_number?: unknown; verified_name?: unknown; is_on_biz_app?: unknown }> }>("numeros", `${this.base}/${wabaId}/phone_numbers?fields=${campos}`, { method: "GET", headers: { Authorization: `Bearer ${tokenNegocio}` } }, tokenNegocio);
    const base = "id,display_phone_number,verified_name";
    // Meta documenta `is_on_biz_app` sobre el numero; si esta lista no lo admite (codigo 100) se lee sin el.
    const r = await leer(`${base},is_on_biz_app`).catch((err: unknown) => {
      if (err instanceof EmbeddedSignupError && err.graphCode === 100) return leer(base);
      throw err;
    });
    return (r?.data ?? [])
      .filter((n) => typeof n.id === "string")
      .map((n) => ({
        id: n.id as string,
        displayPhoneNumber: typeof n.display_phone_number === "string" ? n.display_phone_number : null,
        verifiedName: typeof n.verified_name === "string" ? n.verified_name : null,
        enAppDelCelular: n.is_on_biz_app === true,
      }));
  }

  async asignarUsuarioDeSistema(tokenNegocio: string, wabaId: string, systemUserId: string): Promise<void> {
    const url = new URL(`${this.base}/${wabaId}/assigned_users`);
    url.searchParams.set("user", systemUserId);
    url.searchParams.set("tasks", JSON.stringify(["MANAGE"]));
    await this.pedir("asignar_usuario", url.toString(), { method: "POST", headers: { Authorization: `Bearer ${tokenNegocio}` } }, tokenNegocio);
  }

  async suscribirApp(tokenNegocio: string, wabaId: string): Promise<void> {
    await this.pedir("suscribir", `${this.base}/${wabaId}/subscribed_apps`, { method: "POST", headers: { Authorization: `Bearer ${tokenNegocio}` } }, tokenNegocio);
  }

  async registrarNumero(tokenNegocio: string, phoneNumberId: string, pin: string): Promise<void> {
    await this.pedir(
      "registrar",
      `${this.base}/${phoneNumberId}/register`,
      { method: "POST", headers: { Authorization: `Bearer ${tokenNegocio}`, "Content-Type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", pin }) },
      tokenNegocio,
    );
  }

  /** Corre los pasos en orden. `phoneNumberId` null = Meta no dijo cual (pasa en coexistencia): se toma el unico que corresponde. Lanza EmbeddedSignupError
   *  con el paso que fallo (mensaje ya redactado). */
  async conectar(input: { readonly code: string; readonly wabaId: string; readonly phoneNumberId: string | null; readonly appDelCelular?: boolean; readonly systemUserId: string; readonly pin: string }): Promise<ConexionEmbeddedSignup> {
    if (!ID_RE.test(input.wabaId) || (input.phoneNumberId !== null && !ID_RE.test(input.phoneNumberId))) throw new EmbeddedSignupError("numeros", "waba_id o phone_number_id con formato invalido.");
    const token = await this.canjearCodigo(input.code);
    const numeros = await this.numerosDelWaba(token, input.wabaId);
    let candidatos = numeros.filter((n) => input.phoneNumberId === null || n.id === input.phoneNumberId);
    if (input.phoneNumberId === null && candidatos.length > 1 && input.appDelCelular) candidatos = candidatos.filter((n) => n.enAppDelCelular);
    const numero = candidatos[0];
    if (!numero) throw new EmbeddedSignupError("numeros", "El numero elegido no pertenece a la cuenta de WhatsApp Business autorizada.");
    if (candidatos.length > 1) throw new EmbeddedSignupError("numeros", "La cuenta tiene varios numeros y Meta no dijo cual se eligio.");
    const coexistencia = numero.enAppDelCelular || input.appDelCelular === true;
    await this.asignarUsuarioDeSistema(token, input.wabaId, input.systemUserId);
    await this.suscribirApp(token, input.wabaId);
    if (!coexistencia) await this.registrarNumero(token, numero.id, input.pin);
    return { phoneNumberId: numero.id, wabaId: input.wabaId, displayPhoneNumber: numero.displayPhoneNumber, verifiedName: numero.verifiedName, coexistencia };
  }
}
