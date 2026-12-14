// CHAT-06 / CHAT-15 por HTTP real (restaurantes): ruta directa sin modelo + cache, y fijados (alta, lista, compartir, borrar y
// re-ejecucion sin modelo con el alcance ACTUAL del usuario). El LLM es un guion que cuenta llamadas: ningun test toca la red.
// La RLS de los fijados (autor privado, compartidos solo si el autor es owner/admin, cross-tenant) la prueba
// scripts/verify-copiloto-cache-pins contra Postgres real; aqui se prueba lo que decide el servidor de la API.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryDataChatCacheStore, scriptedCompletion, type DataChatAnswer, type DataChatAuditEntry } from "@atiende/agent-core/data-chat";
import type { DataChatWindow, RestaurantesDataChatReader } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { buildDataChatCache } from "../src/data-chat/cache.ts";
import type { DataChatDeps } from "../src/data-chat/deps.ts";
import type { PinDto, PinOrigen, PinScope, PinsRepository, ResultadoEdicionPin } from "../src/data-chat/pins.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

/** Lector en memoria que respeta el alcance igual que la base real: solo suma ventas de las sucursales pedidas. */
class Reader implements RestaurantesDataChatReader {
  readonly windows: DataChatWindow[] = [];
  constructor(
    private readonly branches: readonly { propertyId: string; name: string }[],
    private readonly sales: Readonly<Record<string, number>>,
  ) {}
  async listVisibleBranches(_org: string, ids: readonly string[] | null) {
    return (ids === null ? this.branches : this.branches.filter((b) => ids.includes(b.propertyId))).map((b) => ({ ...b, slug: b.name }));
  }
  async salesByPeriod(w: DataChatWindow) {
    this.windows.push(w);
    const ids = w.propertyIds ?? this.branches.map((b) => b.propertyId);
    const revenue = ids.reduce((n, id) => n + (this.sales[id] ?? 0), 0);
    return revenue === 0 ? [] : [{ bucket: "2026-09-29", revenue, orders: ids.length }];
  }
  async salesByBranch() { return []; }
  async topProducts() { return []; }
  async orderStats() { return { orders: 0, revenue: 0, cancelled: 0 }; }
  async ordersByChannel() { return []; }
  async peakHours() { return []; }
  async recurringCustomers() { return { customers: 0, recurring: 0, newCustomers: 0 }; }
  async promotions() { return []; }
}

/** Fijados en memoria que registra con que alcance lo llamo la ruta (la autorizacion real es la RLS). */
class FakePins implements PinsRepository {
  readonly scopes: PinScope[] = [];
  readonly pins = new Map<string, PinDto>();
  readonly origins = new Map<string, PinOrigen>();
  editResult: ResultadoEdicionPin = "ok";
  async list(scope: PinScope) { this.scopes.push(scope); return { disponible: true, items: [...this.pins.values()] }; }
  async get(scope: PinScope, id: string) { this.scopes.push(scope); return this.pins.get(id) ?? null; }
  async origin(_s: PinScope, conversationId: string, seq: number, bloque: number) { return this.origins.get(`${conversationId}:${seq}:${bloque}`) ?? null; }
  async create(scope: PinScope, input: { origin: PinOrigen }) {
    this.scopes.push(scope);
    const id = randomUUID();
    this.pins.set(id, { id, titulo: input.origin.title, herramienta: input.origin.tool, args: input.origin.args, compartido: false, propio: true, creadoEn: new Date().toISOString() });
    return { ok: true as const, id };
  }
  async update(scope: PinScope, id: string) { this.scopes.push(scope); return this.pins.has(id) ? this.editResult : ("no_encontrado" as const); }
  async remove(_s: PinScope, id: string) { return this.pins.delete(id); }
}

