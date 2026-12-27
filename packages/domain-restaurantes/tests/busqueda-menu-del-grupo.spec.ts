// Las palabras con que el agente y los clientes nombran estos productos deben encontrarlos: el buscador exige que todas coincidan con el nombre, la descripcion o un sinonimo.
import { describe, expect, it } from "vitest";
import menu from "../src/evals/agente-grupo/menu-grupo.json" with { type: "json" };
import { searchProducts } from "../src/orders.ts";

type Renglon = { id: string; sucursal: string; categoria: string; nombre: string; precio_mxn: number; descripcion?: string; busqueda?: string[] };
const catalogo = (sucursal: string) =>
  (menu.productos as Renglon[])
    .filter((p) => p.sucursal === sucursal)
    .map((p) => ({ id: p.id, name: p.nombre, description: p.descripcion ?? null, price: p.precio_mxn, categoryName: p.categoria, searchKeywords: p.busqueda ?? [] }));

describe("búsqueda en el menú del grupo", () => {
  it.each([
    ["sandritos", "Value Lunch individual poc chuc", "Poc Chuc + Reca"],
    ["sandritos", "Value Lunch poc chuc individual jamaica", "Poc Chuc + Reca"],
    ["sandritos", "value lunch doble", "Combo Poc Chuc Doble + Reca"],
    ["sandritos", "torta de poc chuc", "Poc Chuc + Reca"],
    ["sandritos", "agua de jamaica", "Jugo Reca 500 ml"],
    ["sandritos", "Brownie de Chocolate individual", "Brownie de Chocolate"],
    ["sandritos", "brownie 3 piezas", "Brownie de Chocolate (3 piezas)"],
    ["salamanca-express", "hamburguesa junior Salamanca", "Hamburguesa Jr."],
    ["salamanca-express", "Hamburguesa Jr. mexicana", "Hamburguesa Jr."],
    ["salamanca-express", "hamburguesa mexicana", "Hamburguesa"],
    ["salamanca-express", "hamburguesa", "Hamburguesa"],
  ])("%s · «%s» → %s", async (sucursal, consulta, esperado) => {
    const repo = { listAvailableProductsForBranch: async () => catalogo(sucursal) };
    const [primero] = await searchProducts(repo as never, { propertyId: sucursal, query: consulta });
    expect(primero?.name).toBe(esperado);
  });
});
