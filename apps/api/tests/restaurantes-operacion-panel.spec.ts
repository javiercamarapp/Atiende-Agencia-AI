// Panel del operador por HTTP con dobles en memoria: quien entra a cada ruta, que responde contra una base sin actualizar y los rechazos que ve la persona.
// El recorrido completo con RLS y funciones reales esta en restaurantes-operacion-panel-pg-real.spec.ts.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryOperacionPanelRepository } from "@atiende/domain-restaurantes";
import type { Order, WhatsAppAgentConfigInput } from "@atiende/domain-restaurantes";
import { RUTAS_OPERACION } from "@atiende/domain-restaurantes/operacion";
import type { NombreRutaOperacion } from "@atiende/domain-restaurantes/operacion";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";
import type { RestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const ADMIN: readonly NombreRutaOperacion[] = ["capturarPedido", "cotizarPedido", "clientePorTelefono", "cola", "despachar", "marcarListo", "viajes", "hoy"];
const CHOFER: readonly NombreRutaOperacion[] = ["entregasChofer", "entregar", "deshacerEntrega", "problema", "hoyChofer"];
const TACO = "00000000-0000-4000-8000-00000000aa01";

let ctx: RestaurantesKpiTestContext;
let panel: InMemoryOperacionPanelRepository;
let app: ReturnType<typeof buildApp>;

beforeEach(async () => {
  ctx = await buildRestaurantesKpiTestContext(buildApp);
  panel = new InMemoryOperacionPanelRepository(ctx.restaurantesRepo);
  app = buildApp({ ...ctx.deps, operacionPanelRepo: () => panel });
  ctx.restaurantesRepo.seedProduct({ id: TACO, organizationId: ctx.organizationId, categoryId: null, name: "Refresco", description: null, searchKeywords: [], price: 30 });
  ctx.restaurantesRepo.seedBranchProduct({ propertyId: ctx.propertyIdA, productId: TACO, price: 30, isAvailable: true });
});

const url = (nombre: NombreRutaOperacion, propertyId = ctx.propertyIdA, orderId: string = randomUUID()): string => RUTAS_OPERACION[nombre].patron.replace(":propertyId", propertyId).replace(":orderId", orderId);
async function pedir(nombre: NombreRutaOperacion, token: string | null, o: { propertyId?: string; orderId?: string; cuerpo?: unknown; llave?: string; query?: string } = {}) {
  const { metodo } = RUTAS_OPERACION[nombre];
  const init: RequestInit = token === null ? { method: metodo } : metodo === "GET" ? authedGet(token) : authedJson(token, o.cuerpo ?? {}, "POST", o.llave ? { "idempotency-key": o.llave } : {});
  const res = await app.request(url(nombre, o.propertyId, o.orderId) + (o.query ?? ""), init);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cuerpo JSON que cada caso afirma campo por campo
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}
function sembrar(x: Partial<Order> = {}): Order {
  const o = makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, status: "preparando", ...x });
  ctx.restaurantesRepo.seedOrder(o);
  return o;
}
const captura = (x: Record<string, unknown> = {}) => ({
  propertyId: ctx.propertyIdA, canalCaptura: "llamada", canal: "recoger", cliente: { telefono: "+529995550123", nombre: "Ana" }, items: [{ productId: TACO, cantidad: 2 }], pago: { forma: "efectivo" },
  consentimientoWhatsapp: { otorgado: true, via: "verbal_llamada" }, ...x,
});

