// Cerebro v2: los platillos por orden (quesadillas de 3, alambres y suizos de 5, gringas de 2) se anotan como UNA orden «(3 piezas)». El cliente que pidió «una quesadilla»
// lee «orden de 3» y contesta «no, solo 1, no 3»: cree que le cobran tres. El agente respondía «se vende en orden de 3; ¿la dejo o la quito?» sin aclarar que es UNA sola
// orden a UN precio, y el cliente la quitaba del pedido (medición C4: PED-12 3 de 5, ROB-11). El servidor detecta esa objeción y le fija al modelo, solo en ese turno, la
// aclaración: una orden, un cobro, con sus piezas; se conserva en el pedido y no se ofrece quitarla.
import { describe, expect, it } from "vitest";
import { bloqueUnaOrdenNoSonN, objecionUnaNoN } from "../src/unidades-pm.ts";
import { nuevoViaje } from "./qa-viaje/arnes-viaje.ts";

const RESUMEN = "Permítame repetirle su pedido:\n- 6 tacos al pastor, con tortilla de harina.\n- 1 orden de quesadilla de champiñones (3 piezas), con tortilla de maíz.\nTotal: $693. ¿Es correcto o desea agregar algo más?";

describe("objecionUnaNoN (pura)", () => {
  it("reconoce «solo 1, no N» cuando el agente acababa de hablar de la orden de N", () => {
    expect(objecionUnaNoN("no, solo 1 quesadilla de champiñones, no la orden de 3. lo demas esta bien", RESUMEN)).toBe(3);
    expect(objecionUnaNoN("y la quesadilla de champiñones solo 1, no 3", "La quesadilla de champiñones es una orden de 3 quesadillas. ¿Es para recoger o a domicilio?")).toBe(3);
    expect(objecionUnaNoN("No, quiero 1 alambre suizo de pechuga, no 5.", "El alambre suizo de pechuga se vende por órdenes de 5 piezas.")).toBe(5);
    expect(objecionUnaNoN("yo pedí una gringa nada más, no dos", "Serían 1 orden de gringa de bistec (2 tacos).")).toBe(2);
    expect(objecionUnaNoN("No, así no, yo pedí 1 alambre suizo de pechuga, no 5 tacos.", "Una orden de alambre suizo de pechuga trae 5 tacos; no son 5 órdenes.")).toBe(5);
  });
  it("no se dispara si el número no es el de la orden que dijo el agente, ni con otros «no»", () => {
    expect(objecionUnaNoN("solo 1 coca, no 3", "Le anoto 3 Coca-Cola y 2 flanes.")).toBeNull();
    expect(objecionUnaNoN("no, solo 1 quesadilla, no 4", RESUMEN)).toBeNull();
    expect(objecionUnaNoN("no quiero nada más, gracias", RESUMEN)).toBeNull();
    expect(objecionUnaNoN("sí, está bien, una orden de 3", RESUMEN)).toBeNull();
    expect(objecionUnaNoN("mejor quite la quesadilla, no quiero 3", RESUMEN)).toBeNull(); // pide quitarla: no se le insiste
    expect(objecionUnaNoN("solo 1, no 3", undefined)).toBeNull();
  });
  it("el bloque del turno manda aclarar que es una orden y un cobro, conservarla y no ofrecer quitarla", () => {
    const b = bloqueUnaOrdenNoSonN("no, solo 1 quesadilla de champiñones, no la orden de 3", RESUMEN);
    expect(b).toMatch(/REGLA DEL SERVIDOR PARA ESTE TURNO/);
    expect(b).toMatch(/UNA sola orden/);
    expect(b).toMatch(/3 piezas/);
    expect(b).toMatch(/NO ofrezca quitar/);
    expect(bloqueUnaOrdenNoSonN("sí, correcto", RESUMEN)).toBe("");
  });
});

describe("turno completo", () => {
  it("con cerebro v2 la regla del turno llega al modelo cuando el cliente objeta «solo 1, no 3»", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    v.guion([{ texto: RESUMEN }]);
    await v.escribe("quiero 6 tacos al pastor de harina y una quesadilla de champiñones de maíz para recoger");
    v.guion([{ texto: "Es una sola orden de quesadilla de champiñones, que trae 3 piezas, y se cobra una vez. Se la dejo así." }]);
    await v.escribe("no, solo 1 quesadilla de champiñones, no la orden de 3. lo demas esta bien");
    const visto = JSON.stringify(v.requests.at(-1)?.messages ?? []);
    expect(visto).toMatch(/una orden no son 3/);
  });
  it("sin la bandera no se agrega", async () => {
    const v = await nuevoViaje();
    v.guion([{ texto: RESUMEN }]);
    await v.escribe("quiero 6 tacos al pastor de harina y una quesadilla de champiñones de maíz para recoger");
    v.guion([{ texto: "Entendido." }]);
    await v.escribe("no, solo 1 quesadilla de champiñones, no la orden de 3. lo demas esta bien");
    expect(JSON.stringify(v.requests.at(-1)?.messages ?? [])).not.toMatch(/una orden no son 3/);
  });
});
