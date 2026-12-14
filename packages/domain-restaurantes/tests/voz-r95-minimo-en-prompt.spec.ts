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
