// Pedidos importados: los de plataforma no son venta directa y el renglon «Pedido histórico (WhatsApp)» nunca se muestra como platillo.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { elegirPedido } from "../src/cliente-360/repetir.ts";
import { lookupCustomer } from "../src/customers.ts";
import { armarResumenCobros } from "../src/index.ts";
import { esFuentePlataforma, esRenglonHistorico, FUENTES_PLATAFORMA, pedidosConDetalle, SQL_FUENTES_PLATAFORMA, SQL_PATRON_RENGLON_HISTORICO } from "../src/pedido-historico.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const RELLENO = { id: "h", name: "Pedido histórico (WhatsApp)", price: 300, quantity: 1 };
const TACO = { id: "t", name: "Taco de Pastor", price: 20, quantity: 3 };

describe("pedido-historico", () => {
  it("reconoce el renglon de relleno con y sin acento, y no un platillo", () => {
    expect([RELLENO.name, "pedido historico"].every(esRenglonHistorico)).toBe(true);
    expect(["Taco de Pastor", "Paquete histórico", null].some(esRenglonHistorico)).toBe(false);
  });

  it("la migracion 200 usa la misma lista de plataformas y el mismo patron", () => {
    const sql = readFileSync(new URL("../migrations/200_venta_directa_sin_plataformas.sql", import.meta.url), "utf8");
    expect(sql).toContain(SQL_FUENTES_PLATAFORMA);
    expect(sql).toContain(`'${SQL_PATRON_RENGLON_HISTORICO}'`);
    expect(FUENTES_PLATAFORMA.every(esFuentePlataforma)).toBe(true);
    expect(["whatsapp", "voice", "web", "admin"].some(esFuentePlataforma)).toBe(false);
  });

  it("la 200 se aplica despues de la 199 (las dos definen cfo_pedidos_base: la ultima manda)", () => {
    const orden = readdirSync(new URL("../../../supabase/migrations/", import.meta.url)).sort();
    const de = (n: string) => orden.findIndex((f) => f.includes(`_${n}_`));
    expect(de("199")).toBeGreaterThan(-1);
    expect(de("200")).toBeGreaterThan(de("199"));
  });

  it("repetir: sin numero toma el ultimo pedido con platillos; si todos son de relleno, no hay que repetir", () => {
    const pedido = (n: number, items: readonly (typeof TACO)[]) => ({ orderNumber: n, items }) as never;
    const pedidos = pedidosConDetalle([pedido(2, [RELLENO]), pedido(1, [TACO])] as never[]);
    expect(elegirPedido(pedidos as never, undefined).orderNumber).toBe(1);
    expect(() => elegirPedido(pedidosConDetalle([pedido(2, [RELLENO])] as never[]) as never, undefined)).toThrow(/pedidos anteriores/);
  });

  it("el agente no ve el relleno como ultimo pedido, ni como lo que mas pide, ni en el historial", async () => {
    const fx = buildRestaurantFixture();
    const orders = [[RELLENO], [TACO]].map((items, i) => ({ id: `o${i}`, orderNumber: 2 - i, createdAt: `2026-11-0${2 - i}T20:00:00Z`, status: "entregado", total: 300, items, branch: null, propertyId: null, paymentMethod: null, canal: null, propina: null, source: "whatsapp" }));
    fx.repo.getCustomerMemory = async () => ({
      customer: { id: "c", organizationId: fx.organizationId, phone: "9991234567", name: "Ana", orderCount: 2 },
      addresses: [], preferences: [], orders, tier: null,
      reliability: { noRecogidos90d: 0, pedidosFalsos: 0, umbral: 2, ventanaDias: 90 },
    });
    const c = await lookupCustomer(fx.repo, fx.organizationId, "9991234567");
    if (c.isNew) throw new Error("debia existir");
    expect(c.orderCount).toBe(2);
    expect(c.lastOrderItems).toBeNull();
    expect(c.frequentItems).toEqual([{ name: "Taco de Pastor", quantity: 3 }]);
    expect(c.pedidosAnteriores).toHaveLength(1);
    expect(JSON.stringify(c)).not.toMatch(/hist[oó]rico/i);
  });

  it("cobros: Rappi y Uber no suman como directo aunque existan como pedido; las liquidaciones si cuentan como apps", () => {
    const m = (source: string, cobradoCentavos: number) => ({ dia: "2026-12-01", propertyId: "p", metodo: "sin_dato", source, pedidos: 1, cobradoCentavos, propinaCentavos: 0 });
    const r = armarResumenCobros(
      {
        sucursales: ["p"],
        metodos: [m("whatsapp", 10000), m("rappi", 50000), m("uber", 70000)],
        cierres: [],
        softrestaurant: [],
        plataformas: [{ dia: "2026-12-01", propertyId: "p", plataforma: "rappi", filas: 1, brutoCentavos: 50000, comisionCentavos: 0, ajustesCentavos: 0, netoCentavos: 50000 }],
        lotesImportados: 1,
      },
      "2026-12-01",
      "2026-12-01",
    );
    expect(r.totales).toMatchObject({ pedidos: 1, cobradoCentavos: 10000 });
    expect(r.canales).toMatchObject({ directoCentavos: 10000, appsCentavos: 50000, pctApps: 83.3 });
  });
});
