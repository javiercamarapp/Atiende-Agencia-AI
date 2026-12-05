// El token de una invitación de staff ya NO viaja en la respuesta HTTP de quien invita: solo sale en el correo
// encolado para el buzón invitado. Las pruebas lo leen de ahí, igual que lo haría la persona invitada.
interface TrabajoDeCorreo {
  readonly channel: string;
  readonly eventType: string;
  readonly payload: unknown;
}

const TOKEN_EN_ENLACE = /\/aceptar-invitacion\?token=([^\s"&<]+)/;

/** Token (ya decodificado) del enlace de activación de un correo de invitación. */
export function tokenDeCorreoInvitacion(payload: unknown): string {
  const p = payload as { text?: unknown; html?: unknown } | null;
  const fuente = typeof p?.text === "string" ? p.text : typeof p?.html === "string" ? p.html : "";
  const m = TOKEN_EN_ENLACE.exec(fuente);
  if (!m?.[1]) throw new Error("el correo de invitación no trae enlace de activación");
  return decodeURIComponent(m[1]);
}

/** Token de la invitación MÁS RECIENTE encolada (opcionalmente, la dirigida a `correo`). */
export function ultimoTokenInvitacion(outbox: readonly TrabajoDeCorreo[], correo?: string): string {
  const trabajos = outbox.filter((o) => o.channel === "email" && o.eventType === "staff.invite" && (correo === undefined || (o.payload as { to?: unknown } | null)?.to === correo));
  const ultimo = trabajos[trabajos.length - 1];
  if (!ultimo) throw new Error(`no hay correo de invitación encolado${correo ? ` para ${correo}` : ""}`);
  return tokenDeCorreoInvitacion(ultimo.payload);
}