describe("quien entra", () => {
  it("rutas del encargado: sin sesion 401; repartidor y staff de otra sucursal 403; owner y staff de la sucursal pasan el permiso", async () => {
    for (const n of ADMIN) {
      expect((await pedir(n, null)).status, n).toBe(401);
      expect((await pedir(n, ctx.staff.repartidor.token)).status, n).toBe(403);
      expect((await pedir(n, ctx.staff.staffSucursalA.token, { propertyId: ctx.propertyIdB })).status, n).toBe(403);
      expect((await pedir(n, ctx.staff.otroOrgOwner.token)).status, n).toBe(403);
      for (const t of [ctx.staff.owner.token, ctx.staff.staffSucursalA.token]) expect([200, 400, 404], n).toContain((await pedir(n, t)).status);
    }
  });
  it("rutas del repartidor: owner y staff 403; sin sesion 401", async () => {
    for (const n of CHOFER) {
      expect((await pedir(n, null)).status, n).toBe(401);
      expect((await pedir(n, ctx.staff.owner.token)).status, n).toBe(403);
      expect((await pedir(n, ctx.staff.staffSucursalA.token)).status, n).toBe(403);
      expect([200, 400, 404], n).toContain((await pedir(n, ctx.staff.repartidor.token)).status);
    }
  });
  it("el turno del staff trae pedidos y efectivo, sin venta ni ticket; el dueño ve las dos", async () => {
    sembrar({ status: "entregado", total: 200 });
    const staff = (await pedir("hoy", ctx.staff.staffSucursalA.token)).body;
    expect(staff).toMatchObject({ pedidos: { total: 1 }, efectivoPorChofer: { choferes: [] } });
    expect(Object.keys(staff).filter((k) => k === "ventas" || k === "ticketPromedio")).toEqual([]);
    expect((await pedir("hoy", ctx.staff.owner.token)).body).toMatchObject({ ventas: 200, ticketPromedio: 200 });
  });
  it("el cajero no saca pedidos a reparto", async () => {
    await ctx.restaurantesRepo.guardarPerfilOperativo(ctx.organizationId, ctx.staff.staffSucursalA.id, "cajero");
    const o = sembrar();
    const lote = { pedidos: [o.id], repartidorId: ctx.staff.repartidor.id, etaMin: 30 };
    expect((await pedir("despachar", ctx.staff.staffSucursalA.token, { cuerpo: lote })).status).toBe(403);
    expect(await pedir("despachar", ctx.staff.owner.token, { cuerpo: lote })).toMatchObject({ status: 200, body: { resultados: [{ resultado: "despachado" }] } });
  });
  it("un pedido de otra sucursal u organizacion responde igual que uno que no existe", async () => {
    const enB = sembrar({ propertyId: ctx.propertyIdB });
    expect((await pedir("marcarListo", ctx.staff.owner.token, { orderId: enB.id })).status).toBe(404);
    const ajeno = sembrar({ assignedRepartidorId: randomUUID(), status: "en_camino" });
    expect((await pedir("entregar", ctx.staff.repartidor.token, { orderId: ajeno.id })).status).toBe(404);
  });
});

describe("base o despliegue sin lo necesario: se dice, no se inventa", () => {
  it("sin el repositorio cableado y sin la migracion 198: 503 no_disponible y ningun pedido", async () => {
    app = buildApp(ctx.deps);
    expect(await pedir("cola", ctx.staff.owner.token)).toMatchObject({ status: 503, body: { code: "no_disponible" } });
    app = buildApp({ ...ctx.deps, operacionPanelRepo: () => panel });
    panel.capturaLista = false;
    expect(await pedir("cotizarPedido", ctx.staff.owner.token, { cuerpo: captura() })).toMatchObject({ status: 503, body: { code: "no_disponible" } });
    expect(await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura(), llave: "llave-0001" })).toMatchObject({ status: 503 });
    expect(ctx.restaurantesRepo.pedidosEnMemoria()).toHaveLength(0);
  });
  it("sin la 092 salir y entregar usan el camino anterior; la lista del repartidor pide la vista de siempre", async () => {
    panel.accionesListas = false;
    const o = sembrar();
    expect(await pedir("despachar", ctx.staff.owner.token, { cuerpo: { pedidos: [o.id], repartidorId: ctx.staff.repartidor.id, etaMin: 30 } })).toMatchObject({ status: 200, body: { resultados: [{ resultado: "despachado", salioAt: null }] } });
    expect(await pedir("entregasChofer", ctx.staff.repartidor.token)).toMatchObject({ status: 503, body: { code: "no_disponible" } });
    expect(await pedir("entregar", ctx.staff.repartidor.token, { orderId: o.id })).toMatchObject({ status: 200, body: { resultado: "entregado" } });
    expect((await pedir("hoyChofer", ctx.staff.repartidor.token)).body.efectivoPorEntregar).toBeNull();
  });
});

