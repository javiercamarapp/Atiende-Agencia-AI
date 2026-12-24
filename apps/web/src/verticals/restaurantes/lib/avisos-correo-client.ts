// Cliente de .../admin/avisos/correo (apps/api/.../restaurantes/admin-avisos-correo.ts, migracion core 0114).
import { fetchJson, sendJson } from "./admin-client.ts";

export type CanalCorreoWire = "avisos" | "resumen";

export interface AvisosCorreoWire {
  /** `false` = la base aun no tiene la 0114: no sale ningun correo de estos y no hay nada que apagar. */
  readonly disponible: boolean;
  readonly avisos: boolean;
  readonly resumen: boolean;
}

const url = (apiBaseUrl: string, propertyId: string): string => `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/avisos/correo`;

export async function fetchAvisosCorreo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<AvisosCorreoWire> {
  return fetchJson<AvisosCorreoWire>(fetchImpl, url(apiBaseUrl, propertyId), token);
}

export async function guardarAvisoCorreo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, input: { readonly canal: CanalCorreoWire; readonly enabled: boolean }): Promise<void> {
  await sendJson(fetchImpl, url(apiBaseUrl, propertyId), token, "PUT", input);
}
