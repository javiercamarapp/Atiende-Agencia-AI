// Pago por transferencia (migracion 108): datos para transferir (GET/PUT, solo el dueño escribe) y verificacion del pago por una persona del equipo.
// Datos ficticios. El texto nunca va a la bitacora; base sin migrar honesta (disponible:false / 503).
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const DATOS = "Banco Ficticio de Prueba\nTitular: Negocio Demo\nCuenta: 000000000000000000";

async function montar() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const app = buildApp(ctx.deps);
  const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/whatsapp/datos-transferencia`;
  return { ctx, app, url };
}

type Lectura = { disponible: boolean; cuenta: { configurado: boolean; texto: string | null }; sucursal: { configurado: boolean; texto: string | null } };

async function pedido(ctx: Awaited<ReturnType<typeof montar>>["ctx"], propertyId: string, paymentMethod: "efectivo" | "transferencia") {
  return ctx.restaurantesRepo.createOrderIdempotent(
    {
      organizationId: ctx.organizationId,
      propertyId,
      customerId: null,
      customerName: "Cliente Prueba",
      customerPhone: "9990001111",
      customerAddress: null,
      customerEmail: null,
      branch: "Sucursal",
      total: 135,
      items: [],
      source: "whatsapp",
      notes: null,
      paymentMethod,
      callTranscript: null,
      callRecordingUrl: null,
    },
    `huella-${Math.random()}`,
    null,
  );
}

describe("admin/whatsapp/datos-transferencia", () => {
  it("vacio por omision; el dueño guarda los de la cuenta y los de la sucursal; la bitacora no guarda el texto", async () => {
    const { ctx, app, url } = await montar();
    const inicial = (await (await app.request(url, authedGet(ctx.staff.owner.token))).json()) as Lectura;
    expect(inicial).toEqual({ disponible: true, cuenta: { configurado: false, texto: null }, sucursal: { configurado: false, texto: null } });

    const put = await app.request(url, authedJson(ctx.staff.owner.token, { alcance: "cuenta", texto: DATOS }, "PUT"));
    expect(put.status).toBe(200);
    expect(((await put.json()) as Lectura).cuenta).toEqual({ configurado: true, texto: DATOS });
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { alcance: "sucursal", texto: "Otra cuenta ficticia" }, "PUT"))).status).toBe(200);
    const leido = (await (await app.request(url, authedGet(ctx.staff.staffSucursalA.token))).json()) as Lectura;
    expect(leido.sucursal.texto).toBe("Otra cuenta ficticia");
    expect(leido.cuenta.texto).toBe(DATOS);

    const aud = await ctx.restaurantesRepo.listAuditoria(ctx.organizationId, {}, { limit: 50 });
    const filas = aud.items.filter((i) => i.action === "configuracion.datos_transferencia_actualizados");
    expect(filas).toHaveLength(2);
    expect(JSON.stringify(filas)).toContain("configurado");
    expect(JSON.stringify(filas)).not.toContain("Banco Ficticio");
    expect(JSON.stringify(filas)).not.toContain("Otra cuenta ficticia");

    // null o vacio borra.
    const borrado = (await (await app.request(url, authedJson(ctx.staff.owner.token, { alcance: "cuenta", texto: "  " }, "PUT"))).json()) as Lectura;
    expect(borrado.cuenta).toEqual({ configurado: false, texto: null });
  });

  it("cuerpo invalido es 400", async () => {
    const { ctx, app, url } = await montar();
    for (const malo of [{}, { alcance: "cuenta" }, { alcance: "otra", texto: "x" }, { alcance: "cuenta", texto: 5 }, { alcance: "cuenta", texto: "x", extra: 1 }, { alcance: "cuenta", texto: "x".repeat(1001) }]) {
      expect((await app.request(url, authedJson(ctx.staff.owner.token, malo, "PUT"))).status).toBe(400);
    }
  });

  it("solo el dueño escribe; admin, staff y repartidor no; anonimo 401; otra organizacion no lo ve", async () => {
    const { ctx, app, url } = await montar();
    const cuerpo = { alcance: "cuenta", texto: DATOS };
    expect((await app.request(url, authedJson(ctx.staff.admin.token, cuerpo, "PUT"))).status).toBe(403);
    expect((await app.request(url, authedJson(ctx.staff.staffSucursalA.token, cuerpo, "PUT"))).status).toBe(403);
    expect((await app.request(url, authedJson(ctx.staff.repartidor.token, cuerpo, "PUT"))).status).toBe(403);
    expect((await app.request(url, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect((await app.request(url)).status).toBe(401);
    expect([403, 404]).toContain((await app.request(url, authedGet(ctx.staff.otroOrgOwner.token))).status);
    expect([403, 404]).toContain((await app.request(url, authedJson(ctx.staff.otroOrgOwner.token, cuerpo, "PUT"))).status);
  });

  it("base sin migrar: GET disponible:false y PUT 503", async () => {
    const { ctx, app, url } = await montar();
    ctx.restaurantesRepo.pagoTransferenciaDisponible = false;
    expect(((await (await app.request(url, authedGet(ctx.staff.owner.token))).json()) as Lectura).disponible).toBe(false);
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { alcance: "cuenta", texto: DATOS }, "PUT"))).status).toBe(503);
  });
});

describe("admin/orders/:orderId/pago-transferencia/verificar", () => {
  const ruta = (propertyId: string, orderId: string) => `/v1/restaurantes/${propertyId}/admin/orders/${orderId}/pago-transferencia/verificar`;

  it("el equipo de la sucursal marca el pago verificado; queda en la bitacora; es idempotente", async () => {
    const { ctx, app } = await montar();
    const p = await pedido(ctx, ctx.propertyIdA, "transferencia");
    expect(ctx.restaurantesRepo.estadoPagoTransferencia(p.id)).toBe("pendiente");
    const r = await app.request(ruta(ctx.propertyIdA, p.id), authedJson(ctx.staff.staffSucursalA.token, {}, "POST"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "verificado", anterior: "pendiente" });
    expect(ctx.restaurantesRepo.estadoPagoTransferencia(p.id)).toBe("verificado");
    const otra = await app.request(ruta(ctx.propertyIdA, p.id), authedJson(ctx.staff.owner.token, {}, "POST"));
    expect(await otra.json()).toEqual({ estado: "verificado", anterior: "verificado" });
    const aud = await ctx.restaurantesRepo.listAuditoria(ctx.organizationId, {}, { limit: 50 });
    expect(aud.items.filter((i) => i.action === "pedido.pago_transferencia_verificado")).toHaveLength(1);
  });

  it("un pedido que no es de transferencia es 409; inexistente 404; fuera del alcance 403; repartidor 403", async () => {
    const { ctx, app } = await montar();
    const efectivo = await pedido(ctx, ctx.propertyIdA, "efectivo");
    expect((await app.request(ruta(ctx.propertyIdA, efectivo.id), authedJson(ctx.staff.owner.token, {}, "POST"))).status).toBe(409);
    expect((await app.request(ruta(ctx.propertyIdA, "00000000-0000-4000-8000-000000000000"), authedJson(ctx.staff.owner.token, {}, "POST"))).status).toBe(404);
    const enB = await pedido(ctx, ctx.propertyIdB, "transferencia");
    expect((await app.request(ruta(ctx.propertyIdA, enB.id), authedJson(ctx.staff.staffSucursalA.token, {}, "POST"))).status).toBe(403);
    expect(ctx.restaurantesRepo.estadoPagoTransferencia(enB.id)).toBe("pendiente");
    const enA = await pedido(ctx, ctx.propertyIdA, "transferencia");
    expect((await app.request(ruta(ctx.propertyIdA, enA.id), authedJson(ctx.staff.repartidor.token, {}, "POST"))).status).toBe(403);
    expect((await app.request(ruta(ctx.propertyIdA, enA.id), { method: "POST" })).status).toBe(401);
  });

  it("base sin migrar: 503, nunca un falso exito", async () => {
    const { ctx, app } = await montar();
    const p = await pedido(ctx, ctx.propertyIdA, "transferencia");
    ctx.restaurantesRepo.pagoTransferenciaDisponible = false;
    expect((await app.request(ruta(ctx.propertyIdA, p.id), authedJson(ctx.staff.owner.token, {}, "POST"))).status).toBe(503);
  });
});

describe("admin/orders/:orderId/pago-transferencia/no-llego", () => {
  const base = (propertyId: string, orderId: string) => `/v1/restaurantes/${propertyId}/admin/orders/${orderId}`;

  it("el equipo marca que no llegó, el listado y el detalle lo dicen, queda en la bitácora y después se puede verificar", async () => {
    const { ctx, app } = await montar();
    const p = await pedido(ctx, ctx.propertyIdA, "transferencia");
    const efectivo = await pedido(ctx, ctx.propertyIdA, "efectivo");
    const token = ctx.staff.staffSucursalA.token;
    const porVerificar = async () => ((await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders?transferencia=por_verificar`, authedGet(token))).json()) as { orders: { id: string; pagoTransferenciaEstado: string }[] }).orders;
    expect((await porVerificar()).map((o) => [o.id, o.pagoTransferenciaEstado])).toEqual([[p.id, "pendiente"]]);

    const r = await app.request(`${base(ctx.propertyIdA, p.id)}/pago-transferencia/no-llego`, authedJson(token, {}, "POST"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "no_llego", anterior: "pendiente" });
    expect(await porVerificar()).toEqual([]);
    const detalle = (await (await app.request(base(ctx.propertyIdA, p.id), authedGet(token))).json()) as { order: { pagoTransferenciaEstado: string } };
    expect(detalle.order.pagoTransferenciaEstado).toBe("no_llego");
    expect(((await (await app.request(base(ctx.propertyIdA, efectivo.id), authedGet(token))).json()) as { order: { pagoTransferenciaEstado: null } }).order.pagoTransferenciaEstado).toBeNull();

    // El cliente vuelve a avisar: regresa a la lista de pendientes; luego alguien la verifica.
    await ctx.restaurantesRepo.avisarPagoTransferencia(ctx.organizationId, "9990001111");
    expect((await porVerificar()).map((o) => o.pagoTransferenciaEstado)).toEqual(["por_verificar"]);
    expect((await app.request(`${base(ctx.propertyIdA, p.id)}/pago-transferencia/verificar`, authedJson(token, {}, "POST"))).status).toBe(200);
    const aud = (await ctx.restaurantesRepo.listAuditoria(ctx.organizationId, {}, { limit: 50 })).items.map((i) => i.action);
    expect(aud).toContain("pedido.pago_transferencia_no_llego");
    expect(aud).toContain("pedido.pago_transferencia_verificado");
  });

  it("efectivo 409, inexistente 404, otra sucursal 403, repartidor 403, base sin migrar 503; filtro inválido 400", async () => {
    const { ctx, app } = await montar();
    const post = (propertyId: string, id: string, token: string) => app.request(`${base(propertyId, id)}/pago-transferencia/no-llego`, authedJson(token, {}, "POST"));
    const efectivo = await pedido(ctx, ctx.propertyIdA, "efectivo");
    const enB = await pedido(ctx, ctx.propertyIdB, "transferencia");
    const token = ctx.staff.staffSucursalA.token;
    expect((await post(ctx.propertyIdA, efectivo.id, token)).status).toBe(409);
    expect((await post(ctx.propertyIdA, "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b", token)).status).toBe(404);
    expect((await post(ctx.propertyIdA, enB.id, token)).status).toBe(403);
    expect((await post(ctx.propertyIdA, enB.id, ctx.staff.repartidor.token)).status).toBe(403);
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders?transferencia=x`, authedGet(token))).status).toBe(400);
    ctx.restaurantesRepo.pagoTransferenciaDisponible = false;
    expect((await post(ctx.propertyIdB, enB.id, ctx.staff.owner.token)).status).toBe(503);
  });
});
