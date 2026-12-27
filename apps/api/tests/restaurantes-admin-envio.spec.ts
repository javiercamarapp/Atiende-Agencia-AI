// Costo de envio por distancia (migracion 115) — HTTP end-to-end de admin-envio.ts y del desglose en el detalle del pedido:
//   * tarifa por sucursal: owner/admin (accion sucursal.editar), validacion, bitacora, alcance por sucursal, otra organizacion, base sin migrar;
//   * interruptor de lluvia: owner/admin/staff con alcance, bitacora y aviso in-app (dedupe por cambio, sin PII);
//   * el detalle del pedido trae el envio guardado (null sin envio).
// La RLS real (policy de la 065, lluvia_cambiar, trigger de orders) la prueba scripts/verify-restaurantes-tarifa-envio contra Postgres real.
import { describe, expect, it } from "vitest";
import { RestaurantesConfigUnavailableError } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";

const TARIFA = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: 10 };
const TABULADOR = [
  { km: 4, monto: 40, montoConLluvia: 50 },
  { km: 5, monto: 47, montoConLluvia: 57 },
  { km: 6, monto: 54, montoConLluvia: 64 },
  { km: 7, monto: 61, montoConLluvia: 71 },
  { km: 8, monto: 68, montoConLluvia: 78 },
  { km: 9, monto: 75, montoConLluvia: 85 },
  { km: 10, monto: 82, montoConLluvia: 92 },
];

function sinMigrar(base: RestaurantesRepository): RestaurantesRepository {
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "findConfigEnvio") return async () => null;
      if (prop === "guardarTarifaEnvio" || prop === "cambiarLluvia") {
        return async () => {
          throw new RestaurantesConfigUnavailableError();
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as unknown as RestaurantesRepository;
}

describe("tarifa de envio por sucursal — GET/PUT .../admin/config/sucursales/:branchId/envio", () => {
  it("sin tarifa; el owner la guarda con su tabulador de 4 a 10 km; se lee de vuelta y queda en la bitacora", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdB}/envio`;

    expect(await (await app.request(url, authedGet(ctx.staff.owner.token))).json()).toEqual({ disponible: true, tarifa: null, tabulador: [] });

    const put = await app.request(url, authedJson(ctx.staff.owner.token, { tarifa: TARIFA }, "PUT"));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ disponible: true, tarifa: TARIFA, tabulador: TABULADOR });
    expect(await (await app.request(url, authedGet(ctx.staff.owner.token))).json()).toEqual({ disponible: true, tarifa: TARIFA, tabulador: TABULADOR });

    // La tarifa es POR sucursal: la A sigue sin tarifa.
    const otra = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`, authedGet(ctx.staff.owner.token));
    expect(await otra.json()).toEqual({ disponible: true, tarifa: null, tabulador: [] });

    const entrada = ctx.restaurantesRepo.auditLog.find((r) => r.action === "configuracion.tarifa_envio_actualizada");
    expect(entrada).toMatchObject({ entityId: ctx.propertyIdB, campo: "tarifa_envio", antes: "null", despues: JSON.stringify(TARIFA) });
  });

  it("recargo y km maximo son opcionales; null quita la tarifa (la sucursal deja de cobrar envio)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`;
    const simple = { base: 35, kmIncluidos: 3, precioKmAdicional: 5, recargoLluvia: null, kmMaximo: null };
    const res = await app.request(url, authedJson(ctx.staff.admin.token, { tarifa: simple }, "PUT"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { tabulador: unknown[] }).tabulador[0]).toEqual({ km: 4, monto: 40, montoConLluvia: null });
    const quitar = await app.request(url, authedJson(ctx.staff.admin.token, { tarifa: null }, "PUT"));
    expect(await quitar.json()).toEqual({ disponible: true, tarifa: null, tabulador: [] });
    expect((await ctx.restaurantesRepo.findConfigEnvio(ctx.organizationId, ctx.propertyIdA))?.tarifa).toBeNull();
  });

  it.each([
    ["base negativa", { tarifa: { ...TARIFA, base: -1 } }],
    ["precio por km no numerico", { tarifa: { ...TARIFA, precioKmAdicional: "siete" } }],
    ["km incluidos faltante", { tarifa: { base: 40, precioKmAdicional: 7 } }],
    ["km maximo menor que los incluidos", { tarifa: { ...TARIFA, kmMaximo: 3 } }],
    ["km maximo en cero", { tarifa: { ...TARIFA, kmMaximo: 0 } }],
    ["recargo absurdo", { tarifa: { ...TARIFA, recargoLluvia: 1_000_000 } }],
    ["sin el campo tarifa", { base: 40 }],
    ["tarifa como lista", { tarifa: [40, 4, 7] }],
  ])("400: %s", async (_nombre, body) => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`, authedJson(ctx.staff.owner.token, body, "PUT"));
    expect(res.status).toBe(400);
    expect((await ctx.restaurantesRepo.findConfigEnvio(ctx.organizationId, ctx.propertyIdA))?.tarifa).toBeNull();
  });

  it("solo owner/admin: staff y repartidor -> 403 en GET y PUT", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`;
    for (const token of [ctx.staff.staffSucursalA.token, ctx.staff.repartidor.token]) {
      expect((await app.request(url, authedGet(token))).status).toBe(403);
      expect((await app.request(url, authedJson(token, { tarifa: TARIFA }, "PUT"))).status).toBe(403);
    }
    expect((await ctx.restaurantesRepo.findConfigEnvio(ctx.organizationId, ctx.propertyIdA))?.tarifa).toBeNull();
  });

  it("un admin acotado a la sucursal A no toca la tarifa de la B (403)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdB}/envio`, authedJson(ctx.staff.adminSucursalA.token, { tarifa: TARIFA }, "PUT"));
    expect(res.status).toBe(403);
    expect((await ctx.restaurantesRepo.findConfigEnvio(ctx.organizationId, ctx.propertyIdB))?.tarifa).toBeNull();
  });

  it("otra organizacion: su owner -> 403/404; una sucursal ajena nombrada por un owner propio -> 404", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const ajeno = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`, authedJson(ctx.staff.otroOrgOwner.token, { tarifa: TARIFA }, "PUT"));
    expect([403, 404]).toContain(ajeno.status);
    const sucursalAjena = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.otherPropertyId}/envio`, authedJson(ctx.staff.owner.token, { tarifa: TARIFA }, "PUT"));
    expect(sucursalAjena.status).toBe(404);
    expect((await ctx.restaurantesRepo.findConfigEnvio(ctx.otherOrganizationId, ctx.otherPropertyId))?.tarifa).toBeNull();
  });

  it("sin sesion -> 401", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`, { method: "GET" })).status).toBe(401);
  });

  it("base sin migrar: el GET dice no disponible (200) y el PUT responde 503, nunca 500", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp({ ...ctx.deps, restaurantesRepo: () => sinMigrar(ctx.restaurantesRepo) });
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/config/sucursales/${ctx.propertyIdA}/envio`;
    const get = await app.request(url, authedGet(ctx.staff.owner.token));
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ disponible: false, tarifa: null, tabulador: [] });
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { tarifa: TARIFA }, "PUT"))).status).toBe(503);
  });
});

