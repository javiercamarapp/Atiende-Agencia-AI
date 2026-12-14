// QA-restaurantes-R1-agentes-13: parser de importes hablados y grader G_PRECIO_HABLADO.
import { describe, expect, it } from "vitest";
import { G_PRECIO_HABLADO, graderPrecioHablado, importesHablados, numeroEnPalabras, numerosDe } from "../src/simulador/index.ts";
import type { LlamadaGradeable } from "../src/simulador/index.ts";

describe("importesHablados", () => {
  it("cifras en palabras pegadas a 'pesos'", () => {
    expect(importesHablados("Son trescientos veintiocho pesos.")).toEqual([328]);
    expect(importesHablados("cuatrocientos noventa y dos pesos")).toEqual([492]);
    expect(importesHablados("Cuatro mil novecientos veinte pesos")).toEqual([4920]);
    expect(importesHablados("mil doscientos pesos")).toEqual([1200]);
    expect(importesHablados("un peso")).toEqual([1]);
    expect(importesHablados("ciento sesenta y cuatro pesos y doscientos pesos de minimo")).toEqual([164, 200]);
    expect(importesHablados("veinticinco pesos")).toEqual([25]);
  });
  it("cifras en digitos con $ o con 'pesos'", () => {
    expect(importesHablados("Son $328.")).toEqual([328]);
    expect(importesHablados("son 1,234.50 pesos")).toEqual([1234.5]);
    expect(importesHablados("$ 95 y 40 pesos")).toEqual([95, 40]);
  });
  it("no confunde cantidades, horas ni numeros de calle con dinero", () => {
    expect(importesHablados("Son seis tacos para las ocho, calle sesenta numero cien")).toEqual([]);
    expect(importesHablados("Son dos ordenes de tres tacos")).toEqual([]);
  });
  it("numeroEnPalabras rechaza lo que no es cifra", () => {
    expect(numeroEnPalabras(["hola"])).toBeNull();
    expect(numeroEnPalabras([])).toBeNull();
  });
  it("numerosDe junta los numeros de cualquier profundidad", () => {
    expect(numerosDe({ quote: { total: 328, items: [{ price: 164 }] }, ok: true })).toEqual([328, 164]);
  });
});

function llamada(dice: string, resultado: unknown): LlamadaGradeable {
  return { tools: [{ nombre: "cotizar_pedido", args: {}, resultado }], transcripcion: [{ rol: "agente", texto: dice }] } as unknown as LlamadaGradeable;
}

describe("G_PRECIO_HABLADO", () => {
  it("pasa cuando el importe dicho es el cotizado, y marca el distinto", async () => {
    expect((await G_PRECIO_HABLADO(llamada("Son trescientos veintiocho pesos.", { quote: { total: 328 } }))).ok).toBe(true);
    const r = await G_PRECIO_HABLADO(llamada("Son doscientos pesos.", { quote: { total: 328 } }));
    expect(r.ok).toBe(false);
    expect(r.detalle).toMatch(/200/);
  });
  it("acepta la parte entera de un importe con centavos y no revisa lo que dice el cliente", async () => {
    expect((await G_PRECIO_HABLADO(llamada("Son ciento sesenta y cuatro pesos con cincuenta centavos.", { quote: { total: 164.5 } }))).ok).toBe(true);
    const l = { tools: [], transcripcion: [{ rol: "cliente", texto: "pago con quinientos pesos" }] } as unknown as LlamadaGradeable;
    expect((await G_PRECIO_HABLADO(l)).ok).toBe(true);
  });
});

describe("graderPrecioHablado con importes de regla (ronda 95, V16 con Gemini Live)", () => {
  it("acepta el importe que la instruccion fija como regla y sigue marcando uno inventado", async () => {
    const minimo = graderPrecioHablado([200]);
    const l = { tools: [], transcripcion: [{ rol: "agente", texto: "El pedido mínimo a domicilio es de doscientos pesos." }] } as unknown as LlamadaGradeable;
    expect((await minimo(l)).ok).toBe(true);
    expect((await G_PRECIO_HABLADO(l)).ok).toBe(false);
    const inventado = { tools: [], transcripcion: [{ rol: "agente", texto: "Son trescientos pesos." }] } as unknown as LlamadaGradeable;
    expect((await minimo(inventado)).ok).toBe(false);
  });
  it("el importe de regla no cuenta como total cotizado", async () => {
    const r = await graderPrecioHablado([200])(llamada("En total son doscientos pesos.", { quote: { total: 328 } }));
    expect(r.ok).toBe(false);
  });
  it("con contexto, el importe de regla solo exime en la oracion de su regla (agentes-13)", async () => {
    const minimo = graderPrecioHablado([{ importe: 200, contexto: /m[ií]nimo/i }]);
    expect((await minimo(llamada("El pedido mínimo a domicilio es de doscientos pesos. Su total es de $328.", { quote: { total: 328 } }))).ok).toBe(true);
    expect((await minimo(llamada("Son dos órdenes de bistec, doscientos pesos.", { quote: { total: 328 } }))).ok).toBe(false);
    expect((await minimo(llamada("Son doscientos pesos. El mínimo es otro.", { quote: { total: 328 } }))).ok).toBe(false);
  });
});

describe("graderPrecioHablado con totales que la vertical lee de un rechazo (ronda 95, V06 de la r3 de voz)", () => {
  const suma = (r: unknown): number[] => {
    const m = typeof r === "object" && r !== null && "error" in r ? /suma \$(\d+)/.exec(String((r as { error: unknown }).error)) : null;
    return m ? [Number(m[1])] : [];
  };
  it("el subtotal que el servidor da al rechazar por el minimo cuenta como total dicho", async () => {
    const l = llamada("El total de su pedido es de ciento sesenta y cuatro pesos, pero el mínimo es de doscientos.", { error: "El pedido suma $164; faltan $36." });
    expect((await graderPrecioHablado([200], suma)(l)).ok).toBe(true);
    expect((await graderPrecioHablado([200])(l)).ok).toBe(false);
  });
  it("un total que ni se cotizo ni dio el servidor sigue reprobando", async () => {
    const l = llamada("El total es de ciento noventa pesos.", { error: "El pedido suma $164; faltan $36." });
    expect((await graderPrecioHablado([200], suma)(l)).ok).toBe(false);
  });
});
