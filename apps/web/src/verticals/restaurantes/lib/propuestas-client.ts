// Cliente HTTP tipado de Automatizaciones (N8, migracion 117): listar y decidir propuestas. La regla (quien ve que, nivel C, que nada se envia
// al cliente) vive en el servidor y en la base; aqui solo se llama y se tipa. Base sin migrar (`disponible: false` o 404) = VozNoDisponibleError
// (estado honesto); un 503 de la lectura es una caida pasajera con Reintentar.
import type { DecisionPropuesta, EstadoPropuesta, Propuesta, ResultadoDecision, TipoPropuesta } from "@atiende/domain-restaurantes";
import { pedir, pedirLecturaConBandera, VozNoDisponibleError } from "./voz-client.ts";

export type { DecisionPropuesta, EstadoPropuesta, Propuesta, ResultadoDecision, TipoPropuesta };
export type VistaPropuestas = "pendientes" | "historial";

const base = (apiBaseUrl: string, propertyId: string) => `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/propuestas`;

export async function fetchPropuestas(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, vista: VistaPropuestas): Promise<readonly Propuesta[]> {
  const w = await pedirLecturaConBandera<{ disponible: boolean; propuestas?: Propuesta[] }>(fetchImpl, `${base(apiBaseUrl, propertyId)}?vista=${vista}`, token);
  if (w.disponible === false) throw new VozNoDisponibleError(503);
  return w.propuestas ?? [];
}

export async function decidirPropuesta(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  id: string,
  decision: DecisionPropuesta,
  motivo: string | null,
): Promise<ResultadoDecision> {
  return pedir<ResultadoDecision>(fetchImpl, `${base(apiBaseUrl, propertyId)}/${encodeURIComponent(id)}/decidir`, token, { method: "POST", body: { decision, motivo } });
}
