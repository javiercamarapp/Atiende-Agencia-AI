// Cliente del enlace de seguimiento (migracion 220). La lectura publica manda el codigo en el cuerpo, sin sesion ni cookies; 404 = el seguimiento termino
// (el servidor no dice si vencio, se entrego o nunca existio). Lo del equipo usa la sesion del panel.
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../../lib/authed-fetch.ts";
import { restaurantesAuthContext } from "../dashboard-client.ts";
import { MapasError } from "../mapas-client.ts";
import type { Coordenada, Lectura } from "../mapas-client.ts";

export type PasoSeguimiento = "recibido" | "preparando" | "en_camino";

export interface Seguimiento {
  readonly restaurante: string;
  readonly sucursalNombre: string | null;
  readonly paso: PasoSeguimiento;
  readonly conProblema: boolean;
  readonly recibidoAt: string;
  readonly salioAt: string | null;
  readonly llegadaEstimadaAt: string | null;
  readonly venceAt: string;
  readonly sucursal: Coordenada | null;
  readonly destino: (Coordenada & { readonly aproximado: boolean }) | null;
  /** El repartidor atiende otra entrega: no llega ninguna posición. */
  readonly otraEntrega: boolean;
  readonly repartidor: { readonly nombre: string | null; readonly ubicacion: (Coordenada & { readonly rumbo: number | null; readonly recordedAt: string; readonly antiguedadS: number }) | null } | null;
  readonly demostracion: boolean;
}

export type RespuestaSeguimiento = { readonly fin: true } | { readonly fin: false; readonly seguimiento: Seguimiento };

export async function fetchSeguimiento(fetchImpl: typeof fetch, apiBaseUrl: string, codigo: string, signal?: AbortSignal): Promise<Lectura<RespuestaSeguimiento>> {
  const res = await fetchImpl(`${apiBaseUrl}/v1/seguimiento`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ codigo }),
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (res.status === 404) return { estado: "ok", datos: { fin: true } };
  if (!res.ok) throw new MapasError(`HTTP ${res.status}`, res.status);
  return { estado: "ok", datos: { fin: false, seguimiento: (await res.json()) as Seguimiento } };
}

export interface EstadoEnlace {
  readonly disponible: boolean;
  readonly vigentes: number;
  readonly venceAt: string | null;
}

async function delEquipo<T>(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string, method: "GET" | "POST" | "DELETE"): Promise<T> {
  const url = `${apiBaseUrl}/v1/restaurantes/${encodeURIComponent(propertyId)}/admin/mapas/pedidos/${encodeURIComponent(orderId)}/seguimiento`;
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), restaurantesAuthContext(), token, (tk) => fetchImpl(url, { method, headers: { authorization: `Bearer ${tk}` } }));
  const cuerpo = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !cuerpo) throw new MapasError(cuerpo?.message ?? `HTTP ${res.status}`, res.status);
  return cuerpo;
}

export async function leerEnlaceSeguimiento(f: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<EstadoEnlace> {
  const r = await delEquipo<{ disponible?: boolean; vigentes?: number; venceAt?: string | null }>(f, apiBaseUrl, token, propertyId, orderId, "GET");
  return { disponible: r.disponible !== false, vigentes: r.vigentes ?? 0, venceAt: r.venceAt ?? null };
}

export function crearEnlaceSeguimiento(f: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<{ readonly codigo: string; readonly venceAt: string; readonly vigentes: number }> {
  return delEquipo(f, apiBaseUrl, token, propertyId, orderId, "POST");
}

export function desactivarEnlacesSeguimiento(f: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<{ readonly revocados: number }> {
  return delEquipo(f, apiBaseUrl, token, propertyId, orderId, "DELETE");
}

export const urlSeguimiento = (origen: string, codigo: string): string => `${origen}/seguir/${codigo}`;

const ORDEN = ["recibido", "preparando", "en_camino", "entregado"] as const;
export type EstadoPaso = "hecho" | "actual" | "falta";

/** Los cuatro pasos. «Entregado» nunca sale hecho: al entregar, el enlace deja de responder. */
export function pasosSeguimiento(paso: PasoSeguimiento): readonly { readonly id: (typeof ORDEN)[number]; readonly estado: EstadoPaso }[] {
  const actual = ORDEN.indexOf(paso);
  return ORDEN.map((id, i) => ({ id, estado: i < actual ? "hecho" : i === actual ? "actual" : "falta" }));
}

/** Después de esto la posición es la última conocida, no la de ahora: la moto se atenúa y ya no se cuentan minutos. */
export const POSICION_VIEJA_S = 120;

export type Llegada =
  | { readonly tipo: "minutos"; readonly minutos: number }
  | { readonly tipo: "hora"; readonly iso: string }
  | { readonly tipo: "retraso"; readonly iso: string }
  | { readonly tipo: "sin_dato" };

/**
 * Llegada que se puede sostener con datos: por la ruta (distancia por calle y velocidad vista) solo si la posición es de hace menos de 2 minutos (el
 * servidor solo la manda cuando este pedido es la siguiente parada); si no, la hora que dio el restaurante; si no hay ninguna, se dice. Con un destino que es el centro de la colonia no se cuentan
 * minutos (misma regla que el panel): la ruta no termina en su puerta. `segundosDesdeConsulta` envejece la posición si el sondeo falla.
 */
export function llegadaDe(s: Pick<Seguimiento, "llegadaEstimadaAt" | "repartidor" | "demostracion" | "destino">, segundosPorRuta: number | null, ahoraMs: number, segundosDesdeConsulta = 0): Llegada {
  const antiguedad = (s.repartidor?.ubicacion?.antiguedadS ?? Infinity) + segundosDesdeConsulta;
  const conRuta = !s.demostracion && s.destino?.aproximado === false && antiguedad <= POSICION_VIEJA_S && segundosPorRuta !== null;
  if (conRuta) return { tipo: "minutos", minutos: Math.max(1, Math.ceil((segundosPorRuta - antiguedad) / 60)) };
  const ms = s.llegadaEstimadaAt ? Date.parse(s.llegadaEstimadaAt) : Number.NaN;
  if (Number.isNaN(ms)) return { tipo: "sin_dato" };
  return { tipo: ms >= ahoraMs ? "hora" : "retraso", iso: s.llegadaEstimadaAt! };
}
