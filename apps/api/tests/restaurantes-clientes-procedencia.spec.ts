// Migracion 118 (14-dic-2026): procedencia de clientes, ranking de la cartera, metricas de la ficha y «quien metio el pedido».
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { authedGet, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

type Ctx = Awaited<ReturnType<typeof buildRestaurantesKpiTestContext>>;

function pedido(ctx: Ctx, o: { customerId: string | null; propertyId: string; total: number; status?: string; source?: string; haceDias?: number; organizationId?: string }) {
  const id = randomUUID();
  ctx.restaurantesRepo.seedOrder({
    id, customerId: o.customerId, customerName: "X", customerPhone: "9990000000", customerAddress: null, customerEmail: null, branch: null, total: o.total, status: o.status ?? "entregado", items: [],
    source: o.source ?? "whatsapp", notes: null, paymentMethod: null, callTranscript: null, callRecordingUrl: null, dedupeFingerprint: null, idempotencyKey: null,
    createdAt: new Date(Date.now() - (o.haceDias ?? 1) * 86_400_000).toISOString(), assignedRepartidorId: null, estimatedDeliveryAt: null, incidentNote: null,
    organizationId: o.organizationId ?? ctx.organizationId, propertyId: o.propertyId,
  } as never);
  return id;
}

async function sembrar(ctx: Ctx) {
  const gym = await ctx.restaurantesRepo.upsertCustomer(ctx.organizationId, "9990000101", "Socio Gym");
  const salamanca = await ctx.restaurantesRepo.upsertCustomer(ctx.organizationId, "9990000102", "Cliente Salamanca");
  const sinProcedencia = await ctx.restaurantesRepo.upsertCustomer(ctx.organizationId, "9990000103", "Sin Procedencia");
  const ajeno = await ctx.restaurantesRepo.upsertCustomer(ctx.otherOrganizationId, "9990000109", "Ajeno Gym");
  ctx.restaurantesRepo.seedCustomerProcedencia(gym.id, ["gym", "whatsapp_salamanca_express"]);
  ctx.restaurantesRepo.seedCustomerProcedencia(salamanca.id, ["whatsapp_salamanca_express"]);
  ctx.restaurantesRepo.seedCustomerProcedencia(ajeno.id, ["gym"]);
  // gym: 2 pedidos (200 + 300) en A; salamanca: 1 pedido de 900 en B y uno cancelado de 5,000 que no cuenta.
  pedido(ctx, { customerId: gym.id, propertyId: ctx.propertyIdA, total: 200, haceDias: 11 });
  pedido(ctx, { customerId: gym.id, propertyId: ctx.propertyIdA, total: 300, haceDias: 1 });
  pedido(ctx, { customerId: salamanca.id, propertyId: ctx.propertyIdB, total: 900, haceDias: 3 });
  pedido(ctx, { customerId: salamanca.id, propertyId: ctx.propertyIdB, total: 5000, status: "cancelado", haceDias: 2 });
  return { gym, salamanca, sinProcedencia, ajeno };
}

type Fila = { id: string; name: string | null; phone: string; procedencia?: string[] | null; totalGastado?: number; pedidosVigentes?: number; marcas?: Array<{ nombre: string | null; pedidos: number }> };
type Lista = { customers: Fila[]; nextCursor: string | null; filtrosDisponibles: boolean };

describe("GET admin/customers: procedencia, segmento del gimnasio y ranking (118)", () => {
  it("filtra por procedencia y por segmento, sin mezclar la cartera de otra cuenta", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    await sembrar(ctx);
    const app = buildApp(ctx.deps);
    const get = async (qs: string) => {
      const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers${qs}`, authedGet(ctx.staff.owner.token));
      expect(res.status).toBe(200);
      return (await res.json()) as Lista;
    };
    expect((await get("?procedencia=gym")).customers.map((c) => c.name)).toEqual(["Socio Gym"]);
    expect((await get("?segmento=gym")).customers.map((c) => c.name)).toEqual(["Socio Gym"]);
    expect((await get("?segmento=sin_gym")).customers.map((c) => c.name).sort()).toEqual(["Cliente Salamanca", "Sin Procedencia"]);
    expect((await get("?procedencia=whatsapp_salamanca_express")).customers).toHaveLength(2);
  });

  it("ranking por gasto y por pedidos con marcas de la misma organizacion; el cursor del ranking pagina", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    await sembrar(ctx);
    const app = buildApp(ctx.deps);
    const get = async (qs: string) => (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers${qs}`, authedGet(ctx.staff.owner.token))).json()) as Lista;
    const porGasto = await get("?orden=gastado");
    expect(porGasto.customers.map((c) => c.name)).toEqual(["Cliente Salamanca", "Socio Gym", "Sin Procedencia"]);
    expect(porGasto.customers[0]!.totalGastado).toBe(900);
    expect(porGasto.customers[0]!.marcas).toEqual([{ propertyId: ctx.propertyIdB, nombre: "Centro", pedidos: 1 }]);
    const porPedidos = await get("?orden=pedidos&limit=1");
    expect(porPedidos.customers.map((c) => c.name)).toEqual(["Socio Gym"]);
    expect(porPedidos.customers[0]!.pedidosVigentes).toBe(2);
    expect(porPedidos.nextCursor).toBe("o:1");
    const segunda = await get(`?orden=pedidos&limit=1&cursor=${porPedidos.nextCursor}`);
    expect(segunda.customers.map((c) => c.name)).toEqual(["Cliente Salamanca"]);
  });

  it("staff ve el telefono enmascarado tambien en el ranking", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    await sembrar(ctx);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers?orden=pedidos`, authedGet(ctx.staff.staffSucursalA.token));
    const body = (await res.json()) as Lista;
    // El gasto de cada cliente es dato de ventas: al personal no le llega.
    expect(JSON.stringify(body)).not.toContain("totalGastado");
    expect(body.customers.length).toBeGreaterThan(0);
    for (const c of body.customers) expect(c.phone).not.toMatch(/^\d{10}$/);
  });

  it("parametros invalidos -> 400", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    for (const qs of ["?procedencia=Gym%20Socios", "?procedencia=x", "?segmento=todos", "?orden=nombre"]) {
      const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers${qs}`, authedGet(ctx.staff.owner.token));
      expect(res.status, qs).toBe(400);
    }
  });

  it("base sin la 118: un filtro suyo responde lista vacia con filtrosDisponibles false; sin filtros, la lista de siempre", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    await sembrar(ctx);
    ctx.restaurantesRepo.procedenciaNoDisponible = true;
    const app = buildApp(ctx.deps);
    const filtrada = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers?segmento=gym`, authedGet(ctx.staff.owner.token))).json()) as Lista;
    expect(filtrada).toEqual({ customers: [], nextCursor: null, filtrosDisponibles: false });
    const normal = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers`, authedGet(ctx.staff.owner.token))).json()) as Lista;
    expect(normal.customers).toHaveLength(3);
    expect(normal.customers[0]!.procedencia).toBeUndefined();
  });
});

