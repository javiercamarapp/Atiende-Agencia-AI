// Plazo para pasar el chat a una persona («¿cuándo quieres que una persona ya tome el servicio?», levantamiento Plaud): por organizacion, en minutos
// de conversacion sin pedido (restaurantes.reparto_config.escalar_tras_min, migracion 119). Sin estado nuevo: el tramo empieza con el primer mensaje del
// cliente despues del ultimo pedido registrado o de la ultima respuesta de una persona, y se escala UNA sola vez, en el primer turno que cruza el plazo
// (el turno anterior del agente quedo antes del plazo). Mensajes sin hora (`at`, anteriores a la 102) no cuentan: sin hora no hay plazo. Pura.
import type { ConversationMessage } from "../repository.ts";

export const COPY_ESCALACION_PLAZO = "Para atenderle mejor, permítame avisar al gerente de la sucursal para que le ayude personalmente; en un momento le responden.";

export function debeEscalarPorPlazo(messages: readonly ConversationMessage[], minutos: number | null | undefined, now: Date): boolean {
  if (!minutos || minutos <= 0) return false;
  let inicio = 0;
  messages.forEach((m, i) => {
    if (m.role === "assistant" && (m.pedidoCreado === true || m.autor === "humano" || m.autor === "humano_app")) inicio = i + 1;
  });
  const tramo = messages.slice(inicio);
  const primero = tramo.find((m) => m.role === "user");
  const desde = primero?.at ? Date.parse(primero.at) : Number.NaN;
  if (!Number.isFinite(desde)) return false;
  const plazoMs = minutos * 60_000;
  if (now.getTime() - desde < plazoMs) return false;
  const ultimaRespuesta = [...tramo].reverse().find((m) => m.role === "assistant" && m.at);
  if (!ultimaRespuesta?.at) return true;
  const previa = Date.parse(ultimaRespuesta.at);
  return Number.isFinite(previa) && previa - desde < plazoMs;
}
