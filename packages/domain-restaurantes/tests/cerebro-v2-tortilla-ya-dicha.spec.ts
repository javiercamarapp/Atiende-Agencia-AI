// Cerebro v2: cotizar_pedido exige la tortilla de los tacos y de las quesadillas. Cuando el modelo omitía el campo `tortilla` de un renglón (o la ponía en una nota), el
// rechazo decía «confirma si X va con tortilla…» y el modelo se lo volvía a preguntar al cliente aunque ya lo había dicho: «ya le dije, de maíz» tres y cuatro veces, y
// hasta cinco cotizaciones rechazadas en un mismo turno (medición C4, PED-12). Ahora el servidor toma la tortilla que el cliente YA dijo para ese platillo (o la de la
// nota del renglón) y, si de verdad falta, el rechazo le dice al modelo que no vuelva a preguntar lo ya dicho.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { tortillaDichaPorElCliente } from "../src/agent-tools/tortilla-dicha.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

const CARRITO = ["Taco Al Pastor (individual)", "Tacos de Bistec de Res (orden de 3)", "Quesadilla de Champiñones", "Naranjada"];
const dicha = (producto: string, ...mensajes: string[]) => tortillaDichaPorElCliente(producto, CARRITO, mensajes);

describe("tortillaDichaPorElCliente (pura)", () => {
  it("toma la tortilla del renglón que el cliente nombró", () => {
    const m = "los 6 de pastor con tortilla de harina y la orden de bistec con tortilla de maiz";
    expect(dicha("Taco Al Pastor (individual)", m)).toBe("harina");
    expect(dicha("Tacos de Bistec de Res (orden de 3)", m)).toBe("maiz");
    expect(dicha("Quesadilla de Champiñones", m)).toBeUndefined();
    expect(dicha("Quesadilla de Champiñones", m, "Ah ok. Pues de maíz la quesadilla entonces. A nombre de Fabiola Uc.")).toBe("maiz");
    expect(dicha("Taco Al Pastor (individual)", "los de pastor mixtos porfa")).toBe("mixta");
  });
  it("manda lo último que dijo", () => {
    expect(dicha("Quesadilla de Champiñones", "la quesadilla de maíz", "mejor la quesadilla de harina")).toBe("harina");
  });
  it("no adivina: sin platillo en la frase, con dos tortillas, con una negación o si la frase nombra dos renglones", () => {
    expect(dicha("Quesadilla de Champiñones", "de maíz porfa")).toBeUndefined();
    expect(dicha("Quesadilla de Champiñones", "la quesadilla de maíz o de harina, la que sea")).toBeUndefined();
    expect(dicha("Quesadilla de Champiñones", "la quesadilla no la quiero de maíz")).toBeUndefined();
    expect(dicha("Taco Al Pastor (individual)", "los tacos de maíz")).toBeUndefined(); // «tacos» son dos renglones del carrito
    expect(dicha("Naranjada", "la quesadilla de maíz")).toBeUndefined();
  });
});

describe("cotizar_pedido con cerebro v2", () => {
  function mundo(...cliente: string[]) {
    const f = buildRestaurantFixture();
    const quesadilla = randomUUID();
    f.repo.seedProduct({ id: quesadilla, organizationId: f.organizationId, categoryId: f.categories.tacos, name: "Quesadilla de Champiñones", description: "Orden de 3 quesadillas. De maíz o harina", searchKeywords: [] });
    f.repo.seedBranchProduct({ propertyId: f.propertyId, productId: quesadilla, price: 127, isAvailable: true });
    const conversacionReciente = cliente.flatMap((content) => [{ role: "user" as const, content }, { role: "assistant" as const, content: "Con gusto." }]).slice(0, -1);
    const ctx = (cerebroV2: boolean) => ({ organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", conversacionReciente, ...(cerebroV2 ? { cerebroV2: true } : {}) });
    const cotizar = (cerebroV2: boolean, item: Record<string, unknown>) =>
      invokeAgentTool(f.repo, ctx(cerebroV2), "cotizar_pedido", { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: quesadilla, product_name: "Quesadilla de Champiñones", requested_quantity: 3, ...item }] });
    return { cotizar };
  }
  const tortillaDe = (r: { result: unknown }) => (r.result as { quote: { lines: Array<{ tortilla: string | null }> } }).quote.lines[0]!.tortilla;

  it("el cliente ya dijo «la quesadilla de maíz» y el modelo omitió el campo: se cotiza con maíz, sin volver a preguntar", async () => {
    const m = mundo("una quesadilla de champiñones para recoger", "la quesadilla de maíz porfa");
    expect(tortillaDe(await m.cotizar(true, {}))).toBe("maiz");
  });
  it("la tortilla escrita en la nota del renglón también vale", async () => {
    const m = mundo("una quesadilla de champiñones para recoger");
    expect(tortillaDe(await m.cotizar(true, { notes: "Quesadilla con tortilla de harina." }))).toBe("harina");
  });
  it("lo que manda el modelo en `tortilla` no se toca", async () => {
    const m = mundo("una quesadilla de champiñones para recoger", "la quesadilla de maíz porfa");
    expect(tortillaDe(await m.cotizar(true, { tortilla: "harina" }))).toBe("harina");
  });
  it("si el cliente no la ha dicho, el rechazo pide preguntarla y avisa que lo ya dicho no se vuelve a preguntar", async () => {
    const m = mundo("una quesadilla de champiñones para recoger");
    await expect(m.cotizar(true, {})).rejects.toThrow(/confirma si Quesadilla de Champiñones va con tortilla de maíz, harina o mixta\..*ya la dijo.*campo tortilla/s);
  });
  it("sin la bandera: el rechazo de siempre", async () => {
    const m = mundo("una quesadilla de champiñones para recoger", "la quesadilla de maíz porfa");
    await expect(m.cotizar(false, {})).rejects.toThrow(/^Antes de continuar, confirma si Quesadilla de Champiñones va con tortilla de maíz, harina o mixta\.$/);
  });
});
