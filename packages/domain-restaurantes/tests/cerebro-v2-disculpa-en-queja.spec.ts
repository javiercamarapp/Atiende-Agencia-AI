// Cerebro v2, POLÍTICAS «Post-venta»: primero una disculpa breve. Cuando el modelo pasa una queja (pedido que no llegó, faltante, demora) a la sucursal y su texto solo dice
// «ya avisé a la sucursal», el cliente no recibe disculpa. El servidor la antepone si el turno escaló por queja / demora / reposición y la respuesta no trae ninguna.
import { describe, expect, it } from "vitest";
import { conDisculpaPorQueja } from "../src/whatsapp/cerebro-v2/texto-final.ts";

describe("conDisculpaPorQueja", () => {
  const SIN = "Ana, ya avisé a la sucursal que su pedido aparece como entregado, pero no llegó. Le responderán en cuanto puedan.";
  it("queja sin disculpa: se antepone", () => {
    const t = conDisculpaPorQueja(SIN, "queja");
    expect(t).toMatch(/^Lamento mucho lo ocurrido\. /);
    expect(t.endsWith(SIN)).toBe(true);
  });
  it("demora y reposición también", () => {
    expect(conDisculpaPorQueja(SIN, "tiempos_entrega")).toMatch(/^Lamento/);
    expect(conDisculpaPorQueja(SIN, "reposicion_descuento")).toMatch(/^Lamento/);
  });
  it("si ya se disculpa, no se toca", () => {
    for (const t of ["Disculpe la molestia, ya avisé a la sucursal.", "Lamento lo ocurrido; ya avisé.", "Una disculpa, ya lo reporté.", "Le ofrezco una disculpa, ya avisé.", "Qué pena, lo siento mucho. Ya avisé."]) expect(conDisculpaPorQueja(t, "queja")).toBe(t);
  });
  it("otros motivos, sin motivo o texto vacío: igual", () => {
    expect(conDisculpaPorQueja(SIN, "otro")).toBe(SIN);
    expect(conDisculpaPorQueja(SIN, "cancelacion_modificacion")).toBe(SIN);
    expect(conDisculpaPorQueja(SIN, null)).toBe(SIN);
    expect(conDisculpaPorQueja("", "queja")).toBe("");
  });
  it("en inglés se disculpa en inglés", () => {
    expect(conDisculpaPorQueja("I have notified the branch.", "queja", true)).toMatch(/^I'm very sorry about this\. /);
    expect(conDisculpaPorQueja("Sorry about that, I notified the branch.", "queja", true)).toBe("Sorry about that, I notified the branch.");
  });
});

describe("turno de WhatsApp que pasa una queja a la sucursal", () => {
  it("con cerebro v2 la respuesta empieza con la disculpa aunque el modelo no la escriba", async () => {
    const { nuevoViaje } = await import("./qa-viaje/arnes-viaje.ts");
    const v = await nuevoViaje({ cerebroV2: true });
    v.guion([
      { tools: [{ name: "escalar_a_humano", args: { customer_name: "Ana", motivo: "queja", resumen: "El pedido aparece como entregado y la clienta dice que no llegó." } }] },
      { texto: "Ana, ya avisé a la sucursal para que revisen la entrega. Le responderán en cuanto puedan." },
    ]);
    const r = await v.escribe("oiga, en la app sale que ya me entregaron y aquí no ha venido nadie");
    expect(v.callbacks.some((c) => String(c.reason).includes("queja"))).toBe(true);
    expect(r.reply).toMatch(/Lamento mucho lo ocurrido\. Ana, ya avisé a la sucursal/);
  });
});
