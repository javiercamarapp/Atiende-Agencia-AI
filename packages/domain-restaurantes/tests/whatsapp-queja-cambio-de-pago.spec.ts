// Queja con la toma ya abierta: «que me devuelvan los 80 pesos que me faltaron de cambio». El texto fijo añadía «Le aclaro que no hacemos devoluciones de dinero; lo que el
// gerente puede revisar es un cambio de producto»: al cliente le faltó SU cambio (el vuelto del pago), no pide el reembolso de una compra. Esa aclaración no aplica al vuelto.
import { describe, expect, it } from "vitest";
import { pideDineroDeVuelta, QUEJA_DETALLE_RECIBIDO, respuestaDeQuejaConDetalle } from "../src/whatsapp/guards.ts";
import { ACUSE_QUEJA_EN_TOMA, textoParaTomaPendiente } from "../src/whatsapp/inbound.ts";

describe("el vuelto que faltó no es una devolución de dinero", () => {
  it.each([
    "Me gustaría que me contacten para que me devuelvan los 80 pesos que me faltaron de cambio",
    "el repartidor me dio mal el cambio, que me devuelvan lo que falta",
    "pagué con 200 y me faltaron 50 pesos, devuélvanmelos",
    "no me dieron mi vuelto, que me lo regresen",
  ])("«%s»: sin la aclaración de devoluciones", (m) => {
    expect(pideDineroDeVuelta(m)).toBe(false);
    expect(respuestaDeQuejaConDetalle(QUEJA_DETALLE_RECIBIDO, m)).toBe(QUEJA_DETALLE_RECIBIDO);
  });
  it("con la toma abierta la respuesta fija no niega nada", () => {
    const t = textoParaTomaPendiente("me faltaron 50 pesos de cambio, que me los devuelvan por favor", false, "oficial");
    expect(t).toBe(ACUSE_QUEJA_EN_TOMA);
  });
  it.each([
    "llegó frío, quiero que me devuelvan mi dinero",
    "quiero un reembolso, faltó la mitad del pedido",
    "que me regresen mi dinero o me hagan un cambio de producto",
  ])("«%s»: el reembolso de la compra conserva la aclaración (control)", (m) => {
    expect(pideDineroDeVuelta(m)).toBe(true);
  });
});
