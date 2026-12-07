// OrderHub como OTRO proveedor de la misma salida de comandas: mismo outbox, mismos reintentos, misma captura manual.
// Todo con `fetch` inyectado: ninguna prueba toca la red.
import { describe, expect, it, vi } from "vitest";
import { createOrder } from "../src/orders.ts";
import { FakeSoftRestaurantAdapter, SoftRestaurantNoConfiguradoPort } from "../src/softrestaurant/fake-adapter.ts";
import { MapaProductoCodigo, RESOLVER_SIN_CODIGOS } from "../src/softrestaurant/catalog-map.ts";
import { InMemoryComandaOutboxStore } from "../src/softrestaurant/outbox-memory-store.ts";
import { crearResolverSucursalPos, drenarComandas, encolarComandaParaPedido, type DepsComandaPos } from "../src/softrestaurant/outbox-service.ts";
import { PosPortEnrutado, ProveedorOrderHub, type ConfigOrderHubSucursal, type EventoEnvioOrderHub } from "../src/softrestaurant/orderhub/index.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const TOKEN = "token-de-prueba-no-es-un-secreto";
const POS_OK = JSON.stringify({ ordersResponse: [{ id: 777 }], totalOrdersOk: 1, totalOrdensFaile: 0 });
const T0 = new Date("2026-09-30T18:00:00.000Z");

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function preparar(op: { activa?: boolean; mapear?: boolean; respuestas?: (Response | Error)[]; base?: "no_configurado" | "fake"; sinConfig?: boolean; configLanza?: boolean } = {}) {
  const fx = buildRestaurantFixture();
  const order = await createOrder(fx.repo, {
    organizationId: fx.organizationId,
    branchSlug: "fco-montejo",
    customerName: "Deb Ruiz",
    customerPhone: "9990001111",
    customerAddress: "Calle 80 #30 x 5 y 7, Centro",
    paymentMethod: "efectivo",
    items: [{ productId: fx.products.cocaCola, requestedQuantity: 2 }],
    source: "whatsapp",
  });
  let reloj = T0;
  const ahora = () => reloj;
  const store = new InMemoryComandaOutboxStore({ ahora });
  store.ponerModo(fx.organizationId, "activo");
  const cola = [...(op.respuestas ?? [json(200, { success: true, logId: "log-1", posResponse: POS_OK })])];
  const fetchFalso = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = cola.shift();
    if (!r) throw new Error("fetch de prueba: sin mas respuestas");
    if (r instanceof Error) throw r;
    return r;
  });
  const config: ConfigOrderHubSucursal = {
    organizationId: fx.organizationId,
    propertyId: fx.propertyId,
    branchCode: "MX00025",
    keyXpedidos: "llave-de-prueba",
    token: TOKEN,
    payformIds: { efectivo: 9, tarjeta: 3 },
    activa: op.activa ?? true,
  };
  const eventos: EventoEnvioOrderHub[] = [];
  const proveedor = new ProveedorOrderHub({
    leerConfig: async (propertyId) => {
      if (op.configLanza) throw new Error("base caida");
      return op.sinConfig || propertyId !== fx.propertyId ? null : config;
    },
    leerMapa: async () => new Map(op.mapear === false ? [] : [[`${fx.products.cocaCola}|`, 4001]]),
    cliente: { fetch: fetchFalso as unknown as typeof fetch, esperar: async () => undefined },
    registrar: async (e) => {
      eventos.push(e);
    },
    ahora,
  });
  const fake = new FakeSoftRestaurantAdapter({ ahora });
  const port = new PosPortEnrutado(op.base === "fake" ? fake : new SoftRestaurantNoConfiguradoPort(ahora), proveedor);
  const alertar = vi.fn(async () => undefined);
  const deps: DepsComandaPos = {
    store,
    port,
    resolverCodigos: op.base === "fake" ? new MapaProductoCodigo([{ productId: fx.products.cocaCola, codigo: "FAKE-003" }]) : RESOLVER_SIN_CODIGOS,
    resolverSucursal: crearResolverSucursalPos(op.base === "fake" ? { [fx.propertyId]: "T2" } : {}),
    ahora,
    alertar,
    politica: { maxIntentos: 3, baseMs: 30_000, maxMs: 900_000, leaseMs: 120_000 },
  };
  return {
    fx, order, store, deps, alertar, fetchFalso, eventos, fake, port,
    avanzar: (ms: number) => { reloj = new Date(reloj.getTime() + ms); },
    drenar: () => drenarComandas({ port, abrirUnidad: async (fn) => fn({ store, alertar }), politica: deps.politica, ahora }),
  };
}

