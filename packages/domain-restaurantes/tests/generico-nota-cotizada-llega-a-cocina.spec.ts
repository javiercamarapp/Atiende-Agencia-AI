// El modelo cotiza con la nota del cliente y la omite al crear el pedido (evals del grupo, GA-03: «agua de jamaica»): la cocina debe recibirla igual.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import { createLlmWhatsAppTurnHandler } from "../src/whatsapp/llm-turn-handler.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";

type Paso = { text?: string; tools?: { name: string; input: Record<string, unknown> }[] };
type Msg = { role: "user" | "assistant"; content: string };

async function mundo(guion: (ids: { pollo: string; cubano: string }) => Paso[]) {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "dos", name: "Dos marcas" });
  const cat = randomUUID();
  repo.seedCategory({ id: cat, organizationId, name: "Menu" });
  const marca = (name: string, slug: string, producto: string, price: number) => {
    const propertyId = randomUUID();
    const id = randomUUID();
    repo.seedBranch({ propertyId, organizationId, name, slug, status: "active", phone: null, address: null, lat: null, lng: null });
    repo.seedProduct({ id, organizationId, categoryId: cat, name: producto, description: null, searchKeywords: [], price });
    repo.seedBranchProduct({ propertyId, productId: id, price, isAvailable: true });
    return id;
  };
  const ids = { pollo: marca("Marca Pollo", "marca-pollo", "Tenders 6 piezas", 195), cubano: marca("Marca Sandwich", "marca-sandwich", "Cubano", 175) };
  await repo.upsertWhatsAppAgentConfig(organizationId, null, { perfil: "generico", agentName: null, businessName: "Dos marcas", toneStyle: null, deliveryTimeText: null });
  const pasos = guion(ids);
  let n = 0;
  const provider = new FakeLlmProvider({
    id: "guion",
    script: () => {
      const p = pasos[Math.min(n, pasos.length - 1)]!;
      n += 1;
      return { text: p.text ?? "", ...(p.tools ? { toolCalls: p.tools.map((t, i) => ({ id: `t${n}-${i}`, name: t.name, argumentsJson: JSON.stringify(t.input) })) } : {}), model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 };
    },
  } as never);
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  gateway.registerLadder("default", [provider]);
  gateway.registerLadder("escalated", [provider]);
  const handler = createLlmWhatsAppTurnHandler(repo, gateway, { defaultRole: "default", escalatedRole: "escalated" });
  const messages: Msg[] = [];
  const decir = async (content: string) => {
    messages.push({ role: "user", content });
    const r = await handler.handleInboundMessage({ organizationId, phone: "+5219990003333", messages: [...messages], customer: { isNew: true as const }, propertyId: null });
    messages.push({ role: "assistant", content: r.reply });
    return r as typeof r & { escalacion?: { motivo: string } };
  };
  return { decir, notas: async () => (await repo.listOrders(organizationId, { propertyIds: null, limit: 10 })).orders.map((o) => o.notes ?? "") };
}

const ITEM = (id: string) => [{ product_id: id, product_name: "Tenders 6 piezas", requested_quantity: 1 }];
const cotizar = (id: string, notes?: string): Paso => ({ tools: [{ name: "cotizar_pedido", input: { branch_slug: "marca-pollo", canal: "recoger", payment_method: "efectivo", items: ITEM(id), ...(notes === undefined ? {} : { notes }) } }] });
const resumen: Paso = { text: "1 × Tenders 6 piezas. Total: $195, efectivo, para recoger. ¿Confirma?" };
const cerrar = (id: string, notes?: string): Paso[] => [
  { tools: [{ name: "confirmar_resumen", input: {} }] },
  { tools: [{ name: "crear_pedido", input: { branch_slug: "marca-pollo", customer_name: "Ana", canal: "recoger", payment_method: "efectivo", items: ITEM(id), ...(notes === undefined ? {} : { notes }) } }] },
  { text: "Listo, quedó registrado por $195." },
];

describe("la nota cotizada llega a la cocina", () => {
  it.each([[undefined], [""], ["   "]])("al crear con notes=%j se usa la nota de la cotización", async (alCrear) => {
    const m = await mundo(({ pollo }) => [cotizar(pollo, "salsa ranch"), resumen, ...cerrar(pollo, alCrear)]);
    await m.decir("unos tenders con salsa ranch, para recoger, efectivo, soy Ana");
    await m.decir("sí, confirmo");
    const notas = await m.notas();
    expect(notas).toHaveLength(1);
    expect(notas[0]).toContain("salsa ranch");
  });

  it("la nota que sí manda al crear gana, y la que el cliente quitó al recotizar no revive", async () => {
    const gana = await mundo(({ pollo }) => [cotizar(pollo, "salsa ranch"), resumen, ...cerrar(pollo, "salsa cheddar")]);
    await gana.decir("unos tenders con ranch, para recoger, efectivo, soy Ana");
    await gana.decir("sí, confirmo");
    expect((await gana.notas())[0]).toMatch(/cheddar/);
    expect((await gana.notas())[0]).not.toMatch(/ranch/);

    const quitada = await mundo(({ pollo }) => [cotizar(pollo, "salsa ranch"), resumen, cotizar(pollo, ""), resumen, ...cerrar(pollo)]);
    await quitada.decir("unos tenders con ranch, para recoger, efectivo, soy Ana");
    await quitada.decir("mejor sin salsa");
    await quitada.decir("sí, confirmo");
    const n = await quitada.notas();
    expect(n).toHaveLength(1);
    expect(n[0]).not.toMatch(/ranch/);
  });
});
