// Cerebro v2, recoger: el cliente dice una hora de reloj sin «am/pm» («a las 5:30» dicho a las 16:40; «a las 12:15» dicho a las 23:30) y el modelo manda hora_recogida con
// la otra mitad del día o con la fecha de hoy cuando ya es la madrugada siguiente: la hora queda en el PASADO. El servidor contestaba «esa hora ya pasó» y el pedido
// terminaba a otra hora (medición C5: 2 conversaciones). El servidor ya sabe resolver «la siguiente vez que el reloj marca esa hora» cuando el modelo omite la hora
// (instanteDeHoraDicha); ahora hace lo mismo cuando el modelo la manda en el pasado. Una hora del modelo que ya es futura no se toca.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nuevoViaje, pedidosDe, type Viaje } from "./qa-viaje/arnes-viaje.ts";

function capturarHoras(v: Viaje): Array<string | null> {
  const horas: Array<string | null> = [];
  const original = v.world.repo.createOrderIdempotent.bind(v.world.repo);
  v.world.repo.createOrderIdempotent = async (order, huella, llave) => {
    horas.push(order.horaRecogida ?? null);
    return original(order, huella, llave);
  };
  return horas;
}

async function pide(v: Viaje, mensaje: string, horaDelModelo: string) {
  const items = [{ product_id: v.producto("Coca-Cola"), product_name: "Coca-Cola", requested_quantity: 4 }];
  v.guion([
    { tools: [{ name: "cotizar_pedido", args: { branch_slug: "garcia-lavin", canal: "recoger", customer_name: "Gabriela Poot", payment_method: "efectivo", hora_recogida: horaDelModelo, items } }] },
    { texto: "Permítame repetirle su pedido: 4 Coca-Cola para recoger en García Lavín, pago en efectivo. Total $212.00. ¿Es correcto?" },
  ]);
  await v.escribe(mensaje);
  v.guion([{ texto: "¡Listo! Su pedido quedó registrado." }]);
  await v.escribe("Sí, así está bien");
}

describe("cotizar_pedido para recoger con una hora del modelo que ya pasó", () => {
  afterEach(() => vi.useRealTimers());
  const a = (iso: string) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
  };

  it("«a las 5:30» dicho a las 16:40 y el modelo manda 05:30 de hoy: queda a las 17:30", async () => {
    a("2026-10-13T16:40:00-06:00");
    const v = await nuevoViaje({ cerebroV2: true });
    const horas = capturarHoras(v);
    await pide(v, "cuatro cocas para recoger en García Lavín a las 5:30, a nombre de Gabriela Poot, pago en efectivo", "2026-10-13T05:30:00-06:00");
    expect(await pedidosDe(v)).toHaveLength(1);
    expect(new Date(horas[0]!).toISOString()).toBe("2026-10-13T23:30:00.000Z"); // 17:30 de hoy
  });

  it("«a las 12:15, en 45 minutos» dicho a las 23:30 y el modelo manda 00:15 con la fecha de hoy: queda a las 00:15 de la madrugada siguiente", async () => {
    a("2026-10-13T23:30:00-06:00");
    const v = await nuevoViaje({ cerebroV2: true });
    const horas = capturarHoras(v);
    await pide(v, "cuatro cocas para recoger en García Lavín a las 12:15, en 45 minutos, a nombre de Gabriela Poot, pago en efectivo", "2026-10-13T00:15:00-06:00");
    expect(await pedidosDe(v)).toHaveLength(1);
    expect(new Date(horas[0]!).toISOString()).toBe("2026-10-14T06:15:00.000Z"); // 00:15 del 14
  });

  it("lo mismo si el modelo manda las 12:15 del mediodía de hoy", async () => {
    a("2026-10-13T23:30:00-06:00");
    const v = await nuevoViaje({ cerebroV2: true });
    const horas = capturarHoras(v);
    await pide(v, "cuatro cocas para recoger en García Lavín a las 12:15, en 45 minutos, a nombre de Gabriela Poot, pago en efectivo", "2026-10-13T12:15:00-06:00");
    expect(await pedidosDe(v)).toHaveLength(1);
    expect(new Date(horas[0]!).toISOString()).toBe("2026-10-14T06:15:00.000Z");
  });

  it("una hora del modelo que ya es futura no se toca (control)", async () => {
    a("2026-10-13T16:40:00-06:00");
    const v = await nuevoViaje({ cerebroV2: true });
    const horas = capturarHoras(v);
    await pide(v, "cuatro cocas para recoger en García Lavín a las 6 de la tarde, a nombre de Gabriela Poot, pago en efectivo", "2026-10-13T18:00:00-06:00");
    expect(await pedidosDe(v)).toHaveLength(1);
    expect(new Date(horas[0]!).toISOString()).toBe("2026-10-14T00:00:00.000Z");
  });

  it("una hora recién pasada no se manda 12 horas después: se rechaza como siempre", async () => {
    a("2026-10-13T18:10:00-06:00");
    const v = await nuevoViaje({ cerebroV2: true });
    await pide(v, "cuatro cocas para recoger en García Lavín a las 6, a nombre de Gabriela Poot, pago en efectivo", "2026-10-13T18:00:00-06:00");
    expect(await pedidosDe(v)).toHaveLength(0);
  });

  it("si el cliente dijo «de la mañana» y esa hora ya pasó, no se mueve a la tarde: se rechaza como siempre", async () => {
    a("2026-10-13T16:40:00-06:00");
    const v = await nuevoViaje({ cerebroV2: true });
    await pide(v, "cuatro cocas para recoger en García Lavín a las 5:30 de la mañana, a nombre de Gabriela Poot, pago en efectivo", "2026-10-13T05:30:00-06:00");
    expect(await pedidosDe(v)).toHaveLength(0);
  });
});
