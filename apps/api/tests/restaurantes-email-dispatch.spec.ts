// Hallazgo de auditoría (severidad MEDIA, "restaurantes no envía ningún correo:
// sin plantilla, sin dispatcher, sin remitente — solo WhatsApp"): POST/GET
// /internal/restaurantes/email-dispatch.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InMemorySaludRepository } from "@atiende/db";
import { conEmisiones } from "./support/emisiones.ts";
import { buildApp } from "../src/app.ts";
import { buildTestDeps, jsonRequestInit, TEST_ENV } from "./fixtures.ts";

describe("POST /internal/restaurantes/email-dispatch", () => {
  it("sin el secreto interno responde 401", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request("/internal/restaurantes/email-dispatch", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("fix a2b: sin RESEND_API_KEY configurada, responde 'not_configured' y NO reclama nada (cero intentos quemados)", async () => {
    const { deps, restaurantesRepo, products } = await buildTestDeps();
    const app = buildApp(deps);

    // Crea el pedido vía el endpoint HTTP público real (source=voice) — es esa ruta
    // (orders.ts::createOrder, best-effort) quien encola el correo real, no una
    // llamada directa al dominio.
    const createRes = await app.request(
      "/v1/restaurantes/los-taquitos-de-pm/orders",
      jsonRequestInit(
        {
          branch_slug: "fco-montejo",
          customer_name: "Cliente Correo",
          customer_phone: "9991112222",
          customer_email: "cliente@example.com",
          canal: "recoger",
          payment_method: "efectivo",
          items: [{ product_id: products.cocaCola, requested_quantity: 1 }],
          source: "voice",
        },
        { "x-atiende-tool-secret": "test-voice-tool-secret" },
      ),
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { order: { customerEmail: string | null } };
    expect(created.order.customerEmail).toBe("cliente@example.com");

    const res = await app.request("/internal/restaurantes/email-dispatch", { method: "POST", headers: { "x-atiende-internal-secret": TEST_ENV.internalSecret } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; processed: number; sent: number; failed: number };
    // Fix a2b (CRÍTICO, seguimiento PR #166): sin proveedor configurado, NUNCA
    // se reclama el outbox (cross-tenant, cuenta intento) -- antes de este
    // fix, `processed`/`failed` eran 1 aquí, quemando un intento por cada
    // invocación sin que Resend jamás lo hubiera visto.
    expect(body.status).toBe("not_configured");
    expect(body.processed).toBe(0);
    expect(body.sent).toBe(0);
    expect(body.failed).toBe(0);

    const job = restaurantesRepo.getOutbox().find((o) => o.channel === "email" && o.eventType === "order.created.email");
    expect(job?.status).toBe("pending");
  });

  it("un pedido SIN correo (voz/WhatsApp-first, el caso real de hoy) no encola nada — el dispatch queda en 0", async () => {
    const { deps, products } = await buildTestDeps();
    const app = buildApp(deps);

    const createRes = await app.request(
      "/v1/restaurantes/los-taquitos-de-pm/orders",
      jsonRequestInit(
        { branch_slug: "fco-montejo", customer_name: "Cliente Sin Correo", customer_phone: "9991112222", canal: "recoger", payment_method: "efectivo", items: [{ product_id: products.cocaCola, requested_quantity: 1 }], source: "voice" },
        { "x-atiende-tool-secret": "test-voice-tool-secret" },
      ),
    );
    expect(createRes.status).toBe(200);

    const res = await app.request("/internal/restaurantes/email-dispatch", { method: "POST", headers: { "x-atiende-internal-secret": TEST_ENV.internalSecret } });
    const body = (await res.json()) as { processed: number };
    expect(body.processed).toBe(0);
  });

  // Wiring real del scheduler (vercel.json::crons): Vercel Cron SIEMPRE dispara
  // GET, nunca POST, y solo sabe mandar el secreto como
  // `Authorization: Bearer <CRON_SECRET>` — nunca el header custom
  // `x-atiende-internal-secret`. Ver internalOrCronSecretMatches (http-security.ts).
  it("GET con Authorization: Bearer <secreto> (forma real en que Vercel Cron invoca la ruta) también autentica", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request("/internal/restaurantes/email-dispatch", { method: "GET", headers: { authorization: `Bearer ${TEST_ENV.internalSecret}` } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it("GET sin ningún secreto responde 401", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request("/internal/restaurantes/email-dispatch", { method: "GET" });
    expect(res.status).toBe(401);
  });

  it("GET con un Bearer incorrecto responde 401", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request("/internal/restaurantes/email-dispatch", { method: "GET", headers: { authorization: "Bearer secreto-equivocado" } });
    expect(res.status).toBe(401);
  });
});

describe("una transaccion por correo, con tope de tiempo y fallas visibles", () => {
  async function armar(n: number, alResponder: (to: string) => Response, reloj?: () => number) {
    const base = await buildTestDeps();
    for (let i = 0; i < n; i += 1) {
      await base.restaurantesRepo.enqueueMessagingOutbox(base.organizationId, "email", "prueba.email", `prueba:${i}`, { to: `c${i}@example.com`, subject: "Asunto", html: "<p>x</p>" });
    }
    const salud = base.deps.saludRepo as InMemorySaludRepository;
    salud.addPlatformSuperadmin("admin-1");
    const enviados: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      const to = (JSON.parse(String(init.body)) as { to: string }).to;
      enviados.push(to);
      return alResponder(to);
    });
    let sesiones = 0;
    const { deps, emisiones } = conEmisiones({
      ...base.deps,
      env: { ...base.deps.env, resend: { apiKey: "re_prueba", from: "a@b.com" } },
      ...(reloj ? { relojMs: reloj } : {}),
      engine: { withAppSession: (c, fn) => { sesiones += 1; return base.deps.engine.withAppSession(c, fn); } } as typeof base.deps.engine,
    });
    const correr = async () => {
      const res = await buildApp(deps).request("/internal/restaurantes/email-dispatch", { method: "GET", headers: { authorization: `Bearer ${TEST_ENV.internalSecret}` } });
      return { status: res.status, cuerpo: (await res.json()) as { processed: number; sent: number; failed: number; dead: number } };
    };
    const latido = async () => (await salud.listCronHeartbeatsForSuperadmin("admin-1")).find((l) => l.cronName === "/internal/restaurantes/email-dispatch");
    return { correr, latido, enviados, emisiones, sesiones: () => sesiones, outbox: () => base.restaurantesRepo.getOutbox().filter((o) => o.channel === "email") };
  }
  afterEach(() => vi.unstubAllGlobals());
  const ok = () => new Response("{}", { status: 200 });

  it("el correo que falla no frena a los demas ni gasta mas de un intento por corrida; 200 y latido en error", async () => {
    const t = await armar(3, (to) => (to.startsWith("c0") ? new Response("no", { status: 500 }) : ok()));
    expect(await t.correr()).toMatchObject({ status: 200, cuerpo: { processed: 3, sent: 2, failed: 1, dead: 0 } });
    expect(t.enviados).toEqual(["c0@example.com", "c1@example.com", "c2@example.com"]);
    expect(t.outbox().map((o) => [o.status, o.attempts])).toEqual([["failed", 1], ["sent", 1], ["sent", 1]]);
    expect(t.sesiones()).toBeGreaterThanOrEqual(3);
    const l = await t.latido();
    expect(l).toMatchObject({ lastStatus: "error" });
    expect(l?.lastError).not.toContain("@");
  });

  it("al agotar los intentos queda sin entregar y avisa UNA vez en la campana del negocio, sin datos del cliente", async () => {
    const t = await armar(1, () => new Response("no", { status: 500 }));
    const reloj = vi.spyOn(Date, "now");
    const inicio = Date.now();
    for (let i = 0; i < 6; i += 1) {
      reloj.mockReturnValue(inicio + i * 3_600_000); // pasada la espera creciente
      await t.correr();
    }
    reloj.mockRestore();
    expect(t.enviados).toHaveLength(5);
    const avisos = t.emisiones.filter((e) => e.evento === "restaurantes.correo.no_entregado");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.dedupeKey).toBe(`restaurantes.correo.no_entregado:${t.outbox()[0]!.id}`);
    expect(JSON.stringify(avisos)).not.toContain("example.com");
  });

  it("deja de reclamar al agotar el presupuesto de la corrida: lo pendiente queda intacto para la siguiente", async () => {
    let ms = 0;
    const t = await armar(5, () => { ms += 15_000; return ok(); }, () => ms);
    expect((await t.correr()).cuerpo).toMatchObject({ processed: 3, sent: 3 });
    expect(t.outbox().filter((o) => o.status === "pending").map((o) => o.attempts)).toEqual([0, 0]);
    expect(await t.latido()).toMatchObject({ lastStatus: "ok" });
  });
});
