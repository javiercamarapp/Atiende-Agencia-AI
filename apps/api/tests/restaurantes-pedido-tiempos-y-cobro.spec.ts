// Marcas de tiempo del pedido, cobro que ve el repartidor y perfil del personal en Equipo.
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";

async function montar() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const app = buildApp(ctx.deps);
  const sembrar = (datos: Partial<Parameters<typeof makeOrder>[0]>) => {
    const o = makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "preparando", total: 180, ...datos });
    ctx.restaurantesRepo.seedOrder(o);
    return o;
  };
  const admin = `/v1/restaurantes/${ctx.propertyIdA}/admin/orders`;
  return { ctx, app, sembrar, admin, token: ctx.staff.staffSucursalA.token };
}

describe("marcas de tiempo del pedido", () => {
  it("al salir queda la hora de salida; tras una incidencia, de regreso a cocina, empieza de nuevo", async () => {
    const { app, sembrar, admin, token } = await montar();
    const o = sembrar({});
    const pasar = (status: string) => app.request(`${admin}/${o.id}/status`, authedJson(token, { status }, "PATCH"));
    const leer = async () => ((await (await app.request(`${admin}/${o.id}`, authedGet(token))).json()) as { order: { status: string; listoAt: string | null; salioAt: string | null } }).order;
    expect(await leer()).toMatchObject({ listoAt: null, salioAt: null });
    expect((await pasar("en_camino")).status).toBe(200);
    expect((await leer()).salioAt).toEqual(expect.any(String));
    await pasar("problema");
    await pasar("preparando");
    expect(await leer()).toMatchObject({ status: "preparando", listoAt: null, salioAt: null });
  });
});

describe("GET repartidor/orders: cómo cobrar y cómo llegar", () => {
  it("efectivo con cambio y tarjeta; las columnas del pedido ganan a las notas", async () => {
    const { ctx, app, sembrar } = await montar();
    const efectivo = sembrar({ status: "en_camino", paymentMethod: "efectivo", notes: "Canal: domicilio.\nPaga con: $500.00 (cambio: $320.00).\nIndicaciones de acceso: timbre del depto 6." });
    const tarjeta = sembrar({ status: "en_camino", paymentMethod: "tarjeta" });
    for (const o of [efectivo, tarjeta]) await ctx.restaurantesRepo.assignRepartidorToOrder(ctx.organizationId, o.id, ctx.staff.repartidor.id, null);
    const leer = async () => ((await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/repartidor/orders`, authedGet(ctx.staff.repartidor.token))).json()) as { orders: Record<string, unknown>[] }).orders;
    const de = async (id: string) => (await leer()).find((o) => o["id"] === id);
    expect(await de(efectivo.id)).toMatchObject({ paymentMethod: "efectivo", porCobrar: 180, pagaCon: 500, cambio: 320, indicacionesEntrega: "timbre del depto 6" });
    expect(await de(tarjeta.id)).toMatchObject({ paymentMethod: "tarjeta", porCobrar: 180, pagaCon: null, cambio: null, indicacionesEntrega: null });
    await ctx.restaurantesRepo.registrarCobroPedido(ctx.organizationId, efectivo.id, { pagaCon: 200, indicaciones: "Portón verde" });
    expect(await de(efectivo.id)).toMatchObject({ pagaCon: 200, cambio: 20, indicacionesEntrega: "Portón verde" });
  });
});

describe("GET admin/staff/miembros: perfil del personal", () => {
  it("dice Encargado por omisión y Cajero tras guardarlo; dueño y administrador no llevan perfil", async () => {
    const { ctx, app } = await montar();
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/staff/miembros`;
    const leer = async () => (await (await app.request(url, authedGet(ctx.staff.owner.token))).json()) as { perfilesDisponibles: boolean; miembros: { id: string; verticalRole: string; perfilOperativo?: string }[] };
    const antes = await leer();
    expect(antes.perfilesDisponibles).toBe(true);
    const staff = antes.miembros.find((m) => m.id === ctx.staff.staffSucursalA.id);
    expect(staff?.perfilOperativo).toBe("encargado");
    expect(antes.miembros.filter((m) => m.verticalRole !== "staff").every((m) => m.perfilOperativo === undefined)).toBe(true);
    expect((await app.request(`${url}/${staff!.id}/perfil-operativo`, authedJson(ctx.staff.owner.token, { perfil: "cajero" }, "PUT"))).status).toBe(200);
    expect((await leer()).miembros.find((m) => m.id === staff!.id)?.perfilOperativo).toBe("cajero");
  });
});
