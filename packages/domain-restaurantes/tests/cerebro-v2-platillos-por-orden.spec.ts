// Cerebro v2: los platillos que el menú vende por orden (alambres y suizos de 5 tacos, quesadillas de 3, papadzules de 5) se piden por platillo: «dos suizos de bistec»,
// «una quesadilla de rajas», «un alambre suizo de pechuga». El agente preguntaba «¿se refiere a dos órdenes?» o contestaba «solo se venden en órdenes de 5, no puedo anotar
// dos sueltos», y el cliente bajaba la cantidad o quitaba el platillo. Con cerebro v2 ya era así para gringas y mestizas (cada una es una orden); se extiende a todos los
// platillos por orden cuando la cantidad dicha NO puede ser piezas (no es múltiplo de la orden): N platillos = N órdenes, dichas como órdenes con lo que traen, sin preguntar.
// Si la cantidad sí es un múltiplo exacto («5 suizos») sigue la pregunta de siempre, y si el cliente habla de tacos o piezas sueltas no se supone nada.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { executeAgentToolSafely, invokeAgentTool } from "../src/agent-tools/registry.ts";
import { buildInMemoryPmWorld } from "../src/seed/pm-world.ts";
import { MARTES_14H, planPm } from "./qa-viaje/arnes-viaje.ts";
import { bloquePlatillosComoOrdenes, piezasEsperadasDePlatilloPorOrden, platillosPorOrdenPedidos } from "../src/unidades-pm.ts";
import { adaptarPromptPmV2 } from "../src/whatsapp/cerebro-v2/prompt-v2.ts";
import { buildPmSystemPrompt } from "../src/whatsapp/perfil-pm.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

describe("platillosPorOrdenPedidos / bloque del turno", () => {
  it("cuenta los platillos por orden que nombra el cliente", () => {
    expect(platillosPorOrdenPedidos("Hola, quiero tres suizos de bistec y un agua")).toEqual([{ cantidad: 3, producto: "suizos de bistec", piezasPorOrden: 5, pieza: "tacos" }]);
    expect(platillosPorOrdenPedidos("una quesadilla de rajas y dos alambres de costilla")).toEqual([
      { cantidad: 2, producto: "alambres de costilla", piezasPorOrden: 5, pieza: "tacos" },
      { cantidad: 1, producto: "quesadilla de rajas", piezasPorOrden: 3, pieza: "quesadillas" },
    ]);
    // «alambre suizo» es UN platillo (no un alambre y un suizo).
    expect(platillosPorOrdenPedidos("un alambre suizo de pastor")).toEqual([{ cantidad: 1, producto: "alambre suizo de pastor", piezasPorOrden: 5, pieza: "tacos" }]);
  });
  it("no supone nada con tacos/piezas, con «órdenes», con un múltiplo exacto ni con lo que no es un platillo por orden", () => {
    expect(platillosPorOrdenPedidos("3 tacos suizos de pastor")).toEqual([]);
    expect(platillosPorOrdenPedidos("2 piezas de alambre de bistec")).toEqual([]);
    expect(platillosPorOrdenPedidos("2 órdenes de alambre de bistec")).toEqual([]);
    expect(platillosPorOrdenPedidos("5 suizos de pastor")).toEqual([]);
    expect(platillosPorOrdenPedidos("un francés suizo de pastor")).toEqual([]);
    expect(platillosPorOrdenPedidos("ya no quiero los dos suizos de pastor")).toEqual([]);
    expect(platillosPorOrdenPedidos("dos gringas de bistec")).toEqual([]); // las gringas y mestizas tienen su propio bloque
  });
  it("el bloque dice cuántas órdenes, el requested_quantity y que no se pregunta", () => {
    const b = bloquePlatillosComoOrdenes(["Hola, quiero tres suizos de bistec y un agua", "y una quesadilla de rajas"]);
    expect(b).toMatch(/3 suizos de bistec = 3 órdenes de suizo de bistec \(5 tacos cada una\): requested_quantity 15/);
    expect(b).toMatch(/1 quesadilla de rajas = 1 orden de quesadilla de rajas \(3 quesadillas\): requested_quantity 3/);
    expect(b).toMatch(/NO pregunte/);
    expect(bloquePlatillosComoOrdenes(["una coca y dos gringas de pastor"])).toBe("");
  });
  it("piezasEsperadasDePlatilloPorOrden usa las piezas por orden del catálogo y distingue alambre de alambre suizo", () => {
    expect(piezasEsperadasDePlatilloPorOrden("tres suizos de bistec", "Suizo de Bistec", 5)).toBe(15);
    expect(piezasEsperadasDePlatilloPorOrden("un alambre de pastor y un alambre suizo de pechuga", "Alambre Suizo de Pechuga", 5)).toBe(5);
    expect(piezasEsperadasDePlatilloPorOrden("un alambre suizo de pechuga", "Alambre de Pechuga", 5)).toBeNull();
    expect(piezasEsperadasDePlatilloPorOrden("tres suizos de bistec", "Coca-Cola", null)).toBeNull();
    expect(piezasEsperadasDePlatilloPorOrden("3 tacos suizos de bistec", "Suizo de Bistec", 5)).toBeNull();
  });
});

