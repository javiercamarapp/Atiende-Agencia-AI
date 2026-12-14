// Evals del grupo de tres marcas (14-dic): el aviso de una transferencia YA hecha respondia con la politica de pago de PM («solo aceptamos efectivo o tarjeta»), falsa para
// el grupo (perfil generico), que si acepta transferencia. Candado: fuera de PM se avisa al equipo sin afirmar politica de pago; PM conserva su texto.
import { describe, expect, it } from "vitest";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import { createLlmWhatsAppTurnHandler } from "../src/whatsapp/llm-turn-handler.ts";
import { TRANSFERENCIA_REPLY_SIN_POLITICA } from "../src/whatsapp/guards.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos" };

const GRUPO = { perfil: "generico" as const, agentName: null, businessName: "Tres marcas de prueba", toneStyle: "calido_cercano" as const, deliveryTimeText: "30 a 45 minutos" };

async function turno(perfil: "pm" | "generico_configurado" | "por_omision", texto: string) {
  const f = buildRestaurantFixture();
  if (perfil !== "por_omision") await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, perfil === "pm" ? PM : GRUPO);
  let llamadas = 0;
  const provider = new FakeLlmProvider({
    id: "guion",
    script: () => {
      llamadas += 1;
      return { text: "no deberia llamarse", model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 };
    },
  });
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  gateway.registerLadder("default", [provider]);
  gateway.registerLadder("escalated", [provider]);
  const handler = createLlmWhatsAppTurnHandler(f.repo, gateway, { defaultRole: "default", escalatedRole: "escalated" });
  const r = await handler.handleInboundMessage({ organizationId: f.organizationId, phone: "+5219990002222", messages: [{ role: "user", content: texto }], customer: { isNew: true as const }, propertyId: null });
  return { r, llamadas: () => llamadas };
}

describe("aviso de transferencia ya hecha segun el perfil", () => {
  it("perfil generico con fila propia: escala sin llamar al modelo y no afirma que solo se acepta efectivo o tarjeta", async () => {
    const { r, llamadas } = await turno("generico_configurado", "ya hice la transferencia, aquí está el comprobante");
    expect(llamadas()).toBe(0);
    expect(r.reply).toBe(TRANSFERENCIA_REPLY_SIN_POLITICA);
    expect(r.reply).not.toMatch(/efectivo o tarjeta|no registramos pagos por transferencia/);
    expect((r as { escalacion?: { motivo: string } }).escalacion).toEqual({ motivo: "transferencia" });
  });

  for (const perfil of ["pm", "por_omision"] as const) {
    it(`${perfil}: conserva la respuesta de la regla (solo efectivo o tarjeta)`, async () => {
      const { r } = await turno(perfil, "ya hice la transferencia, aquí está el comprobante");
      expect(r.reply).toMatch(/no registramos pagos por transferencia/);
      expect(r.reply).toMatch(/efectivo o tarjeta/);
    });
  }
});
