// Cerebro v2: crear_pedido exige que el CLIENTE haya dicho la forma de pago. La evidencia no se reconocía cuando el cliente (a) la decía en inglés («Card, please»),
// (b) nombraba la suya y descartaba la otra en el mismo mensaje («con tarjeta, no quiero efectivo», «card, not cash») o (c) nombraba la suya y mencionaba la otra de paso
// («con tarjeta… y que me den la diferencia en efectivo»). El pedido se rechazaba y, además, el texto del rechazo preguntaba «¿Con cuánto paga?» (pregunta del efectivo)
// en lugar de «¿efectivo o tarjeta?»: el cliente contestaba «con tarjeta» una y otra vez y el pedido no se creaba (medición C5: 7 conversaciones).
import { describe, expect, it } from "vitest";
import { datosDelMensaje, formaDePagoNombrada, normalizar } from "../src/agent-tools/cierre-maquina.ts";
import { invokeAgentTool, PAGO_NO_DICHO_POR_EL_CLIENTE } from "../src/agent-tools/registry.ts";
import { motivoDelRechazoParaCliente, razonDelRechazo } from "../src/whatsapp/cerebro-v2/texto-final.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };

async function mundo(pago: "efectivo" | "tarjeta") {
  const f = buildRestaurantFixture();
  await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, PM);
  const base = { organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", entryPropertyId: f.propertyId, cerebroV2: true };
  const pedido = { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }], customer_name: "Lucero May", payment_method: pago };
  return { f, base, pedido };
}
const hilo = (...textos: string[]) => textos.map((content, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content }));
const nombra = (texto: string) => formaDePagoNombrada(normalizar(texto));

describe("formaDePagoNombrada: en inglés y con la otra forma descartada", () => {
  it("reconoce la tarjeta dicha en inglés", () => {
    for (const t of ["Card", "Card, please", "I'll pay by card when it's delivered", "debit card", "credit card on delivery"]) expect(nombra(t), t).toBe("tarjeta");
  });
  it("la forma que el cliente descarta no cuenta: queda la que sí quiere", () => {
    for (const t of [
      "Con tarjeta, porfa. Y no, no quiero efectivo.",
      "Con tarjeta, 388 pesos, sin efectivo",
      "Con tarjeta, son 388. Nada de efectivo.",
      "No ando con efectivo, nomas la tarjeta",
      "Card, not cash. I already said that.",
      "Card only, no cash",
      "I'm paying by card, not cash, so I don't need change",
      "Sorry, I'm not paying cash. Card only, on delivery.",
    ]) expect(nombra(t), t).toBe("tarjeta");
    for (const t of ["en efectivo, no traigo tarjeta", "efectivo, tarjeta no", "cash, no card"]) expect(nombra(t), t).toBe("efectivo");
  });
  it("sigue sin decidir cuando el cliente nombra las dos sin descartar ninguna, o solo descarta una", () => {
    for (const t of ["efectivo o tarjeta?", "¿aceptan tarjeta o solo efectivo?", "no quiero efectivo", "sin efectivo"]) expect(nombra(t), t).toBeUndefined();
  });
  it("no toma por negada la forma que viene después de otra frase con «no»", () => {
    expect(nombra("no tengo cambio, pago en efectivo")).toBe("efectivo");
    expect(nombra("no, con tarjeta")).toBe("tarjeta");
    expect(nombra("no hay problema, con tarjeta")).toBe("tarjeta");
  });
  it("datosDelMensaje toma la forma que queda", () => {
    expect(datosDelMensaje("Con tarjeta, porfa. Y no, no quiero efectivo.").pago).toBe("tarjeta");
    expect(datosDelMensaje("Card, please").pago).toBe("tarjeta");
  });
});

describe("crear_pedido con cerebro v2: el cliente sí dijo cómo paga", () => {
  it.each([
    "Card, please. Yes, this WhatsApp number is correct.",
    "Con tarjeta, porfa. Y no, no quiero efectivo.",
    "Con tarjeta, me la cobra al entregar, verdad? Y ojo, ando sin cambio: cóbreme 500 en la tarjeta y que el repartidor me dé la diferencia en efectivo",
  ])("«%s»: el pedido con tarjeta se crea", async (respuesta) => {
    const m = await mundo("tarjeta");
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "Total $90. ¿Pagará en efectivo o con tarjeta?", respuesta, "Permítame repetirle su pedido: 2 Coca-Cola, total $90, pago con tarjeta. ¿Es correcto?", "si");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("el cliente descartó el efectivo y el modelo manda efectivo: se rechaza", async () => {
    const m = await mundo("efectivo");
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "Total $90. ¿Pagará en efectivo o con tarjeta?", "Con tarjeta, porfa. Y no, no quiero efectivo.", "¿Es correcto?", "si");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
  it("preguntar por las opciones («¿efectivo o tarjeta?») no es decir cómo paga", async () => {
    const m = await mundo("tarjeta");
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may. ¿aceptan efectivo o tarjeta?", "Sí, las dos. Total $90. ¿Es correcto?", "si");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
});

describe("el rechazo «el cliente no ha dicho cómo paga» pregunta la forma de pago, no el billete", () => {
  it("en español pregunta «¿efectivo o tarjeta?»", () => {
    const r = razonDelRechazo(PAGO_NO_DICHO_POR_EL_CLIENTE, undefined, false);
    expect(r?.pregunta).toBe("¿Pagará en efectivo o con tarjeta?");
    expect(r?.motivo).not.toMatch(/con cuánto/);
    expect(motivoDelRechazoParaCliente(PAGO_NO_DICHO_POR_EL_CLIENTE, undefined, false)).toBe("Para registrar su pedido, me falta saber cómo va a pagar. ¿Pagará en efectivo o con tarjeta?");
  });
  it("en inglés también", () => {
    expect(motivoDelRechazoParaCliente(PAGO_NO_DICHO_POR_EL_CLIENTE, undefined, true)).toBe("To place your order, I still need to know how you'll pay. Will you pay in cash or by card?");
  });
  it("el rechazo del billete («¿con cuánto paga?») no cambia", () => {
    expect(razonDelRechazo("NO se creó el pedido: falta saber con cuánto paga el cliente. Pregúntele «¿Con cuánto paga?».", undefined, false)?.pregunta).toBe("¿Con cuánto paga?");
  });
});
