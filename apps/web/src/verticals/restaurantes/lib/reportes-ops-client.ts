// Cliente de las paginas «ops» (migracion 116): Indicadores de operacion, metas, Solicitudes y matriz de Disponibilidad por sucursal.
// Rutas reales en apps/api/src/routes/verticals/restaurantes/reportes-ops.ts; la edicion de la matriz usa catalog-client y autopiloto-client.
import { fetchJson, sendJson } from "./admin-client.ts";

export type ClaveIndicador = "cancelacion" | "queja" | "demora";

export interface IndicadorOperacion {
  readonly clave: ClaveIndicador;
  readonly valor: number | null;
  readonly numerador: number;
  readonly denominador: number;
  readonly anterior: number | null;
  readonly meta: number | null;
  readonly cumpleMeta: boolean | null;
}

export interface MetasOperacion {
  readonly metaCancelacionPct: number | null;
  readonly metaQuejaPct: number | null;
  readonly metaDemoraPct: number | null;
}

export type IndicadoresOperacion =
  | { readonly disponible: false; readonly motivo: string }
  | {
      readonly disponible: true;
      readonly periodo: { readonly desde: string; readonly hasta: string };
      readonly anterior: { readonly desde: string; readonly hasta: string };
      readonly zonaHoraria: string;
      readonly indicadores: readonly IndicadorOperacion[];
      readonly canceladosSinProducto: number;
      readonly pedidos: number;
      readonly pedidosAnterior: number;
      readonly preparacion: { readonly minutos: number | null; readonly anterior: number | null; readonly muestras: number };
      readonly productos: { readonly disponibles: number; readonly agotados: number; readonly agotadosHoy: number };
      readonly metas: MetasOperacion | null;
      readonly puedeEditarMetas: boolean;
    };

export type TipoSolicitud = "importacion_clientes" | "importacion_softrestaurant" | "importacion_menu" | "cierre" | "exportacion";
export const TIPOS_SOLICITUD: readonly TipoSolicitud[] = ["importacion_clientes", "importacion_softrestaurant", "importacion_menu", "cierre", "exportacion"];

export interface Solicitud {
  readonly id: string;
  readonly tipo: TipoSolicitud;
  readonly accion: string;
  readonly estado: "completada" | "con_rechazos" | "aplicada" | "reemplazada";
  readonly origen: "staff" | "sistema";
  readonly actorNombre: string | null;
  readonly propertyId: string | null;
  readonly sucursal: string | null;
  readonly detalle: string | null;
  readonly creadaAt: string;
}

export type ListaSolicitudes = { readonly disponible: false; readonly motivo: string; readonly items: readonly Solicitud[] } | { readonly disponible: true; readonly items: readonly Solicitud[] };

export interface CeldaMatriz {
  readonly productoId: string;
  readonly sucursalId: string;
  readonly precio: number;
  readonly disponible: boolean;
  readonly agotadoHasta: string | null;
}

export type MatrizDisponibilidad =
  | { readonly disponible: false; readonly motivo: string }
  | {
      readonly disponible: true;
      readonly sucursales: readonly { readonly id: string; readonly nombre: string }[];
      readonly productos: readonly { readonly id: string; readonly nombre: string; readonly categoria: string | null; readonly precioBase: number }[];
      readonly celdas: readonly CeldaMatriz[];
      readonly puedeEditar: boolean;
    };

const base = (apiBaseUrl: string, propertyId: string) => `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin`;

export function fetchIndicadoresOperacion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, periodo: { desde: string; hasta: string } | null): Promise<IndicadoresOperacion> {
  const q = periodo ? `?desde=${encodeURIComponent(periodo.desde)}&hasta=${encodeURIComponent(periodo.hasta)}` : "";
  return fetchJson(fetchImpl, `${base(apiBaseUrl, propertyId)}/kpis/operacion${q}`, token);
}

export async function guardarMetasOperacion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, metas: MetasOperacion): Promise<MetasOperacion> {
  const r = await sendJson<{ metas: MetasOperacion }>(fetchImpl, `${base(apiBaseUrl, propertyId)}/kpis/operacion/metas`, token, "PUT", metas);
  return r.metas;
}

export function fetchSolicitudes(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, tipo: TipoSolicitud | null): Promise<ListaSolicitudes> {
  return fetchJson(fetchImpl, `${base(apiBaseUrl, propertyId)}/solicitudes${tipo ? `?tipo=${tipo}` : ""}`, token);
}

export function fetchMatrizDisponibilidad(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<MatrizDisponibilidad> {
  return fetchJson(fetchImpl, `${base(apiBaseUrl, propertyId)}/catalogo/matriz`, token);
}

/** Restar dias a una fecha YYYY-MM-DD (para los atajos de periodo). */
export function restarDias(fecha: string, dias: number): string {
  const ms = Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 1, Number(fecha.slice(8, 10))) - dias * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Texto de un campo de meta -> numero valido (0-100, un decimal), `null` si esta vacio, o `undefined` si es invalido. */
export function leerMeta(texto: string): number | null | undefined {
  const limpio = texto.trim().replace(",", ".");
  if (limpio === "") return null;
  if (!/^\d{1,3}(\.\d)?$/.test(limpio)) return undefined;
  const n = Number(limpio);
  return n >= 0 && n <= 100 ? n : undefined;
}
