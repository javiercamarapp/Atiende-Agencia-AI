// Transporte NDJSON de "Chatea con tus datos" (paso / fin / error), abort y /estado. HTTP real via app.request con el
// motor real y un modelo guionado (`scriptedCompletion`): ningun test toca la red ni gasta. Corre sobre la ruta de chat de
// restaurantes (`/v1/restaurantes/:propertyId/admin/chat-datos`).
import { describe, expect, it, vi } from "vitest";
import { scriptedCompletion, type DataChatAnswer, type DataChatCompletion, type ScriptStep } from "@atiende/agent-core/data-chat";
import type { InMemoryTenancyEngine } from "@atiende/db";
import type { DataChatWindow, RestaurantesDataChatReader } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import type { DataChatDeps } from "../src/data-chat/deps.ts";
import { NDJSON_ERROR_MENSAJE } from "../src/data-chat/ndjson.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const NDJSON = "application/x-ndjson";

class Reader implements RestaurantesDataChatReader {
  readonly windows: DataChatWindow[] = [];
  async listVisibleBranches(_org: string, ids: readonly string[] | null) {
    return (ids ?? []).map((id) => ({ propertyId: id, name: "Centro", slug: "centro" }));
  }
  async salesByPeriod(w: DataChatWindow) {
    this.windows.push(w);
    return [{ bucket: "2026-09-29", revenue: 1250000.5, orders: 7 }];
  }
  async salesByBranch() { return []; }
  async topProducts() { return []; }
  async orderStats() { return { orders: 0, revenue: 0, cancelled: 0 }; }
  async ordersByChannel() { return []; }
  async peakHours() { return []; }
  async recurringCustomers() { return { customers: 0, recurring: 0, newCustomers: 0 }; }
  async promotions() { return []; }
}

const VENTAS: ScriptStep = { toolCalls: [{ name: "ventas_por_dia", argumentsJson: '{"periodo":"ultimos_30_dias"}' }] };
const RESPUESTA: ScriptStep = { text: "Vendiste $1,250,000.50 MXN en 7 pedidos." };

interface Opts {
  completion?: DataChatDeps["completion"];
  usage?: DataChatDeps["usageTodayPct"];
}

async function harness(steps: ScriptStep[], over: Opts = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const engine = ctx.deps.engine as InMemoryTenancyEngine;

  // Cuenta las sesiones RLS abiertas: el flujo NDJSON abre la suya y DEBE cerrarla al terminar o al cancelar.
  const abiertas = { n: 0, total: 0 };
  const original = engine.withAppSession.bind(engine);
  (engine as { withAppSession: unknown }).withAppSession = async (...args: Parameters<typeof original>) => {
    abiertas.n += 1;
    abiertas.total += 1;
    try {
      return await original(...args);
    } finally {
      abiertas.n -= 1;
    }
  };

  const reader = new Reader();
  const llm = scriptedCompletion(steps);
  const complete: DataChatCompletion = llm.complete;
  const audit: Array<{ outcome: string; tool?: string | null; role?: string }> = [];
  const auditDbs: unknown[] = [];
  const readerDbs: unknown[] = [];
  // Sesiones con las que la ruta resuelve el alcance (zona horaria de la sucursal): siempre la sesion RLS del REQUEST.
  const requestDbs: unknown[] = [];
  const dataChat: DataChatDeps = {
    restaurantesReader: (db) => (readerDbs.push(db), reader),
    audit: (db) => ({ record: async (e) => void (auditDbs.push(db), audit.push(e)) }),
    rateLimiter: { allow: async () => true },
    completion: "completion" in over ? over.completion : () => complete,
    ...(over.usage ? { usageTodayPct: over.usage } : {}),
  };
  const app = buildApp({ ...ctx.deps, restaurantesRepo: (db) => (requestDbs.push(db), ctx.restaurantesRepo), dataChat });
  return { ctx, app, llm, reader, audit, auditDbs, readerDbs, requestDbs, abiertas, otraOrgToken: ctx.staff.otroOrgOwner.token };
}

type H = Awaited<ReturnType<typeof harness>>;
const url = (h: H, suffix = "") => `/v1/restaurantes/${h.ctx.propertyIdA}/admin/chat-datos${suffix}`;
const ndjsonReq = (token: string, body: unknown): RequestInit => authedJson(token, body, "POST", { accept: NDJSON });
const getReq = (token: string, accept?: string): RequestInit => ({ headers: { authorization: `Bearer ${token}`, ...(accept ? { accept } : {}) } });

