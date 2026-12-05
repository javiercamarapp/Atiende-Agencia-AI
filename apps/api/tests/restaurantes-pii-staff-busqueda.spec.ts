// Minimo de datos personales para el personal de mostrador (`staff`): el telefono que la respuesta enmascara tampoco debe poder deducirse
// por otra via (un KPI que lo trae completo, o un filtro de busqueda que compara contra el numero completo). Dueño y administrador no cambian.
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { authedGet, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";

const TELEFONO = "9991234567";
const PARCIAL = TELEFONO.slice(-5); // un digito mas que los cuatro que el `staff` ya ve

describe("KPI de clientes: el cliente mas frecuente", () => {
  async function conClienteFrecuente() {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedCustomer({ id: "c1", organizationId: ctx.organizationId, phone: TELEFONO, name: "Cliente Frecuente", orderCount: 7 });
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, customerId: "c1", customerPhone: TELEFONO, total: 80 }));
    return { ctx, app: buildApp(ctx.deps), url: `/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/customers` };
  }

  it("el `staff` recibe el telefono enmascarado", async () => {
    const { ctx, app, url } = await conClienteFrecuente();
    const res = await app.request(url, authedGet(ctx.staff.staffSucursalA.token));
    expect(res.status).toBe(200);
    const crudo = await res.text();
    expect(crudo).not.toContain(TELEFONO);
    expect((JSON.parse(crudo) as { topCustomer: { phone: string } | null }).topCustomer?.phone.endsWith(TELEFONO.slice(-4))).toBe(true);
  });

  it("dueño y administrador lo siguen viendo completo", async () => {
    const { ctx, app, url } = await conClienteFrecuente();
    for (const token of [ctx.staff.owner.token, ctx.staff.admin.token]) {
      const body = (await (await app.request(url, authedGet(token))).json()) as { topCustomer: { phone: string } | null };
      expect(body.topCustomer?.phone).toBe(TELEFONO);
    }
  });
});

describe("listado de clientes: buscar por telefono", () => {
  async function conCliente() {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    await ctx.restaurantesRepo.upsertCustomer(ctx.organizationId, TELEFONO, "Ana Torres");
    const app = buildApp(ctx.deps);
    const buscar = async (token: string, search: string) => {
      const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers?search=${encodeURIComponent(search)}`, authedGet(token));
      expect(res.status).toBe(200);
      return (await res.json()) as { customers: { name: string; phone: string }[]; busquedaPorTelefono?: string };
    };
    return { ctx, buscar };
  }

  it("`staff`: un fragmento del numero no filtra (lista vacia y el motivo declarado)", async () => {
    const { ctx, buscar } = await conCliente();
    for (const fragmento of [PARCIAL, TELEFONO.slice(0, 6), TELEFONO.slice(1), "ana 4567"]) {
      const r = await buscar(ctx.staff.staffSucursalA.token, fragmento);
      expect(r.customers, fragmento).toEqual([]);
      expect(r.busquedaPorTelefono, fragmento).toBe("requiere_numero_completo");
    }
  });

  it("`staff`: por nombre y por el numero completo sigue encontrando (telefono enmascarado)", async () => {
    const { ctx, buscar } = await conCliente();
    for (const texto of ["ana", TELEFONO]) {
      const r = await buscar(ctx.staff.staffSucursalA.token, texto);
      expect(r.customers.map((c) => c.name), texto).toEqual(["Ana Torres"]);
      expect(r.customers[0]!.phone).not.toBe(TELEFONO);
      expect(r.busquedaPorTelefono).toBeUndefined();
    }
  });

  it("dueño: la busqueda por fragmento del numero no cambia", async () => {
    const { ctx, buscar } = await conCliente();
    const r = await buscar(ctx.staff.owner.token, PARCIAL);
    expect(r.customers.map((c) => c.phone)).toEqual([TELEFONO]);
  });
});

describe("historial de pedidos: buscar por telefono", () => {
  async function conPedidos() {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "entregado", customerName: "Terminado", customerPhone: TELEFONO }));
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "preparando", customerName: "Vivo", customerPhone: "9997654321" }));
    const app = buildApp(ctx.deps);
    const buscar = async (token: string, q: string) => {
      const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders?q=${encodeURIComponent(q)}`, authedGet(token));
      expect(res.status).toBe(200);
      return ((await res.json()) as { orders: { customerName: string }[] }).orders.map((o) => o.customerName);
    };
    return { ctx, buscar };
  }

  it("`staff`: un fragmento del numero no encuentra pedidos terminados (su telefono va enmascarado)", async () => {
    const { ctx, buscar } = await conPedidos();
    expect(await buscar(ctx.staff.staffSucursalA.token, PARCIAL)).toEqual([]);
    expect(await buscar(ctx.staff.staffSucursalA.token, TELEFONO.slice(0, 7))).toEqual([]);
  });

  it("`staff`: el fragmento si encuentra pedidos vivos (ahi ve el numero completo) y el numero completo encuentra el terminado", async () => {
    const { ctx, buscar } = await conPedidos();
    expect(await buscar(ctx.staff.staffSucursalA.token, "54321")).toEqual(["Vivo"]);
    expect(await buscar(ctx.staff.staffSucursalA.token, TELEFONO)).toEqual(["Terminado"]);
    expect(await buscar(ctx.staff.staffSucursalA.token, "termin")).toEqual(["Terminado"]);
  });

  it("dueño: la busqueda por fragmento no cambia", async () => {
    const { ctx, buscar } = await conPedidos();
    expect(await buscar(ctx.staff.owner.token, PARCIAL)).toEqual(["Terminado"]);
  });
});
