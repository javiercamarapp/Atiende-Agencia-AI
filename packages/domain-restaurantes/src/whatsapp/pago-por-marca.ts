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
