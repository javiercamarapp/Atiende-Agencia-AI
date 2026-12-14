// Espejo, en el modo real del arnes de PM, de lo que el SERVIDOR de WhatsApp (whatsapp/llm-turn-handler.ts) decide sin el modelo.
// El arnes mide modelo + prompt + herramientas; sin este espejo media un agente que en produccion no existe: el que contesta una queja,
// una cancelacion o «quiero una persona» con el LLM, cuando el servidor los avisa al equipo ANTES del modelo y responde un texto fijo,
// y abre la toma de handoff (R-21) en cuanto hay una escalacion exitosa. Todo sale de las mismas funciones puras de produccion (guards.ts):
// si el servidor cambia, el espejo cambia con el.
import {
  QUEJA_DETALLE_RECIBIDO,
  QUEJA_PREGUNTA_DETALLE,
  RESPUESTA_TRAS_NEGATIVA_DEL_MODELO,
  classifyHighRiskIntentInMessages,
  esNegativaGenericaDelModelo,
  esperaDetalleDeQueja,
  noEsDetalleDeQueja,
  quejaTraeDetalle,
  reemplazarFugaDePrompt,
  respuestaDeQuejaConDetalle,
  type HighRiskContext,
} from "../../whatsapp/guards.ts";

export interface MensajeDelHilo {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface RiesgoAntesDelModelo {
  readonly motivo: string;
  /** Texto fijo que el servidor le manda al cliente (sin modelo). */
  readonly reply: string;
  /** Resumen del aviso al equipo, como lo arma el servidor. */
  readonly resumen: string;
  /** Una escalacion exitosa abre la toma de handoff: desde ahi atiende una persona. La queja SIN detalle avisa pero no abre la toma (el agente pregunta que paso). */
  readonly abreToma: boolean;
}

/**
 * Lo que hace el servidor con el mensaje nuevo del cliente ANTES de llamar al modelo (llm-turn-handler.ts, bloque «Motivos de alto riesgo»):
 * clasifica el texto, y si es de alto riesgo avisa al equipo con escalar_a_humano y contesta un texto fijo. La queja va en dos tiempos: sin detalle
 * pregunta que paso; el siguiente mensaje es el detalle. `historial` son los mensajes ANTERIORES al nuevo (el ultimo del asistente decide si se esperaba el detalle).
 */
export function riesgoAntesDelModelo(historial: readonly MensajeDelHilo[], mensaje: string, ctx: HighRiskContext = {}): RiesgoAntesDelModelo | null {
  const clasificado = classifyHighRiskIntentInMessages([mensaje], ctx);
  const recibeDetalle = esperaDetalleDeQueja(historial) && (clasificado === null || clasificado.motivo === "queja") && !noEsDetalleDeQueja(mensaje);
  if (recibeDetalle) {
    return { motivo: "queja", reply: respuestaDeQuejaConDetalle(QUEJA_DETALLE_RECIBIDO, mensaje), resumen: `[detalle de la queja] ${mensaje}`, abreToma: true };
  }
  if (!clasificado) return null;
  if (clasificado.motivo === "queja") {
    const sinDetalle = !quejaTraeDetalle(clasificado.text);
    return {
      motivo: "queja",
      reply: respuestaDeQuejaConDetalle(sinDetalle ? QUEJA_PREGUNTA_DETALLE : clasificado.reply, clasificado.text),
      resumen: `${sinDetalle ? "[queja sin detalle, se le pregunto que paso] " : ""}${clasificado.text}`,
      abreToma: !sinDetalle,
    };
  }
  return { motivo: clasificado.motivo, reply: clasificado.reply, resumen: clasificado.text, abreToma: true };
}

/**
 * El texto final que el servidor deja salir del modelo: la negativa enlatada en ingles («I'm sorry, but I can't assist with that») se sustituye por la
 * respuesta de usted en español (en produccion antes se reintenta con el modelo alterno; el arnes va directo a la sustituta), y una fuga del prompt o
 * de nombres de herramientas se reemplaza. Un texto con llamadas a herramientas no es el final del turno y no se toca.
 */
export function textoFinalDelServidor(r: { readonly text: string; readonly toolCalls?: readonly unknown[] }, nombresDeHerramientas: readonly string[]): string {
  if ((r.toolCalls?.length ?? 0) > 0) return r.text;
  if (esNegativaGenericaDelModelo(r)) return RESPUESTA_TRAS_NEGATIVA_DEL_MODELO;
  return reemplazarFugaDePrompt(r.text, nombresDeHerramientas);
}