async function harness(over: { completion?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const reader = new Reader([{ propertyId: ctx.propertyIdA, name: "Francisco de Montejo" }, { propertyId: ctx.propertyIdB, name: "Centro" }], { [ctx.propertyIdA]: 5, [ctx.propertyIdB]: 9 });
  const audit: DataChatAuditEntry[] = [];
  const llm = scriptedCompletion([{ text: "no deberia llamarse" }]);
  const store = new MemoryDataChatCacheStore();
  const pins = new FakePins();
  const cache = buildDataChatCache(store)!;
  const dataChat: DataChatDeps = {
    restaurantesReader: () => reader,
    audit: () => ({ record: async (e) => void audit.push(e) }),
    rateLimiter: { allow: async () => true },
    completion: over.completion === false ? undefined : llm.complete ? () => llm.complete : undefined,
    cache,
    pins: () => pins,
  };
  const app = buildApp({ ...ctx.deps, dataChat });
  // `adminA`: admin acotado SOLO a la sucursal A (rol de gestion, no ve la B); `otroOrg`: owner de otra organizacion.
  return { ctx, reader, audit, llm, store, pins, app, otroOrg: ctx.staff.otroOrgOwner.token, adminA: ctx.staff.adminSucursalA.token };
}

type H = Awaited<ReturnType<typeof harness>>;
const url = (h: H, suffix = "") => `/v1/restaurantes/${h.ctx.propertyIdA}/admin/chat-datos${suffix}`;
const get = (token: string): RequestInit => ({ headers: { authorization: `Bearer ${token}` } });
const send = (method: string, token: string, body?: unknown): RequestInit => ({
  method,
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const VENTAS = { tool: "ventas_por_dia", args: { periodo: "ultimos_7_dias" } };

describe("ruta directa por HTTP (chip sin modelo)", () => {
  it("un chip se responde con tabla y fuente SIN llamar al modelo, incluso sin proveedor de IA configurado", async () => {
    const h = await harness({ completion: false });
    const res = await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { ...VENTAS, label: "¿Cuánto vendí esta semana?" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as DataChatAnswer;
    expect(body.status).toBe("ok");
    expect(body.blocks[0]!.rows[0]).toMatchObject({ ventas: 14 });
    expect(body.sources[0]).toMatchObject({ tool: "ventas_por_dia", scopeLabel: "todas tus sucursales" });
    expect(h.audit[0]).toMatchObject({ tool: "ventas_por_dia", params: { periodo: "ultimos_7_dias" }, route: "directa" });
  });

  it("con proveedor de IA tampoco lo llama (0 llamadas guionadas)", async () => {
    const h = await harness();
    await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, VENTAS));
    expect(h.llm.requests).toHaveLength(0);
  });

  it("la segunda consulta igual sale de la cache (el lector corre UNA vez) y la bitacora lo registra", async () => {
    const h = await harness();
    const a = (await (await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, VENTAS))).json()) as DataChatAnswer;
    const b = (await (await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, VENTAS))).json()) as DataChatAnswer;
    expect(h.reader.windows).toHaveLength(1);
    expect(b.blocks).toEqual(a.blocks);
    expect(h.store.hits).toBe(1);
    expect(h.audit.map((e) => e.route)).toEqual(["directa", "cache"]);
  });

  it("el rol y el alcance de sucursales NO comparten entrada de cache", async () => {
    const h = await harness();
    await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, VENTAS));
    const res = await h.app.request(url(h), authedJson(h.adminA, VENTAS));
    const acotado = (await res.json()) as DataChatAnswer;
    expect(h.reader.windows).toHaveLength(2);
    expect(acotado.blocks[0]!.rows[0]).toMatchObject({ ventas: 5 }); // admin de UNA sucursal: solo esa
    expect(h.reader.windows[1]!.propertyIds).toEqual([h.ctx.propertyIdA]);
  });

  it("herramienta inexistente o argumentos invalidos: respuesta honesta sin ejecutar nada ni llamar al modelo", async () => {
    const h = await harness();
    const noExiste = (await (await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { tool: "borrar_todo" }))).json()) as DataChatAnswer;
    expect(noExiste.status).toBe("invalid_input");
    const malArg = (await (await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { tool: "ventas_por_dia", args: { periodo: "el_ano_que_viene" } }))).json()) as DataChatAnswer;
    expect(malArg.status).toBe("clarify");
    // Un argumento que el esquema de la herramienta no declara (p. ej. un id de organizacion) se rechaza en el motor...
    const ajeno = (await (await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { tool: "ventas_por_dia", args: { organizacion: randomUUID() } }))).json()) as DataChatAnswer;
    expect(ajeno.status).toBe("clarify");
    // ...y las claves con forma de identificador de tenant ni siquiera pasan la validacion del cuerpo.
    expect((await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { tool: "ventas_por_dia", args: { organizationId: randomUUID() } }))).status).toBe(400);
    expect(h.reader.windows).toHaveLength(0);
    expect(h.llm.requests).toHaveLength(0);
  });

  it("`args` o `label` sin `tool` -> 400; roles sin acceso -> 403; otra organizacion -> 403", async () => {
    const h = await harness();
    expect((await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { question: "x", args: { periodo: "hoy" } }))).status).toBe(400);
    expect((await h.app.request(url(h), authedJson(h.ctx.staff.owner.token, { question: "x", label: "x" }))).status).toBe(400);
    expect((await h.app.request(url(h), authedJson(h.ctx.staff.repartidor.token, VENTAS))).status).toBe(403);
    expect((await h.app.request(url(h), authedJson(h.otroOrg, VENTAS))).status).toBe(403);
    expect(h.reader.windows).toHaveLength(0);
  });
});

