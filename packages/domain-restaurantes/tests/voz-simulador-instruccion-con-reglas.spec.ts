// Torneo 20-dic: la prueba de voz usaba la instrucción SIN el bloque de reglas vivas, pero en producción 10 de 16 sucursales tienen el comportamiento sembrado
// y su llamada lleva ese bloque. La instrucción del simulador ahora es la de producción para esas sucursales.
import { describe, expect, it } from "vitest";
import { instruccionVozPm, instruccionVozPmConReglas } from "../src/voz/simulador/prompt-voz.ts";

const SUCURSALES = [
  { propertyId: "p1", slug: "fco-montejo", name: "Francisco de Montejo", address: null },
  { propertyId: "p2", slug: "altabrisa", name: "Altabrisa", address: null },
] as never;

describe("instruccionVozPmConReglas", () => {
  it("lleva el bloque de reglas vivas y el contexto de la sucursal marcada", () => {
    const t = instruccionVozPmConReglas(SUCURSALES, "lunes 18:30", "lunes", "fco-montejo");
    expect(t).toMatch(/ME DA IGUAL/);
    expect(t).toMatch(/PRECIO DE EMPLEADO/);
    expect(t).toMatch(/branch_slug: "fco-montejo"/);
    expect(t.length).toBeGreaterThan(instruccionVozPm(SUCURSALES, "lunes 18:30", "lunes", "fco-montejo").length);
  });
  it("una sucursal que no está en la lista lanza", () => {
    expect(() => instruccionVozPmConReglas(SUCURSALES, "lunes 18:30", "lunes", "otra")).toThrow(RangeError);
  });
});
