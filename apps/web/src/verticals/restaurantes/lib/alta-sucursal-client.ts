// Alta y activación de sucursales: apps/api/src/routes/alta-sucursal.ts (por slug de la cuenta) y la copia de menú de admin-branches.ts.
// El servidor decide siempre: permisos (dueño o administrador de toda la cuenta), tope de sucursales y pasos obligatorios.
import { fetchJson, sendJson } from "./admin-client.ts";

export type PasoActivacion = "menu" | "horario" | "zona_de_entrega";

export interface SucursalPorActivar {
  readonly propertyId: string;
  readonly nombre: string;
  /** false = la puso en pausa la plataforma; no se activa desde aquí. */
  readonly seActivaDesdeElPanel: boolean;
  readonly pasos: readonly { readonly id: PasoActivacion; readonly hecho: boolean }[];
}

export interface PorActivar {
  /** false = la base todavía no tiene el alta de sucursales. */
  readonly disponible: boolean;
  readonly sucursales: readonly SucursalPorActivar[];
}

const base = (apiBaseUrl: string, orgSlug: string) => `${apiBaseUrl}/v1/restaurantes/${encodeURIComponent(orgSlug)}/admin/alta-sucursal`;

export async function fetchPorActivar(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string): Promise<PorActivar> {
  const r = await fetchJson<Partial<PorActivar>>(fetchImpl, base(apiBaseUrl, orgSlug), token);
  return { disponible: r.disponible === true, sucursales: Array.isArray(r.sucursales) ? r.sucursales : [] };
}

export async function crearSucursal(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string, datos: { readonly nombre: string; readonly zonaHoraria: string | null }): Promise<{ readonly propertyId: string }> {
  return sendJson<{ propertyId: string }>(fetchImpl, base(apiBaseUrl, orgSlug), token, "POST", datos);
}

export async function activarSucursal(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string, sucursalId: string): Promise<void> {
  await sendJson<unknown>(fetchImpl, `${base(apiBaseUrl, orgSlug)}/${encodeURIComponent(sucursalId)}/activar`, token, "POST");
}

/** Copia a `destinoId` los productos de `origenId` que todavía no tiene. Devuelve cuántos agregó. */
export async function copiarMenu(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, origenId: string, destinoId: string): Promise<number> {
  const r = await sendJson<{ copiados: number }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/sucursales/${encodeURIComponent(destinoId)}/copiar-menu`, token, "POST", { desde: origenId });
  return r.copiados;
}
