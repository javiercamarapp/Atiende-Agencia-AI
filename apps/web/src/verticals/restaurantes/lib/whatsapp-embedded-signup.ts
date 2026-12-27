// WhatsApp Embedded Signup (Meta) del lado del navegador: carga el SDK de Facebook, abre el flujo con el `config_id` de la plataforma
// y junta lo que Meta devuelve (`code` de FB.login + `waba_id`/`phone_number_id` del mensaje WA_EMBEDDED_SIGNUP). El servidor
// (apps/api/src/routes/verticals/restaurantes/whatsapp-embedded-signup.ts) hace el canje y el registro: aqui nunca hay tokens.
import { fetchJson, sendJson } from "./admin-client.ts";

export interface ConfigEmbeddedSignup {
  readonly disponible: boolean;
  /** La cuenta usa un solo número para todas sus sucursales: no se conecta por sucursal. Ausente en una API anterior. */
  readonly numeroDeCuenta?: boolean;
  /** Solo al pedir la conexión de toda la cuenta: cada sucursal conecta su propio número. */
  readonly numeroPorSucursal?: boolean;
  readonly faltantes: readonly string[];
  readonly appId: string | null;
  readonly configId: string | null;
  readonly graphApiVersion: string;
}

export interface ResultadoEmbeddedSignup {
  readonly phoneNumberId: string;
  readonly numero: string | null;
  readonly nombreVerificado: string | null;
  /** PIN de verificacion en dos pasos que se fijo al registrar el numero: se muestra UNA vez. `null` si el numero sigue en la app del celular. */
  readonly pin: string | null;
  readonly coexistencia?: boolean;
  /** `en_revision` = los mensajes del catalogo se mandaron solos a Meta. */
  readonly mensajes?: "en_revision" | "no_disponible";
}

/** Lo que entrega el flujo de Meta. En coexistencia puede venir solo la cuenta: el servidor averigua el numero. */
export interface DatosEmbeddedSignup {
  readonly wabaId: string;
  readonly phoneNumberId: string | null;
  /** El dueño eligió seguir usando el número en la app WhatsApp Business del celular. */
  readonly appDelCelular: boolean;
}

export interface AvancePlantillas {
  readonly conectada: boolean;
  readonly total: number;
  readonly aprobados: number;
  readonly enRevision: number;
  readonly conProblema: number;
}

/** `branchId` null = el número de toda la cuenta. */
function ruta(apiBaseUrl: string, propertyId: string, branchId: string | null): string {
  return `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/config/${branchId === null ? "" : `sucursales/${branchId}/`}whatsapp/embedded-signup`;
}

export function fetchAvancePlantillas(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<AvancePlantillas> {
  return fetchJson(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/config/whatsapp/plantillas`, token);
}

export function fetchConfigEmbeddedSignup(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, branchId: string | null): Promise<ConfigEmbeddedSignup> {
  return fetchJson(fetchImpl, ruta(apiBaseUrl, propertyId, branchId), token);
}

export function conectarEmbeddedSignup(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  branchId: string | null,
  datos: { readonly code: string } & DatosEmbeddedSignup,
): Promise<ResultadoEmbeddedSignup> {
  return sendJson(fetchImpl, ruta(apiBaseUrl, propertyId, branchId), token, "POST", datos);
}

export type MotivoFalloMeta = "sdk" | "cancelado" | "sinAutorizacion" | "sinRespuesta";

/** Por que no se completo el flujo en el navegador: la pantalla lo traduce. */
export class ErrorConexionMeta extends Error {
  constructor(readonly motivo: MotivoFalloMeta) {
    super(motivo);
    this.name = "ErrorConexionMeta";
  }
}

interface FbSdk {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(cb: (r: { authResponse?: { code?: string } | null }) => void, opts: Record<string, unknown>): void;
}

declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_URL = "https://connect.facebook.net/es_LA/sdk.js";

/** Carga el SDK una sola vez. */
export function cargarSdkFacebook(appId: string, version: string): Promise<FbSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      if (!window.FB) return reject(new ErrorConexionMeta("sdk"));
      window.FB.init({ appId, autoLogAppEvents: false, xfbml: false, version });
      resolve(window.FB);
    };
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.async = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => reject(new ErrorConexionMeta("sdk"));
    document.body.appendChild(s);
  });
}

/** Solo ventanas de Meta (https://facebook.com o un subdominio) pueden mandar el resultado del flujo. */
export function esOrigenMeta(origin: string): boolean {
  return /^https:\/\/([a-z0-9-]+\.)?facebook\.com$/.test(origin);
}

/** Mensaje `WA_EMBEDDED_SIGNUP` de la ventana de Meta: solo se acepta de un origen de facebook.com. */
export function leerMensajeEmbeddedSignup(ev: { origin: string; data: unknown }): DatosEmbeddedSignup | "cancelado" | null {
  if (!esOrigenMeta(ev.origin)) return null;
  let d: unknown = ev.data;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch {
      return null;
    }
  }
  const o = d as { type?: unknown; event?: unknown; data?: { waba_id?: unknown; phone_number_id?: unknown } } | null;
  if (!o || o.type !== "WA_EMBEDDED_SIGNUP") return null;
  if (o.event === "CANCEL" || o.event === "ERROR") return "cancelado";
  const wabaId = o.data?.waba_id;
  const phoneNumberId = o.data?.phone_number_id;
  if (typeof wabaId !== "string") return null;
  return { wabaId, phoneNumberId: typeof phoneNumberId === "string" ? phoneNumberId : null, appDelCelular: o.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" };
}

/** Espera, ya con la autorización, a que la ventana de Meta diga qué cuenta se eligió (el código dura 5 minutos). */
const ESPERA_CUENTA_MS = 20_000;

/** Abre el flujo de Meta y resuelve con code + ids (o lanza si el dueño cancela). */
export async function correrEmbeddedSignup(cfg: { readonly appId: string; readonly configId: string; readonly graphApiVersion: string }): Promise<{ code: string } & DatosEmbeddedSignup> {
  const fb = await cargarSdkFacebook(cfg.appId, cfg.graphApiVersion);
  return new Promise((resolve, reject) => {
    let ids: DatosEmbeddedSignup | null = null;
    let code: string | null = null;
    let espera: ReturnType<typeof setTimeout> | undefined;
    const cerrar = () => {
      clearTimeout(espera);
      window.removeEventListener("message", oir);
    };
    const fallar = (motivo: MotivoFalloMeta) => {
      cerrar();
      reject(new ErrorConexionMeta(motivo));
    };
    const terminar = () => {
      if (!ids || !code) return;
      cerrar();
      resolve({ code, ...ids });
    };
    const oir = (ev: MessageEvent) => {
      // Origen verificado aqui mismo (y otra vez en leerMensajeEmbeddedSignup): solo ventanas de Meta.
      if (!/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/.test(ev.origin)) return;
      const r = leerMensajeEmbeddedSignup(ev);
      if (r === "cancelado") fallar("cancelado");
      else if (r) {
        ids = r;
        terminar();
      }
    };
    window.addEventListener("message", oir);
    fb.login(
      (resp) => {
        const c = resp.authResponse?.code;
        if (!c) return fallar("sinAutorizacion");
        code = c;
        espera = setTimeout(() => fallar("sinRespuesta"), ESPERA_CUENTA_MS);
        terminar();
      },
      {
        config_id: cfg.configId,
        response_type: "code",
        override_default_response_type: true,
        // Con este `featureType` la misma ventana admite un número nuevo o uno que ya se usa en la app WhatsApp Business del celular (coexistencia).
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      },
    );
  });
}
