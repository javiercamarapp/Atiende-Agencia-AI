// Las sesiones de base son pocas por proceso y las comparten todas las cuentas. Mientras un modelo piensa: el panel (prueba del agente, importador de menu) no
// retiene ninguna, y un solo numero de WhatsApp ocupa como mucho una parte aunque lleguen muchos mensajes a la vez.
import { createHmac, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { LlmGateway } from "@atiende/agent-core";
import { resetDefaultRateLimiterForTests } from "@atiende/core-ratelimit";
import type { TenancyEngine } from "@atiende/core-tenancy";
import type { WhatsAppTurnHandler } from "@atiende/domain-restaurantes";
import { REMITENTE_EXCEDIDO_TEXTO, REMITENTE_MAX_TURNOS } from "../../../packages/domain-restaurantes/src/whatsapp/inbound.ts";
import { buildApp } from "../src/app.ts";
import { buildTestDeps, TEST_ENV } from "./fixtures.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

function contar(engine: TenancyEngine) {
  const abiertas = { n: 0 };
  const contado: TenancyEngine = {
    withAppSession: async (claims, fn) => {
      abiertas.n += 1;
      try {
        return await engine.withAppSession(claims, fn);
      } finally {
        abiertas.n -= 1;
      }
    },
  };
  return { abiertas, engine: contado };
}

beforeEach(() => resetDefaultRateLimiterForTests());

describe("panel", () => {
  it("la prueba del agente y el importador sueltan su sesion antes de llamar al modelo", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const { abiertas, engine } = contar(ctx.deps.engine);
    const vistas: number[] = [];
    const llmGateway = { complete: async () => (vistas.push(abiertas.n), { text: JSON.stringify({ productos: [{ nombre: "Taco", categoria: "Tacos", descripcion: null, precio: 25, esPaquete: false, incluye: [] }] }), model: "m" }) } as unknown as LlmGateway;
    const turnHandler: WhatsAppTurnHandler = { handleInboundMessage: async () => (vistas.push(abiertas.n), { reply: "hola", orderId: null, propertyId: null }) };
    const app = buildApp({ ...ctx.deps, engine, llmGateway, turnHandler });
    const raiz = `/v1/restaurantes/${ctx.propertyIdA}/admin`;
    const token = ctx.staff.owner.token;
    const prueba = await app.request(`${raiz}/agente-whatsapp/preview/mensaje`, authedJson(token, { sesionId: randomUUID(), mensajes: [{ rol: "usuario", texto: "hola" }] }));
    expect(prueba.status).toBe(200);
    const menu = await app.request(`${raiz}/menu/importar/extraer`, authedJson(token, { archivo: { nombre: "m.pdf", base64: Buffer.from("%PDF-1.7\n%%EOF").toString("base64") } }));
    expect(menu.status).toBe(200);
    expect(vistas).toEqual([0, 0]);
  });
});

function firmado(id: string, from: string, texto = "Hola"): RequestInit {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "pn-t7" }, messages: [{ id, from, type: "text", text: { body: texto } }] } }] }] });
  const firma = createHmac("sha256", TEST_ENV.whatsappAppSecret).update(raw).digest("hex");
  return { method: "POST", body: raw, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(raw)), "x-hub-signature-256": `sha256=${firma}` } };
}

async function webhook(espera: number | null, handler: WhatsAppTurnHandler) {
  const base = await buildTestDeps();
  base.restaurantesRepo.seedWhatsAppBranchChannel(base.organizationId, base.propertyId, "pn-t7");
  await base.restaurantesRepo.upsertWhatsAppAgentConfig(base.organizationId, null, { perfil: "taqueria_pm", agentName: null, businessName: null, toneStyle: null, deliveryTimeText: null, ...(espera ? { replyDebounceSeconds: espera } : {}) });
  const app = buildApp({ ...base.deps, turnHandler: handler, esperarRafaga: async () => undefined });
  return { base, mandar: (id: string, from: string) => app.request("/v1/restaurantes/whatsapp/webhook", firmado(id, from)) };
}

describe("webhook de WhatsApp", () => {
  it("ocho clientes a la vez en un numero: tres turnos simultaneos como mucho y todos reciben respuesta", async () => {
    for (const espera of [null, 2]) {
      let enTurno = 0;
      let maximo = 0;
      const w = await webhook(espera, {
        handleInboundMessage: async () => {
          enTurno += 1;
          maximo = Math.max(maximo, enTurno);
          await new Promise((r) => setTimeout(r, 15));
          enTurno -= 1;
          return { reply: "ok", orderId: null, propertyId: null };
        },
      });
      const res = await Promise.all(Array.from({ length: 8 }, (_, i) => w.mandar(`w${i}`, `52199912345${10 + i}`)));
      expect(res.map((r) => r.status)).toEqual(Array(8).fill(200));
      expect(maximo).toBe(3);
      expect(w.base.restaurantesRepo.getOutbox()).toHaveLength(8);
    }
  });

  it("con espera de rafagas el tope de turnos por remitente tambien aplica: un aviso y despues silencio", async () => {
    let turnos = 0;
    const w = await webhook(2, { handleInboundMessage: async () => ((turnos += 1), { reply: "ok", orderId: null, propertyId: null }) });
    for (let i = 0; i < REMITENTE_MAX_TURNOS + 3; i += 1) expect((await w.mandar(`w${i}`, "5219991234567")).status).toBe(200);
    expect(turnos).toBe(REMITENTE_MAX_TURNOS);
    const salidas = w.base.restaurantesRepo.getOutbox().map((o) => (o.payload as { body: string }).body);
    expect(salidas.filter((s) => s.includes(REMITENTE_EXCEDIDO_TEXTO))).toHaveLength(1);
    expect(salidas).toHaveLength(REMITENTE_MAX_TURNOS + 1);
    expect((await w.mandar("otro", "5219997654321")).status).toBe(200);
    expect(turnos).toBe(REMITENTE_MAX_TURNOS + 1);
  });
});
