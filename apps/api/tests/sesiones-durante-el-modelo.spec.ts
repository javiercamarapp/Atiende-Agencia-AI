// Las sesiones de base son pocas por proceso y las comparten todas las cuentas. Mientras responde un modelo o cualquier otro servicio externo, ni el webhook de WhatsApp ni el panel
// ni las tareas programadas retienen una; y un solo numero de WhatsApp ocupa como mucho una parte de los turnos aunque lleguen muchos mensajes a la vez.
// (La prueba contra Postgres real, con conexiones de verdad, es `restaurantes-whatsapp-turno-por-tramos-pg-real.spec.ts`.)
import { createHmac, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmGateway } from "@atiende/agent-core";
import { resetDefaultRateLimiterForTests } from "@atiende/core-ratelimit";
import type { TenancyEngine } from "@atiende/core-tenancy";
import type { WhatsAppTurnHandler } from "@atiende/domain-restaurantes";
import { REMITENTE_EXCEDIDO_TEXTO, REMITENTE_MAX_TURNOS } from "../../../packages/domain-restaurantes/src/whatsapp/inbound.ts";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { vigilarSaludMetaBestEffort } from "../src/salud/salud-meta.ts";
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

function firmado(id: string, from: string, contenido: string | { readonly audio: string } = "Hola"): RequestInit {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "pn-t7" }, messages: [{ id, from, ...(typeof contenido === "string" ? { type: "text", text: { body: contenido } } : { type: "audio", audio: { id: contenido.audio, mime_type: "audio/ogg" } }) }] } }] }] });
  const firma = createHmac("sha256", TEST_ENV.whatsappAppSecret).update(raw).digest("hex");
  return { method: "POST", body: raw, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(raw)), "x-hub-signature-256": `sha256=${firma}` } };
}

async function webhook(espera: number | null, handler: WhatsAppTurnHandler, extra: Partial<AppDeps> = {}) {
  const base = await buildTestDeps();
  base.restaurantesRepo.seedWhatsAppBranchChannel(base.organizationId, base.propertyId, "pn-t7");
  await base.restaurantesRepo.upsertWhatsAppAgentConfig(base.organizationId, null, { perfil: "taqueria_pm", agentName: null, businessName: null, toneStyle: null, deliveryTimeText: null, ...(espera ? { replyDebounceSeconds: espera } : {}) });
  const { abiertas, engine } = contar(base.deps.engine);
  const app = buildApp({ ...base.deps, engine, turnHandler: handler, esperarRafaga: async () => undefined, ...extra });
  return { base, abiertas, mandar: (id: string, from: string, contenido?: string | { readonly audio: string }) => app.request("/v1/restaurantes/whatsapp/webhook", firmado(id, from, contenido)) };
}

afterEach(() => vi.unstubAllGlobals());

describe("servicios externos", () => {
  it("el alta de un numero con Meta: ninguna llamada a Meta con una sesion abierta", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const { abiertas, engine } = contar(ctx.deps.engine);
    const vistas: number[] = [];
    vi.stubGlobal("fetch", async (url: string | URL) => {
      vistas.push(abiertas.n);
      const ruta = new URL(String(url)).pathname;
      if (ruta.endsWith("/oauth/access_token")) return Response.json({ access_token: "x".repeat(40) });
      if (ruta.endsWith("/phone_numbers")) return Response.json({ data: [{ id: "555000111", display_phone_number: "+52 999 123 4567", verified_name: "Los Taquitos" }] });
      return Response.json({ success: true });
    });
    const env = { ...ctx.deps.env, whatsappEmbeddedSignup: true, metaAppId: "1234567890", whatsappEsConfigId: "555666777", whatsappSystemUserId: "998877", whatsappAccessToken: "token-de-prueba" };
    const app = buildApp({ ...ctx.deps, engine, env });
    const r = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/whatsapp/embedded-signup`, authedJson(ctx.staff.owner.token, { code: "AQBcodigo-de-meta-123", wabaId: "1234567", phoneNumberId: "555000111" }));
    expect(r.status).toBe(201);
    expect(vistas.length).toBeGreaterThan(3);
    expect(vistas.every((n) => n === 0)).toBe(true);
  });

  it("la vigilancia del token de Meta lo lee antes de abrir la sesion", async () => {
    const base = await buildTestDeps();
    const { abiertas, engine } = contar(base.deps.engine);
    let vista = -1;
    const lectorToken = { leer: async () => ((vista = abiertas.n), { valido: true, expiraEn: null }) };
    const r = await vigilarSaludMetaBestEffort({ ...base.deps, engine, saludMeta: { lectorToken, reloj: () => new Date("2026-12-27T10:01:00Z") } });
    expect(vista).toBe(0);
    expect(r.token).toBe("sin_fecha");
  });
});

describe("webhook de WhatsApp", () => {
  it("ni el turno del agente ni la transcripcion de una nota de voz corren con una sesion abierta, en los tres modos", async () => {
    for (const modo of [{ espera: null }, { espera: 2 }, { espera: null, extra: { turnoAsincrono: async () => true } }] as const) {
      const vistas: number[] = [];
      const ref: { abiertas?: { n: number } } = {};
      const mirar = <T>(v: T): T => (vistas.push(ref.abiertas!.n), v);
      const w = await webhook(modo.espera, { handleInboundMessage: async () => mirar({ reply: "ok", orderId: null, propertyId: null }) }, {
        ...("extra" in modo ? modo.extra : {}),
        notasDeVoz: { descargar: async () => mirar({ bytes: new Uint8Array(3), mimeType: "audio/ogg", durationSeconds: 1 }), transcribir: async () => mirar({ texto: "dos tacos" }) },
      });
      ref.abiertas = w.abiertas;
      expect((await w.mandar("w1", "5219991234567")).status).toBe(200);
      expect((await w.mandar("w2", "5219991234568", { audio: "m" })).status).toBe(200);
      expect(vistas).toEqual([0, 0, 0, 0]);
      expect(w.base.restaurantesRepo.getOutbox()).toHaveLength(2);
    }
  });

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
