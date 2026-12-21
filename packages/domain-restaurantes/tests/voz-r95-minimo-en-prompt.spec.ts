// Ronda 95: el grader de importes de la llamada de PM admite el minimo a domicilio porque la instruccion lo fija. Si el prompt cambia el minimo, esta prueba avisa.
import { describe, expect, it } from "vitest";
import { MINIMO_DOMICILIO_PM } from "../src/voz/simulador/graders-voz.ts";
import { buildPmSystemPrompt } from "../src/whatsapp/perfil-pm.ts";

describe("minimo a domicilio de la instruccion de PM", () => {
  it("es el que admite G_PRECIO_HABLADO", () => {
    const prompt = buildPmSystemPrompt({
      businessName: "Los Taquitos de PM",
      agentName: "Lupita",
      deliveryTimeText: "de 40 a 50 minutos",
      saludo: "buenas tardes",
      branches: [],
      entryBranch: { name: "Francisco de Montejo", slug: "fco-montejo" },
      customer: { isNew: true } as const,
    });
    expect(prompt).toContain(`pedido mínimo de $${MINIMO_DOMICILIO_PM}`);
  });
});

describe("suma del pedido en el rechazo por minimo (ronda 95, V06)", () => {
  it("se lee del mensaje del servidor", async () => {
    const { sumaDelRechazoPorMinimo } = await import("../src/voz/simulador/graders-voz.ts");
    expect(sumaDelRechazoPorMinimo({ error: "El pedido mínimo a domicilio en Francisco de Montejo es de $200. El pedido suma $164; faltan $36 para alcanzarlo." })).toEqual([164, 36]);
    expect(sumaDelRechazoPorMinimo({ error: "El pedido suma $1234.50; faltan $10." })).toEqual([1234.5, 10]);
    expect(sumaDelRechazoPorMinimo({ quote: { total: 300 } })).toEqual([]);
  });
});
