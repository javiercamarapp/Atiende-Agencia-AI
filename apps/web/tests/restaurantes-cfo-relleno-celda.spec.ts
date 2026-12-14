// Mapa de calor de cohortes del CFO: cada tono de relleno lleva el color de texto que le da contraste AA (QA fase 5).
import { describe, expect, it } from "vitest";
import { rellenoCelda } from "../src/verticals/restaurantes/cfo/piezas-b.tsx";

describe("rellenoCelda", () => {
  it("sin valor no pinta relleno", () => {
    expect(rellenoCelda(null, 100)).toEqual({ clase: "", fuerte: false });
  });

  it("hasta el tono /60 el texto queda oscuro", () => {
    expect(rellenoCelda(75, 100)).toEqual({ clase: "bg-primary/60", fuerte: false });
    expect(rellenoCelda(10, 100).fuerte).toBe(false);
  });

  it("los tonos medios /70 y /80 ya no existen: de /60 se salta a /90 con texto blanco", () => {
    expect(rellenoCelda(81.2, 100)).toEqual({ clase: "bg-primary/60", fuerte: false });
    expect(rellenoCelda(90.5, 100)).toEqual({ clase: "bg-primary/90", fuerte: true });
    expect(rellenoCelda(100, 100)).toEqual({ clase: "bg-primary", fuerte: true });
    for (let v = 0; v <= 100; v += 0.5) expect(rellenoCelda(v, 100).clase).not.toMatch(/\/(70|80)$/);
  });
});
