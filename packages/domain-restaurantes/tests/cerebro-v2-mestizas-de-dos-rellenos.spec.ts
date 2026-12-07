// Cerebro v2: «2 mestizas de pastor y 1 de chuleta». El servidor leía solo «2 mestizas de pastor» y, como era la única mestiza contada del mensaje, la aplicaba también a
// la Mestiza de Chuleta: rechazaba la cotización correcta con «el cliente pidió 2 órdenes de Mestiza de Chuleta» y el modelo terminaba cotizando 2 de chuleta (o diciendo
// que la cotización «presenta un error»). Medición C5: el pedido se registró con una orden de más en 2 conversaciones y dejó un aviso de más en otra.
//  - una cantidad contada con OTRO relleno no se aplica a un producto de la misma familia cuando ese relleno es de otro renglón del pedido;
//  - la elipsis «… y 1 de chuleta» sí se lee: es una mestiza de chuleta.
import { describe, expect, it } from "vitest";
import { gringasYMestizasPedidas, piezasEsperadasDeGringaOMestiza } from "../src/unidades-pm.ts";

describe("gringasYMestizasPedidas: la elipsis «y N de <relleno>»", () => {
  it("«2 mestizas de pastor y 1 de chuleta» son dos platillos distintos", () => {
    expect(gringasYMestizasPedidas("Sí: 2 mestizas de pastor y 1 de chuleta", { elipsis: true })).toEqual([
      { cantidad: 2, producto: "mestizas de pastor" },
      { cantidad: 1, producto: "mestizas de chuleta" },
    ]);
    expect(gringasYMestizasPedidas("dos gringas de costilla, una de bistec y una mestiza de pastor", { elipsis: true })).toEqual([
      { cantidad: 2, producto: "gringas de costilla" },
      { cantidad: 1, producto: "gringas de bistec" },
      { cantidad: 1, producto: "mestiza de pastor" },
    ]);
  });
  it("sin pedirla, la elipsis no se lee (el bloque del turno para el modelo no cambia)", () => {
    expect(gringasYMestizasPedidas("Sí: 2 mestizas de pastor y 1 de chuleta")).toEqual([{ cantidad: 2, producto: "mestizas de pastor" }]);
  });
  it("lo que sigue con otra cosa contada no es una gringa", () => {
    expect(gringasYMestizasPedidas("2 gringas de pastor y 1 coca", { elipsis: true })).toEqual([{ cantidad: 2, producto: "gringas de pastor" }]);
    expect(gringasYMestizasPedidas("2 gringas de pastor y 3 tacos de bistec", { elipsis: true })).toEqual([{ cantidad: 2, producto: "gringas de pastor" }]);
  });
});

describe("piezasEsperadasDeGringaOMestiza: cada relleno con su cantidad", () => {
  const CARRITO = ["Mestiza de Pastor", "Mestiza de Chuleta"];
  it("«2 mestizas de pastor y 1 de chuleta»: 2 órdenes de pastor y 1 de chuleta", () => {
    const m = "Sí: 2 mestizas de pastor y 1 de chuleta";
    expect(piezasEsperadasDeGringaOMestiza(m, "Mestiza de Pastor", CARRITO)).toBe(4);
    expect(piezasEsperadasDeGringaOMestiza(m, "Mestiza de Chuleta", CARRITO)).toBe(2);
  });
  it("«2 mestizas de pastor» no dice nada de la de chuleta que ya está en el pedido", () => {
    expect(piezasEsperadasDeGringaOMestiza("que sean 2 mestizas de pastor", "Mestiza de Chuleta", CARRITO)).toBeNull();
    expect(piezasEsperadasDeGringaOMestiza("que sean 2 mestizas de pastor", "Mestiza de Pastor", CARRITO)).toBe(4);
  });
  it("con una sola de la familia en el pedido, la única contada es esa aunque el cliente la nombre distinto (como antes)", () => {
    expect(piezasEsperadasDeGringaOMestiza("2 gringas de pollo", "Gringa de Pechuga", ["Gringa de Pechuga", "Coca-Cola"])).toBe(4);
    expect(piezasEsperadasDeGringaOMestiza("dos mestizas", "Mestiza de Pastor", CARRITO)).toBe(4);
    expect(piezasEsperadasDeGringaOMestiza("2 gringas de pollo", "Gringa de Pechuga")).toBe(4);
  });
});
