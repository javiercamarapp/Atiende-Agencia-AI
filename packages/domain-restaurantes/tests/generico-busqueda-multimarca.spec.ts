// Evals del grupo de tres marcas, ronda R2 (14-dic): en una cuenta de varias marcas cada sucursal vende su propio menu. La busqueda en la sucursal equivocada
// dice que marca lo vende, un producto sin existencia se nombra como agotado y la sucursal mas cercana aclara que no decide la marca. PM no cambia.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";

type Perfil = "generico" | "taqueria_pm" | null;

async function mundo(perfil: Perfil) {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "tres-marcas", name: "Tres marcas" });
  const pollo = randomUUID();
  const cortes = randomUUID();
  repo.seedBranch({ propertyId: pollo, organizationId, name: "Marca Pollo", slug: "marca-pollo", status: "active", phone: null, address: null, lat: null, lng: null });
  repo.seedBranch({ propertyId: cortes, organizationId, name: "Marca Cortes", slug: "marca-cortes", status: "active", phone: null, address: null, lat: null, lng: null });
  const cat = randomUUID();
  repo.seedCategory({ id: cat, organizationId, name: "Menu" });
  const producto = (propertyId: string, name: string, price: number, isAvailable = true, description: string | null = null) => {
    const id = randomUUID();
    repo.seedProduct({ id, organizationId, categoryId: cat, name, description, searchKeywords: [], price });
    repo.seedBranchProduct({ propertyId, productId: id, price, isAvailable });
    return id;
  };
  producto(pollo, "Chicken Tenders 6 piezas", 195);
  producto(cortes, "Platillo de Sirloin", 330);
  producto(cortes, "Sirloin 1 kilo", 790, false);
  producto(cortes, "Hamburguesa", 189, true, "Estilos: de la casa, hawaiana o mexicana.");
  if (perfil) await repo.upsertWhatsAppAgentConfig(organizationId, null, { perfil, agentName: null, businessName: "Tres marcas", toneStyle: null, deliveryTimeText: null });
  const buscar = (branch_slug: string, query: string) => invokeAgentTool(repo, { organizationId, channel: "whatsapp", phone: "9990000000" }, "buscar_producto", { branch_slug, query });
  return { buscar };
}

describe("busqueda en una cuenta de varias marcas (perfil generico con fila propia)", () => {
  it("sin resultados en la sucursal pedida: dice que sucursal lo vende con sus productos", async () => {
    const { buscar } = await mundo("generico");
    const r = (await buscar("marca-cortes", "tenders de 6")).result as { productos: unknown[]; en_otra_sucursal: { branch_slug: string; productos: { name: string }[] }[]; aviso: string };
    expect(r.productos).toEqual([]);
    expect(r.en_otra_sucursal[0]?.branch_slug).toBe("marca-pollo");
    expect(r.en_otra_sucursal[0]?.productos[0]?.name).toBe("Chicken Tenders 6 piezas");
    expect(r.aviso).toMatch(/No le diga al cliente que no lo hay/);
  });

  it("producto del menu sin existencia en ninguna sucursal: lo nombra como agotado", async () => {
    const { buscar } = await mundo("generico");
    const r = (await buscar("marca-cortes", "un kilo de sirloin")).result as { sin_existencia?: string[]; aviso?: string };
    expect(r.sin_existencia).toEqual(["Sirloin 1 kilo"]);
    expect(r.aviso).toMatch(/hoy no hay/);
  });

  it("con resultados y sin agotados la forma no cambia (lista)", async () => {
    const { buscar } = await mundo("generico");
    const r = (await buscar("marca-pollo", "tenders")).result;
    expect(Array.isArray(r)).toBe(true);
  });

  it("el resultado lleva la descripcion del menu (estilos)", async () => {
    const { buscar } = await mundo("generico");
    const r = (await buscar("marca-cortes", "hamburguesa")).result as { name: string; descripcion?: string }[];
    expect(r[0]?.descripcion).toMatch(/mexicana/);
  });

  for (const perfil of ["taqueria_pm", null] as const) {
    it(`${perfil ?? "sin config"}: sin pistas de otra marca ni de agotados (como antes)`, async () => {
      const { buscar } = await mundo(perfil);
      expect(Array.isArray((await buscar("marca-cortes", "tenders de 6")).result)).toBe(true);
      expect(Array.isArray((await buscar("marca-cortes", "un kilo de sirloin")).result)).toBe(true);
      expect(((await buscar("marca-cortes", "hamburguesa")).result as { descripcion?: string }[])[0]?.descripcion).toBeUndefined();
    });
  }
});

describe("buscar_sucursal_cercana en la cuenta de tres marcas (mundo del arnes)", () => {
  const buscarSucursal = async (variante: "propuesta" | "produccion", colonia = "Sodzil Norte") => {
    const { construirMundoGrupo } = await import("../src/evals/agente-grupo/mundo.ts");
    const m = await construirMundoGrupo({ variante });
    return (await invokeAgentTool(m.repo, { organizationId: m.organizationId, channel: "whatsapp", phone: "9990000000" }, "buscar_sucursal_cercana", { colonia })).result as Record<string, unknown>;
  };

  it("dice la cobertura de cada sucursal para la colonia (la cercana reparte; la marca del pollo no llega)", async () => {
    const r = await buscarSucursal("propuesta", "Jardines de Conkal");
    const cobertura = r.cobertura_por_sucursal as { branch_slug: string; reparte_a_esta_colonia: boolean | null }[];
    expect(r.branch_slug).toBe("salamanca-express");
    expect(cobertura.find((c) => c.branch_slug === "dirty-chicken")?.reparte_a_esta_colonia).toBe(false);
    expect(cobertura.find((c) => c.branch_slug === "salamanca-express")?.reparte_a_esta_colonia).toBe(true);
    expect((await buscarSucursal("produccion", "Jardines de Conkal")).cobertura_por_sucursal).toBeUndefined();
  });

  it("con fila de config propia aclara que la mas cercana no decide la marca; sin fila, como antes", async () => {
    expect(String((await buscarSucursal("propuesta")).nota_marcas)).toMatch(/La más cercana no decide/);
    expect((await buscarSucursal("produccion")).nota_marcas).toBeUndefined();
  });
});
