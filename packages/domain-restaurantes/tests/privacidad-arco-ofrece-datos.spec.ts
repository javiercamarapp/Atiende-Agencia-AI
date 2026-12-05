// «¿No me pueden tomar mis datos y que me contacten?» / «le paso mis datos para el pedido»: el cliente OFRECE sus datos de contacto; no pide ejercer un derecho ARCO.
// `detectArcoIntent` veía «mis datos» sin verbo de derecho y contestaba el menú ARCO (acceso, rectificación, cancelación, oposición) en lugar de atenderle.
import { describe, expect, it } from "vitest";
import { detectArcoIntent } from "../src/privacidad/arco-intent.ts";

describe("ofrecer los datos de contacto no es una solicitud ARCO", () => {
  it.each([
    "¿No me pueden tomar mis datos y que alguien me contacte? Soy Laura Chan.",
    "le paso mis datos para el pedido",
    "Le doy mis datos: Laura Chan, calle 30 #455",
    "anote mis datos por favor, es para una cotización",
    "ya le mandé mis datos, ¿qué más necesita?",
    "te dejo mis datos y me marcan",
  ])("«%s» -> null", (m) => {
    expect(detectArcoIntent(m)).toBeNull();
  });
  it.each([
    ["mis datos personales", "menu"],
    ["quiero saber de mis datos", "request"],
    ["quiero borrar mis datos", "request"],
    ["borren mis datos, ya les di mis datos una vez y no quiero", "request"],
    ["¿qué hacen con mis datos?", "menu"],
    ["privacidad", "menu"],
    ["quiero que me den mis datos personales", "menu"],
  ])("«%s» sigue siendo ARCO (%s)", (m, kind) => {
    expect(detectArcoIntent(m)?.kind).toBe(kind);
  });
});
