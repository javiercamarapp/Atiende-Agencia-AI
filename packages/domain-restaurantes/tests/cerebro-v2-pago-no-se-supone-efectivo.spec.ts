// C5 PAG-02 (rep 3): con la dirección y la tortilla ya dichas, el agente cotizó y preguntó «¿Con cuánto pagaría en efectivo?» sin que el cliente hubiera dicho
// cómo paga: supuso efectivo, y el cliente (que iba a pedir la CLABE) ya no supo que también hay tarjeta. crear_pedido ya exige que el cliente haya dicho la
// forma de pago y su rechazo pregunta «¿efectivo o tarjeta?» (e92e8f82a), pero eso llega un turno tarde: la pregunta del billete ya salió. Con la MISMA evidencia
// que usa crear_pedido (clienteDijoFormaDePago), la pregunta del billete que el agente hace sin que el cliente haya dicho «efectivo» sale como «¿Pagará en
// efectivo o con tarjeta?».
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clienteDijoFormaDePago } from "../src/agent-tools/registry.ts";
import { PREGUNTA_FORMA_DE_PAGO, preguntarFormaDePagoAntesDelBillete } from "../src/whatsapp/cerebro-v2/pago.ts";
import { nuevoViaje } from "./qa-viaje/arnes-viaje.ts";

const hilo = (...textos: string[]) => textos.map((content, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content }));
const PAG_02 = "Samuel, su pedido va por $322: un Francés Suizo de Pastor con tortilla de maíz y un agua de jamaica. ¿Con cuánto pagaría en efectivo? ¿Usamos el número de este chat para el pedido?";

describe("clienteDijoFormaDePago: la evidencia que ya usa crear_pedido", () => {
  it("sin que el cliente la nombre no hay forma de pago dicha", () => {
    const h = hilo("Hola, un francés suizo de pastor y un agua de jamaica", "¿Su pedido es para recoger o a domicilio?", "a domicilio, Calle 23 #145, San Ramón Norte");
    expect(clienteDijoFormaDePago(h, "efectivo")).toBe(false);
    expect(clienteDijoFormaDePago(h, "tarjeta")).toBe(false);
  });
  it("dicha con la palabra, con el billete, o como respuesta a «¿con cuánto paga?»", () => {
    expect(clienteDijoFormaDePago(hilo("dos cocas, pago en efectivo"), "efectivo")).toBe(true);
    expect(clienteDijoFormaDePago(hilo("dos cocas, pago con un billete de 500"), "efectivo")).toBe(true);
    expect(clienteDijoFormaDePago(hilo("dos cocas", "¿Con cuánto paga?", "con uno de 500"), "efectivo")).toBe(true);
    expect(clienteDijoFormaDePago(hilo("dos cocas, con tarjeta"), "tarjeta")).toBe(true);
    expect(clienteDijoFormaDePago(hilo("dos cocas, con tarjeta"), "efectivo")).toBe(false);
  });
});

describe("preguntarFormaDePagoAntesDelBillete", () => {
  it("PAG-02: «¿Con cuánto pagaría en efectivo?» sin forma de pago dicha pasa a «¿Pagará en efectivo o con tarjeta?»", () => {
    const r = preguntarFormaDePagoAntesDelBillete(PAG_02, false);
    expect(r).not.toMatch(/con cu[aá]nto/i);
    expect(r).toContain(PREGUNTA_FORMA_DE_PAGO);
    expect(r).toContain("su pedido va por $322");
    expect(r).toContain("¿Usamos el número de este chat para el pedido?");
  });
  it("otras formas de la misma pregunta; si se repite, queda una sola", () => {
    for (const t of ["Total $322. ¿Con cuánto va a pagar?", "Total $322.\n¿Con cuánto paga para que el repartidor lleve cambio?", "Listo. Para llevarle cambio, ¿con cuánto pagará?"]) {
      const r = preguntarFormaDePagoAntesDelBillete(t, false);
      expect(r, t).toContain(PREGUNTA_FORMA_DE_PAGO);
      expect(r, t).not.toMatch(/con cu[aá]nto/i);
    }
    const doble = preguntarFormaDePagoAntesDelBillete("¿Con cuánto pagaría en efectivo? Dígame, ¿con cuánto paga?", false);
    expect(doble.split(PREGUNTA_FORMA_DE_PAGO)).toHaveLength(2);
  });
  it("no se toca si el cliente ya dijo cómo paga, si la respuesta ya ofrece las dos formas, o si no pregunta el billete", () => {
    expect(preguntarFormaDePagoAntesDelBillete(PAG_02, true)).toBe(PAG_02);
    const ambas = "¿Pagará en efectivo o con tarjeta? Si paga en efectivo, ¿con cuánto pagaría para que lleven cambio?";
    expect(preguntarFormaDePagoAntesDelBillete(ambas, false)).toBe(ambas);
    const sin = "Su pedido va por $322. ¿A nombre de quién lo registro?";
    expect(preguntarFormaDePagoAntesDelBillete(sin, false)).toBe(sin);
    const cuantoCuesta = "¿Con cuántos tacos lo acompaña?";
    expect(preguntarFormaDePagoAntesDelBillete(cuantoCuesta, false)).toBe(cuantoCuesta);
  });
});

describe("turno completo (modelo guionado)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T19:00:00-06:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("PAG-02: el cliente no ha dicho cómo paga y el modelo pregunta el billete: el cliente lee «¿efectivo o con tarjeta?»", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    v.guion([{ texto: PAG_02 }]);
    const r = await v.escribe("Hola, un francés suizo de pastor con tortilla de maíz y un agua de jamaica a domicilio, Calle 23 #145 x 20 y 22, San Ramón Norte, a nombre de Samuel Dzib");
    expect(r.reply).toContain(PREGUNTA_FORMA_DE_PAGO);
    expect(r.reply).not.toMatch(/con cu[aá]nto pagar[ií]a/i);
  });
  it("si el cliente ya dijo «en efectivo», la pregunta del billete sale tal cual", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    v.guion([{ texto: "Con gusto. ¿Con cuánto pagaría en efectivo para que el repartidor lleve cambio?" }]);
    const r = await v.escribe("Hola, un francés suizo de pastor con tortilla de maíz a domicilio, Calle 23 #145 x 20 y 22, San Ramón Norte, pago en efectivo");
    expect(r.reply).toMatch(/¿Con cuánto pagaría en efectivo/);
    expect(r.reply).not.toContain(PREGUNTA_FORMA_DE_PAGO);
  });
});
