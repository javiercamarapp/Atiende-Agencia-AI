// Migracion 118: procedencia, ranking de la cartera, metricas de la ficha y «quien metio el pedido». Funciones puras, repositorio en memoria
// y compatibilidad del repositorio Postgres con la base SIN migrar (SAVEPOINT, AbortAwareFakeSession).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { clasificarOrigenPedido, cursorDeRanking, desplazamientoDeCursor, esProcedenciaValida, frecuenciaEnDias, origenPedido, staffQueCapturo, type DatosOrigenPedido } from "../src/clientes-procedencia.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { PostgresRestaurantesRepository } from "../src/postgres-repository.ts";
import type { Customer, Order } from "../src/types.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const ORG = randomUUID();
const OTRA = randomUUID();
const SUC_A = randomUUID();
const SUC_B = randomUUID();
const STAFF = "11111111-2222-4333-8444-555555555555";
const DIA = 86_400_000;

function pgError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

const base: DatosOrigenPedido = { source: "whatsapp", createdAt: "2026-12-14T15:00:00.000Z", capturadoPor: null, canalCaptura: null, primerActor: null, importado: false };

describe("funciones puras", () => {
  it("clasifica quien metio el pedido", () => {
    expect(clasificarOrigenPedido(base)).toBe("agente_whatsapp");
    expect(clasificarOrigenPedido({ ...base, source: "voice" })).toBe("agente_voz");
    expect(clasificarOrigenPedido({ ...base, source: "web" })).toBe("tienda_web");
    expect(clasificarOrigenPedido({ ...base, source: "uber" })).toBe("plataforma");
    expect(clasificarOrigenPedido({ ...base, source: "admin" })).toBe("staff");
    expect(clasificarOrigenPedido({ ...base, source: "otra" })).toBe("desconocido");
    expect(clasificarOrigenPedido({ ...base, canalCaptura: "whatsapp_manual" })).toBe("staff");
    expect(clasificarOrigenPedido({ ...base, primerActor: `staff:${STAFF}` })).toBe("staff");
    expect(clasificarOrigenPedido({ ...base, primerActor: "agente" })).toBe("agente_whatsapp");
    expect(clasificarOrigenPedido({ ...base, importado: true, capturadoPor: STAFF })).toBe("importacion");
  });

  it("el nombre de staff solo viaja cuando quien = staff", () => {
    expect(staffQueCapturo({ ...base, primerActor: `staff:${STAFF}` })).toBe(STAFF);
    expect(origenPedido(base, "Ana").capturadoPorNombre).toBeNull();
    expect(origenPedido({ ...base, capturadoPor: STAFF }, "Ana")).toMatchObject({ quien: "staff", capturadoPorNombre: "Ana", fuente: "whatsapp" });
    expect(origenPedido({ ...base, source: "otra" }, null).fuente).toBeNull();
  });

  it("frecuencia en dias, cursor de ranking y formato de procedencia", () => {
    expect(frecuenciaEnDias("2026-12-01T00:00:00Z", "2026-12-11T00:00:00Z", 3)).toBe(5);
    expect(frecuenciaEnDias("2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z", 1)).toBeNull();
    expect(desplazamientoDeCursor(cursorDeRanking(40))).toBe(40);
    expect(desplazamientoDeCursor("00000000-0000-4000-8000-000000000001")).toBe(0);
    expect(desplazamientoDeCursor("o:9999999")).toBe(0);
    expect(esProcedenciaValida("whatsapp_salamanca_express")).toBe(true);
    for (const v of ["Gym", "g", "con espacio", "1gym", "a".repeat(49)]) expect(esProcedenciaValida(v), v).toBe(false);
  });
});

function cliente(i: number, org = ORG): Customer {
  return { id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, organizationId: org, phone: `99900000${String(i).padStart(2, "0")}`, name: `Cliente ${i}`, orderCount: 0 };
}

