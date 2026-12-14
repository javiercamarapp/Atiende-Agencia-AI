// Evals del grupo de tres marcas, ronda R4 (14-dic, G-MIX-01): el estado de cotizacion es uno por conversacion. Con dos marcas el modelo cotizaba ambas
// seguidas, la segunda pisaba a la primera y al «sí» solo quedaba la ultima. En el perfil generico con fila propia la segunda cotizacion se rechaza mientras la
// primera no se registre: los pedidos se cierran uno a la vez. PM y cuentas sin fila, igual que antes.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";

type Perfil = "generico" | "taqueria_pm" | null;

async function mundo(perfil: Perfil) {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "dos-marcas", name: "Dos marcas" });
  const pollo = randomUUID();
  const sandwich = randomUUID();
  repo.seedBranch({ propertyId: pollo, organizationId, name: "Marca Pollo", slug: "marca-pollo", status: "active", phone: null, address: null, lat: null, lng: null });
  repo.seedBranch({ propertyId: sandwich, organizationId, name: "Marca Sandwich", slug: "marca-sandwich", status: "active", phone: null, address: null, lat: null, lng: null });
  const cat = randomUUID();
  repo.seedCategory({ id: cat, organizationId, name: "Menu" });
  const producto = (propertyId: string, name: string, price: number) => {
    const id = randomUUID();
    repo.seedProduct({ id, organizationId, categoryId: cat, name, description: null, searchKeywords: [], price });
    repo.seedBranchProduct({ propertyId, productId: id, price, isAvailable: true });
    return id;
  };
  const tenders = producto(pollo, "Tenders 6 piezas", 195);
  const cubano = producto(sandwich, "Cubano", 175);
  if (perfil) await repo.upsertWhatsAppAgentConfig(organizationId, null, { perfil, agentName: null, businessName: "Dos marcas", toneStyle: null, deliveryTimeText: null });
  let turn = 1;
  const ctx = () => ({ organizationId, channel: "whatsapp" as const, phone: "9990000000", flow: { key: "wa:9990000000", turn: String(turn), now: () => Date.now() } });
  const pedido = {
    "marca-pollo": [{ product_id: tenders, product_name: "Tenders 6 piezas", requested_quantity: 1 }],
    "marca-sandwich": [{ product_id: cubano, product_name: "Cubano", requested_quantity: 1 }],
  } as const;
  type Marca = keyof typeof pedido;
  const cotizar = (marca: Marca, extra: Record<string, unknown> = {}) =>
    invokeAgentTool(repo, ctx(), "cotizar_pedido", { branch_slug: marca, canal: "recoger", payment_method: "efectivo", items: pedido[marca], ...extra });
  const confirmar = () => invokeAgentTool(repo, ctx(), "confirmar_resumen", {});
  const crear = (marca: Marca) =>
    invokeAgentTool(repo, ctx(), "crear_pedido", { branch_slug: marca, customer_name: "Ana", payment_method: "efectivo", canal: "recoger", items: pedido[marca] });
  return { cotizar, confirmar, crear, siguienteTurno: () => void (turn += 1) };
}

describe("dos marcas en un chat (perfil generico con fila propia): un pedido a la vez", () => {
  it("la segunda cotizacion de otra marca se rechaza mientras la primera no se registra, y el error dice que siga uno por uno", async () => {
    const m = await mundo("generico");
    await m.cotizar("marca-pollo");
    await expect(m.cotizar("marca-sandwich")).rejects.toThrow(/Marca Pollo por \$195.*UNO A LA VEZ.*Marca Sandwich/s);
  });

  it("uno por uno: crear la primera y despues cotizar, confirmar y crear la segunda registra los dos pedidos", async () => {
    const m = await mundo("generico");
    await m.cotizar("marca-pollo");
    m.siguienteTurno();
    await m.confirmar();
    expect((await m.crear("marca-pollo")).orderId).toBeTruthy();
    await m.cotizar("marca-sandwich");
    m.siguienteTurno();
    await m.confirmar();
    expect((await m.crear("marca-sandwich")).orderId).toBeTruthy();
  });

  it("si el cliente cambio de sucursal, descartar_cotizacion_anterior reemplaza la cotizacion", async () => {
    const m = await mundo("generico");
    await m.cotizar("marca-pollo");
    const r = await m.cotizar("marca-sandwich", { descartar_cotizacion_anterior: true });
    expect((r.result as { quote: { total: number } }).quote.total).toBe(175);
  });

  for (const perfil of ["taqueria_pm", null] as const) {
    it(`${perfil ?? "sin config"}: la segunda cotizacion pisa a la primera como antes`, async () => {
      const m = await mundo(perfil);
      await m.cotizar("marca-pollo");
      const r = await m.cotizar("marca-sandwich");
      expect((r.result as { quote: { total: number } }).quote.total).toBe(175);
    });
  }
});
