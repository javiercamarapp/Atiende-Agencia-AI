// Resumen hablado de la llamada: la hora se dice como la diria una persona y como la dijo el cliente. Medicion E2E r4 (P08, 3 de 3): el cliente dijo «paso en cuarenta
// minutos» y el resumen del servidor llevaba «para las 12:41 pm», que el TTS leia «para las 12 y 41 de la tarde» (el juez lo marco como hora inconsistente).
import { describe, expect, it } from "vitest";
import { horaHablada, resumenHablado } from "../src/agent-tools/resumen-hablado.ts";

const BASE = { lineas: [{ name: "Tacos de Bistec de Res (orden de 3)", quantity: 1, piezasPorOrden: 3, tortilla: "maiz" }], canal: "recoger" as const, nombre: "Ana Prueba", pago: "efectivo" as const, total: 194 };

describe("resumen hablado: hora de recogida", () => {
  it("plazo relativo («en cuarenta minutos»): se repite el plazo que dijo el cliente, no una hora de reloj", () => {
    const t = resumenHablado({ ...BASE, hora: "para las 12:41 pm", plazoMinutos: 40 });
    expect(t).toContain("Para recoger en sucursal, en 40 minutos.");
    expect(t).not.toMatch(/12:41|12 y 41/);
  });

  it("plazos redondos: una hora, hora y media, dos horas", () => {
    expect(resumenHablado({ ...BASE, hora: "para la 1:00 pm", plazoMinutos: 60 })).toContain("en una hora.");
    expect(resumenHablado({ ...BASE, hora: "para la 1:30 pm", plazoMinutos: 90 })).toContain("en una hora y media.");
    expect(resumenHablado({ ...BASE, hora: "para las 2:00 pm", plazoMinutos: 120 })).toContain("en 2 horas.");
    expect(resumenHablado({ ...BASE, hora: "para las 12:02 pm", plazoMinutos: 1 })).toContain("en 1 minuto.");
  });

  it("hora de reloj: en palabras, sin «12:41 pm» (el TTS no decide como leerla)", () => {
    expect(horaHablada("para las 12:41 pm")).toBe("para las doce cuarenta y uno de la tarde");
    expect(horaHablada("para la 1:30 pm")).toBe("para la una y media de la tarde");
    expect(horaHablada("para las 8:00 pm")).toBe("para las ocho de la noche");
    expect(horaHablada("para las 9:15 am")).toBe("para las nueve y cuarto de la mañana");
    expect(horaHablada("para las 11:05 am")).toBe("para las once cero cinco de la mañana");
    expect(horaHablada("para mañana a las 2:45 pm")).toBe("para mañana a las dos cuarenta y cinco de la tarde");
    expect(horaHablada("para las 12:00 am")).toBe("para las doce de la noche");
  });

  it("el resumen con hora de reloj la lleva en palabras y conserva el total en cifras (la compuerta «total oido» lo reconoce)", () => {
    const t = resumenHablado({ ...BASE, hora: "para las 12:41 pm" });
    expect(t).toContain("Para recoger en sucursal, para las doce cuarenta y uno de la tarde.");
    expect(t).toContain("El total es de 194 pesos.");
  });

  it("una etiqueta sin hora de reloj reconocible pasa tal cual", () => {
    expect(horaHablada("hoy por la tarde")).toBe("hoy por la tarde");
  });
});

describe("resumen hablado: carne por peso", () => {
  const con = (name: string, quantity = 1) => resumenHablado({ lineas: [{ name, quantity, tortilla: "maiz" }], canal: "recoger", pago: "efectivo", total: 275 });
  it("el peso del nombre se dice como lo pide el cliente: un cuarto, medio, tres cuartos, un kilo, 2 kilos", () => {
    expect(con("Bistec de Res — 250 g")).toContain("un cuarto de kilo de Bistec de Res, en tortilla de maíz");
    expect(con("Pastor — 500 g")).toContain("medio kilo de Pastor, en tortilla de maíz");
    expect(con("Chuleta — 750 g")).toContain("tres cuartos de kilo de Chuleta");
    expect(con("Pastor — 1 kg")).toContain("un kilo de Pastor");
    expect(con("Pastor — 2 kg")).toContain("2 kilos de Pastor");
  });
  it("varias unidades del mismo peso conservan la cantidad; un peso no reconocido se lee como venia", () => {
    expect(con("Pastor — 500 g", 2)).toContain("2 de medio kilo de Pastor");
    expect(con("Salsa — 120 g")).toContain("1 Salsa");
  });
});

// E2E r5 (VZ04 c1 rep2): el resumen del servidor sono «3 taco al pastor, individual, en tortilla de harina».
describe("resumen hablado: aclaraciones de catalogo que no se dicen", () => {
  it("«(individual)» no se lee: «3 Taco Al Pastor, en tortilla de harina»", () => {
    const t = resumenHablado({ lineas: [{ name: "Taco Al Pastor (individual)", quantity: 3, tortilla: "harina" }], canal: "recoger", pago: "efectivo", total: 126 });
    expect(t).toContain("Le confirmo su pedido: 3 Taco Al Pastor, en tortilla de harina.");
    expect(t).not.toMatch(/individual/i);
  });
  it("las demas aclaraciones entre parentesis se siguen leyendo", () => {
    const t = resumenHablado({ lineas: [{ name: "Extra Salsa (doble porción: salsa roja)", quantity: 1 }], canal: "recoger", pago: "efectivo", total: 19 });
    expect(t).toMatch(/1 Extra Salsa, doble porción\s+salsa roja/);
  });
});

