// Puerto real de plantillas de Meta: el alta usa el cliente de escritura minimo y la lectura el lector de solo GET. Con tope de espera en ambos.
import { MetaGraphWhatsAppReader, MetaTemplateClient } from "@atiende/whatsapp-gateway";
import type { ApiEnv } from "../env.ts";
import type { PuertoPlantillasMeta } from "./alta-plantillas.ts";

export function construirPuertoPlantillas(env: Pick<ApiEnv, "whatsappGraphApiVersion">): PuertoPlantillasMeta {
  const version = env.whatsappGraphApiVersion ? { apiVersion: env.whatsappGraphApiVersion } : {};
  const fetchConTope: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  return {
    crear: (accessToken, wabaId, cuerpo) => new MetaTemplateClient({ accessToken, ...version }).crear(wabaId, cuerpo),
    listar: (accessToken, wabaId) => new MetaGraphWhatsAppReader({ accessToken, fetchImpl: fetchConTope, ...version }).plantillas(wabaId),
    numeros: async (accessToken, wabaId) => (await new MetaGraphWhatsAppReader({ accessToken, fetchImpl: fetchConTope, ...version }).numerosDeWaba(wabaId)).map((n) => n.id),
  };
}