describe("GET admin/customers/procedencias", () => {
  it("cuenta clientes por fuente solo de esta organizacion", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    await sembrar(ctx);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers/procedencias`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ disponible: true, procedencias: [{ valor: "whatsapp_salamanca_express", clientes: 2 }, { valor: "gym", clientes: 1 }] });
  });

  it("sin la 118 -> disponible false; repartidor y otra organizacion -> 403", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.procedenciaNoDisponible = true;
    const app = buildApp(ctx.deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/customers/procedencias`;
    expect(await (await app.request(url, authedGet(ctx.staff.owner.token))).json()).toEqual({ disponible: false });
    expect((await app.request(url, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect((await app.request(url, authedGet(ctx.staff.otroOrgOwner.token))).status).toBe(403);
  });
});

describe("GET admin/customers/:customerId/metricas", () => {
  it("calcula ticket promedio, frecuencia y ultima compra de los pedidos vigentes (no de notas)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const { gym, sinProcedencia } = await sembrar(ctx);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers/${gym.id}/metricas`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    const { metricas } = (await res.json()) as { metricas: Record<string, unknown> };
    expect(metricas).toMatchObject({ pedidos: 2, totalGastado: 500, ticketPromedio: 250, frecuenciaDias: 10, procedencia: ["gym", "whatsapp_salamanca_express"], procedenciaDisponible: true });
    expect(metricas.marcas).toEqual([{ propertyId: ctx.propertyIdA, nombre: "Francisco de Montejo", pedidos: 2 }]);
    const vacio = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers/${sinProcedencia.id}/metricas`, authedGet(ctx.staff.owner.token))).json()) as { metricas: Record<string, unknown> };
    expect(vacio.metricas).toMatchObject({ pedidos: 0, totalGastado: 0, ticketPromedio: null, ultimaCompra: null, frecuenciaDias: null, procedencia: null });
    // El personal ve cuantas veces y donde pide, sin gasto ni ticket.
    const delStaff = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/customers/${gym.id}/metricas`, authedGet(ctx.staff.staffSucursalA.token))).json()) as { metricas: Record<string, unknown> };
    expect(delStaff.metricas).toMatchObject({ pedidos: 2, frecuenciaDias: 10 });
    expect(Object.keys(delStaff.metricas)).not.toEqual(expect.arrayContaining(["totalGastado"]));
    expect(Object.keys(delStaff.metricas)).not.toEqual(expect.arrayContaining(["ticketPromedio"]));
  });

  it("cliente de otra organizacion -> 404; id invalido -> 400; repartidor -> 403", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const { ajeno, gym } = await sembrar(ctx);
    const app = buildApp(ctx.deps);
    const base = `/v1/restaurantes/${ctx.propertyIdA}/admin/customers`;
    expect((await app.request(`${base}/${ajeno.id}/metricas`, authedGet(ctx.staff.owner.token))).status).toBe(404);
    expect((await app.request(`${base}/no-es-uuid/metricas`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    expect((await app.request(`${base}/${gym.id}/metricas`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
  });
});

describe("GET admin/orders/:orderId/origen", () => {
  it("agente de WhatsApp, agente de voz, plataforma e importacion historica", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const origen = async (id: string) => ((await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${id}/origen`, authedGet(ctx.staff.owner.token))).json()) as { origen: Record<string, unknown> }).origen;
    const wa = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdA, total: 100, source: "whatsapp" });
    const voz = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdA, total: 100, source: "voice" });
    const rappi = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdA, total: 100, source: "rappi" });
    const hist = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdA, total: 100, source: "whatsapp" });
    ctx.restaurantesRepo.seedOrderOrigen(hist, { primerActor: "sistema", importado: true });
    expect(await origen(wa)).toMatchObject({ quien: "agente_whatsapp", fuente: "whatsapp", capturadoPorNombre: null });
    expect(await origen(voz)).toMatchObject({ quien: "agente_voz", fuente: "voice" });
    expect(await origen(rappi)).toMatchObject({ quien: "plataforma", fuente: "rappi" });
    expect(await origen(hist)).toMatchObject({ quien: "importacion" });
  });

  it("staff: nombre de quien lo capturo (capturado_por o actor staff:<id>), sin telefono ni correo", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const id = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdA, total: 100, source: "admin" });
    ctx.restaurantesRepo.seedOrderOrigen(id, { capturadoPor: ctx.staff.staffSucursalA.id, canalCaptura: "llamada" });
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${id}/origen`, authedGet(ctx.staff.staffSucursalA.token));
    expect(res.status).toBe(200);
    const { origen } = (await res.json()) as { origen: Record<string, unknown> };
    expect(origen).toMatchObject({ quien: "staff", canalCaptura: "llamada", capturadoPorNombre: "staff-sucursal-a" });
    expect(JSON.stringify(origen)).not.toMatch(/@|\d{10}/);
    const porEvento = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdA, total: 100, source: "whatsapp" });
    ctx.restaurantesRepo.seedOrderOrigen(porEvento, { primerActor: `staff:${ctx.staff.admin.id}` });
    const r2 = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${porEvento}/origen`, authedGet(ctx.staff.owner.token))).json()) as { origen: Record<string, unknown> };
    expect(r2.origen).toMatchObject({ quien: "staff", capturadoPorNombre: "admin" });
  });

  it("staff de otra sucursal -> 403; otra organizacion -> 403; pedido inexistente -> 404", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const enB = pedido(ctx, { customerId: null, propertyId: ctx.propertyIdB, total: 100 });
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${enB}/origen`, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${enB}/origen`, authedGet(ctx.staff.otroOrgOwner.token))).status).toBe(403);
    expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${randomUUID()}/origen`, authedGet(ctx.staff.owner.token))).status).toBe(404);
  });
});
