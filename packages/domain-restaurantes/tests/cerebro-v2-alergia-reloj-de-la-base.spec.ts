// Cerebro v2: la guarda de alergia de crear_pedido (guardaAlergiaV2) mezclaba dos relojes: el hilo y el «ahora» llevan la hora del PROCESO y el `created_at` del aviso
// de alergia lo pone el now() de la BASE. Con los dos de acuerdo no se nota. Con el proceso adelantado (el arnés de medición corre semanas adelante del now() real de
// Postgres; cualquier desfase entre la función y la base hace lo mismo en menor escala) el aviso parecía muy anterior a la declaración: el que la sucursal ya resolvió
// no liberaba el pedido. Con el proceso atrasado el aviso parecía del futuro y el pedido esperaba para siempre. Mismo defecto que el dedupe de avisos
// (cerebro-v2-aviso-dedupe-reloj-de-la-base.spec.ts): la edad del aviso se mide con el «ahora» de quien lo fechó, que viaja en la lectura (`ahora_bd`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nuevoViaje, pedidosDe, type Viaje } from "./qa-viaje/arnes-viaje.ts";
import { decidirBloqueoAlergia, evidenciaAlergiaEnSesion, VENTANA_BLOQUEO_ALERGIA_MIN } from "../src/whatsapp/cerebro-v2/salud.ts";
import { estadoAlergiaParaCrear } from "../src/agent-tools/registry.ts";

const T0 = new Date("2026-10-13T19:00:00-06:00");
const DIA_MS = 86_400_000;

/** La base del viaje con SU reloj: fecha los avisos y contesta las lecturas con él (`desfaseMs` = cuánto va adelantado el proceso). */
function conRelojPropioEnLaBase(v: Viaje, desfaseMs: number): void {
  const repo = v.world.repo;
  const conRelojDeLaBase = async <T>(fn: () => Promise<T>): Promise<T> => {
    const proceso = Date.now();
    vi.setSystemTime(proceso - desfaseMs);
    try {
      return await fn();
    } finally {
      vi.setSystemTime(proceso);
    }
  };
  const crear = repo.createCallbackRequest.bind(repo);
  repo.createCallbackRequest = (input) => conRelojDeLaBase(() => crear(input));
  const listar = repo.listarAvisosDelTelefono.bind(repo);
  repo.listarAvisosDelTelefono = (organizationId, phone, horas) => conRelojDeLaBase(() => listar(organizationId, phone, horas));
}

async function conAlergiaYResumen(v: Viaje, minutosDespues = 0) {
  await v.escribe("Hola, soy alérgica al cacahuate");
  if (minutosDespues > 0) vi.setSystemTime(new Date(Date.now() + minutosDespues * 60_000));
  const items = [{ product_id: v.producto("Coca-Cola"), product_name: "Coca-Cola", requested_quantity: 4 }];
  v.guion([
    { tools: [{ name: "cotizar_pedido", args: { branch_slug: "garcia-lavin", canal: "domicilio", colonia_entrega: "Temozón Norte", customer_address: "Calle 60 #123 entre 21 y 23", customer_name: "Gabriela Poot", payment_method: "tarjeta", items } }] },
    { texto: "Permítame repetirle su pedido: 4 Coca-Cola a domicilio, pago con tarjeta. Total $212.00. ¿Es correcto?" },
  ]);
  await v.escribe("cuatro cocas a domicilio, Calle 60 #123 entre 21 y 23, Temozón Norte, Gabriela Poot, pago con tarjeta");
}

const DESFASES: ReadonlyArray<readonly [string, number]> = [
  ["adelantado 63 días (arnés de medición)", 63 * DIA_MS],
  ["adelantado 45 minutos", 45 * 60_000],
  ["atrasado 63 días", -63 * DIA_MS],
  ["atrasado 45 minutos", -45 * 60_000],
  ["igual", 0],
];

