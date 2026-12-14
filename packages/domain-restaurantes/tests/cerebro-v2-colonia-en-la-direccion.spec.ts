// Cerebro v2: la colonia que el cliente SÍ escribió no se reconocía cuando
//  (a) el modelo mandaba como colonia el final del mensaje con punto y seguido («Cordemex. Es casa blanca con cochera techada»): candidatosDeColonia solo cortaba por coma; o
//  (b) al cotizar o crear, el modelo dejaba colonia_entrega vacía o con otra referencia («cerca de la iglesia») aunque la colonia iba en customer_address: la cotización
//      contestaba «no reconozco esa colonia», el agente pedía otra referencia y terminaba escalando zona_no_reconocida con una colonia conocida (medición C5: 2 conversaciones).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nuevoViaje, TEL_CLIENTE } from "./qa-viaje/arnes-viaje.ts";
import { candidatosDeColonia, executeAgentToolSafely } from "../src/agent-tools/registry.ts";

const isToolErrorResult = (r: unknown): boolean => typeof r === "object" && r !== null && "error" in r;

const T0 = new Date("2026-10-13T19:00:00-06:00");

describe("(a) la colonia seguida de un punto y la descripción de la casa", () => {
  it("candidatosDeColonia corta también en el punto y seguido", () => {
    expect(candidatosDeColonia("Cordemex. Es casa blanca con cochera techada")).toContain("Cordemex");
    expect(candidatosDeColonia("Calle 15 #88 x 6 y 8, Cordemex. Es casa blanca con cochera techada")).toContain("Cordemex");
    // Las abreviaturas con punto no rompen la colonia.
    expect(candidatosDeColonia("calle 9 #120 x 2 y 4 col. cordemex")).toContain("cordemex");
    expect(candidatosDeColonia("Itzimná")).toEqual([]);
  });
  it("buscar_sucursal_cercana reconoce «Cordemex. Es casa blanca…»", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const ctx = { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL_CLIENTE, entryPropertyId: v.t7, cerebroV2: true };
    const sola = await executeAgentToolSafely(v.world.repo, ctx, "buscar_sucursal_cercana", { colonia: "cordemex" });
    const conPunto = await executeAgentToolSafely(v.world.repo, ctx, "buscar_sucursal_cercana", { colonia: "Cordemex. Es casa blanca con cochera techada" });
    expect((sola.result as { estado?: string }).estado).not.toBe("no_reconocida");
    expect((conPunto.result as { estado?: string }).estado).toBe((sola.result as { estado?: string }).estado);
  });
});

describe("(b) cotizar_pedido toma la colonia de la dirección cuando colonia_entrega no sirve", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  async function cotiza(cerebroV2: boolean, extra: Record<string, unknown>) {
    const v = await nuevoViaje({ cerebroV2 });
    const ctx = { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL_CLIENTE, entryPropertyId: v.t7, cerebroV2 };
    const items = [{ product_id: v.producto("Coca-Cola"), product_name: "Coca-Cola", requested_quantity: 6 }];
    return executeAgentToolSafely(v.world.repo, ctx, "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "domicilio", customer_name: "Gabriela Poot", payment_method: "tarjeta", items, ...extra });
  }
  const DIRECCION = "Calle 31 #74 x 8 y 10, Temozón Norte, privada Las Lomas casa 15";

  it("sin colonia_entrega: la reconoce en customer_address", async () => {
    const r = await cotiza(true, { customer_address: DIRECCION });
    expect(isToolErrorResult(r.result), JSON.stringify(r.result)).toBe(false);
  });
  it("con una referencia que no es colonia en colonia_entrega: la reconoce en customer_address", async () => {
    const r = await cotiza(true, { colonia_entrega: "cerca de la iglesia", customer_address: DIRECCION });
    expect(isToolErrorResult(r.result), JSON.stringify(r.result)).toBe(false);
  });
  it("si la dirección tampoco trae una colonia conocida, se sigue rechazando", async () => {
    const r = await cotiza(true, { colonia_entrega: "cerca de la iglesia", customer_address: "Calle 31 #74 x 8 y 10, casa 15" });
    expect(isToolErrorResult(r.result)).toBe(true);
  });
  it("una colonia_entrega reconocida manda sobre la dirección (control)", async () => {
    const r = await cotiza(true, { colonia_entrega: "Temozón Norte", customer_address: "Calle 31 #74 x 8 y 10" });
    expect(isToolErrorResult(r.result), JSON.stringify(r.result)).toBe(false);
  });
});
