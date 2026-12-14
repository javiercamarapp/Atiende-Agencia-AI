// Ronda 95 (V31 de la r2 de voz con Gemini Live): el cliente reactivo no decide mientras el agente todavia no dice el resultado de una herramienta.
import { describe, expect, it } from "vitest";
import { esperarTurnoDelCliente } from "../src/simulador/index.ts";

type Turno = { rol: string; texto: string };

describe("esperarTurnoDelCliente", () => {
  it("si lo ultimo es una herramienta, espera a que el agente hable", async () => {
    const t: Turno[] = [{ rol: "agente", texto: "Cotizaré su pedido." }, { rol: "herramienta", texto: "cotizar_pedido" }];
    setTimeout(() => t.push({ rol: "agente", texto: "Son doscientos veinticinco pesos, ¿es correcto?" }), 400);
    await esperarTurnoDelCliente(() => t, 100, 3_000);
    expect(t.at(-1)?.rol).toBe("agente");
  });
  it("no espera de mas si el agente ya hablo, ni pasa del tope si nunca habla", async () => {
    const hablo: Turno[] = [{ rol: "herramienta", texto: "cotizar_pedido" }, { rol: "agente", texto: "¿Es correcto?" }];
    let inicio = Date.now();
    await esperarTurnoDelCliente(() => hablo, 100, 3_000);
    expect(Date.now() - inicio).toBeLessThan(1_000);
    const callado: Turno[] = [{ rol: "herramienta", texto: "cotizar_pedido" }];
    inicio = Date.now();
    await esperarTurnoDelCliente(() => callado, 100, 500);
    expect(Date.now() - inicio).toBeLessThan(1_500);
  });
  it("sin quietud (cerebro guionado) no espera nada", async () => {
    const inicio = Date.now();
    await esperarTurnoDelCliente(() => [{ rol: "herramienta" }], 0, 3_000);
    expect(Date.now() - inicio).toBeLessThan(100);
  });
});
