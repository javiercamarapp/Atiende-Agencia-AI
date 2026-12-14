// Evals del grupo de tres marcas (14-dic): «tenders de 6 solos» vaciaba la busqueda (la palabra «solos» era obligatoria) y el agente decia que no habia
// tenders; «un refresco» solo encontraba el combo «Refresco + Hamburguesa» porque el menu nombra la marca (Coca-Cola, Sprite, Mundet), no la palabra.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { searchProducts } from "../src/orders.ts";

async function menu(nombres: readonly string[]) {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  const propertyId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "pollo", name: "Pollo" });
  repo.seedBranch({ propertyId, organizationId, name: "Pollo", slug: "pollo", status: "active", phone: null, address: null, lat: null, lng: null });
  const categoryId = randomUUID();
  repo.seedCategory({ id: categoryId, organizationId, name: "Menu" });
  for (const name of nombres) {
    const id = randomUUID();
    repo.seedProduct({ id, organizationId, categoryId, name, description: null, searchKeywords: [], price: 100 });
    repo.seedBranchProduct({ propertyId, productId: id, price: 100, isAvailable: true });
  }
  return async (query: string) => (await searchProducts(repo, { propertyId, query })).map((p) => p.name);
}

describe("busqueda: «solo(s)» y el tamano a la ligera no son parte del nombre y «refresco» encuentra las marcas", () => {
  it("«tenders de 6 solos» encuentra los tenders; la palabra no vacia la busqueda", async () => {
    const buscar = await menu(["Chicken Tenders 6 piezas", "Chicken Tenders 6 piezas + Papas", "Hamburguesa de Pollo"]);
    expect(await buscar("tenders de 6 solos")).toContain("Chicken Tenders 6 piezas");
    expect(await buscar("la hamburguesa de pollo sola")).toEqual(["Hamburguesa de Pollo"]);
  });

  it("«un refresco» encuentra Coca-Cola, Sprite y Mundet, pero no el agua ni el jugo", async () => {
    const buscar = await menu(["Coca-Cola", "Sprite", "Mundet", "Agua Natural 600 ml", "Jugo Reca 500 ml", "Refresco + Hamburguesa de Pollo (Value Lunch)"]);
    const r = await buscar("un refresco");
    expect(r).toEqual(expect.arrayContaining(["Coca-Cola", "Sprite", "Mundet", "Refresco + Hamburguesa de Pollo (Value Lunch)"]));
    expect(r).not.toContain("Agua Natural 600 ml");
    expect(r).not.toContain("Jugo Reca 500 ml");
  });

  it("«papas grandes con queso y tocino» encuentra los tamanos que el menu nombra por orden", async () => {
    const buscar = await menu(["Papas con Queso y Tocino (1/2 orden)", "Papas con Queso y Tocino (1 orden)", "Papas Clásicas (1 orden)"]);
    expect(await buscar("papas grandes con queso y tocino")).toEqual(["Papas con Queso y Tocino (1/2 orden)", "Papas con Queso y Tocino (1 orden)"]);
    const conGrande = await menu(["Refresco Grande", "Refresco Chico"]);
    expect(await conGrande("refresco grande")).toEqual(["Refresco Grande"]);
  });

  it("un producto llamado «Solo» o un menu sin marcas de refresco no cambian", async () => {
    const buscar = await menu(["Café Solo", "Agua Natural 600 ml"]);
    expect(await buscar("cafe solo")).toEqual(["Café Solo"]);
    expect(await buscar("refresco")).toEqual([]);
  });
});
