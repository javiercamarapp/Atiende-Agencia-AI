// Torneo 20-dic (GA-13 / GV-23): el recordatorio de forma de pago por marca sale solo cuando el cliente habla de tarjeta y hay conocimiento cargado.
import { describe, expect, it } from "vitest";
import { bloqueFormaDePagoPorMarca } from "../src/whatsapp/pago-por-marca.ts";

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
