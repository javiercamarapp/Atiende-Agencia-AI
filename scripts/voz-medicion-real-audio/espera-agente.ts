// Regla de turnos del cliente simulado (pura, sin audio ni reloj): cuando deja de esperar al agente y contesta.
//  - Mientras el agente NO ha hablado: espera hasta `maxMs` desde `desde`.
//  - En cuanto habla: espera a que calle `callaMs` seguidos. `maxMs` ya no aplica: una persona no contesta encima de alguien que sigue hablando (un resumen de pedido dura
//    15 s o mas). Solo un tope duro (`TOPE_HABLA_AGENTE_MS` desde su primer audio) evita que un agente que nunca calla cuelgue la medicion.

/** Lo mas que el cliente simulado escucha de corrido a un agente que no calla. */
export const TOPE_HABLA_AGENTE_MS = 45_000;

export interface EstadoEspera {
  readonly ahora: number;
  readonly desde: number;
  readonly maxMs: number;
  readonly callaMs: number;
  /** Instante del primer audio con voz del agente tras `desde`; null si aun no habla. */
  readonly primeraVoz: number | null;
  /** Instante del ultimo audio con voz del agente tras `desde`. */
  readonly ultimaVoz: number | null;
}

export function esperaTerminada(e: EstadoEspera): boolean {
  if (e.primeraVoz === null) return e.ahora >= e.desde + e.maxMs;
  if (e.ahora >= e.primeraVoz + TOPE_HABLA_AGENTE_MS) return true;
  return e.ultimaVoz !== null && e.ahora - e.ultimaVoz > e.callaMs;
}
