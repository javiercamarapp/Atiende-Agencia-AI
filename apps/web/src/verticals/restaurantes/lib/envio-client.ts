// Cliente real de apps/api/src/routes/verticals/restaurantes/admin-envio.ts (migración 115): tarifa de envío por distancia de una
// sucursal (owner/admin) e interruptor «Lluvia» de la sucursal (owner/admin/staff). El servidor (roles, alcance, RLS de la 115) es el
// enforcement real. `disponible: false` = la base todavía no tiene la migración: la pantalla lo dice en vez de fingir un control.
import { fetchJson, sendJson } from "./admin-client.ts";
import type { RenglonTabulador, TarifaEnvio } from "@atiende/domain-restaurantes/tarifa-envio";

export type { RenglonTabulador, TarifaEnvio };

export interface ConfigTarifaEnvio {
  readonly disponible: boolean;
  readonly tarifa: TarifaEnvio | null;
  readonly tabulador: readonly RenglonTabulador[];
}

export interface EstadoLluvia {
  readonly disponible: boolean;
  readonly lloviendo: boolean;
  readonly cambiadaAt: string | null;
  readonly recargoLluvia: number | null;
  readonly conTarifa: boolean;
}

const tarifaUrl = (apiBaseUrl: string, propertyId: string, branchId: string) => `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/config/sucursales/${branchId}/envio`;
const lluviaUrl = (apiBaseUrl: string, propertyId: string) => `${apiBaseUrl}/v1/restaurantes/${propertyId}/operacion/lluvia`;

export function fetchTarifaEnvio(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, branchId: string): Promise<ConfigTarifaEnvio> {
  return fetchJson<ConfigTarifaEnvio>(fetchImpl, tarifaUrl(apiBaseUrl, propertyId, branchId), token);
}

/** `null` quita la tarifa: la sucursal deja de cobrar envío. */
export function updateTarifaEnvio(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, branchId: string, tarifa: TarifaEnvio | null): Promise<ConfigTarifaEnvio> {
  return sendJson<ConfigTarifaEnvio>(fetchImpl, tarifaUrl(apiBaseUrl, propertyId, branchId), token, "PUT", { tarifa });
}

export function fetchLluvia(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<EstadoLluvia> {
  return fetchJson<EstadoLluvia>(fetchImpl, lluviaUrl(apiBaseUrl, propertyId), token);
}

export function updateLluvia(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, lloviendo: boolean): Promise<EstadoLluvia> {
  return sendJson<EstadoLluvia>(fetchImpl, lluviaUrl(apiBaseUrl, propertyId), token, "PUT", { lloviendo });
}
