// Cliente HTTP tipado de Cobros y conciliacion (N4, migracion 117). 404 o `disponible: false` (base sin migrar) = VozNoDisponibleError y la
// pantalla muestra un estado honesto; un 503 de lectura es una caida pasajera (error con Reintentar). Nunca inventa cifras. La regla (alcance, destino de la importacion, sin datos de clientes) vive en el servidor.
import type { CampoLiquidacion, ErrorRenglon, LoteLiquidacion, MapeoLiquidacion, Plataforma, RenglonLiquidacionSql, ResumenCobros } from "@atiende/domain-restaurantes";
import { pedir, pedirLecturaConBandera, VozNoDisponibleError } from "./voz-client.ts";

export type { CampoLiquidacion, LoteLiquidacion, MapeoLiquidacion, Plataforma, ResumenCobros };
export const PLATAFORMAS_COBRO: readonly Plataforma[] = ["uber_eats", "rappi", "didi"];
/** Nombres de marca: iguales en los dos idiomas (no son texto de interfaz). */
export const NOMBRE_PLATAFORMA: Readonly<Record<Plataforma, string>> = { uber_eats: "Uber Eats", rappi: "Rappi", didi: "DiDi" };
export const CAMPOS_MAPEO: readonly CampoLiquidacion[] = ["fecha", "pedidoExterno", "bruto", "comision", "ajustes", "neto"];

export interface CobrosVista extends ResumenCobros {
  readonly alcance: "sucursal" | "cuenta";
  readonly sucursales: readonly { readonly propertyId: string; readonly nombre: string }[];
}

const base = (apiBaseUrl: string, propertyId: string) => `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/cobros`;

export async function fetchCobros(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  consulta: { readonly desde: string; readonly hasta: string; readonly alcance: "sucursal" | "cuenta" },
): Promise<CobrosVista> {
  const q = new URLSearchParams({ desde: consulta.desde, hasta: consulta.hasta, alcance: consulta.alcance });
  const w = await pedirLecturaConBandera<{ disponible: boolean } & Partial<CobrosVista>>(fetchImpl, `${base(apiBaseUrl, propertyId)}?${q.toString()}`, token);
  if (w.disponible === false) throw new VozNoDisponibleError(503);
  return w as CobrosVista;
}

export async function fetchLotes(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<readonly LoteLiquidacion[]> {
  const w = await pedirLecturaConBandera<{ disponible: boolean; lotes?: LoteLiquidacion[] }>(fetchImpl, `${base(apiBaseUrl, propertyId)}/liquidaciones`, token);
  if (w.disponible === false) throw new VozNoDisponibleError(503);
  return w.lotes ?? [];
}

export interface CuerpoLiquidacion {
  readonly orgSlug: string;
  readonly propertyId: string;
  readonly plataforma: Plataforma;
  readonly archivoNombre: string;
  readonly contenido: string;
  readonly mapeo?: MapeoLiquidacion;
}

export interface VistaPreviaLiquidacion {
  readonly ok: true;
  readonly organizacion: { readonly id: string; readonly nombre: string; readonly slug: string };
  readonly sucursal: { readonly propertyId: string; readonly nombre: string };
  readonly plataforma: Plataforma;
  readonly encabezados: readonly string[];
  readonly mapeo: MapeoLiquidacion;
  readonly aceptados: number;
  readonly rechazados: number;
  readonly errores: readonly ErrorRenglon[];
  readonly periodoDesde: string | null;
  readonly periodoHasta: string | null;
  readonly totales: { readonly bruto: number; readonly comision: number; readonly ajustes: number; readonly neto: number };
  readonly muestra: readonly RenglonLiquidacionSql[];
  readonly huella: string;
}

export interface ImportacionLiquidacion {
  readonly ok: true;
  readonly loteId: string;
  readonly creado: boolean;
  readonly filas: number;
  readonly rechazados: number;
}

export async function vistaPreviaLiquidacion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, cuerpo: CuerpoLiquidacion): Promise<VistaPreviaLiquidacion> {
  return pedir<VistaPreviaLiquidacion>(fetchImpl, `${base(apiBaseUrl, propertyId)}/liquidaciones/vista-previa`, token, { method: "POST", body: cuerpo });
}

export async function importarLiquidacion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, cuerpo: CuerpoLiquidacion): Promise<ImportacionLiquidacion> {
  return pedir<ImportacionLiquidacion>(fetchImpl, `${base(apiBaseUrl, propertyId)}/liquidaciones`, token, { method: "POST", body: cuerpo });
}
