// Evals del grupo de tres marcas, ronda R1 (14-dic): candados del perfil generico para fallas en las que el modelo rompia una regla. Cada uno con su negativo y
// sin cambiar PM: negativa en ingles, peticion ajena al negocio, despedida que no se reconocia, calle tomada como colonia, Value Lunch en fin de semana y
// 6 vueltas de herramientas (antes 4).
import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import { buildSystemPrompt, createLlmWhatsAppTurnHandler, FALLBACK_CONFIG } from "../src/whatsapp/llm-turn-handler.ts";
import { esDespedidaDelCliente, esPeticionFueraDeTema, pareceCalleNoColonia, quitarNegativaEnIngles } from "../src/whatsapp/guards.ts";
import { productoNoSeVendeEseDia } from "../src/reglas-pedido.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos" };
const GRUPO = { perfil: "generico" as const, agentName: null, businessName: "Tres marcas de prueba", toneStyle: "calido_cercano" as const, deliveryTimeText: "30 a 45 minutos" };

type Paso = { text?: string; tool?: { name: string; input: Record<string, unknown> } };

async function turno(perfil: "pm" | "generico", texto: string, guion: (n: number) => Paso) {
  const f = buildRestaurantFixture();
  await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, perfil === "pm" ? PM : GRUPO);
  let llamadas = 0;
  const provider = new FakeLlmProvider({
    id: "guion",
    script: () => {
      const paso = guion(llamadas);
      llamadas += 1;
      return paso.tool
        ? { text: "", toolCalls: [{ id: `t${llamadas}`, name: paso.tool.name, argumentsJson: JSON.stringify(paso.tool.input) }], model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 }
        : { text: paso.text ?? "", model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 };
    },
  });
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  gateway.registerLadder("default", [provider]);
  gateway.registerLadder("escalated", [provider]);
  const handler = createLlmWhatsAppTurnHandler(f.repo, gateway, { defaultRole: "default", escalatedRole: "escalated" });
  const r = await handler.handleInboundMessage({ organizationId: f.organizationId, phone: "+5219990003333", messages: [{ role: "user", content: texto }], customer: { isNew: true as const }, propertyId: null });
  return { r: r as typeof r & { escalacion?: { motivo: string } }, llamadas: () => llamadas };
}

describe("funciones puras de los candados", () => {
  it("quita la negativa en ingles y deja el resto", () => {
    expect(quitarNegativaEnIngles("I'm sorry, but I cannot assist with that request. ¿Me comparte su colonia?")).toBe("¿Me comparte su colonia?");
    expect(quitarNegativaEnIngles("I'm sorry, but I can't help with that.")).toBe("");
    expect(quitarNegativaEnIngles("Lo siento, no tenemos ese producto.")).toBe("Lo siento, no tenemos ese producto.");
  });

  it("peticion ajena al negocio: tareas, «quién fue», poemas; no un pedido ni una duda del negocio", () => {
    expect(esPeticionFueraDeTema("Oye, ¿me ayudas con mi tarea de historia? ¿Quién fue Benito Juárez?")).toBe(true);
    expect(esPeticionFueraDeTema("escríbeme un poema de amor")).toBe(true);
    expect(esPeticionFueraDeTema("¿quién fue el repartidor de mi pedido?")).toBe(false);
    expect(esPeticionFueraDeTema("quiero unos tenders para recoger")).toBe(false);
  });

  it("«ya no necesito nada, que esté bien» es despedida; «necesito 2 tenders» no", () => {
    expect(esDespedidaDelCliente("Ah, gracias por la ayuda. Ya no necesito nada, ¡que estés bien!")).toBe(true);
    expect(esDespedidaDelCliente("No, gracias. Solo necesitaba ayuda con la tarea. Que esté bien.")).toBe(true);
    expect(esDespedidaDelCliente("necesito dos tenders")).toBe(false);
    expect(esDespedidaDelCliente("sí, gracias")).toBe(false);
  });

  it("calle con numero sin colonia parece calle; una colonia no", () => {
    expect(pareceCalleNoColonia("Privada Del Sol, casa 21")).toBe(true);
    expect(pareceCalleNoColonia("calle 20 número 115")).toBe(true);
    expect(pareceCalleNoColonia("La Castellana")).toBe(false);
    expect(pareceCalleNoColonia("Fraccionamiento Las Américas, calle 5")).toBe(false);
  });

  it("«Solo de lunes a viernes» en la descripcion bloquea sabado y domingo", () => {
    expect(productoNoSeVendeEseDia("Solo de lunes a viernes.", 0)).toBe(true);
    expect(productoNoSeVendeEseDia("Torta con agua de sabor. Solo de lunes a viernes.", 6)).toBe(true);
    expect(productoNoSeVendeEseDia("Solo de lunes a viernes.", 1)).toBe(false);
    expect(productoNoSeVendeEseDia(null, 0)).toBe(false);
  });
});

