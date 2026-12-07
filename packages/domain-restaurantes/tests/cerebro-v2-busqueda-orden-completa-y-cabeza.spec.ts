// Dos huecos del buscador que dejaron un pedido sin su producto en la medición C5 (menú real de PM, sin LLM):
//
// PED-11 (rep 4): el menú tiene «Frijoles Charros Normal» ($123) y «Frijoles Charros Normal (1/2 orden)» ($82). El cliente pidió «unos frijoles charros
// normales», el agente cotizó la media y, cuando el cliente aclaró «son orden completa», `buscar_producto("frijoles charros orden completa")` volvió vacío
// («No encuentro una orden completa de frijoles charros»). La palabra «orden» sin «media» casaba SOLO con el «(1/2 orden)» del nombre («frijoles charros orden
// normal» devolvía la media) y con «completa» detrás ya no casaba nada. «Orden» es como se pide; «orden completa / entera» es la presentación que NO es la media.
//
// ROB-07 (rep 5): el menú tiene «Té» ($60). «té de jamaica» volvía vacío («el té de jamaica no aparece en el menú») porque «jamaica» es palabra de otro
// producto (Agua de Jamaica) y ninguno lleva las dos. Si lo pedido no existe con ese apellido pero el menú tiene un producto que se llama justo como lo
// primero que dijo el cliente («Té»), ese sale como aproximado para que el agente lo ofrezca.
import { describe, expect, it } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { buildInMemoryPmWorld } from "../src/seed/pm-world.ts";
import { planPm } from "./qa-viaje/arnes-viaje.ts";

async function buscador() {
  const world = await buildInMemoryPmWorld(planPm());
  const ctx = { organizationId: world.organizationId, channel: "whatsapp" as const, phone: "+5219995550177", cerebroV2: true, entryPropertyId: world.propertyBySlug.get("prol-montejo")! };
  return async (query: string): Promise<string[]> => {
    const r = await executeAgentToolSafely(world.repo, ctx, "buscar_producto", { query, branch_slug: "prol-montejo" });
    const res = r.result as unknown;
    const lista = Array.isArray(res) ? res : ((res as { productos?: unknown[] }).productos ?? []);
    return (lista as { name: string }[]).map((p) => p.name);
  };
}

describe("«orden completa» es la presentación entera, no la media (PED-11)", () => {
  it("la consulta del agente y sus variantes devuelven la orden completa, nunca la media", async () => {
    const buscar = await buscador();
    const ENTERAS = ["Frijoles Charros Normal", "Frijoles Charros con Queso", "Frijoles Charros Especiales"];
    for (const q of ["frijoles charros orden completa", "frijoles charros la orden completa", "orden completa de frijoles charros", "frijoles charros orden entera", "frijoles charros órdenes completas"]) {
      expect(await buscar(q), q).toEqual(ENTERAS);
    }
    expect(await buscar("frijoles charros normal orden completa")).toEqual(["Frijoles Charros Normal"]);
    expect(await buscar("frijoles charros normales orden completa")).toEqual(["Frijoles Charros Normal"]);
    expect(await buscar("nachos de pastor orden completa")).toEqual(["Nachos de Pastor"]);
    expect(await buscar("guacamole orden completa")).toContain("Guacamole");
  });
  it("«orden» sola no elige la media: «frijoles charros orden normal» trae la orden normal", async () => {
    const buscar = await buscador();
    expect((await buscar("frijoles charros orden normal"))[0]).toBe("Frijoles Charros Normal");
    expect(await buscar("frijoles charros orden")).toContain("Frijoles Charros Normal");
  });
  it("la media orden se sigue encontrando cuando el cliente la pide", async () => {
    const buscar = await buscador();
    const MEDIAS = ["Frijoles Charros Normal (1/2 orden)", "Frijoles Charros con Queso (1/2 orden)", "Frijoles Charros Especiales (1/2 orden)"];
    for (const q of ["media orden de frijoles charros", "frijoles charros media orden", "frijoles charros 1/2 orden"]) expect(await buscar(q), q).toEqual(MEDIAS);
    expect(await buscar("nachos de pastor media orden")).toEqual(["Nachos de Pastor (1/2 orden)"]);
  });
  it("los paquetes que se llaman «(orden de 3)» siguen saliendo con «orden»", async () => {
    const buscar = await buscador();
    expect((await buscar("orden de tacos de bistec")).some((n) => /\(orden de 3\)/.test(n))).toBe(true);
  });
});

describe("lo pedido con un apellido que el menú no tiene devuelve el producto que se llama como lo primero que dijo el cliente (ROB-07)", () => {
  it("«té de jamaica», «té de manzanilla» -> Té", async () => {
    const buscar = await buscador();
    for (const q of ["té de jamaica", "te de jamaica", "té de manzanilla", "un té de jamaica"]) expect(await buscar(q), q).toEqual(["Té"]);
    expect(await buscar("té")).toEqual(["Té"]);
  });
  it("no inventa: sin un producto que se llame así, sigue vacío", async () => {
    const buscar = await buscador();
    for (const q of ["tacos de camarón", "agua de limón", "jamaica de té"]) expect(await buscar(q), q).toEqual([]);
  });
});
