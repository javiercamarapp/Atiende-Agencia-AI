// Torneo 20-dic (GA-13 / GV-23 del grupo): «pago con tarjeta» a domicilio en una marca cuyo repartidor no lleva terminal. La regla vive en el CONOCIMIENTO del
// negocio (texto que edita el dueño), no en una columna: el servidor solo le recuerda al modelo, en el turno en que el cliente habla de pagar con tarjeta, que
// revise las formas de pago de ESA marca y ese canal antes de aceptarla. Sin conocimiento cargado o sin mención de tarjeta, no agrega nada.

const MENCIONA_TARJETA = /\b(?:tarjeta|terminal|credito|debito|pago con card|card)\b/;

/** Bloque de sistema del turno para perfiles que no son PM (PM ya tiene su regla de pago en el prompt). Vacío si no aplica. Pura. */
export function bloqueFormaDePagoPorMarca(mensajesSinResponder: readonly string[], conocimientoBloque: string): string {
  if (!conocimientoBloque.trim()) return "";
  const t = mensajesSinResponder.join(" ").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!MENCIONA_TARJETA.test(t)) return "";
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (forma de pago):",
    "El cliente habla de pagar con tarjeta. Antes de aceptarla, revise en el conocimiento del negocio las formas de pago de LA MARCA de este pedido y de SU canal (recoger o domicilio): si a domicilio esa marca no lleva terminal, dígaselo con amabilidad y ofrezca las formas que sí acepta (por ejemplo efectivo o transferencia), aunque el cliente diga que otras veces sí la llevaron. Nunca prometa una terminal que el conocimiento no dice.",
  ].join("\n");
}

// Ronda final (GA-15 / GV-10 de Salamanca): el agente pregunta «¿término medio, 3/4 o bien cocido?», el cliente dice «tres cuartos» y el agente contesta que
// no hay ¾ de kilo. Con el término de cocción en el conocimiento del negocio, el servidor aclara que «tres cuartos» es el término, no un peso.
const TRES_CUARTOS = /(?:\btres\s+cuartos\b|\b3\s*\/\s*4\b|¾)/;

/** Bloque de sistema del turno: «tres cuartos» es el término de cocción cuando el negocio maneja términos. Vacío si no aplica. Pura. */
export function bloqueTerminoTresCuartos(mensajesSinResponder: readonly string[], conocimientoBloque: string): string {
  const conocimiento = conocimientoBloque.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!/\btermino\b/.test(conocimiento)) return "";
  const t = mensajesSinResponder.join(" ").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!TRES_CUARTOS.test(t) || /\b(?:de\s+kilo|kilo\s+y|cuartos\s+de\s+kilo)\b/.test(t)) return "";
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (término de la carne):",
    "«Tres cuartos» (3/4) es el TÉRMINO de cocción de la carne (medio, tres cuartos o bien cocido), no un peso: anótelo como término en las notas del pedido y siga con la presentación que pidió el cliente (por ejemplo el kilo). Solo si el cliente dice «tres cuartos DE KILO» habla de peso.",
  ].join("\n");
}
