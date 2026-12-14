// Evals del grupo de tres marcas (14-dic): un menu que escribe el peso con la PALABRA kilo («Arrachera 1 kilo», «Picaña 1/2 kilo») no declaraba peso, y
// «un kilo de arrachera» solo encontraba los pepitos de 200 g: el agente decia que no habia arrachera por kilo. El nombre ahora se lee con el normalizador de pesos.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { searchProducts } from "../src/orders.ts";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { pesoDeProductoEnGramos } from "../src/product-search.ts";

describe("peso escrito con la palabra kilo en el nombre del producto", () => {
  it.each([
    ["Arrachera 1 kilo", 1000],
    ["Picaña 1/2 kilo", 500],
    ["Sirloin medio kilo", 500],
    ["Poc Chuc 2 kilos", 2000],
    ["Pastor — 500 g", 500],
    ["Pastor — 1.5 kg", 1500],
    ["Pepito de Arrachera (200 g)", 200],
    ["Hamburguesa Doble", null],
    ["Nachos (1/2 orden)", null],
  ] as const)("%s -> %s", (nombre, gramos) => {
    expect(pesoDeProductoEnGramos(nombre)).toBe(gramos);
  });

  it("«un kilo de arrachera» encuentra el kilo y no los pepitos de 200 g; «medio kilo» no ofrece el kilo", async () => {
    const repo = new InMemoryRestaurantesRepository();
    const organizationId = randomUUID();
    const propertyId = randomUUID();
    repo.seedOrganization({ id: organizationId, slug: "tres-marcas", name: "Tres marcas" });
    repo.seedBranch({ propertyId, organizationId, name: "Asador", slug: "asador", status: "active", phone: null, address: null, lat: null, lng: null });
    const categoryId = randomUUID();
    repo.seedCategory({ id: categoryId, organizationId, name: "Carnes" });
    for (const [name, price] of [["Arrachera 1 kilo", 935], ["Arrachera 1/2 kilo", 500], ["Pepito de Arrachera (200 g)", 240], ["Burro de Arrachera (200 g)", 250]] as const) {
      const id = randomUUID();
      repo.seedProduct({ id, organizationId, categoryId, name, description: null, searchKeywords: [], price });
      repo.seedBranchProduct({ propertyId, productId: id, price, isAvailable: true });
    }
    const nombres = async (query: string) => (await searchProducts(repo, { propertyId, query })).map((p) => p.name);
    expect(await nombres("un kilo de arrachera")).toEqual(["Arrachera 1 kilo"]);
    expect(await nombres("medio kilo de arrachera")).toEqual(["Arrachera 1/2 kilo"]);
    // buscar_producto agrupa las presentaciones del mismo corte aunque el peso se escriba con la palabra kilo.
    const r = (await invokeAgentTool(repo, { organizationId, channel: "whatsapp", phone: "9990000000" }, "buscar_producto", { branch_slug: "asador", query: "un kilo de arrachera" })).result as Array<{ name: string; presentaciones_por_peso?: string[] }>;
    expect(r.map((p) => p.name)).toEqual(["Arrachera 1 kilo"]);
    expect(r[0]!.presentaciones_por_peso).toEqual(["Arrachera 1/2 kilo ($500)", "Arrachera 1 kilo ($935)"]);
  });
});
