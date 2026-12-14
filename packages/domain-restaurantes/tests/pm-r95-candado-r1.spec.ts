// Ronda 95 (R1, L11 y L12 de las corridas reales): cotizar_pedido rechazo el pedido por debajo del minimo y su error ya trae «faltan $X», pero el modelo solo dijo el minimo y
// el subtotal. Candado (perfil PM): si el texto final del turno no menciona el faltante exacto, el servidor lo agrega antes de la ultima pregunta. Si el modelo ya lo dijo, si
// una cotizacion posterior del turno paso, o con otro perfil, el texto no cambia.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import type { LlmCompletionRequest, LlmCompletionResult } from "@atiende/agent-core";
import { conFaltanteDelMinimo } from "../src/whatsapp/guards.ts";
import { createLlmWhatsAppTurnHandler } from "../src/whatsapp/llm-turn-handler.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T13:00:00-06:00"));
});
afterEach(() => vi.useRealTimers());

const ERROR_MINIMO = "El pedido mínimo a domicilio en Francisco de Montejo es de $200. El pedido suma $84; faltan $116 para alcanzarlo. No se puede registrar por debajo del mínimo: ofrezca agregar productos o pasar a recoger.";

describe("conFaltanteDelMinimo", () => {
  it("agrega el faltante exacto antes de la ultima pregunta", () => {
    expect(conFaltanteDelMinimo("Dos tacos cuestan $84; a domicilio el mínimo es de $200. ¿Desea agregar algo o prefiere recoger?", ERROR_MINIMO)).toBe(
      "Dos tacos cuestan $84; a domicilio el mínimo es de $200. Le faltan $116 para alcanzar el pedido mínimo. ¿Desea agregar algo o prefiere recoger?",
    );
  });
  it("sin pregunta, lo agrega al final", () => {
    expect(conFaltanteDelMinimo("El mínimo a domicilio es de $200.", ERROR_MINIMO)).toBe("El mínimo a domicilio es de $200. Le faltan $116 para alcanzar el pedido mínimo.");
  });
  it("si el modelo ya dijo el faltante, o no hubo error de minimo, no cambia nada", () => {
    const dicho = "El mínimo es de $200 y le faltan $116. ¿Agrega algo?";
    expect(conFaltanteDelMinimo(dicho, ERROR_MINIMO)).toBe(dicho);
    expect(conFaltanteDelMinimo("¿Agrega algo?", null)).toBe("¿Agrega algo?");
    expect(conFaltanteDelMinimo("¿Agrega algo?", "La sucursal está cerrada.")).toBe("¿Agrega algo?");
  });
});

const texto = (text: string): LlmCompletionResult => ({ text, model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 });
const llamada = (name: string, args: object): LlmCompletionResult => ({ text: "", toolCalls: [{ id: `c_${name}_${Math.random()}`, name, argumentsJson: JSON.stringify(args) }], model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 });
const pasoDelTurno = (request: LlmCompletionRequest) => {
  const msgs = request.messages;
  return msgs.slice(msgs.map((m) => m.role).lastIndexOf("user") + 1).filter((m) => m.role === "tool").length;
};

async function turno(op: { readonly perfilPm: boolean; readonly respuesta: string }) {
  const f = buildRestaurantFixture();
  f.repo.seedBranchPolicy(f.propertyId, { horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "23:00" }], pedidoMinimoRecoger: 200 });
  void f.repo.upsertBranchZonaHoraria(f.propertyId, "America/Merida");
  if (op.perfilPm) await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, { perfil: "taqueria_pm", agentName: null, businessName: "Los Taquitos de PM", toneStyle: null, deliveryTimeText: null, escalationReasonsOff: [] });
  const base = { branch_slug: "fco-montejo", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }], canal: "recoger" };
  const script = (request: LlmCompletionRequest): LlmCompletionResult => (pasoDelTurno(request) === 0 ? llamada("cotizar_pedido", base) : texto(op.respuesta));
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  gateway.registerLadder("default", [new FakeLlmProvider({ id: "guion", script })]);
  gateway.registerLadder("escalated", [new FakeLlmProvider({ id: "esc", script })]);
  const handler = createLlmWhatsAppTurnHandler(f.repo, gateway, { defaultRole: "default", escalatedRole: "escalated", now: () => new Date() });
  return handler.handleInboundMessage({ organizationId: f.organizationId, phone: "+5219990001111", customer: { isNew: true as const }, propertyId: null, messages: [{ role: "user", content: "Hola, quiero 2 coca cola para recoger en Francisco de Montejo" }] });
}

describe("candado de R1 en el turno de WhatsApp (perfil PM)", () => {
  it("el minimo rechaza la cotizacion y el modelo no dice el faltante: el servidor lo agrega", async () => {
    const t = await turno({ perfilPm: true, respuesta: "Dos Coca-Cola suman $90 y el mínimo es de $200. ¿Desea agregar algo?" });
    expect(t.reply).toContain("Le faltan $110 para alcanzar el pedido mínimo.");
  });
  it("si el modelo ya lo dijo no se repite; con otro perfil no se toca", async () => {
    const dicho = await turno({ perfilPm: true, respuesta: "El mínimo es de $200 y le faltan $110. ¿Desea agregar algo?" });
    expect(dicho.reply.match(/\$110/g)).toHaveLength(1);
    const otro = await turno({ perfilPm: false, respuesta: "Dos Coca-Cola suman $90 y el mínimo es de $200. ¿Desea agregar algo?" });
    expect(otro.reply).not.toContain("Le faltan");
  });
});