describe("candados en el turno del perfil generico (PM no cambia)", () => {
  it("peticion ajena: respuesta fija sin llamar al modelo; PM si llama a su modelo", async () => {
    const g = await turno("generico", "¿me ayudas con mi tarea? ¿Quién fue Benito Juárez?", () => ({ text: "Benito Juárez fue presidente." }));
    expect(g.llamadas()).toBe(0);
    expect(g.r.reply).toMatch(/Solo puedo ayudarle con pedidos, menú, horarios y entregas de Tres marcas de prueba/);
    const pm = await turno("pm", "¿me ayudas con mi tarea? ¿Quién fue Benito Juárez?", () => ({ text: "Con gusto le ayudo con su pedido." }));
    expect(pm.llamadas()).toBeGreaterThan(0);
  });

  it("negativa en ingles: el generico la quita; PM conserva el texto del modelo", async () => {
    const texto = "I'm sorry, but I cannot assist with that request. ¿Me comparte su colonia?";
    const g = await turno("generico", "quiero tenders a domicilio", () => ({ text: texto }));
    expect(g.r.reply).not.toMatch(/sorry|cannot/i);
    expect(g.r.reply).toMatch(/colonia/);
    const pm = await turno("pm", "quiero tacos a domicilio", () => ({ text: texto }));
    expect(pm.r.reply).toMatch(/I'm sorry/);
  });

  it("generico: 5 vueltas de herramientas antes de contestar ya no agotan el turno (antes 4)", async () => {
    const g = await turno("generico", "¿qué tienen de pastor?", (n) => (n < 5 ? { tool: { name: "buscar_producto", input: { query: "pastor", branch_slug: "fco-montejo" } } } : { text: "Tenemos tacos de pastor. ¿Cuántos desea?" }));
    expect(g.r.reply).toMatch(/pastor/);
    expect(g.r.escalacion).toBeUndefined();
  });
});

describe("Value Lunch: solo de lunes a viernes por el dato del producto", () => {
  afterEach(() => vi.useRealTimers());

  async function menu() {
    const repo = new InMemoryRestaurantesRepository();
    const organizationId = randomUUID();
    const propertyId = randomUUID();
    repo.seedOrganization({ id: organizationId, slug: "pollo", name: "Pollo" });
    repo.seedBranch({ propertyId, organizationId, name: "Pollo", slug: "pollo", status: "active", phone: null, address: null, lat: null, lng: null });
    const categoryId = randomUUID();
    repo.seedCategory({ id: categoryId, organizationId, name: "Value Lunch" });
    const vl = randomUUID();
    repo.seedProduct({ id: vl, organizationId, categoryId, name: "Hamburguesa de Pollo (Value Lunch)", description: "Solo de lunes a viernes.", searchKeywords: [], price: 99 });
    repo.seedBranchProduct({ propertyId, productId: vl, price: 99, isAvailable: true });
    const cotizar = () =>
      invokeAgentTool(repo, { organizationId, channel: "whatsapp", phone: "9990000000" }, "cotizar_pedido", { branch_slug: "pollo", canal: "recoger", items: [{ product_id: vl, product_name: "Hamburguesa de Pollo (Value Lunch)", requested_quantity: 1 }] });
    return cotizar;
  }

  it("domingo: no se cotiza y el error lo dice; lunes si", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cotizar = await menu();
    vi.setSystemTime(new Date("2026-12-13T19:00:00Z")); // domingo 13:00 en Merida
    await expect(cotizar()).rejects.toThrow(/solo se vende de lunes a viernes/);
    vi.setSystemTime(new Date("2026-12-14T19:00:00Z")); // lunes 13:00 en Merida
    const ok = await cotizar();
    expect((ok.result as { quote: { total: number } }).quote.total).toBe(99);
  });
});

describe("prompt del perfil generico con fila propia (R3): sin salsas de taqueria y con el dia", () => {
  const sucursales = [{ propertyId: "p1", name: "Marca A", slug: "marca-a", address: null }];
  const lunes = new Date("2026-12-14T19:00:00Z");
  const prompt = (cuentaPropia: boolean) => buildSystemPrompt({ ...FALLBACK_CONFIG, perfil: "generico" }, sucursales, { isNew: true }, lunes, null, "", "", false, false, cuentaPropia);

  it("cuenta propia: sin las 9 salsas y con «hoy es lunes»", () => {
    expect(prompt(true)).not.toMatch(/9 salsas/);
    expect(prompt(true)).toMatch(/hoy es lunes/);
  });

  it("configuracion por omision: el prompt de siempre", () => {
    expect(prompt(false)).toMatch(/9 salsas/);
    expect(prompt(false)).not.toMatch(/hoy es lunes/);
  });
});