describe("captura", () => {
  it("exige la llave y que el cuerpo sea de la sucursal de la URL", async () => {
    expect((await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura() })).body.message).toContain("Idempotency-Key");
    expect((await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ propertyId: ctx.propertyIdB }), llave: "llave-0001" })).status).toBe(400);
    expect((await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: { ...captura(), consentimientoWhatsapp: undefined }, llave: "llave-0001" })).status).toBe(400);
  });
  it("sin confirmar queda por aceptar y el aviso espera; la baja del cliente gana sobre el «Sí»", async () => {
    expect(await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ confirmarYa: false }), llave: "llave-0001" })).toMatchObject({ status: 201, body: { pedido: { estado: "pending", total: 60 }, aviso: { estado: "al_confirmar" } } });
    panel.bajas.add("+529995550124");
    expect(await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ cliente: { telefono: "+529995550124", nombre: "Eva" } }), llave: "llave-0002" })).toMatchObject({ status: 201, body: { pedido: { estado: "preparando" }, aviso: { estado: "omitido", motivo: "baja_whatsapp" } } });
  });
  it("transferencia: solo en la cuenta que la recibe, y el pedido queda con el pago pendiente de revisar", async () => {
    const pago = { forma: "transferencia" };
    const agente = { perfil: "taqueria_pm" as const, agentName: "Agente", businessName: "Negocio", toneStyle: null, deliveryTimeText: null } as unknown as WhatsAppAgentConfigInput;
    await ctx.restaurantesRepo.upsertWhatsAppAgentConfig(ctx.organizationId, null, agente);
    const rechazo = await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ pago }), llave: "llave-0001" });
    expect(rechazo).toMatchObject({ status: 400, body: { message: expect.stringContaining("no recibe transferencias") } });
    expect(ctx.restaurantesRepo.pedidosEnMemoria()).toHaveLength(0);
    await ctx.restaurantesRepo.upsertWhatsAppAgentConfig(ctx.organizationId, null, { ...agente, perfil: "generico" });
    expect((await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ pago }), llave: "llave-0002" })).status).toBe(201);
    const [pedido] = ctx.restaurantesRepo.pedidosEnMemoria();
    expect(pedido!.paymentMethod).toBe("transferencia");
    const lista = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders?transferencia=por_verificar`, authedGet(ctx.staff.owner.token))).json()) as { orders: Array<{ id: string }> };
    expect(lista.orders.map((o) => o.id)).toEqual([pedido!.id]);
  });
  it("un telefono de fuera de Mexico se rechaza en vez de escribirle a otra persona", async () => {
    expect((await pedir("cotizarPedido", ctx.staff.owner.token, { cuerpo: captura({ cliente: { telefono: "+13055550123", nombre: "Ana" } }) })).body.message).toContain("México");
  });
});

describe("repartidor", () => {
  it("ve lo suyo por salir y en camino; pasado el minuto no se deshace", async () => {
    sembrar({ assignedRepartidorId: ctx.staff.repartidor.id });
    const o = sembrar({ assignedRepartidorId: ctx.staff.repartidor.id, status: "en_camino", paymentMethod: "efectivo" });
    expect((await pedir("entregasChofer", ctx.staff.repartidor.token)).body.entregas.map((e: { estado: string }) => e.estado)).toEqual(["en_camino", "por_salir"]);
    expect((await pedir("entregar", ctx.staff.repartidor.token, { orderId: o.id, cuerpo: { cobradoMonto: 150 } })).status).toBe(200);
    expect((await pedir("hoyChofer", ctx.staff.repartidor.token)).body).toEqual({ entregasHoy: 1, enCamino: 0, efectivoPorEntregar: 150 });
    panel.sembrar(o.id, { entregadoEn: new Date(Date.now() - 61_000).toISOString() });
    expect(await pedir("deshacerEntrega", ctx.staff.repartidor.token, { orderId: o.id })).toMatchObject({ status: 409, body: { code: "fuera_de_ventana" } });
  });
});

describe("topes y baja del cliente", () => {
  it("las cotizaciones seguidas de una persona tienen tope y otra persona no lo paga", async () => {
    const cuerpo = { propertyId: ctx.propertyIdA, canalCaptura: "llamada", canal: "recoger", items: [{ productId: TACO, cantidad: 1 }], cliente: { telefono: "+529995550123", nombre: "Ana" } };
    expect((await pedir("cotizarPedido", ctx.staff.owner.token, { cuerpo })).status).toBe(200);
    const { actorHash } = await import("@atiende/domain-restaurantes");
    const huella = actorHash(ctx.staff.owner.id);
    for (let i = 0; i < 300; i += 1) await ctx.restaurantesRepo.consumeRateLimit("operacion-cotizar-persona", huella, 300, 600);
    expect((await pedir("cotizarPedido", ctx.staff.owner.token, { cuerpo })).status).toBe(429);
    expect((await pedir("cotizarPedido", ctx.staff.staffSucursalA.token, { cuerpo })).status).toBe(200);
  });

  it("un pedido real no se captura con un telefono del rango de la demo, que los cierres excluyen", async () => {
    const creados = vi.spyOn(ctx.restaurantesRepo, "createOrderIdempotent");
    const r = await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ cliente: { telefono: "+520009123456", nombre: "Ana" } }), llave: randomUUID() });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("Ese teléfono no existe");
    expect(creados).not.toHaveBeenCalled();
  });

  it("a quien pidio BAJA no se le anota permiso de avisos aunque el personal lo marque; repetir la captura no la contradice", async () => {
    const { registrarSupresion } = await import("../src/supresion/index.ts");
    await ctx.deps.engine.withAppSession({ userId: null }, (db) => registrarSupresion(db, { tipo: "telefono", valor: "+529995550123", motivo: "baja", origen: "prueba" }));
    const llave = randomUUID();
    const r = await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura(), llave });
    expect(r.status).toBe(201);
    expect(r.body.aviso).toMatchObject({ estado: "omitido", motivo: "baja_whatsapp" });
    expect((await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura(), llave })).status).toBe(200);
    const otro = await pedir("capturarPedido", ctx.staff.owner.token, { cuerpo: captura({ cliente: { telefono: "+529995550124", nombre: "Beto" } }), llave: randomUUID() });
    expect(otro.body.aviso.motivo).not.toBe("baja_whatsapp");
  });
});
