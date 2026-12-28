// Cerebro v2: crear_pedido exige que el CLIENTE haya dicho la forma de pago. La evidencia se leía con `datosDelMensaje`, que toma una cifra al final del mensaje como
// «paga con N» (efectivo): «paso a las 7:45» contaba como «efectivo con 45» y el pedido se creaba en efectivo sin que nadie hubiera preguntado el pago.
// Una cifra suelta solo es evidencia de efectivo si el mensaje habla de pago o contesta una pregunta de pago del asistente.
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };

async function mundo() {
  const f = buildRestaurantFixture();
  await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, PM);
  const base = { organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", entryPropertyId: f.propertyId };
  const pedido = { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }], customer_name: "Lucero May", payment_method: "efectivo" };
  return { f, base, pedido };
}
const hilo = (...textos: string[]) => textos.map((content, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content }));

describe("cerebro v2: una hora o una cifra suelta no es «pago en efectivo»", () => {
  it("«a las 7:45» no cuenta como forma de pago: se rechaza y manda preguntar", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("Hola, dos cocas para recoger, a nombre de Lucero May, paso a las 7:45", "Le cotizo: 2 Coca-Cola, total $90. ¿Es correcto?", "Sí, así está bien, gracias.");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, cerebroV2: true, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
  it("una cantidad del pedido al final del mensaje («y dos cocas, son 2») tampoco", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("Para recoger a nombre de Lucero May: cocas, 2", "Le cotizo: 2 Coca-Cola, total $90. ¿Es correcto?", "Sí");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, cerebroV2: true, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
  it("«pago con 200» sí es efectivo dicho por el cliente", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("Dos cocas para recoger, Lucero May, pago con 200", "Total $90. ¿Es correcto?", "Sí");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, cerebroV2: true, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("la cifra sola que contesta «¿con cuánto paga?» sí cuenta", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("Dos cocas para recoger, Lucero May", "Total $90. ¿Pagará en efectivo o con tarjeta? Si es efectivo, ¿con cuánto paga?", "200", "Permítame repetirle su pedido: 2 Coca-Cola, total $90, efectivo con $200. ¿Es correcto?", "Sí");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, cerebroV2: true, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
});