describe("fijados por HTTP", () => {
  const CONV = randomUUID();

  it("sin token 401; repartidor y otra organizacion 403 en TODAS las rutas de fijados", async () => {
    const h = await harness();
    const id = randomUUID();
    const rutas: [string, string, unknown?][] = [
      ["GET", "/pins"],
      ["POST", "/pins", { conversationId: CONV, seq: 2, bloque: 0 }],
      ["PATCH", `/pins/${id}`, { compartido: true }],
      ["DELETE", `/pins/${id}`],
      ["GET", `/pins/${id}/resultado`],
    ];
    for (const [method, path, body] of rutas) {
      expect((await h.app.request(url(h, path), { method })).status, `${method} ${path} sin token`).toBe(401);
      expect((await h.app.request(url(h, path), send(method, h.ctx.staff.repartidor.token, body))).status, `${method} ${path} repartidor`).toBe(403);
      expect((await h.app.request(url(h, path), send(method, h.otroOrg, body))).status, `${method} ${path} otra org`).toBe(403);
    }
  });

  it("alta: la herramienta y los argumentos salen del mensaje guardado, no del cuerpo; el alcance es el del JWT", async () => {
    const h = await harness();
    h.pins.origins.set(`${CONV}:2:0`, { tool: "ventas_por_dia", args: { periodo: "ultimos_30_dias" }, title: "Ventas" });
    const res = await h.app.request(url(h, "/pins"), send("POST", h.ctx.staff.owner.token, { conversationId: CONV, seq: 2, bloque: 0 }));
    expect(res.status).toBe(201);
    expect(h.pins.scopes[0]).toEqual({ organizationId: h.ctx.organizationId, userId: h.ctx.staff.owner.id, vertical: "restaurantes" });
    const lista = (await (await h.app.request(url(h, "/pins"), get(h.ctx.staff.owner.token))).json()) as { disponible: boolean; pins: PinDto[] };
    expect(lista.pins).toHaveLength(1);
    expect(lista.pins[0]).toMatchObject({ titulo: "Ventas", herramienta: "ventas_por_dia", args: { periodo: "ultimos_30_dias" } });
    // El cliente no puede inyectar herramienta, argumentos ni ids.
    for (const extra of [{ tool: "x" }, { args: { periodo: "hoy" } }, { organizationId: randomUUID() }, { userId: "otro" }]) {
      const mal = await h.app.request(url(h, "/pins"), send("POST", h.ctx.staff.owner.token, { conversationId: CONV, seq: 2, bloque: 0, ...extra }));
      expect(mal.status).toBe(400);
    }
  });

  it("alta de un mensaje inexistente o ajeno -> 404; de una herramienta que ya no esta en el catalogo -> 404", async () => {
    const h = await harness();
    expect((await h.app.request(url(h, "/pins"), send("POST", h.ctx.staff.owner.token, { conversationId: CONV, seq: 2, bloque: 0 }))).status).toBe(404);
    h.pins.origins.set(`${CONV}:2:0`, { tool: "herramienta_retirada", args: {}, title: "x" });
    expect((await h.app.request(url(h, "/pins"), send("POST", h.ctx.staff.owner.token, { conversationId: CONV, seq: 2, bloque: 0 }))).status).toBe(404);
    h.pins.origins.set(`${CONV}:3:0`, { tool: "ventas_por_dia", args: { periodo: "nunca" }, title: "x" });
    expect((await h.app.request(url(h, "/pins"), send("POST", h.ctx.staff.owner.token, { conversationId: CONV, seq: 3, bloque: 0 }))).status).toBe(404);
    expect(h.pins.pins.size).toBe(0);
  });

  it("re-ejecucion: SIN modelo, con cache, y con el alcance ACTUAL de quien abre el tablero", async () => {
    const h = await harness({ completion: false });
    const id = randomUUID();
    h.pins.pins.set(id, { id, titulo: "Ventas", herramienta: "ventas_por_dia", args: { periodo: "ultimos_30_dias" }, compartido: true, propio: false, creadoEn: new Date().toISOString() });
    const owner = (await (await h.app.request(url(h, `/pins/${id}/resultado`), get(h.ctx.staff.owner.token))).json()) as DataChatAnswer & { titulo: string };
    expect(owner.status).toBe("ok");
    expect(owner.titulo).toBe("Ventas");
    expect(owner.blocks[0]!.rows[0]).toMatchObject({ ventas: 14 });
    // El admin de UNA sucursal abre el mismo fijado compartido: ve SOLO su sucursal, no lo que vio el owner.
    const acotado = (await (await h.app.request(url(h, `/pins/${id}/resultado`), get(h.adminA))).json()) as DataChatAnswer;
    expect(acotado.blocks[0]!.rows[0]).toMatchObject({ ventas: 5 });
    // Solo se inspeccionan las filas de datos: el resto del JSON trae UUID/fechas aleatorios que pueden contener "14".
    expect(JSON.stringify(acotado.blocks.map((b) => b.rows))).not.toMatch(/14/);
    // Segunda apertura del owner: cache (el lector no corre otra vez).
    await h.app.request(url(h, `/pins/${id}/resultado`), get(h.ctx.staff.owner.token));
    expect(h.reader.windows).toHaveLength(2);
    expect(h.llm.requests).toHaveLength(0);
    expect(h.audit.map((e) => e.route)).toEqual(["directa", "directa", "cache"]);
  });

  it("un fijado cuya herramienta ya no existe se re-ejecuta como respuesta honesta, nunca un 500", async () => {
    const h = await harness();
    const id = randomUUID();
    h.pins.pins.set(id, { id, titulo: "Vieja", herramienta: "herramienta_retirada", args: {}, compartido: false, propio: true, creadoEn: new Date().toISOString() });
    const res = await h.app.request(url(h, `/pins/${id}/resultado`), get(h.ctx.staff.owner.token));
    expect(res.status).toBe(200);
    expect(((await res.json()) as DataChatAnswer).status).toBe("invalid_input");
  });

  it("compartir: sin permiso (autor no owner/admin) -> 403; ok -> 200; id mal formado o ajeno -> 404; cuerpo ajeno -> 400", async () => {
    const h = await harness();
    const id = randomUUID();
    h.pins.pins.set(id, { id, titulo: "x", herramienta: "ventas_por_dia", args: {}, compartido: false, propio: true, creadoEn: new Date().toISOString() });
    h.pins.editResult = "sin_permiso";
    expect((await h.app.request(url(h, `/pins/${id}`), send("PATCH", h.adminA, { compartido: true }))).status).toBe(403);
    h.pins.editResult = "ok";
    const ok = await h.app.request(url(h, `/pins/${id}`), send("PATCH", h.ctx.staff.owner.token, { compartido: true }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id, compartido: true });
    expect((await h.app.request(url(h, "/pins/no-es-uuid"), send("PATCH", h.ctx.staff.owner.token, { compartido: true }))).status).toBe(404);
    expect((await h.app.request(url(h, `/pins/${randomUUID()}`), send("PATCH", h.ctx.staff.owner.token, { compartido: true }))).status).toBe(404);
    expect((await h.app.request(url(h, `/pins/${id}`), send("PATCH", h.ctx.staff.owner.token, { author: "otro" }))).status).toBe(400);
  });

  it("borrar: 204 y despues 404", async () => {
    const h = await harness();
    const id = randomUUID();
    h.pins.pins.set(id, { id, titulo: "x", herramienta: "t", args: {}, compartido: false, propio: true, creadoEn: new Date().toISOString() });
    expect((await h.app.request(url(h, `/pins/${id}`), send("DELETE", h.ctx.staff.owner.token))).status).toBe(204);
    expect((await h.app.request(url(h, `/pins/${id}`), send("DELETE", h.ctx.staff.owner.token))).status).toBe(404);
  });
});