async function lines(res: Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text();
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("NDJSON: paso / fin", () => {
  it("con Accept application/x-ndjson responde un flujo: paso inicio, paso fin y fin con la respuesta completa", async () => {
    const h = await harness([VENTAS, RESPUESTA]);
    const res = await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "¿cuánto vendí este mes?" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain(NDJSON);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const ev = await lines(res);
    expect(ev.map((e) => e["t"])).toEqual(["paso", "paso", "fin"]);
    expect(ev[0]).toEqual({ t: "paso", fase: "inicio", herramienta: "ventas_por_dia" });
    expect(ev[1]).toEqual({ t: "paso", fase: "fin", herramienta: "ventas_por_dia" });
    const fin = ev[2] as { respuesta: DataChatAnswer };
    expect(fin.respuesta.status).toBe("ok");
    expect(fin.respuesta.toolsUsed).toEqual(["ventas_por_dia"]);
    expect(fin.respuesta.blocks[0]!.rows).toHaveLength(1);
  });

  it("el JSON sin el header (o con Accept: application/json) es identico a la respuesta de fin del flujo", async () => {
    const hJson = await harness([VENTAS, RESPUESTA]);
    const json = await hJson.app.request(url(hJson), authedJson(hJson.ctx.staff.owner.token, { question: "¿cuánto vendí?" }, "POST", { accept: "application/json" }));
    expect(json.headers.get("content-type")).toContain("application/json");
    const plain = (await json.json()) as DataChatAnswer;

    const hFlow = await harness([VENTAS, RESPUESTA]);
    const flow = await lines(await hFlow.app.request(url(hFlow), ndjsonReq(hFlow.ctx.staff.owner.token, { question: "¿cuánto vendí?" })));
    expect((flow[flow.length - 1] as { respuesta: unknown }).respuesta).toEqual(plain);

    const hNoHeader = await harness([VENTAS, RESPUESTA]);
    const sinHeader = await hNoHeader.app.request(url(hNoHeader), authedJson(hNoHeader.ctx.staff.owner.token, { question: "¿cuánto vendí?" }));
    expect(sinHeader.headers.get("content-type")).toContain("application/json");
    expect(await sinHeader.json()).toEqual(plain);
  });

  it("una pregunta sin herramientas (clarify) en flujo: solo el evento fin", async () => {
    const h = await harness([{ text: "¿De qué periodo?" }]);
    const ev = await lines(await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "ventas" })));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ t: "fin", respuesta: { status: "clarify" } });
  });

  it("el turno del flujo corre en su PROPIA sesion (lector y bitacora) y la cierra; en JSON sigue usando la del request", async () => {
    const h = await harness([VENTAS, RESPUESTA]);
    await lines(await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "x" })));
    expect(h.abiertas.n).toBe(0);
    // Una fila de la herramienta y (CHAT-07) la fila de resumen del turno, con el rol del gateway.
    expect(h.audit.filter((a) => a.tool).map((a) => a.outcome)).toEqual(["ok"]);
    expect(h.audit.filter((a) => !a.tool).map((a) => a.role)).toEqual(["restaurantes:data_chat"]);
    // El catalogo del turno (lector) y la bitacora usan la sesion propia del flujo, distinta de la del request.
    expect(h.readerDbs).toHaveLength(1);
    expect(h.requestDbs.length).toBeGreaterThan(0);
    expect(h.requestDbs).not.toContain(h.readerDbs[0]);
    expect(h.auditDbs[0]).toBe(h.readerDbs[0]);

    const j = await harness([VENTAS, RESPUESTA]);
    await j.app.request(url(j), authedJson(j.ctx.staff.owner.token, { question: "x" }));
    expect(j.readerDbs).toHaveLength(1);
    expect(j.requestDbs).toContain(j.readerDbs[0]);
    expect(j.auditDbs[0]).toBe(j.readerDbs[0]);
  });

  it("el modo sin IA (tool directo) tambien emite los pasos", async () => {
    const h = await harness([{ text: "no se usa" }]);
    const ev = await lines(await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { tool: "ventas_por_dia" })));
    expect(ev.map((e) => e["t"])).toEqual(["paso", "paso", "fin"]);
    expect(h.llm.requests).toHaveLength(0);
  });
});

describe("NDJSON: errores", () => {
  it("401, 403 cross-tenant y 400 de validacion siguen siendo JSON HTTP normal (antes de abrir el flujo)", async () => {
    const h = await harness([RESPUESTA]);
    const sinToken = await h.app.request(url(h), { method: "POST", headers: { "content-type": "application/json", accept: NDJSON }, body: "{}" });
    expect(sinToken.status).toBe(401);
    const ajeno = await h.app.request(url(h), ndjsonReq(h.otraOrgToken, { question: "x" }));
    expect(ajeno.status).toBe(403);
    expect(ajeno.headers.get("content-type")).toContain("application/json");
    const malo = await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "x", organizationId: "otra" }));
    expect(malo.status).toBe(400);
    const noJson = await h.app.request(url(h), { method: "POST", headers: { authorization: `Bearer ${h.ctx.staff.owner.token}`, "content-type": "application/json", accept: NDJSON }, body: "esto no es json" });
    expect(noJson.status).toBe(400);
    expect(h.llm.requests).toHaveLength(0);
  });

  it("si el turno revienta ya empezado el flujo: evento error con mensaje fijo, sin el texto de la excepcion, y sesion cerrada", async () => {
    const h = await harness([RESPUESTA], {
      completion: () => {
        throw new Error("secreto-interno-de-la-base");
      },
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "x" }));
    expect(res.status).toBe(200);
    const ev = await lines(res);
    spy.mockRestore();
    expect(ev).toEqual([{ t: "error", status: "error", mensaje: NDJSON_ERROR_MENSAJE }]);
    expect(JSON.stringify(ev)).not.toContain("secreto-interno");
    expect(h.abiertas.n).toBe(0);
  });

  it("asistente no activado: el cliente NDJSON recibe un fin con el aviso (no un JSON suelto)", async () => {
    const h = await harness([RESPUESTA], { completion: undefined });
    const ev = await lines(await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "x" })));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ t: "fin", respuesta: { status: "unavailable" } });
    const json = await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { question: "x" }));
    expect(((await json.json()) as DataChatAnswer).status).toBe("unavailable");
  });
});

