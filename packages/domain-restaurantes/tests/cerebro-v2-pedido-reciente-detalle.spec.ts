// Cerebro v2: con el pedido YA registrado el cliente pregunta «¿cuánto voy a pagar al final?» o «¿sí quedó la casa 12 en la dirección?». buscar_cliente solo traía el
// estado y la hora del pedido reciente (sin total, forma de pago, dirección ni productos): el agente contestaba «no puedo verificar el total desde aquí» y escalaba
// (o registraba un «cambio» de algo que ya estaba así). Con cerebro v2 el resultado trae los datos registrados del pedido (los mismos del aviso a la sucursal).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { nuevoViaje, pedidosDe, TEL_CLIENTE, type Viaje } from "./qa-viaje/arnes-viaje.ts";

const T0 = new Date("2026-10-13T19:00:00-06:00");

async function conPedido(v: Viaje) {
  const items = [{ product_id: v.producto("Coca-Cola"), product_name: "Coca-Cola", requested_quantity: 4 }];
  v.guion([
    { tools: [{ name: "cotizar_pedido", args: { branch_slug: "garcia-lavin", canal: "recoger", customer_name: "Gabriela Poot", payment_method: "efectivo", items } }] },
    { texto: "Permítame repetirle su pedido: 4 Coca-Cola para recoger en García Lavín, pago en efectivo. Total $212.00. ¿Es correcto?" },
  ]);
  await v.escribe("cuatro cocas para recoger en García Lavín, a nombre de Gabriela Poot, pago en efectivo");
  v.guion([{ texto: "¡Listo! Su pedido quedó registrado." }]);
  await v.escribe("Sí, así está bien");
  expect(await pedidosDe(v)).toHaveLength(1);
}

describe("buscar_cliente con un pedido reciente", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it("con cerebro v2 trae total, pago, entrega y productos registrados, y manda contestar con ellos sin escalar", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    await conPedido(v);
    const r = await executeAgentToolSafely(v.world.repo, { organizationId: v.world.organizationId, channel: "whatsapp", phone: TEL_CLIENTE, entryPropertyId: v.t7, cerebroV2: true }, "buscar_cliente", {});
    const res = r.result as { pedido_reciente_registrado?: string; instruccion_pedido_reciente?: string };
    expect(res.pedido_reciente_registrado).toMatch(/Total: \$212\.00\. Pago: efectivo\./);
    expect(res.pedido_reciente_registrado).toMatch(/4x Coca-Cola/);
    expect(res.instruccion_pedido_reciente).toMatch(/no escale/i);
  });
  it("sin la bandera el resultado no cambia", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    await conPedido(v);
    const r = await executeAgentToolSafely(v.world.repo, { organizationId: v.world.organizationId, channel: "whatsapp", phone: TEL_CLIENTE, entryPropertyId: v.t7 }, "buscar_cliente", {});
    expect((r.result as { pedido_reciente_registrado?: string }).pedido_reciente_registrado).toBeUndefined();
  });
});

describe("resultado precargado de buscar_cliente", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it("con cerebro v2, el turno siguiente al pedido le da al modelo los datos registrados sin que llame la herramienta", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    await conPedido(v);
    v.guion([{ texto: "Su pedido quedó registrado por $212.00, pago en efectivo." }]);
    await v.escribe("oiga, ¿cuánto voy a pagar al final?");
    const ultimo = JSON.stringify(v.requests.at(-1)?.messages ?? []);
    expect(ultimo).toContain("pedido_reciente_registrado");
    expect(ultimo).toMatch(/Total: \$212\.00/);
  });
});
