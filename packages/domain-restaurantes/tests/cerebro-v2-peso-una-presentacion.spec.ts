// Cerebro v2: el cliente cambia el peso que pidió y el modelo cotiza DOS renglones (1 kg + 500 g) aunque el menú tiene la presentación de 1.5 kg al mismo
// precio. La cocina recibía dos renglones de la misma carne para un solo pedido. Si los renglones por peso de una misma carne suman exactamente una
// presentación del menú de esa sucursal y cuesta lo mismo, el servidor cotiza y crea ESA presentación en un solo renglón.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { MARTES_14H, nuevoViaje, TEL_CLIENTE, type Viaje } from "./qa-viaje/arnes-viaje.ts";

type Linea = { name: string; quantity: number; line_total: number };
const lineas = (r: { result: unknown }): Linea[] => ((r.result as { quote?: { lines?: Linea[] } }).quote?.lines ?? []);
const total = (r: { result: unknown }): number | undefined => (r.result as { quote?: { total?: number } }).quote?.total;

function ctx(v: Viaje, cerebroV2: boolean) {
  return { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL_CLIENTE, entryPropertyId: v.t7, ...(cerebroV2 ? { cerebroV2: true } : {}) };
}
const item = (v: Viaje, nombre: string, n = 1, extra: Record<string, unknown> = {}) => ({ product_id: v.producto(nombre), product_name: nombre, requested_quantity: n, ...extra });

describe("renglones por peso de la misma carne que suman una presentación del menú", () => {
  // La cotización depende del horario de la sucursal (abre a las 12:00): sin reloj fijo, la corrida de CI de las 11:50 de Mérida recibía «está cerrada en este
  // momento» y los cuatro casos quedaban sin renglones. Reloj simulado en horario de servicio, como las pruebas vecinas.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(MARTES_14H));
  });
  afterEach(() => vi.useRealTimers());
  it("con cerebro v2: 1 kg + 500 g de pastor se cotiza como «Pastor — 1.5 kg», mismo total", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const r = await executeAgentToolSafely(v.world.repo, ctx(v, true), "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", items: [item(v, "Pastor — 1 kg", 1, { tortilla: "maiz" }), item(v, "Pastor — 500 g", 1, { tortilla: "maiz" }), item(v, "Coca-Cola", 2)] });
    expect(lineas(r).map((l) => `${l.quantity}x ${l.name}`)).toEqual(["1x Pastor — 1.5 kg", "2x Coca-Cola"]);
    expect(total(r)).toBe(1350 + 2 * 53);
  });
  it("con cerebro v2: 2 renglones de 500 g (o 500 g x2) quedan como 1 kg", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const r = await executeAgentToolSafely(v.world.repo, ctx(v, true), "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", items: [item(v, "Pastor — 500 g", 2)] });
    expect(lineas(r).map((l) => `${l.quantity}x ${l.name}`)).toEqual(["1x Pastor — 1 kg"]);
  });
  it("no junta carnes distintas ni pesos que no son una presentación del menú", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const r = await executeAgentToolSafely(v.world.repo, ctx(v, true), "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", items: [item(v, "Pastor — 2 kg"), item(v, "Pastor — 750 g")] });
    expect(lineas(r)).toHaveLength(2);
  });
  it("sin la bandera: los dos renglones quedan como los mandó el modelo", async () => {
    const v = await nuevoViaje();
    const r = await executeAgentToolSafely(v.world.repo, ctx(v, false), "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", items: [item(v, "Pastor — 1 kg"), item(v, "Pastor — 500 g")] });
    expect(lineas(r)).toHaveLength(2);
  });
});
