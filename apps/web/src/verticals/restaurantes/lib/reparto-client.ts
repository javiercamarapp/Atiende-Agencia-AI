// Cliente de reparto fase 1 (migracion 119; rutas en apps/api/src/routes/verticals/restaurantes/admin-reparto.ts). Sin la 119 las lecturas responden
// 200 `{disponible:false}` y aqui se vuelve `{estado:"no_disponible"}`; las escrituras responden 503 y se lanza RepartoError con el mensaje del servidor.
// `fetchImpl` inyectado (pruebas en entorno node).
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../../lib/authed-fetch.ts";
import { restaurantesAuthContext } from "../dashboard-client.ts";

export class RepartoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type LecturaReparto<T> = { readonly estado: "ok"; readonly datos: T } | { readonly estado: "no_disponible" };

export interface ConfigReparto {
  readonly mensajeDatosCompletos: boolean;
  readonly desempateSegundos: number;
  readonly sinRepartidorMin: number;
  readonly noSalioMin: number;
  readonly vigilanciaActiva: boolean;
  readonly agenteSinRespuestaMin: number;
  readonly sinPedidosMin: number;
  readonly escalarTrasMin: number | null;
  readonly escalarTrasIntentos: number | null;
}

export interface RepartidorExterno {
  readonly id: string;
  readonly nombre: string;
  readonly telefono: string;
  readonly proveedor: string | null;
  readonly activo: boolean;
}

export interface AsignacionReparto {
  readonly repartidorExternoId: string | null;
  readonly nombre: string;
  readonly telefono: string;
  readonly primeraAsignacionAt: string;
  readonly asignadoAt: string;
  readonly desempateHasta: string;
}

export interface RepartoPedido {
  readonly mensaje: string;
  readonly datosCompletos: boolean;
  readonly asignacion: AsignacionReparto | null;
  readonly admiteRepartidor: boolean;
}

export interface MetricasReparto {
  readonly pedidos: readonly { readonly orderId: string; readonly folio: number | null; readonly asignacionMin: number | null; readonly salidaMin: number | null }[];
  readonly promedioAsignacionMin: number | null;
  readonly promedioSalidaMin: number | null;
  readonly dias: number;
}

export type EstadoVigilancia = "sin_canal" | "pausada" | "ok" | "alerta";

export interface VigilanciaAgente {
  readonly estado: EstadoVigilancia;
  readonly pendientesAtrasados: number;
  readonly ultimoMensajeAt: string | null;
  readonly ultimaRespuestaAt: string | null;
  readonly ultimoPedidoAt: string | null;
  readonly agenteSinRespuestaMin: number;
}

function raiz(apiBaseUrl: string, propertyId: string): string {
  return `${apiBaseUrl.replace(/\/$/, "")}/v1/restaurantes/${encodeURIComponent(propertyId)}/admin/reparto`;
}

async function pedir(fetchImpl: typeof fetch, url: string, token: string, init?: { readonly method: string; readonly body?: unknown }, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), restaurantesAuthContext(), token, (tk) =>
    fetchImpl(url, {
      method: init?.method ?? "GET",
      headers: { authorization: `Bearer ${tk}`, ...(init?.body === undefined ? {} : { "content-type": "application/json" }) },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal,
    }),
  );
  const cuerpo = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new RepartoError(typeof cuerpo?.["message"] === "string" ? cuerpo["message"] : `HTTP ${res.status}`, res.status);
  if (!cuerpo) throw new RepartoError("respuesta vacia", res.status);
  return cuerpo;
}

async function leer<T>(fetchImpl: typeof fetch, url: string, token: string, signal?: AbortSignal): Promise<LecturaReparto<T>> {
  const cuerpo = await pedir(fetchImpl, url, token, undefined, signal);
  if (cuerpo["disponible"] === false) return { estado: "no_disponible" };
  return { estado: "ok", datos: cuerpo as unknown as T };
}

export function fetchConfigReparto(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, signal?: AbortSignal) {
  return leer<ConfigReparto>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/config`, token, signal);
}

export async function guardarConfigReparto(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, config: ConfigReparto): Promise<ConfigReparto> {
  return (await pedir(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/config`, token, { method: "PUT", body: config })) as unknown as ConfigReparto;
}

export async function fetchRepartidoresExternos(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, signal?: AbortSignal): Promise<LecturaReparto<readonly RepartidorExterno[]>> {
  const r = await leer<{ readonly repartidores: readonly RepartidorExterno[] }>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/repartidores-externos`, token, signal);
  return r.estado === "ok" ? { estado: "ok", datos: r.datos.repartidores } : r;
}

export async function guardarRepartidorExterno(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  r: { readonly id?: string; readonly nombre: string; readonly telefono: string; readonly proveedor: string | null; readonly activo: boolean },
): Promise<string> {
  const cuerpo = await pedir(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/repartidores-externos`, token, { method: "POST", body: r });
  return String(cuerpo["id"] ?? "");
}

export function fetchRepartoPedido(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string, signal?: AbortSignal) {
  return leer<RepartoPedido>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/pedidos/${encodeURIComponent(orderId)}`, token, signal);
}

export async function asignarRepartidorExterno(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  orderId: string,
  repartidor: { readonly repartidorExternoId: string } | { readonly nombre: string; readonly telefono: string },
): Promise<{ readonly resultado: "asignado" | "reasignado" | "sin_cambio"; readonly asignacion: AsignacionReparto }> {
  const cuerpo = await pedir(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/pedidos/${encodeURIComponent(orderId)}/asignar`, token, { method: "POST", body: repartidor });
  return cuerpo as unknown as { readonly resultado: "asignado" | "reasignado" | "sin_cambio"; readonly asignacion: AsignacionReparto };
}

export async function liberarRepartidorExterno(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<boolean> {
  const cuerpo = await pedir(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/pedidos/${encodeURIComponent(orderId)}/asignacion`, token, { method: "DELETE" });
  return cuerpo["liberado"] === true;
}

export function fetchMetricasReparto(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, dias: number, signal?: AbortSignal) {
  return leer<MetricasReparto>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/metricas?dias=${dias}`, token, signal);
}

export function fetchVigilanciaAgente(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, signal?: AbortSignal) {
  return leer<VigilanciaAgente>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/vigilancia`, token, signal);
}
