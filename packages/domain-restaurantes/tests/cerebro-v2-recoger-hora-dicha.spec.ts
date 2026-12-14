// Cerebro v2, recoger: el cliente dijo la hora («paso a las 8:10») y el modelo cotizó SIN hora_recogida. El servidor ponía su plazo por omisión (ahora + 30 min), el
// resumen del modelo decía la hora del cliente y el pedido quedaba a otra; al verlo, el cliente pedía corregirla y el cambio se escalaba. El aviso «hora distinta a la
// del cliente» ya existía pero es solo un consejo al modelo. Ahora, si el modelo no manda hora ni plazo, manda la hora que dijo el cliente (la siguiente vez que el
// reloj la marque, dentro de 12 h); las validaciones de siempre (mínimo 25 min, horario) siguen aplicando.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instanteDeHoraDicha } from "../src/agent-tools/cierre-maquina.ts";
import { nuevoViaje, pedidosDe, type Viaje } from "./qa-viaje/arnes-viaje.ts";

const T0 = new Date("2026-10-13T19:00:00-06:00");
const ZONA = "America/Merida";

function capturarHoras(v: Viaje): Array<string | null> {
  const horas: Array<string | null> = [];
  const original = v.world.repo.createOrderIdempotent.bind(v.world.repo);
  v.world.repo.createOrderIdempotent = async (order, huella, llave) => {
    horas.push(order.horaRecogida ?? null);
    return original(order, huella, llave);
  };
  return horas;
}

describe("instanteDeHoraDicha (pura)", () => {
  const ahora = T0.getTime();
  it("sin meridiano: la siguiente vez que el reloj marca esa hora", () => {
    expect(instanteDeHoraDicha({ minuto12: 8 * 60 + 10, meridiano: null }, ahora, ZONA)).toBe("2026-10-14T02:10:00.000Z"); // 20:10 de hoy
    expect(instanteDeHoraDicha({ minuto12: 10 * 60 + 20, meridiano: null }, new Date("2026-10-13T21:40:00-06:00").getTime(), ZONA)).toBe("2026-10-14T04:20:00.000Z"); // 22:20
  });
  it("con meridiano se respeta; a más de 12 h no hay hora", () => {
    expect(instanteDeHoraDicha({ minuto12: 9 * 60, meridiano: "pm" }, ahora, ZONA)).toBe("2026-10-14T03:00:00.000Z");
    expect(instanteDeHoraDicha({ minuto12: 6 * 60, meridiano: "pm" }, ahora, ZONA)).toBeNull(); // las 6 pm ya pasaron: serían 23 h
  });
});

describe("cotizar_pedido para recoger sin hora del modelo", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  async function pide(v: Viaje, mensaje: string) {
    const items = [{ product_id: v.producto("Coca-Cola"), product_name: "Coca-Cola", requested_quantity: 4 }];
    v.guion([
      { tools: [{ name: "cotizar_pedido", args: { branch_slug: "garcia-lavin", canal: "recoger", customer_name: "Gabriela Poot", payment_method: "efectivo", items } }] },
      { texto: "Permítame repetirle su pedido: 4 Coca-Cola para recoger en García Lavín, pago en efectivo. Total $212.00. ¿Es correcto?" },
    ]);
    await v.escribe(mensaje);
    v.guion([{ texto: "¡Listo! Su pedido quedó registrado." }]);
    await v.escribe("Sí, así está bien");
  }

  it("con cerebro v2: el pedido queda a la hora que dijo el cliente, no a ahora + 30", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const horas = capturarHoras(v);
    await pide(v, "cuatro cocas para recoger en García Lavín a las 8:10, a nombre de Gabriela Poot, pago en efectivo");
    expect(await pedidosDe(v)).toHaveLength(1);
    expect(new Date(horas[0]!).toISOString()).toBe("2026-10-14T02:10:00.000Z");
  });

  it("si el cliente no dijo hora, sigue el plazo por omisión (control)", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const horas = capturarHoras(v);
    await pide(v, "cuatro cocas para recoger en García Lavín, a nombre de Gabriela Poot, pago en efectivo");
    const min = (Date.parse(horas[0]!) - Date.now()) / 60_000;
    expect(min).toBeGreaterThanOrEqual(29);
    expect(min).toBeLessThanOrEqual(31);
  });
});
