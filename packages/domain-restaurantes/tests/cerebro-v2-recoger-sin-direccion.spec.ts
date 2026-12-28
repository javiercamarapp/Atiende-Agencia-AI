// Cerebro v2: un pedido para RECOGER no lleva dirección de entrega. El modelo a veces manda en customer_address el nombre de la sucursal («García Lavín (Victory Platz)») o
// la dirección guardada del cliente; el pedido quedaba «para recoger» con una dirección, que en la comanda se lee como entrega (medición C5: recoger_sin_direccion).
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };

async function crear(extra: Record<string, unknown>, cerebroV2 = true) {
  const f = buildRestaurantFixture();
  await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, PM);
  const ctx = { organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", entryPropertyId: f.propertyId, cerebroV2 };
  const r = await invokeAgentTool(f.repo, ctx, "crear_pedido", {
    branch_slug: "fco-montejo",
    items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }],
    customer_name: "Lilia Ceballos",
    payment_method: "tarjeta",
    ...extra,
  });
  expect(r.orderId).toBeTruthy();
  const pedido = (await f.repo.listOrders(f.organizationId, { propertyIds: null, limit: 10 })).orders.find((o) => o.id === r.orderId);
  return pedido!;
}

describe("crear_pedido con cerebro v2: recoger no guarda dirección de entrega", () => {
  it("el nombre de la sucursal mandado como dirección no se guarda", async () => {
    const p = await crear({ canal: "recoger", customer_address: "García Lavín (Victory Platz)" });
    expect(p.canal).toBe("recoger");
    expect(p.customerAddress ?? null).toBeNull();
  });
  it("una dirección de calle tampoco: es para recoger", async () => {
    const p = await crear({ canal: "recoger", customer_address: "Calle 23 #145 x 20 y 22, San Ramón Norte" });
    expect(p.customerAddress ?? null).toBeNull();
  });
  it("sin cerebro v2 el pedido queda como antes (control)", async () => {
    const p = await crear({ canal: "recoger", customer_address: "Calle 23 #145 x 20 y 22, San Ramón Norte" }, false);
    expect(p.customerAddress).toContain("Calle 23 #145");
  });
});
