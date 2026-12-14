// Ronda 95 (corridas reales de PM, L08 y la llamada V01): el modelo creo pedidos con «tarjeta» sin que el cliente dijera como paga. La guarda C3 PED-22 solo corria con el
// cerebro v2; con el perfil PM (`exigirPagoDicho`) corre tambien sin el. Sin la bandera (otros perfiles) el comportamiento no cambia.
import { describe, expect, it } from "vitest";
import { invokeAgentTool, pagoDichoPorElCliente } from "../src/agent-tools/registry.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };
const hilo = (...textos: string[]) => textos.map((content, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content }));

async function mundo() {
  const f = buildRestaurantFixture();
  await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, PM);
  const base = { organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", entryPropertyId: f.propertyId };
  const pedido = { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }], customer_name: "Lucero May", payment_method: "tarjeta" };
  return { f, base, pedido };
}

describe("candado del pago dicho por el cliente con el perfil PM (sin cerebro v2)", () => {
  it("el cliente nunca dijo como paga: crear_pedido con tarjeta se rechaza", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "Le confirmo: 2 Coca-Cola, total $90. ¿Es correcto?", "si");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, exigirPagoDicho: true, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
  it("el cliente dijo «con tarjeta»: el pedido se crea", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "¿Pagará en efectivo o con tarjeta?", "con tarjeta", "Le confirmo: 2 Coca-Cola, pago con tarjeta, total $90. ¿Es correcto?", "si");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, exigirPagoDicho: true, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("sin la bandera del perfil y sin cerebro v2 no cambia nada (otros negocios)", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "Le confirmo: 2 Coca-Cola, total $90. ¿Es correcto?", "si");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("pagoDichoPorElCliente: la respuesta a «¿efectivo o tarjeta?» cuenta; la pregunta del cliente no", () => {
    expect(pagoDichoPorElCliente(hilo("quiero 2 cocas", "¿Pagará en efectivo o con tarjeta?", "tarjeta"), "tarjeta")).toBe(true);
    expect(pagoDichoPorElCliente(hilo("¿aceptan efectivo o tarjeta?"), "tarjeta")).toBe(false);
    expect(pagoDichoPorElCliente(hilo("quiero 2 cocas", "Total $90. ¿Es correcto?", "si"), "efectivo")).toBe(false);
  });
});
