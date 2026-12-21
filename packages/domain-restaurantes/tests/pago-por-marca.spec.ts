// Torneo 20-dic (GA-13 / GV-23): el recordatorio de forma de pago por marca sale solo cuando el cliente habla de tarjeta y hay conocimiento cargado.
import { describe, expect, it } from "vitest";
import { bloqueFormaDePagoPorMarca, bloqueTerminoTresCuartos } from "../src/whatsapp/pago-por-marca.ts";

const CONOCIMIENTO = "Formas de pago por marca: Sandrito's a domicilio efectivo o transferencia (el repartidor no lleva terminal).";

describe("bloqueFormaDePagoPorMarca", () => {
  it("con mención de tarjeta y conocimiento, recuerda revisar las formas de pago de la marca", () => {
    const b = bloqueFormaDePagoPorMarca(["Quiero dos Turkey Melt a domicilio, pago con tarjeta"], CONOCIMIENTO);
    expect(b).toMatch(/formas de pago de LA MARCA/);
    expect(b).toMatch(/no lleva terminal/);
  });
  it("sin tarjeta o sin conocimiento no agrega nada", () => {
    expect(bloqueFormaDePagoPorMarca(["Pago en efectivo"], CONOCIMIENTO)).toBe("");
    expect(bloqueFormaDePagoPorMarca(["pago con tarjeta"], "")).toBe("");
  });
});

describe("bloqueTerminoTresCuartos (ronda final, Salamanca)", () => {
  const CON_TERMINO = "Cortes por kilo: pregunte el término (medio, tres cuartos o bien cocido) y dos guarniciones.";
  it("«tres cuartos» con términos en el conocimiento: es el término, no un peso", () => {
    expect(bloqueTerminoTresCuartos(["Tres cuartos, arroz y puré."], CON_TERMINO)).toMatch(/TÉRMINO de cocción/);
    expect(bloqueTerminoTresCuartos(["la quiero 3/4"], CON_TERMINO)).not.toBe("");
  });
  it("«tres cuartos de kilo», sin términos en el conocimiento o sin mención: nada", () => {
    expect(bloqueTerminoTresCuartos(["quiero tres cuartos de kilo"], CON_TERMINO)).toBe("");
    expect(bloqueTerminoTresCuartos(["tres cuartos"], "Sin cortes.")).toBe("");
    expect(bloqueTerminoTresCuartos(["un kilo"], CON_TERMINO)).toBe("");
  });
});
