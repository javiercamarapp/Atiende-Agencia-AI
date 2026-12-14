// Ronda 95 (corridas reales de PM, L36, L37 y L39): el cliente pidio «un platillo de bistec», el modelo busco solo «bistec» y, con mas de 8 coincidencias, el tope de
// buscar_producto dejo fuera el platillo: el agente ofrecio tacos, gringa o mestiza y se creo otro producto. Cuando la busqueda se corta, van primero los productos que
// tambien casan con otra palabra del ultimo mensaje del cliente. Sin conversacion, o con 8 o menos coincidencias, el orden no cambia.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { primeroLoQueNombroElCliente } from "../src/orders.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

function conMuchoBistec() {
  const f = buildRestaurantFixture();
  const nombres = ["Tacos de Bistec Encebollado (orden de 3)", "Gringa de Bistec", "Mestiza de Bistec", "Quesadilla de Bistec", "Torta de Bistec", "Burrito de Bistec", "Alambre de Bistec", "Alambre Suizo de Bistec", "Volcan de Bistec", "Platillo de Bistec"];
  const ids: Record<string, string> = {};
  for (const name of nombres) {
    const id = randomUUID();
    ids[name] = id;
    f.repo.seedProduct({ id, organizationId: f.organizationId, categoryId: f.categories.tacos, name, description: null, searchKeywords: [] });
    f.repo.seedBranchProduct({ propertyId: f.propertyId, productId: id, price: 150, isAvailable: true });
  }
  const base = { organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", entryPropertyId: f.propertyId };
  return { f, base, ids };
}
const nombresDe = (r: unknown) => (r as { name: string }[]).map((p) => p.name);

describe("candado de busqueda: lo que nombro el cliente no queda fuera del tope de 8", () => {
  it("el cliente pidio «un platillo de bistec» y el modelo busco «bistec»: el platillo sale primero", async () => {
    const m = conMuchoBistec();
    const conversacionReciente = [{ role: "user" as const, content: "Un platillo de bistec. Soy Brenda Tec." }];
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "buscar_producto", { query: "bistec", branch_slug: "fco-montejo" });
    expect(nombresDe(r.result)).toHaveLength(8);
    expect(nombresDe(r.result)[0]).toBe("Platillo de Bistec");
  });
  it("sin conversacion la busqueda corta igual que antes (el platillo queda fuera)", async () => {
    const m = conMuchoBistec();
    const r = await invokeAgentTool(m.f.repo, m.base, "buscar_producto", { query: "bistec", branch_slug: "fco-montejo" });
    expect(nombresDe(r.result)).toHaveLength(8);
    expect(nombresDe(r.result)).not.toContain("Platillo de Bistec");
  });
  it("la palabra extra nunca agrega un producto que la consulta no encontraba", () => {
    const casa = (ts: readonly string[], p: string) => ts.every((t) => p.toLowerCase().includes(t));
    const lista = ["tacos de bistec", "gringa de bistec", "platillo de bistec"];
    expect(primeroLoQueNombroElCliente(lista, ["bistec"], "un platillo de bistec y una coca", casa)).toEqual(["platillo de bistec", "tacos de bistec", "gringa de bistec"]);
    expect(primeroLoQueNombroElCliente(lista, ["bistec"], "unos de pastor", casa)).toEqual(lista);
  });
});
