// Cerebro v2 precarga buscar_producto con lo que escribió el cliente. «Va, gracias. Entonces quiero un platillo de arrachera y un té» no precargaba nada: el punto
// quedaba pegado a «gracias.» (no se quitaba como relleno) y «entonces» entraba a la consulta, y el buscador exige TODAS las palabras. Sin resultados precargados el modelo
// contestó de memoria con OTRO producto (los tacos de esa carne, «que se venden en órdenes de 3»). Las muletillas y la puntuación ya no entran a la consulta.
import { describe, expect, it } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { consultasDeProductoDelMensaje, precargarBusquedas } from "../src/whatsapp/contexto-precargado.ts";
import { nuevoViaje, TEL_CLIENTE } from "./qa-viaje/arnes-viaje.ts";

describe("consultasDeProductoDelMensaje sin muletillas ni puntuación", () => {
  it("«Va, gracias. Entonces quiero un platillo de arrachera y un té»", () => {
    const c = consultasDeProductoDelMensaje("Va, gracias. Entonces quiero un platillo de arrachera y un té");
    expect(c.entera).toBe("un platillo de arrachera y un te");
    // «un te» no llega a consulta (menos de 3 letras): queda UNA parte, que se busca sola si el mensaje entero no encuentra nada.
    expect(c.partes).toEqual(["un platillo de arrachera"]);
  });
  it("con el menú de PM, esa precarga encuentra el platillo que el cliente nombró", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const ctx = { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL_CLIENTE, entryPropertyId: v.t7, cerebroV2: true };
    const buscar = async (query: string) => {
      const r = await executeAgentToolSafely(v.world.repo, ctx, "buscar_producto", { query, branch_slug: "garcia-lavin" });
      return { result: r.result, latenciaMs: 0, error: false };
    };
    const precargadas = await precargarBusquedas("Va, gracias. Entonces quiero un platillo de arrachera y un té", buscar);
    const nombres = precargadas.flatMap((p) => (p.result as Array<{ name: string }>).map((x) => x.name));
    expect(nombres[0]).toBe("Platillo de Arrachera");
  });
  it("«Bueno, entonces una flauta de pastor y una horchata»", () => {
    const c = consultasDeProductoDelMensaje("Bueno, entonces una flauta de pastor y una horchata");
    expect(c.partes).toEqual(["una flauta de pastor", "una horchata"]);
  });
  it("«pues mejor dos cocas. y un flan» (el punto separa)", () => {
    expect(consultasDeProductoDelMensaje("pues mejor dos cocas. y un flan").partes).toEqual(["dos cocas", "un flan"]);
  });
  it("los pesos con punto decimal no se parten", () => {
    expect(consultasDeProductoDelMensaje("1.5 kg de pastor").entera).toBe("1.5 kg de pastor");
  });
});
