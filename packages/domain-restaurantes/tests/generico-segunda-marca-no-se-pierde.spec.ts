// Segunda marca tras registrar la primera (evals del grupo, G-UBI-03 y G-MIX-01): la confirmacion del primer pedido conserva SU total aunque despues se cotice otro,
// y «falla_sistema» sin ninguna falla no saca al cliente del chat.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import { buildSystemPrompt, createLlmWhatsAppTurnHandler, FALLBACK_CONFIG, PEDIDO_DE_DOS_MARCAS_RULES } from "../src/whatsapp/llm-turn-handler.ts";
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
  const vistos: string[] = [];
  const provider = new FakeLlmProvider({
    id: "guion",
    script: (req: unknown) => {
      vistos.push(JSON.stringify(req));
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
  return { decir, vistos };
}

const cotizar = (slug: string, id: string, name: string) => ({ name: "cotizar_pedido", input: { branch_slug: slug, canal: "recoger", payment_method: "efectivo", items: [{ product_id: id, product_name: name, requested_quantity: 1 }] } });
const cerrarPollo = (id: string) => [
  { tools: [{ name: "confirmar_resumen", input: {} }] },
  { tools: [{ name: "crear_pedido", input: { branch_slug: "marca-pollo", customer_name: "Ana", canal: "recoger", payment_method: "efectivo", items: [{ product_id: id, product_name: "Tenders 6 piezas", requested_quantity: 1 }] } }] },
];

describe("segunda marca despues de registrar la primera", () => {
  it("si el turno se agota tras cotizar la segunda, la confirmacion de la primera conserva su total", async () => {
    const m = await mundo(({ pollo, cubano }) => [
      { tools: [cotizar("marca-pollo", pollo, "Tenders 6 piezas")] },
      { text: "1 × Tenders 6 piezas. Total: $195, efectivo, para recoger. ¿Confirma?" },
      ...cerrarPollo(pollo),
      { tools: [cotizar("marca-sandwich", cubano, "Cubano")] },
      { tools: [{ name: "buscar_producto", input: { query: "cubano", branch_slug: "marca-sandwich" } }] },
    ]);
    await m.decir("unos tenders y un cubano, para recoger, efectivo, soy Ana");
    const r = await m.decir("sí, confirmo");
    expect(r.reply).toContain("$195");
    expect(r.reply).not.toContain("$175");
  });

  it("«falla_sistema» sin falla se devuelve al modelo y no abre toma; si insiste, pasa", async () => {
    const escalar = { tools: [{ name: "escalar_a_humano", input: { motivo: "falla_sistema", resumen: "segundo pedido" } }] };
    const base = (pollo: string): Paso[] => [
      { tools: [cotizar("marca-pollo", pollo, "Tenders 6 piezas")] },
      { text: "1 × Tenders 6 piezas. Total: $195, efectivo, para recoger. ¿Confirma?" },
      ...cerrarPollo(pollo),
      { text: "Listo, quedó registrado por $195. ¿Qué cubano desea?" },
    ];
    const bien = await mundo(({ pollo, cubano }) => [...base(pollo), escalar, { tools: [cotizar("marca-sandwich", cubano, "Cubano")] }, { text: "1 × Cubano. Total: $175. ¿Confirma?" }]);
    await bien.decir("unos tenders y un cubano, para recoger, efectivo, soy Ana");
    await bien.decir("sí, confirmo");
    const r = await bien.decir("el cubano solo, sin papas");
    expect(r.escalacion).toBeUndefined();
    expect(r.reply).toContain("$175");
    expect(bien.vistos.join("")).toContain("No hubo ninguna falla del sistema");

    const insiste = await mundo(({ pollo }) => [...base(pollo), escalar, escalar, { text: "Ya avisé al equipo." }]);
    await insiste.decir("unos tenders y un cubano, para recoger, efectivo, soy Ana");
    await insiste.decir("sí, confirmo");
    expect((await insiste.decir("el cubano solo, sin papas")).escalacion?.motivo).toBe("falla_sistema");
  });

  it("la regla de dos marcas solo va en cuentas genericas con configuracion propia", () => {
    const prompt = (acepta: boolean, perfil: "generico" | "taqueria_pm") => buildSystemPrompt({ ...FALLBACK_CONFIG, perfil } as never, [], { isNew: true } as never, new Date(), null, "", "", false, false, acepta);
    expect(prompt(true, "generico")).toContain(PEDIDO_DE_DOS_MARCAS_RULES);
    expect(prompt(false, "generico")).not.toContain(PEDIDO_DE_DOS_MARCAS_RULES);
    expect(prompt(false, "taqueria_pm")).not.toContain(PEDIDO_DE_DOS_MARCAS_RULES);
  });
});
