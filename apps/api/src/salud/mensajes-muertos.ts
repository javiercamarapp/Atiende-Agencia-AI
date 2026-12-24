// Que mensaje sin entregar (`dead`) se puede reintentar a mano desde superadmin -> Operacion -> Salud, y como se nombra sin datos personales.
//
// NO se reintentan nunca:
//   * suprimidos (la persona pidio no ser contactada) ni los omitidos por el tope del plan: no fallaron, se decidio no enviarlos;
//   * codigos de acceso e invitaciones con token (`auth.*`): vencen en minutos y reenviarlos seria mandar una credencial vieja;
//   * avisos vencidos: «su pedido va en camino» horas despues confunde al cliente, y fuera de 24 h Meta ya no acepta respuestas libres.
// Puro: la autoridad de «sigue `dead`» es la base (`core._reencolar_mensaje_muerto`).
import type { OutboxDeadMessageRow } from "@atiende/db";
import { CUOTA_ERROR_CLASS, MOTIVO_ENVIO_INCIERTO, SUPPRESSED_ERROR_CLASS } from "@atiende/whatsapp-gateway";

export type MotivoNoReintentable = "suprimido" | "tope_plan" | "codigo_acceso" | "vencido";
export type TipoMensajeMuerto = "respuesta" | "pedido" | "acceso" | "invitacion" | "alerta" | "otro";

const HORA_MS = 3_600_000;

export function tipoDeMensaje(eventType: string): TipoMensajeMuerto {
  if (eventType.startsWith("auth.")) return "acceso";
  if (eventType === "staff.invite") return "invitacion";
  if (eventType.startsWith("alerta.")) return "alerta";
  if (eventType.startsWith("order.") || eventType.startsWith("agregado.")) return "pedido";
  if (eventType.startsWith("whatsapp.")) return "respuesta";
  return "otro";
}

/** Horas de vida util de cada tipo. La confirmacion del pedido por correo sirve de comprobante: dura mas que un cambio de estado. */
function horasDeVida(m: Pick<OutboxDeadMessageRow, "eventType" | "channel">): number {
  if (m.eventType === "order.created.email" || m.eventType === "staff.invite") return 72;
  const tipo = tipoDeMensaje(m.eventType);
  if (tipo === "pedido" || tipo === "alerta") return 3;
  return m.channel === "email" ? 72 : 24;
}

/** `null` = se puede reintentar. */
export function motivoNoReintentable(m: Pick<OutboxDeadMessageRow, "eventType" | "channel" | "error" | "createdAt">, ahora: Date): MotivoNoReintentable | null {
  if (m.error === SUPPRESSED_ERROR_CLASS) return "suprimido";
  if (m.error?.startsWith(CUOTA_ERROR_CLASS)) return "tope_plan";
  if (tipoDeMensaje(m.eventType) === "acceso") return "codigo_acceso";
  const creado = Date.parse(m.createdAt);
  if (!Number.isFinite(creado) || ahora.getTime() - creado > horasDeVida(m) * HORA_MS) return "vencido";
  return null;
}

/** Meta no respondio a tiempo: el cliente pudo haberlo recibido, quien reintenta debe saber que puede llegar dos veces. */
export const envioIncierto = (error: string | null): boolean => error?.startsWith(MOTIVO_ENVIO_INCIERTO) === true;