describe("guarda de alergia de crear_pedido con el reloj del proceso distinto al de la base (cerebro v2)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it.each(DESFASES)("proceso %s: con el aviso abierto y dentro de la ventana no se crea el pedido, y no se abre un segundo aviso", async (_caso, desfase) => {
    const v = await nuevoViaje({ cerebroV2: true });
    conRelojPropioEnLaBase(v, desfase);
    await conAlergiaYResumen(v);
    v.guion([{ texto: "¡Listo! Su pedido quedó registrado." }]);
    const r = await v.escribe("Sí, así está bien");
    expect(await pedidosDe(v)).toHaveLength(0);
    expect(r.reply).toMatch(/todavía no quedó registrado/i);
    expect(v.callbacks.filter((c) => c.reason === "escalada:alergia_salud")).toHaveLength(1);
  });

  it.each(DESFASES)("proceso %s: resuelto el aviso por la sucursal, el pedido se toma con la nota de alergia", async (_caso, desfase) => {
    const v = await nuevoViaje({ cerebroV2: true });
    conRelojPropioEnLaBase(v, desfase);
    await conAlergiaYResumen(v);
    const guardados = (v.world.repo as unknown as { callbackRequests: Array<{ reason?: string; resolved: boolean }> }).callbackRequests;
    for (const c of guardados) if (c.reason === "escalada:alergia_salud") c.resolved = true;
    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    v.guion([{ texto: "¡Listo! Su pedido quedó registrado." }]);
    await v.escribe("Sí, así está bien");
    const pedidos = await pedidosDe(v);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.notes ?? "").toMatch(/^ALERGIA declarada: .*cacahuate/);
  });

  it.each(DESFASES)("proceso %s: pasada la ventana sin respuesta de la sucursal, el pedido se toma con la nota", async (_caso, desfase) => {
    const v = await nuevoViaje({ cerebroV2: true });
    conRelojPropioEnLaBase(v, desfase);
    await conAlergiaYResumen(v, VENTANA_BLOQUEO_ALERGIA_MIN + 1);
    v.guion([{ texto: "¡Listo! Su pedido quedó registrado." }]);
    await v.escribe("Sí, así está bien");
    const pedidos = await pedidosDe(v);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.notes ?? "").toMatch(/^ALERGIA declarada:/);
  });

  it.each(DESFASES.filter(([, d]) => d !== 0))("proceso %s: sin alergia en el hilo, un aviso abierto de hace 10 minutos (hora de la base) detiene el pedido y uno de hace 3 horas no", (_caso, desfase) => {
    const proceso = T0.getTime();
    const base = proceso - desfase;
    const fila = (minutos: number) => ({ id: "a1", reason: "escalada:alergia_salud", resolved: false, created_at: new Date(base - minutos * 60_000).toISOString(), message: "soy alérgica al cacahuate", property_id: null, ahora_bd: new Date(base).toISOString() });
    expect(estadoAlergiaParaCrear([], [fila(10)], proceso).bloquear).toBe(true);
    expect(estadoAlergiaParaCrear([], [fila(180)], proceso).bloquear).toBe(false);
  });

  it("sin `ahora_bd` en la lectura (doble de prueba o lectura vieja) la decisión es la de siempre: la de decidirBloqueoAlergia con el reloj del proceso", () => {
    const ahora = T0.getTime();
    const hilo = [
      { role: "user" as const, content: "soy alérgica al cacahuate", at: new Date(ahora - 10 * 60_000).toISOString() },
      { role: "assistant" as const, content: "Gracias por avisarnos, es importante. Ya avisé a la sucursal para que una persona le confirme directamente antes de tomar su pedido.", at: new Date(ahora - 10 * 60_000).toISOString() },
    ];
    const fila = { id: "a1", reason: "escalada:alergia_salud", resolved: false, created_at: new Date(ahora - 9 * 60_000).toISOString(), message: "soy alérgica al cacahuate", property_id: null };
    for (const filas of [[fila], [{ ...fila, resolved: true }], []]) {
      const suelto = decidirBloqueoAlergia(evidenciaAlergiaEnSesion(hilo), { ok: true, fila: filas[0] ?? null }, ahora);
      expect(estadoAlergiaParaCrear(hilo, filas, ahora)).toEqual(suelto);
    }
  });
});