function pedido(c: Customer, total: number, hace: number, propertyId = SUC_A, status = "entregado"): Order {
  return {
    id: randomUUID(), customerId: c.id, customerName: c.name ?? "x", customerPhone: c.phone, customerAddress: null, customerEmail: null, branch: null, total,
    status, items: [], source: "whatsapp", notes: null, paymentMethod: null, callTranscript: null, callRecordingUrl: null, dedupeFingerprint: null, idempotencyKey: null,
    createdAt: new Date(Date.now() - hace * DIA).toISOString(), assignedRepartidorId: null, estimatedDeliveryAt: null, incidentNote: null,
    organizationId: c.organizationId, propertyId,
  } as Order;
}

describe("repositorio en memoria (paridad con clientes_cartera_v2)", () => {
  function cartera() {
    const repo = new InMemoryRestaurantesRepository();
    repo.seedBranch({ propertyId: SUC_A, organizationId: ORG, name: "Salamanca Express", slug: "salamanca", status: "active", phone: null, address: null, lat: null, lng: null } as never);
    repo.seedBranch({ propertyId: SUC_B, organizationId: ORG, name: "Sandritos", slug: "sandritos", status: "active", phone: null, address: null, lat: null, lng: null } as never);
    const [c1, c2, c3] = [cliente(1), cliente(2), cliente(3)];
    const ajeno = cliente(9, OTRA);
    for (const c of [c1, c2, c3, ajeno]) repo.seedCustomer(c);
    repo.seedCustomerProcedencia(c1.id, ["gym", "whatsapp_salamanca_express"]);
    repo.seedCustomerProcedencia(ajeno.id, ["gym"]);
    repo.seedOrder(pedido(c1, 200, 10));
    repo.seedOrder(pedido(c1, 200, 2, SUC_B));
    repo.seedOrder(pedido(c2, 900, 5, SUC_B));
    repo.seedOrder(pedido(c2, 5000, 4, SUC_B, "cancelado"));
    repo.seedOrder(pedido(ajeno, 99999, 1));
    return { repo, c1, c2, c3 };
  }

  it("segmento, ranking por gasto y por pedidos, marcas y paginado por desplazamiento", async () => {
    const { repo } = cartera();
    expect((await repo.listCustomers(ORG, { limit: 50, segmento: "gym" })).customers.map((c) => c.name)).toEqual(["Cliente 1"]);
    expect((await repo.listCustomers(ORG, { limit: 50, segmento: "sin_gym" })).customers.map((c) => c.name)).toEqual(["Cliente 2", "Cliente 3"]);
    const gasto = await repo.listCustomers(ORG, { limit: 50, orden: "gastado" });
    expect(gasto.customers.map((c) => [c.name, c.totalGastado, c.pedidosVigentes])).toEqual([["Cliente 2", 900, 1], ["Cliente 1", 400, 2], ["Cliente 3", 0, 0]]);
    expect(gasto.customers[1]!.marcas).toEqual([
      { propertyId: SUC_A, nombre: "Salamanca Express", pedidos: 1 },
      { propertyId: SUC_B, nombre: "Sandritos", pedidos: 1 },
    ]);
    const p1 = await repo.listCustomers(ORG, { limit: 1, orden: "pedidos" });
    expect(p1.customers.map((c) => c.name)).toEqual(["Cliente 1"]);
    const p2 = await repo.listCustomers(ORG, { limit: 1, orden: "pedidos", cursor: p1.nextCursor! });
    expect(p2.customers.map((c) => c.name)).toEqual(["Cliente 2"]);
  });

  it("metricas de la ficha y facetas, sin la otra organizacion", async () => {
    const { repo, c1 } = cartera();
    expect(await repo.getCustomerMetricas(ORG, c1.id)).toMatchObject({ pedidos: 2, totalGastado: 400, ticketPromedio: 200, frecuenciaDias: 8, procedencia: ["gym", "whatsapp_salamanca_express"] });
    expect(await repo.getCustomerMetricas(OTRA, c1.id)).toBeNull();
    expect(await repo.listProcedenciasCartera(ORG)).toEqual({ disponible: true, procedencias: [{ valor: "gym", clientes: 1 }, { valor: "whatsapp_salamanca_express", clientes: 1 }] });
  });
});

