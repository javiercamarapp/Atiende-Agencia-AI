// Ronda 95 (llamada V22 con Gemini Live): «cuarenta y cinco ordenes de tacos de bistec» se cotizo como 45 piezas (15 ordenes). El candado vive en codigo, no en el prompt.
import { describe, expect, it } from "vitest";
import { guardiaOrdenesDichasEnLlamada, REGISTRO_TOOLS_PM } from "../src/voz/llamada/ejecutor-tools.ts";
import { numeroHablado, piezasDeOrdenesDichas } from "../src/unidades-pm.ts";

const BISTEC = "Tacos de Bistec de Res (orden de 3)";
const hilo = (...cliente: string[]) => cliente.map((content) => ({ role: "user" as const, content }));
const cotizar = (cantidad: number, nombre = BISTEC) => ({ items: [{ product_name: nombre, requested_quantity: cantidad, tortilla: "maiz" }], canal: "recoger" });

describe("numeroHablado", () => {
  it("lee cifras y numeros dichos en palabras hasta 99", () => {
    expect([numeroHablado("45"), numeroHablado("cuarenta y cinco"), numeroHablado("doce"), numeroHablado("treinta"), numeroHablado("veinticinco"), numeroHablado("dieciséis")]).toEqual([45, 45, 12, 30, 25, 16]);
    expect(numeroHablado("hola")).toBeNull();
    expect(numeroHablado("cuarenta y doce")).toBeNull();
  });
});

describe("piezasDeOrdenesDichas", () => {
  it("«N ordenes» cotizado como N piezas devuelve N por la orden", () => {
    expect(piezasDeOrdenesDichas(["quiero cuarenta y cinco ordenes de tacos de bistec para una fiesta"], BISTEC, 3, 45)).toBe(135);
    expect(piezasDeOrdenesDichas(["dos órdenes de pastor"], "Tacos al Pastor (orden de 3)", 3, 2)).toBe(6);
  });
  it("el producto ANTES de la cantidad también cuenta (V03 de la r5: «mejor de pastor, las mismas tres órdenes» cotizado como 3 piezas)", () => {
    expect(piezasDeOrdenesDichas(["No, perdón, mejor de pastor, las mismas tres órdenes"], "Tacos al Pastor (orden de 3)", 3, 3)).toBe(9);
    expect(piezasDeOrdenesDichas(["de pastor, tres órdenes"], "Tacos al Pastor (orden de 3)", 3, 9)).toBeNull();
    expect(piezasDeOrdenesDichas(["de pastor, tres tacos"], "Tacos al Pastor (orden de 3)", 3, 3)).toBeNull();
    expect(piezasDeOrdenesDichas(["dos de pastor y dos órdenes de bistec"], "Tacos al Pastor (orden de 3)", 3, 2)).toBeNull();
  });
  it("no actua si la cantidad ya son las piezas, si el cliente dijo tacos o no dijo unidad, o si despues se corrigio", () => {
    expect(piezasDeOrdenesDichas(["3 órdenes de bistec"], BISTEC, 3, 9)).toBeNull();
    expect(piezasDeOrdenesDichas(["quiero 6 tacos de bistec"], BISTEC, 3, 6)).toBeNull();
    expect(piezasDeOrdenesDichas(["quiero seis de bistec"], BISTEC, 3, 6)).toBeNull();
    expect(piezasDeOrdenesDichas(["2 órdenes de bistec", "mejor 6 tacos de bistec"], BISTEC, 3, 2)).toBeNull();
    expect(piezasDeOrdenesDichas(["2 órdenes de bistec"], BISTEC, null, 2)).toBeNull();
  });
});

describe("guarda de la llamada: ordenes dichas", () => {
  it("rechaza cotizar 45 piezas cuando el cliente pidio 45 ordenes y dice la cantidad correcta", () => {
    const r = guardiaOrdenesDichasEnLlamada("cotizar_pedido", cotizar(45), { turno: 1, conversacion: hilo("quiero cuarenta y cinco ordenes de tacos de bistec para una fiesta"), intentosPrevios: 0 });
    expect(r?.error).toContain("requested_quantity 135");
    expect(REGISTRO_TOOLS_PM.guardia!("cotizar_pedido", cotizar(45), { turno: 1, conversacion: hilo("quiero 45 órdenes de bistec"), intentosPrevios: 0 })).not.toBeNull();
  });
  it("deja pasar la cantidad correcta, otras tools, sin transcripcion, sin «orden de» en el nombre y tras dos rechazos", () => {
    const conv = hilo("quiero cuarenta y cinco ordenes de tacos de bistec");
    expect(guardiaOrdenesDichasEnLlamada("cotizar_pedido", cotizar(135), { turno: 1, conversacion: conv, intentosPrevios: 0 })).toBeNull();
    expect(guardiaOrdenesDichasEnLlamada("crear_pedido", cotizar(45), { turno: 1, conversacion: conv, intentosPrevios: 0 })).toBeNull();
    expect(guardiaOrdenesDichasEnLlamada("cotizar_pedido", cotizar(45), { turno: 1 })).toBeNull();
    expect(guardiaOrdenesDichasEnLlamada("cotizar_pedido", cotizar(45, "Tacos de Bistec"), { turno: 1, conversacion: conv, intentosPrevios: 0 })).toBeNull();
    expect(guardiaOrdenesDichasEnLlamada("cotizar_pedido", cotizar(45), { turno: 1, conversacion: conv, intentosPrevios: 3 })).toBeNull();
  });
});
