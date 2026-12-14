// Ronda 95 (L47 y C21 de las corridas reales): crear_pedido fallo por un error del sistema y el modelo contesto «la sucursal le confirmara» sin reintentar ni avisar al equipo:
// el pedido se perdia sin que nadie del restaurante se enterara. Candado (perfil PM sin cerebro v2): el error de crear_pedido le dice al modelo que NO hay pedido, que reintente una
// vez y que despues escale; si el turno termina sin pedido y sin aviso, el servidor deja el aviso falla_sistema. Con el pedido creado o con el aviso ya dado, no hace nada.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import type { LlmCompletionRequest, LlmCompletionResult } from "@atiende/agent-core";
import { AVISO_CREAR_PEDIDO_FALLO_INTERNO, ERROR_INTERNO_CREAR_PEDIDO, executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { createLlmWhatsAppTurnHandler } from "../src/whatsapp/llm-turn-handler.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T13:00:00-06:00"));
});
afterEach(() => vi.useRealTimers());

const texto = (text: string): LlmCompletionResult => ({ text, model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 });
const llamada = (name: string, args: object): LlmCompletionResult => ({ text: "", toolCalls: [{ id: `c_${name}_${Math.random()}`, name, argumentsJson: JSON.stringify(args) }], model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 });
function pasoDelTurno(request: LlmCompletionRequest): number {
  const msgs = request.messages;
  return msgs.slice(msgs.map((m) => m.role).lastIndexOf("user") + 1).filter((m) => m.role === "tool").length;
}

type TrasFallo = "contesta_sin_escalar" | "escala_el_modelo";
async function escenario(op: { readonly perfilPm: boolean; readonly crearFalla: boolean; readonly trasFallo: TrasFallo }) {
  const f = buildRestaurantFixture();
  f.repo.seedBranchPolicy(f.propertyId, { horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "23:00" }] });
  void f.repo.upsertBranchZonaHoraria(f.propertyId, "America/Merida");
  if (op.perfilPm) await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, { perfil: "taqueria_pm", agentName: null, businessName: "Los Taquitos de PM", toneStyle: null, deliveryTimeText: null, escalationReasonsOff: [] });
  if (op.crearFalla) vi.spyOn(f.repo, "createOrderIdempotent").mockRejectedValue(new Error("conexion perdida"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const base = { branch_slug: "fco-montejo", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 3 }], canal: "recoger" };
  const script = (request: LlmCompletionRequest): LlmCompletionResult => {
    const paso = pasoDelTurno(request);
    const ultimo = [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    if (/quiero/i.test(ultimo)) return paso === 0 ? llamada("cotizar_pedido", base) : texto("Son 3 Coca-Cola, pago en efectivo. El total es $135. ¿Es correcto?");
    if (paso === 0) return llamada("confirmar_resumen", {});
    if (paso === 1) return llamada("crear_pedido", { ...base, customer_name: "Javier", payment_method: "efectivo" });
    if (op.trasFallo === "escala_el_modelo" && paso === 2) return llamada("escalar_a_humano", { customer_name: "Javier", motivo: "falla_sistema", resumen: "no se pudo crear el pedido" });
    return texto("No pude confirmar si el pedido quedó registrado. La sucursal verificará y le confirmará.");
  };
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  gateway.registerLadder("default", [new FakeLlmProvider({ id: "guion", script })]);
  gateway.registerLadder("escalated", [new FakeLlmProvider({ id: "esc", script })]);
  const handler = createLlmWhatsAppTurnHandler(f.repo, gateway, { defaultRole: "default", escalatedRole: "escalated", now: () => new Date() });
  const comun = { organizationId: f.organizationId, phone: "+5219990001111", customer: { isNew: true as const }, propertyId: null };
  const pedido = "Hola, quiero 3 coca cola para recoger, pago en efectivo";
  const t1 = await handler.handleInboundMessage({ ...comun, messages: [{ role: "user", content: pedido }] });
  const t2 = await handler.handleInboundMessage({ ...comun, messages: [{ role: "user", content: pedido }, { role: "assistant", content: t1.reply }, { role: "user", content: "Sí, es correcto" }] });
  return { f, t2 };
}
const avisos = (f: Awaited<ReturnType<typeof escenario>>["f"]) => f.repo.listCallbackRequests(f.organizationId);

describe("candado de R12: crear_pedido falla por error del sistema (perfil PM sin cerebro v2)", () => {
  it("el error de crear_pedido dice que NO hay pedido, pide un reintento y luego escalar falla_sistema", async () => {
    const f = buildRestaurantFixture();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(f.repo, "runWithRowSavepoint").mockRejectedValueOnce(new Error("conexion perdida"));
    const r = await executeAgentToolSafely(f.repo, { organizationId: f.organizationId, channel: "whatsapp", phone: "9991234567" }, "crear_pedido", {});
    expect(r.result).toEqual({ error: ERROR_INTERNO_CREAR_PEDIDO });
    expect(r.fallaSistema).toBe(true);
    expect(ERROR_INTERNO_CREAR_PEDIDO).toMatch(/^Error interno al ejecutar la herramienta/);
    expect(ERROR_INTERNO_CREAR_PEDIDO).toMatch(/NO se creó el pedido.*UNA sola vez.*falla_sistema/);
  });

  it("el modelo contesta sin escalar: el servidor deja el aviso falla_sistema", async () => {
    const { f, t2 } = await escenario({ perfilPm: true, crearFalla: true, trasFallo: "contesta_sin_escalar" });
    expect(t2.orderId).toBeNull();
    expect(t2.escalacion).toMatchObject({ motivo: "falla_sistema" });
    expect(avisos(f).some((a) => JSON.stringify(a).includes(AVISO_CREAR_PEDIDO_FALLO_INTERNO))).toBe(true);
  });

  it("el modelo ya escalo: el servidor no deja un segundo aviso", async () => {
    const { f, t2 } = await escenario({ perfilPm: true, crearFalla: true, trasFallo: "escala_el_modelo" });
    expect(t2.escalacion).toMatchObject({ motivo: "falla_sistema" });
    expect(avisos(f).some((a) => JSON.stringify(a).includes(AVISO_CREAR_PEDIDO_FALLO_INTERNO))).toBe(false);
  });

  it("sin falla (pedido creado) o con otro perfil, el candado no actua", async () => {
    const ok = await escenario({ perfilPm: true, crearFalla: false, trasFallo: "contesta_sin_escalar" });
    expect(ok.t2.orderId).toBeTruthy();
    expect(avisos(ok.f).some((a) => JSON.stringify(a).includes(AVISO_CREAR_PEDIDO_FALLO_INTERNO))).toBe(false);
    const generico = await escenario({ perfilPm: false, crearFalla: true, trasFallo: "contesta_sin_escalar" });
    expect(avisos(generico.f).some((a) => JSON.stringify(a).includes(AVISO_CREAR_PEDIDO_FALLO_INTERNO))).toBe(false);
  });
});