describe("PosPortEnrutado + ProveedorOrderHub", () => {
  it("es un adaptador real y delega lo que OrderHub no ofrece al puerto base", async () => {
    const t = await preparar();
    expect(t.port.esReal).toBe(true);
    expect(t.port.nombre).toContain("orderhub");
    expect((await t.port.salud()).ok).toBe(false);
  });

  it("sucursal con OrderHub activo: el pedido llega al POS aunque no tenga clave T# ni codigos de SoftRestaurant, y la comanda queda confirmada", async () => {
    const t = await preparar();
    const r = await encolarComandaParaPedido(t.deps, { order: t.order, tipo: "domicilio" });
    expect(r.fila).toMatchObject({ estado: "confirmada", folio: "777" });
    expect(t.fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = t.fetchFalso.mock.calls[0]!;
    expect(String(url)).toBe("https://orderhub.xetuxbi.com/api/public/xpedidos/send?branch_code=MX00025");
    const cuerpo = JSON.parse(String(init!.body));
    expect(cuerpo.external_order_id).toBe(`ATI-${t.order.id}`);
    expect(cuerpo.orders[0].body).toEqual([expect.objectContaining({ product: { id: 4001, name: expect.any(String) }, quantity: 2 })]);
    expect(cuerpo.orders[0].payment).toMatchObject({ id: 9, type: "cash", amount: t.order.total });
    expect(cuerpo.orders[0].customer).toMatchObject({ firstName: "Deb", lastName: "Ruiz", phone: "9990001111" });
    expect(cuerpo.orders[0].comments).toContain("A DOMICILIO");
    expect(t.eventos).toEqual([{ organizationId: t.fx.organizationId, propertyId: t.fx.propertyId, orderId: t.order.id, estado: "aceptado", httpStatus: 200, logId: "log-1", posId: "777", detalle: null }]);
    expect(t.alertar).not.toHaveBeenCalled();
  });

  it("409 duplicado cuenta como ya enviado: confirmada con el folio corto que el POS ya tiene, sin alerta", async () => {
    const t = await preparar({ respuestas: [json(409, { success: false, duplicate: true, originalStatus: "success" })] });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila?.estado).toBe("confirmada");
    expect(r.fila?.folio).toBeTruthy();
    expect(t.eventos[0]).toMatchObject({ estado: "duplicado", httpStatus: 409 });
    expect(t.alertar).not.toHaveBeenCalled();
  });

  it("409 duplicado de un envio original que NO fue exitoso va a captura manual con aviso (no se da por entregado)", async () => {
    const t = await preparar({ respuestas: [json(409, { success: false, duplicate: true, originalStatus: "error" })] });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila?.estado).toBe("captura_manual");
    expect(t.alertar).toHaveBeenCalledTimes(1);
  });

  it("producto sin mapear: NO se envia nada, va a captura manual y se avisa al personal", async () => {
    const t = await preparar({ mapear: false });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(t.fetchFalso).not.toHaveBeenCalled();
    expect(r.fila).toMatchObject({ estado: "captura_manual", folio: null, ultimoError: "rechazada:producto_inexistente" });
    expect(t.alertar).toHaveBeenCalledTimes(1);
    expect(t.eventos[0]).toMatchObject({ estado: "no_enviado", httpStatus: null, detalle: "producto_sin_mapear" });
  });

  it("422 del POS: no se reintenta y se avisa", async () => {
    const t = await preparar({ respuestas: [json(422, { success: false, missingProductIds: [4001], missingAdditionalIds: [] })] });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila?.estado).toBe("captura_manual");
    expect(t.fetchFalso).toHaveBeenCalledTimes(1);
    expect(t.alertar).toHaveBeenCalledTimes(1);
    expect((await t.drenar()).reclamadas).toBe(0);
  });

  it("504: queda fallida con espera y la cola la reenvia con el MISMO id externo; despues confirma", async () => {
    const t = await preparar({ respuestas: [json(504, {}), json(504, {}), json(200, { success: true, logId: "log-2", posResponse: POS_OK })] });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila).toMatchObject({ estado: "fallida", ultimoError: "no_disponible:http_5xx" });
    expect(r.agente).toMatchObject({ estado: "pendiente_de_confirmar", folio: null });
    t.avanzar(31_000);
    expect(await t.drenar()).toMatchObject({ reclamadas: 1, confirmadas: 1 });
    const ids = t.fetchFalso.mock.calls.map((c) => JSON.parse(String(c[1]!.body)).external_order_id);
    expect(new Set(ids).size).toBe(1);
    expect(t.eventos.map((e) => e.estado)).toEqual(["no_disponible", "aceptado"]);
  });

  it("sucursal con OrderHub INACTIVO o sin configuracion: no se llama a OrderHub y la comanda sigue el camino de siempre", async () => {
    for (const op of [{ activa: false }, { sinConfig: true }]) {
      const t = await preparar(op);
      const r = await encolarComandaParaPedido(t.deps, { order: t.order });
      expect(t.fetchFalso).not.toHaveBeenCalled();
      // Sin T# ni codigos de SoftRestaurant: la validacion de siempre la manda a captura manual.
      expect(r.fila).toMatchObject({ estado: "captura_manual", ultimoError: "rechazada:sucursal_sin_codigo_pos" });
      expect(t.eventos).toEqual([]);
    }
  });

  it("con otro adaptador de base, una sucursal sin OrderHub sigue yendo a ese adaptador", async () => {
    const t = await preparar({ sinConfig: true, base: "fake" });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila?.estado).toBe("confirmada");
    expect(t.fetchFalso).not.toHaveBeenCalled();
  });

  it("si no se puede leer la configuracion, no se envia a ningun lado y se reintenta despues", async () => {
    const t = await preparar({ configLanza: true });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila?.estado).toBe("fallida");
    expect(t.fetchFalso).not.toHaveBeenCalled();
  });

  it("el token no aparece en la fila del outbox, en la bitacora ni en lo que se imprime", async () => {
    const t = await preparar({ respuestas: [json(401, { success: false, message: `Bearer ${TOKEN} invalido` })] });
    const salida: string[] = [];
    for (const m of ["error", "warn", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { salida.push(a.map(String).join(" ")); });
    const r = await encolarComandaParaPedido(t.deps, { order: t.order });
    expect(r.fila?.estado).toBe("captura_manual");
    expect(JSON.stringify(t.store.todas())).not.toContain(TOKEN);
    expect(JSON.stringify(t.eventos)).not.toContain(TOKEN);
    expect(salida.join("\n")).not.toContain(TOKEN);
  });

  it("una falla al escribir la bitacora no cambia el resultado del envio", async () => {
    const t = await preparar();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const proveedor = new ProveedorOrderHub({
      leerConfig: async () => ({ organizationId: t.fx.organizationId, propertyId: t.fx.propertyId, branchCode: "MX00025", keyXpedidos: "k", token: TOKEN, payformIds: { efectivo: 9, tarjeta: 3 }, activa: true }),
      leerMapa: async () => new Map([[`${t.fx.products.cocaCola}|`, 4001]]),
      cliente: { fetch: t.fetchFalso as unknown as typeof fetch },
      registrar: async () => { throw new Error("bitacora caida"); },
    });
    const r = await encolarComandaParaPedido({ ...t.deps, port: new PosPortEnrutado(new SoftRestaurantNoConfiguradoPort(), proveedor) }, { order: t.order });
    expect(r.fila?.estado).toBe("confirmada");
  });
});