describe("interruptor de lluvia — GET/PUT /v1/restaurantes/:propertyId/operacion/lluvia", () => {
  it("el staff con alcance la prende: queda en la bitacora y avisa al equipo una vez por cambio", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    await ctx.restaurantesRepo.guardarTarifaEnvio(ctx.organizationId, ctx.propertyIdA, TARIFA);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`;

    expect(await (await app.request(url, authedGet(ctx.staff.staffSucursalA.token))).json()).toEqual({ disponible: true, lloviendo: false, cambiadaAt: null, recargoLluvia: 10, conTarifa: true });

    const put = await app.request(url, authedJson(ctx.staff.staffSucursalA.token, { lloviendo: true }, "PUT"));
    expect(put.status).toBe(200);
    const body = (await put.json()) as { lloviendo: boolean; cambiadaAt: string; recargoLluvia: number };
    expect(body).toMatchObject({ disponible: true, lloviendo: true, recargoLluvia: 10, conTarifa: true });
    expect(typeof body.cambiadaAt).toBe("string");

    expect(ctx.restaurantesRepo.auditLog.find((r) => r.action === "operacion.lluvia_cambiada")).toMatchObject({ entityId: ctx.propertyIdA, antes: "false", despues: "true" });
    expect(ctx.restaurantesRepo.avisosLluvia).toEqual([{ evento: "restaurantes.operacion.lluvia_encendida", organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, clave: `${ctx.propertyIdA}:${body.cambiadaAt}` }]);

    const apagar = await app.request(url, authedJson(ctx.staff.owner.token, { lloviendo: false }, "PUT"));
    expect(((await apagar.json()) as { lloviendo: boolean }).lloviendo).toBe(false);
    expect(ctx.restaurantesRepo.avisosLluvia.at(-1)?.evento).toBe("restaurantes.operacion.lluvia_apagada");
  });

  it("sin tarifa el interruptor funciona igual y lo dice (conTarifa false, sin recargo)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`, authedJson(ctx.staff.admin.token, { lloviendo: true }, "PUT"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ lloviendo: true, recargoLluvia: null, conTarifa: false });
  });

  it("400 si lloviendo no es booleano", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    for (const body of [{ lloviendo: "si" }, {}, { lloviendo: 1 }]) {
      expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`, authedJson(ctx.staff.owner.token, body, "PUT"))).status).toBe(400);
    }
    expect(ctx.restaurantesRepo.avisosLluvia).toHaveLength(0);
  });

  it("el repartidor no la cambia ni la lee (403); el staff de la sucursal A no cambia la de la B (403)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`, authedJson(ctx.staff.repartidor.token, { lloviendo: true }, "PUT"))).status).toBe(403);
    const fuera = await app.request(`/v1/restaurantes/${ctx.propertyIdB}/operacion/lluvia`, authedJson(ctx.staff.staffSucursalA.token, { lloviendo: true }, "PUT"));
    expect(fuera.status).toBe(403);
    expect(ctx.restaurantesRepo.avisosLluvia).toHaveLength(0);
  });

  it("otra organizacion -> 403/404 y no cambia nada", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`, authedJson(ctx.staff.otroOrgOwner.token, { lloviendo: true }, "PUT"));
    expect([403, 404]).toContain(res.status);
    expect((await ctx.restaurantesRepo.findConfigEnvio(ctx.organizationId, ctx.propertyIdA))?.lloviendo).toBe(false);
  });

  it("base sin migrar: GET no disponible (200) y PUT 503", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp({ ...ctx.deps, restaurantesRepo: () => sinMigrar(ctx.restaurantesRepo) });
    const url = `/v1/restaurantes/${ctx.propertyIdA}/operacion/lluvia`;
    const get = await app.request(url, authedGet(ctx.staff.owner.token));
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ disponible: false, lloviendo: false, cambiadaAt: null, recargoLluvia: null, conTarifa: false });
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { lloviendo: true }, "PUT"))).status).toBe(503);
  });
});

describe("detalle del pedido: renglon de envio", () => {
  it("trae el envio guardado (monto, km, lluvia); un pedido sin envio trae null", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const conEnvio = makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "pending", total: 147 });
    const sinEnvio = makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "pending", total: 90 });
    ctx.restaurantesRepo.seedOrder(conEnvio);
    ctx.restaurantesRepo.seedOrder(sinEnvio);
    await ctx.restaurantesRepo.registrarEnvioPedido(ctx.organizationId, conEnvio.id, { monto: 57, distanciaKm: 4.6, conLluvia: true });
    const app = buildApp(ctx.deps);

    const detalle = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${conEnvio.id}`, authedGet(ctx.staff.staffSucursalA.token));
    expect(detalle.status).toBe(200);
    expect(((await detalle.json()) as { order: { envio: unknown; total: number } }).order).toMatchObject({ total: 147, envio: { monto: 57, distanciaKm: 4.6, conLluvia: true } });

    const sin = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${sinEnvio.id}`, authedGet(ctx.staff.owner.token));
    expect(((await sin.json()) as { order: { envio: unknown } }).order.envio).toBeNull();
  });
});

describe("envio por revisar (209): se cancelo el pedido que pagaba el viaje", () => {
  it("el detalle lo dice, el equipo de esa sucursal quita la marca y queda en la bitacora; el total no cambia", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const pagador = makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdB, status: "cancelado", total: 554 });
    const pedido = makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "pending", total: 160 });
    for (const o of [pagador, pedido]) ctx.restaurantesRepo.seedOrder(o);
    await ctx.restaurantesRepo.registrarEnvioPedido(ctx.organizationId, pedido.id, { monto: 0, distanciaKm: 5.4, conLluvia: false, compartidoConPedido: pagador.id });
    const app = buildApp(ctx.deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${pedido.id}`;
    const leer = async () => ((await (await app.request(url, authedGet(ctx.staff.owner.token))).json()) as { order: { total: number; envio: unknown } }).order;
    expect(await leer()).toMatchObject({ total: 160, envio: { monto: 0, porRevisar: true } });

    expect((await app.request(`${url}/envio-revisado`, authedJson(ctx.staff.repartidor.token, {}, "POST"))).status).toBe(403);
    expect((await app.request(`${url}/envio-revisado`, authedJson(ctx.staff.otroOrgOwner.token, {}, "POST"))).status).toBe(403);
    const ajeno = `/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${pagador.id}/envio-revisado`;
    expect((await app.request(ajeno, authedJson(ctx.staff.staffSucursalA.token, {}, "POST"))).status).toBe(403);
    expect(await leer()).toMatchObject({ envio: { porRevisar: true } });

    expect((await app.request(`${url}/envio-revisado`, authedJson(ctx.staff.staffSucursalA.token, {}, "POST"))).status).toBe(200);
    const despues = await leer();
    expect(despues.total).toBe(160);
    expect(despues.envio).not.toHaveProperty("porRevisar");
    expect(ctx.restaurantesRepo.auditLog.filter((r) => r.action === "pedido.envio_revisado")).toHaveLength(1);
  });
});