describe("NDJSON: abort", () => {
  it("cancelar la lectura (Detener) aborta el turno: no hay mas pasos, no se escribe bitacora y no queda ninguna sesion abierta", async () => {
    let liberar: (() => void) | undefined;
    const colgado = new Promise<never>((_, rej) => {
      liberar = () => rej(new Error("liberado"));
    });
    const h = await harness([RESPUESTA], { completion: () => () => colgado });
    const res = await h.app.request(url(h), ndjsonReq(h.ctx.staff.owner.token, { question: "x" }));
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    await vi.waitFor(() => expect(h.abiertas.n).toBe(0)); // el turno esta esperando al modelo, sin retener una sesion
    await reader.cancel();
    await vi.waitFor(() => expect(h.abiertas.n).toBe(0));
    expect(h.audit).toHaveLength(0);
    liberar?.();
  });
});

describe("la espera del modelo no retiene una sesion de base", () => {
  it("en JSON y en NDJSON, mientras el modelo piensa no hay ninguna sesion abierta y las consultas siguen con la del usuario", async () => {
    for (const formato of ["json", "ndjson"] as const) {
      const vistas: number[] = [];
      const guion = scriptedCompletion([VENTAS, RESPUESTA]);
      const h: H = await harness([], { completion: () => async (...a: Parameters<DataChatCompletion>) => (vistas.push(h.abiertas.n), guion.complete(...a)) });
      const token = h.ctx.staff.owner.token;
      const res = await h.app.request(url(h), formato === "json" ? authedJson(token, { question: "x" }) : ndjsonReq(token, { question: "x" }));
      await res.text();
      expect(vistas, formato).toEqual([0, 0]);
      expect(h.audit.some((a) => a.tool === "ventas_por_dia" && a.outcome === "ok")).toBe(true);
      expect(h.abiertas.n).toBe(0);
    }
  });
});

describe("/estado", () => {
  it("activado y sin lector de uso: available/permitido true, motivo null, usoHoyPct null (sin medir)", async () => {
    const h = await harness([RESPUESTA]);
    const res = await h.app.request(url(h, "/estado"), getReq(h.ctx.staff.owner.token));
    expect(await res.json()).toEqual({ available: true, permitido: true, motivo: null, usoHoyPct: null });
  });

  it("sin proveedor: no_activado", async () => {
    const sinProveedor = await harness([RESPUESTA], { completion: undefined });
    expect(await (await sinProveedor.app.request(url(sinProveedor, "/estado"), getReq(sinProveedor.ctx.staff.owner.token))).json()).toEqual({ available: false, permitido: false, motivo: "no_activado", usoHoyPct: null });
  });

  it("con lector de uso: porcentaje redondeado, tope_diario al 100% y nunca mas de 100", async () => {
    const parcial = await harness([RESPUESTA], { usage: async () => 41.6 });
    expect(await (await parcial.app.request(url(parcial, "/estado"), getReq(parcial.ctx.staff.owner.token))).json()).toEqual({ available: true, permitido: true, motivo: null, usoHoyPct: 42 });
    const tope = await harness([RESPUESTA], { usage: async () => 250 });
    expect(await (await tope.app.request(url(tope, "/estado"), getReq(tope.ctx.staff.owner.token))).json()).toEqual({ available: true, permitido: false, motivo: "tope_diario", usoHoyPct: 100 });
  });

  it("el lector de uso recibe la organizacion y el usuario de la SESION verificada", async () => {
    const visto: string[] = [];
    const h = await harness([RESPUESTA], { usage: async (_db, org, user) => (visto.push(org, user), 10) });
    await h.app.request(url(h, "/estado"), getReq(h.ctx.staff.owner.token));
    expect(visto).toEqual([h.ctx.organizationId, h.ctx.staff.owner.id]);
  });

  it("un lector de uso que falla degrada a null sin 500 (la transaccion del request sigue sana)", async () => {
    const h = await harness([RESPUESTA], {
      usage: async () => {
        throw Object.assign(new Error('relation "core.uso" does not exist'), { code: "42P01" });
      },
    });
    const res = await h.app.request(url(h, "/estado"), getReq(h.ctx.staff.owner.token));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: true, permitido: true, motivo: null, usoHoyPct: null });
  });

  it("401 sin token y 403 de otra organizacion", async () => {
    const h = await harness([RESPUESTA]);
    expect((await h.app.request(url(h, "/estado"))).status).toBe(401);
    expect((await h.app.request(url(h, "/estado"), getReq(h.otraOrgToken))).status).toBe(403);
  });
});
