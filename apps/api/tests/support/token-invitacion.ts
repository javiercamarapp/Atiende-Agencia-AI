// El token de una invitación solo viaja en el correo: las pruebas lo leen de donde lo leería la persona invitada, nunca de una respuesta de la API.
import type { InMemoryRestaurantesRepository } from "@atiende/domain-restaurantes";

/** Token del correo de invitación MÁS RECIENTE encolado para `correo`. */
export function tokenDelCorreo(repo: InMemoryRestaurantesRepository, correo: string): string {
  const job = repo
    .getOutbox()
    .filter((o) => o.eventType === "staff.invite" && (o.payload as { to: string }).to === correo)
    .at(-1);
  const token = /aceptar-invitacion\?token=([^"&\s]+)/u.exec((job?.payload as { html: string } | undefined)?.html ?? "")?.[1];
  if (!token) throw new Error(`no hay correo de invitación encolado para ${correo}`);
  return decodeURIComponent(token);
}