describe("cotizar_pedido con el menú real (Orden de 5 tacos en la descripción)", () => {
  const PIDE = "Hola, quiero tres suizos de bistec";
  function mundo(pide = PIDE) {
    const f = buildRestaurantFixture();
    const suizo = randomUUID();
    f.repo.seedProduct({ id: suizo, organizationId: f.organizationId, categoryId: f.categories.tacos, name: "Suizo de Bistec", description: "Orden de 5 tacos", searchKeywords: [] });
    f.repo.seedBranchProduct({ propertyId: f.propertyId, productId: suizo, price: 291, isAvailable: true });
    const ctx = (cerebroV2: boolean) => ({ organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", conversacionReciente: [{ role: "user" as const, content: pide }], ...(cerebroV2 ? { cerebroV2: true } : {}) });
    const items = (n: number) => [{ product_id: suizo, product_name: "Suizo de Bistec", requested_quantity: n, tortilla: "maiz" }];
    return { f, ctx, items };
  }
  it("con cerebro v2: 3 órdenes (15 piezas) cotizan sin preguntar", async () => {
    const m = mundo();
    const r = await invokeAgentTool(m.f.repo, m.ctx(true), "cotizar_pedido", { branch_slug: "fco-montejo", canal: "recoger", items: m.items(15) });
    expect((r.result as { quote: { total: number } }).quote.total).toBe(3 * 291);
  });
  it("con cerebro v2: si el modelo cotiza 3 piezas, se le corrige a 3 órdenes sin preguntar", async () => {
    const m = mundo();
    await expect(invokeAgentTool(m.f.repo, m.ctx(true), "cotizar_pedido", { branch_slug: "fco-montejo", canal: "recoger", items: m.items(3) })).rejects.toThrow(/requested_quantity 15.*NO pregunte/s);
  });
  it("con cerebro v2: un múltiplo exacto («5 suizos») sigue obligando a preguntar", async () => {
    const m = mundo("quiero 5 suizos de bistec");
    await expect(invokeAgentTool(m.f.repo, m.ctx(true), "cotizar_pedido", { branch_slug: "fco-montejo", canal: "recoger", items: m.items(25) })).rejects.toThrow(/¿5 órdenes \(25 piezas\) o 5 piezas\?/);
  });
  it("sin la bandera: el rechazo de siempre obliga a preguntar órdenes o piezas", async () => {
    const m = mundo();
    await expect(invokeAgentTool(m.f.repo, m.ctx(false), "cotizar_pedido", { branch_slug: "fco-montejo", canal: "recoger", items: m.items(15) })).rejects.toThrow(/¿3 órdenes \(15 piezas\) o 3 piezas\?/);
  });
});

// C5 PED-24 (rep 2): «un alambre de chuleta, uno de bistec y dos limonadas». El de chuleta se tomó como orden, pero «uno de bistec» (el mismo platillo con otro relleno,
// sin repetir «alambre») no se reconocía y el servidor obligó a preguntar «¿1 orden (5 piezas) o 1 pieza?»: una opción que no existe (el alambre solo se vende por
// orden). El cliente se quedó con «1 pieza» y no hubo pedido. Mismo caso que «2 mestizas de pastor y 1 de chuleta».
describe("«N de <relleno>» tras un platillo por orden es otro platillo de la misma clase (PED-24)", () => {
  afterEach(() => vi.useRealTimers());
  const PED_24 = "Hola, un alambre de chuleta, uno de bistec y dos limonadas para recoger en García Lavín a las 8 de la noche, pasa mi hermano por ellos";
  it("piezasEsperadasDePlatilloPorOrden lee la elipsis", () => {
    expect(piezasEsperadasDePlatilloPorOrden(PED_24, "Alambre de Chuleta", 5)).toBe(5);
    expect(piezasEsperadasDePlatilloPorOrden(PED_24, "Alambre de Bistec", 5)).toBe(5);
    expect(piezasEsperadasDePlatilloPorOrden("dos suizos de pastor y uno de bistec", "Suizo de Pastor", 5)).toBe(10);
    expect(piezasEsperadasDePlatilloPorOrden("dos suizos de pastor y uno de bistec", "Suizo de Bistec", 5)).toBe(5);
    expect(piezasEsperadasDePlatilloPorOrden("3 alambres de costilla, 2 de pechuga y 1 de pastor", "Alambre de Pastor", 5)).toBe(5);
    expect(piezasEsperadasDePlatilloPorOrden("3 alambres de costilla, 2 de pechuga y 1 de pastor", "Alambre de Pechuga", 5)).toBe(10);
  });
  it("no inventa: otro relleno, otra clase, un múltiplo exacto, o algo que no sigue pegado al platillo", () => {
    expect(piezasEsperadasDePlatilloPorOrden(PED_24, "Alambre de Pastor", 5)).toBeNull();
    expect(piezasEsperadasDePlatilloPorOrden(PED_24, "Alambre Suizo de Bistec", 5)).toBeNull();
    expect(piezasEsperadasDePlatilloPorOrden("un alambre de chuleta y 5 de bistec", "Alambre de Bistec", 5)).toBeNull();
    expect(piezasEsperadasDePlatilloPorOrden("un alambre de chuleta. Y aparte tres de bistec", "Alambre de Bistec", 5)).toBeNull();
    expect(piezasEsperadasDePlatilloPorOrden("un alambre de chuleta y dos limonadas", "Alambre de Bistec", 5)).toBeNull();
  });
  it("el bloque del turno no cambia: solo lista lo que el cliente nombró con el platillo", () => {
    expect(platillosPorOrdenPedidos(PED_24)).toEqual([{ cantidad: 1, producto: "alambre de chuleta", piezasPorOrden: 5, pieza: "tacos" }]);
  });
  it("cotizar_pedido con el menú real de PM: 1 orden de cada alambre cotiza sin preguntar «¿orden o pieza?»", async () => {
    // El mundo de PM tiene horarios: reloj fijo en horario de servicio (fuera de él cotizar_pedido contesta «está cerrada»).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(MARTES_14H));
    const world = await buildInMemoryPmWorld(planPm());
    const ctx = { organizationId: world.organizationId, channel: "whatsapp" as const, phone: "+5219995550177", cerebroV2: true, conversacionReciente: [{ role: "user" as const, content: PED_24 }] };
    const item = (name: string, n: number) => ({ product_id: world.productIds.get(name)!, product_name: name, requested_quantity: n, tortilla: "maiz" });
    const r = await executeAgentToolSafely(world.repo, ctx, "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", items: [item("Alambre de Chuleta", 5), item("Alambre de Bistec", 5), { product_id: world.productIds.get("Limonada")!, product_name: "Limonada", requested_quantity: 2 }] });
    expect(JSON.stringify(r.result)).not.toMatch(/o 1 pieza/);
    expect(r.result).not.toHaveProperty("error");
    expect((r.result as { quote: { lines: { name: string; quantity: number }[] } }).quote.lines.map((l) => `${l.quantity} ${l.name}`)).toEqual(["1 Alambre de Chuleta", "1 Alambre de Bistec", "2 Limonada"]);
    // Si el modelo manda 1 pieza del de bistec, se le corrige a 1 orden sin preguntar.
    const mal = await executeAgentToolSafely(world.repo, ctx, "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", items: [item("Alambre de Chuleta", 5), item("Alambre de Bistec", 1)] });
    expect(String((mal.result as { error?: string }).error)).toMatch(/1 orden de Alambre de Bistec.*requested_quantity 5.*NO pregunte/s);
  });
});

describe("prompt v2", () => {
  const base = buildPmSystemPrompt({ businessName: "Los Taquitos de PM", agentName: "Lupita", deliveryTimeText: "de 40 a 50 minutos", saludo: "buenas tardes", branches: [], entryBranch: null, customer: { isNew: true } });
  const v2 = adaptarPromptPmV2(base);
  it("el paso 5 dice que los platillos por orden se toman como órdenes sin preguntar", () => {
    expect(v2).toMatch(/cada gringa o mestiza que pide el cliente .* es UNA orden/);
    expect(v2).toMatch(/alambres, suizos[^.]*quesadillas[^.]*son órdenes/);
    expect(v2).not.toMatch(/¿Cuántas órdenes le anoto\?» \(pregunte también/);
  });
  it("«alambre» a secas es el alambre normal: no se pregunta «¿con o sin queso?»", () => {
    expect(base).toMatch(/pregunte también con o sin queso en el alambre/);
    expect(v2).not.toMatch(/pregunte también con o sin queso/);
    expect(v2).toMatch(/Alambre Suizo[^.]*solo si el cliente dice «suizo» o «con queso»/);
  });
});
