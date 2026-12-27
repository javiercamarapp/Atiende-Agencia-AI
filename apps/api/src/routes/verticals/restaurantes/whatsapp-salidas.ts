// Lo que un turno de WhatsApp deja en la cola de salida, enviado en cuanto el turno se confirmo.
import { descripcionSeguraDeError } from "@atiende/domain-restaurantes";
import type { AppDeps } from "../../../deps.ts";
import { INLINE_LIMIT, dispatchWhatsAppVertical } from "../../internal/whatsapp-dispatch.ts";
import { INLINE_BATCH_SIZE, runRestaurantesEmailDispatch } from "./email-dispatch.ts";

/** Envia YA lo que el turno dejo encolado (y confirmado), en vez de esperar al cron. Best-effort: lo que falle se queda en la cola y lo recoge el cron. */
export async function enviarLoEncolado(deps: AppDeps, que: { readonly whatsapp: boolean } = { whatsapp: true }): Promise<void> {
  try {
    if (que.whatsapp) await dispatchWhatsAppVertical(deps, "restaurantes", INLINE_LIMIT);
    await runRestaurantesEmailDispatch(deps, INLINE_BATCH_SIZE);
  } catch (err) {
    console.error(`whatsapp: no se pudo enviar lo encolado, lo recoge el cron: ${descripcionSeguraDeError(err)}`);
  }
}
