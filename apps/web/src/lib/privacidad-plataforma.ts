// Tipos, etiquetas y cliente HTTP de la privacidad de plataforma (PL-13): solicitudes ARCO unificadas,
// retencion por organizacion, bloqueo y registro de purgas y aviso versionado. Backend:
// apps/api/src/routes/superadmin-privacidad.ts (/superadmin/privacidad/*) y
// apps/api/src/routes/privacidad-org.ts (/v1/privacidad/*). Documentacion operativa, NO asesoria legal.
import { etiquetasTraducidas, localeActivo, traductorActivo } from "@atiende/ui";
import type { StatusTone } from "@atiende/ui";
import { superadminComercial } from "@atiende/ui/i18n/superadmin/comercial";

const t = traductorActivo(superadminComercial);

export type EstadoPlazo = "vencida" | "por_vencer" | "en_plazo" | "sin_plazo" | "cerrada";

export interface SolicitudArcoPlataforma {
  readonly organizacionId?: string;
  readonly organizacion?: string | null;
  readonly vertical: string;
  readonly id: string;
  readonly referencia: string;
  readonly derecho: string;
  readonly canal: string;
  readonly estado: string;
  readonly estadoOriginal: string;
  readonly abiertaEnMs: number;
  readonly respuestaVenceEnMs: number | null;
  readonly ejecucionVenceEnMs: number | null;
  readonly resueltaEnMs: number | null;
  readonly abierta: boolean;
  readonly plazo: { readonly estado: EstadoPlazo; readonly diasRestantes: number | null; readonly venceEnMs: number | null };
}

export interface PurgaRegistro {
  readonly seq: number;
  readonly organizacionId?: string | null;
  readonly organizacion?: string | null;
  readonly claseDato: string;
  readonly estado: string;
  readonly retencionDias: number | null;
  readonly corteEnMs: number | null;
  readonly filasAfectadas: number;
  readonly filasAnonimizadas: number;
  readonly filasProtegidas: number;
  readonly motivoBloqueo: string | null;
  readonly ocurrioEnMs: number;
}

export interface PlazosReferencia {
  readonly respuestaDias: number;
  readonly ejecucionDias: number;
  readonly porVencerDias: number;
}

export const DERECHO_ETIQUETA: Readonly<Record<string, string>> = etiquetasTraducidas(["acceso", "rectificacion", "cancelacion", "oposicion"] as const, (k) => `superadmin.comercial.priv.derecho.${k}` as const, superadminComercial);

export const VERTICAL_ETIQUETA: Readonly<Record<string, string>> = { restaurantes: "Restaurantes" };

export const ESTADO_ARCO_ETIQUETA: Readonly<Record<string, string>> = etiquetasTraducidas(["por_confirmar", "abierta", "en_proceso", "bloqueada", "resuelta", "rechazada", "cerrada"] as const, (k) => `superadmin.comercial.priv.estado.${k}` as const, superadminComercial);

export const PLAZO_ETIQUETA: Readonly<Record<EstadoPlazo, string>> = etiquetasTraducidas(["vencida", "por_vencer", "en_plazo", "sin_plazo", "cerrada"] as const, (k) => `superadmin.comercial.priv.plazo.${k}` as const, superadminComercial);

export const PLAZO_TONO: Readonly<Record<EstadoPlazo, StatusTone>> = { vencida: "danger", por_vencer: "warning", en_plazo: "success", sin_plazo: "neutral", cerrada: "neutral" };

export const PURGA_ETIQUETA: Readonly<Record<string, string>> = etiquetasTraducidas(["ok", "simulacion", "bloqueada", "sin_ejecutor"] as const, (k) => `superadmin.comercial.priv.purga.${k}` as const, superadminComercial);

export const PURGA_TONO: Readonly<Record<string, StatusTone>> = { ok: "success", simulacion: "info", bloqueada: "warning", sin_ejecutor: "neutral" };

export const CLASE_DATO_ETIQUETA: Readonly<Record<string, string>> = {
  restaurantes_whatsapp_conversaciones: "Conversaciones de WhatsApp (restaurantes)",
  restaurantes_voz_transcripciones: "Transcripciones de voz (restaurantes)",
};

export const ORIGEN_ETIQUETA: Readonly<Record<string, string>> = { organizacion: "Política de la organización", vertical: "Configuración del vertical", defecto: "Valor por defecto" };

/** "vence en 3 días", "venció hace 2 días", "vence hoy". */
export function textoPlazo(plazo: SolicitudArcoPlataforma["plazo"]): string {
  if (plazo.estado === "cerrada") return "—";
  if (plazo.diasRestantes === null) return t("superadmin.comercial.priv.sinPlazoReg");
  if (plazo.estado === "vencida") return plazo.diasRestantes === 0 ? t("superadmin.comercial.priv.vencioHoy") : t("superadmin.comercial.priv.vencio", { count: Math.abs(plazo.diasRestantes) });
  if (plazo.diasRestantes === 0) return t("superadmin.comercial.priv.venceHoy");
  return t("superadmin.comercial.priv.vence", { count: plazo.diasRestantes });
}

export function fechaMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  return new Date(ms).toLocaleDateString(localeActivo(), { day: "numeric", month: "short", year: "numeric" });
}

export function etiquetaClase(clase: string | null): string {
  if (clase === null) return "Todas las clases";
  return CLASE_DATO_ETIQUETA[clase] ?? clase;
}

/** GET/PUT/POST/DELETE con bearer; devuelve el JSON o lanza con el mensaje de la API. */
export async function llamarJson<T>(fetchImpl: typeof fetch, url: string, token: string, init: { readonly method?: string; readonly body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  let body: string | undefined;
  if (init.body !== undefined) {
    body = JSON.stringify(init.body);
    headers["content-type"] = "application/json";
  }
  const res = await fetchImpl(url, { method: init.method ?? "GET", headers, ...(body !== undefined ? { body } : {}) });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(err?.message ?? t("superadmin.comercial.errSolicitud"));
  }
  return (await res.json()) as T;
}
