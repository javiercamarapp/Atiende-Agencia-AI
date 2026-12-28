// Cerebro v2: los platillos que el menú vende por orden (alambres y suizos de 5 tacos, quesadillas de 3, papadzules de 5) se piden por platillo: «dos suizos de bistec»,
// «una quesadilla de rajas», «un alambre suizo de pechuga». El agente preguntaba «¿se refiere a dos órdenes?» o contestaba «solo se venden en órdenes de 5, no puedo anotar
// dos sueltos», y el cliente bajaba la cantidad o quitaba el platillo. Con cerebro v2 ya era así para gringas y mestizas (cada una es una orden); se extiende a todos los
// platillos por orden cuando la cantidad dicha NO puede ser piezas (no es múltiplo de la orden): N platillos = N órdenes, dichas como órdenes con lo que traen, sin preguntar.
// Si la cantidad sí es un múltiplo exacto («5 suizos») sigue la pregunta de siempre, y si el cliente habla de tacos o piezas sueltas no se supone nada.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { bloquePlatillosComoOrdenes, piezasEsperadasDePlatilloPorOrden, platillosPorOrdenPedidos } from "../src/unidades-pm.ts";
import { adaptarPromptPmV2 } from "../src/whatsapp/cerebro-v2/prompt-v2.ts";
import { buildPmSystemPrompt } from "../src/whatsapp/perfil-pm.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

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