describe("repositorio Postgres", () => {
  it("cartera v2: manda los filtros nuevos, mapea marcas y devuelve cursor de ranking", async () => {
    const llamadas: unknown[][] = [];
    const s = new AbortAwareFakeSession([
      {
        match: /restaurantes\.clientes_cartera_v2/i,
        respond: () => [
          { customer_id: "00000000-0000-4000-8000-000000000001", phone: "9990000001", name: "Ana", order_count: 2, last_order_at: new Date("2026-12-01T00:00:00Z"), tier: "GOLD", procedencia: ["gym"], total_gastado: "400.00", pedidos_vigentes: 2, marcas: [{ propertyId: SUC_A, nombre: "Salamanca Express", pedidos: 2 }] },
          { customer_id: "00000000-0000-4000-8000-000000000002", phone: "9990000002", name: "Beto", order_count: 1, last_order_at: null, tier: null, procedencia: null, total_gastado: 0, pedidos_vigentes: 0, marcas: [] },
        ],
      },
    ]);
    const original = s.query.bind(s);
    s.query = (async (sql: string, params?: unknown[]) => {
      if (/clientes_cartera_v2/.test(sql)) llamadas.push(params ?? []);
      return original(sql, params);
    }) as typeof s.query;
    const page = await new PostgresRestaurantesRepository(s).listCustomers(ORG, { limit: 1, orden: "gastado", segmento: "gym", cursor: "o:20" });
    expect(llamadas[0]).toEqual([ORG, null, null, null, null, null, null, "gym", "gastado", 2, null, 20]);
    expect(page.customers[0]).toMatchObject({ name: "Ana", procedencia: ["gym"], totalGastado: 400, pedidosVigentes: 2, marcas: [{ propertyId: SUC_A, nombre: "Salamanca Express", pedidos: 2 }] });
    expect(page.nextCursor).toBe("o:21");
  });

  it("sin la 118 y con un filtro suyo: lista vacia y filtrosDisponibles false; la sesion sigue utilizable", async () => {
    const s = new AbortAwareFakeSession([
      { match: /restaurantes\.clientes_cartera_v2/i, respond: () => pgError("42883", "function restaurantes.clientes_cartera_v2 does not exist") },
      { match: /select 1 as siguiente/i, respond: () => [{ ok: true }] },
    ]);
    const page = await new PostgresRestaurantesRepository(s).listCustomers(ORG, { limit: 30, procedencia: "gym" });
    expect(page).toEqual({ customers: [], nextCursor: null, filtrosDisponibles: false });
    await expect(s.query("select 1 as siguiente")).resolves.toEqual({ rows: [{ ok: true }] });
  });

  it("sin la 118 y sin filtros suyos: cae a la cartera de la 054", async () => {
    const s = new AbortAwareFakeSession([
      { match: /restaurantes\.clientes_cartera_v2/i, respond: () => pgError("42883", "function restaurantes.clientes_cartera_v2 does not exist") },
      { match: /restaurantes\.clientes_cartera\(/i, respond: () => [{ customer_id: "00000000-0000-4000-8000-000000000001", phone: "9990000001", name: "Ana", order_count: 2, last_order_at: null, tier: "BLUE" }] },
    ]);
    const page = await new PostgresRestaurantesRepository(s).listCustomers(ORG, { limit: 30 });
    expect(page.filtrosDisponibles).toBe(true);
    expect(page.customers).toEqual([{ id: "00000000-0000-4000-8000-000000000001", organizationId: ORG, phone: "9990000001", name: "Ana", orderCount: 2, tier: "BLUE", lastOrderAt: null }]);
  });

  it("un error que no es de base sin migrar se repropaga", async () => {
    const s = new AbortAwareFakeSession([{ match: /restaurantes\.clientes_cartera_v2/i, respond: () => pgError("57014", "canceling statement due to statement timeout") }]);
    await expect(new PostgresRestaurantesRepository(s).listCustomers(ORG, { limit: 30 })).rejects.toMatchObject({ code: "57014" });
  });

  it("facetas sin la columna: disponible false", async () => {
    const s = new AbortAwareFakeSession([{ match: /unnest\(c\.procedencia\)/i, respond: () => pgError("42703", 'column "procedencia" does not exist') }]);
    expect(await new PostgresRestaurantesRepository(s).listProcedenciasCartera(ORG)).toEqual({ disponible: false });
  });

  it("metricas: cifras de los pedidos y procedencia no disponible sin la 118", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const s = new AbortAwareFakeSession([
      { match: /select id, organization_id, phone, name, order_count from restaurantes\.customers/i, respond: () => [{ id, organization_id: ORG, phone: "9990000001", name: "Ana", order_count: 3 }] },
      { match: /count\(\*\) as pedidos, coalesce\(sum/i, respond: () => [{ pedidos: "3", gastado: "750.50", primera: new Date("2026-12-01T00:00:00Z"), ultima: new Date("2026-12-11T00:00:00Z") }] },
      { match: /group by o\.property_id/i, respond: () => [{ property_id: SUC_A, nombre: "Salamanca Express", pedidos: "3" }] },
      { match: /select procedencia from restaurantes\.customers/i, respond: () => pgError("42703", 'column "procedencia" does not exist') },
    ]);
    expect(await new PostgresRestaurantesRepository(s).getCustomerMetricas(ORG, id)).toEqual({
      pedidos: 3, totalGastado: 750.5, ticketPromedio: 250.17, primeraCompra: "2026-12-01T00:00:00.000Z", ultimaCompra: "2026-12-11T00:00:00.000Z", frecuenciaDias: 5,
      marcas: [{ propertyId: SUC_A, nombre: "Salamanca Express", pedidos: 3 }], procedencia: null, procedenciaDisponible: false,
    });
  });

  it("origen: sin las columnas de la 090 ni la tabla de eventos, sale de la fuente", async () => {
    const orderId = "00000000-0000-4000-8000-0000000000aa";
    const s = new AbortAwareFakeSession([
      { match: /select source, created_at, capturado_por, canal_captura/i, respond: () => pgError("42703", 'column "capturado_por" does not exist') },
      { match: /select source, created_at from restaurantes\.orders/i, respond: () => [{ source: "voice", created_at: new Date("2026-12-14T15:00:00Z") }] },
      { match: /from restaurantes\.order_status_events/i, respond: () => pgError("42P01", 'relation "restaurantes.order_status_events" does not exist') },
    ]);
    expect(await new PostgresRestaurantesRepository(s).getOrderOrigen(ORG, orderId)).toEqual({
      source: "voice", createdAt: "2026-12-14T15:00:00.000Z", capturadoPor: null, canalCaptura: null, primerActor: null, importado: false,
    });
  });

  it("origen: importacion historica por el motivo del primer evento", async () => {
    const orderId = "00000000-0000-4000-8000-0000000000ab";
    const s = new AbortAwareFakeSession([
      { match: /select source, created_at, capturado_por, canal_captura/i, respond: () => [{ source: "whatsapp", created_at: "2025-03-01T18:00:00Z", capturado_por: null, canal_captura: null }] },
      { match: /from restaurantes\.order_status_events/i, respond: () => [{ actor: "sistema", motivo: "importacion_historica" }] },
    ]);
    const datos = await new PostgresRestaurantesRepository(s).getOrderOrigen(ORG, orderId);
    expect(datos && clasificarOrigenPedido(datos)).toBe("importacion");
  });
});
