// El descuento de compensacion se emite a UN cliente, identificado por su telefono. En una llamada sin identificador confiable el numero lo dicta
// quien llama: ese numero sirve para tomar el pedido, pero no identifica al cliente, asi que no se le busca ni aplica ningun descuento ajeno.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { resetOrderFlowWarningForTests } from "../src/agent-tools/order-flow.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const MARTES_13 = new Date("2026-10-13T19:00:00-06:00");
const TELEFONO = "9991234567";

beforeEach(() => {
  resetOrderFlowWarningForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MARTES_13);
});
afterEach(() => vi.useRealTimers());

function preparar(declarado: boolean) {
  const f = buildRestaurantFixture();
  f.repo.seedBranchPolicy(f.propertyId, { horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "01:00" }] });
  void f.repo.upsertBranchZonaHoraria(f.propertyId, "America/Merida");
  f.repo.seedCompensationCode(f.organizationId, TELEFONO, ["GRACIAS", "AB12CD34"].join("-"));
  const consulta = vi.spyOn(f.repo, "findCompensationCode");
  const ctx = (turn: string) => ({ organizationId: f.organizationId, channel: "voz" as const, phone: TELEFONO, ...(declarado ? { phoneDeclared: true } : {}), flow: { key: "call:comp", turn, now: () => Date.now() } });
  const items = [{ product_id: f.products.tacosPastor, product_name: "Tacos de Bistec de Res (orden de 3)", requested_quantity: 3, tortilla: "maiz" }];
  const base = { branch_slug: "fco-montejo", canal: "recoger" };
  return {
    consulta,
    cotizar: () => invokeAgentTool(f.repo, ctx("1"), "cotizar_pedido", { ...base, items }),
    confirmar: () => invokeAgentTool(f.repo, ctx("2"), "confirmar_resumen", {}),
    crear: () => invokeAgentTool(f.repo, ctx("2"), "crear_pedido", { ...base, items, customer_name: "Ana", payment_method: "efectivo" }),
  };
}

describe("descuento de compensacion y telefono dictado", () => {
  it("con el numero dictado por quien llama no se busca el descuento, ni al cotizar ni al crear el pedido", async () => {
    const t = preparar(true);
    await t.cotizar();
    await t.confirmar();
    await t.crear();
    expect(t.consulta).not.toHaveBeenCalled();
  });

  it("con identificador de llamada real se sigue buscando (comportamiento de siempre)", async () => {
    const t = preparar(false);
    await t.cotizar().catch(() => undefined);
    expect(t.consulta).toHaveBeenCalledWith(expect.any(String), TELEFONO);
  });
});
