// POS Xetux por «OrderHub · Xpedidos»: rutas de configuracion por sucursal, importador de catalogo, mapeo, bitacora y el envio
// de punta a punta por el outbox existente. HTTP real (app.request) sobre repos en memoria y `fetch` INYECTADO: ninguna prueba
// toca orderhub.xetuxbi.com ni apiservices.xetuxcloud.com. RLS/GRANT: scripts/verify-restaurantes-pos-orderhub/.
import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { InMemoryComandaOutboxStore, InMemoryPosOrderHubStore } from "@atiende/domain-restaurantes/softrestaurant";
import { construirPosOrderHub, construirPosOrderHubProduccion } from "../src/pos-orderhub/index.ts";
import { buildTestDeps, jsonRequestInit } from "./fixtures.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

// Valor de prueba generado en cada corrida: no es una credencial.
const TOKEN = `tok_${randomBytes(12).toString("hex")}`;
const LLAVE = randomBytes(32);
const POS_OK = JSON.stringify({ ordersResponse: [{ id: 555 }], totalOrdersOk: 1, totalOrdensFaile: 0 });

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fetchFalso(responder: (url: URL, init: RequestInit) => Response) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => responder(new URL(String(url)), init ?? {}));
}

async function contextoAdmin(opciones: { conLlave?: boolean; storeDisponible?: boolean; responder?: (url: URL, init: RequestInit) => Response } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const store = new InMemoryPosOrderHubStore({ disponible: opciones.storeDisponible !== false });
  const f = fetchFalso(opciones.responder ?? (() => json(500, {})));
  const armado = construirPosOrderHub({ llave: LLAVE, engine: ctx.deps.engine, fetch: f as unknown as typeof fetch, storeFor: () => store });
  const deps: AppDeps = opciones.conLlave === false ? ctx.deps : { ...ctx.deps, posOrderHub: armado.deps, softRestaurantPort: armado.port };
  const app = buildApp(deps);
  const base = `/v1/restaurantes/${ctx.propertyIdA}/admin/pos/orderhub/sucursales/${ctx.propertyIdA}`;
  const CONFIG = { branchCode: "MX00025", keyXpedidos: "llave-xpedidos-0001", token: TOKEN, payformIds: { efectivo: 9, tarjeta: 3 }, activa: false };
  return { ctx, store, f, app, base, CONFIG };
}

describe("rutas de configuracion de OrderHub por sucursal", () => {
  it("sin POS_CREDENTIALS_KEY: 503 honesto y no se guarda nada", async () => {
    const t = await contextoAdmin({ conLlave: false });
    expect((await t.app.request(t.base, authedGet(t.ctx.staff.owner.token))).status).toBe(503);
    const put = await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, t.CONFIG, "PUT"));
    expect(put.status).toBe(503);
    expect(await put.text()).toContain("POS_CREDENTIALS_KEY");
    expect(await t.store.leerSucursalParaSistema(t.ctx.propertyIdA)).toBeNull();
  });

  it("sin configuracion: apagado por omision", async () => {
    const t = await contextoAdmin();
    const res = await t.app.request(t.base, authedGet(t.ctx.staff.owner.token));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ disponible: true, config: null });
  });

  it("el owner guarda la configuracion: el token se guarda cifrado y NUNCA regresa en la respuesta", async () => {
    const t = await contextoAdmin();
    const put = await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, t.CONFIG, "PUT"));
    expect(put.status).toBe(200);
    expect(put.headers.get("cache-control")).toBe("no-store");
    const texto = await put.text();
    expect(texto).not.toContain(TOKEN);
    expect(texto).not.toContain("llave-xpedidos-0001");
    expect(JSON.parse(texto).config).toMatchObject({ branchCode: "MX00025", tieneToken: true, tieneKeyXpedidos: true, keyXpedidosTerminacion: "0001", payformEfectivo: 9, payformTarjeta: 3, activa: false });
    const guardada = await t.store.leerSucursalParaSistema(t.ctx.propertyIdA);
    expect(guardada?.tokenCifrado).toMatch(/^v1\./);
    expect(guardada?.tokenCifrado).not.toContain(TOKEN);
    const get = await t.app.request(t.base, authedGet(t.ctx.staff.admin.token));
    expect(await get.text()).not.toContain(TOKEN);
    // La bitacora de auditoria registra el cambio sin el secreto.
    const auditoria = JSON.stringify(await t.ctx.restaurantesRepo.listAuditoria(t.ctx.organizationId, {}, { limit: 50, offset: 0 }));
    expect(auditoria).toContain("pos_orderhub.config");
    expect(auditoria).not.toContain(TOKEN);
  });

  it("guardar sin token conserva el anterior y permite activar; activar sin token responde 409", async () => {
    const t = await contextoAdmin();
    const sinToken = { ...t.CONFIG, token: undefined, activa: true };
    expect((await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, sinToken, "PUT"))).status).toBe(409);
    expect((await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, t.CONFIG, "PUT"))).status).toBe(200);
    const activar = await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, sinToken, "PUT"));
    expect(activar.status).toBe(200);
    expect(((await activar.json()) as { config: { activa: boolean; tieneToken: boolean } }).config).toMatchObject({ activa: true, tieneToken: true });
  });

  it("valida la entrada: branch_code, ids de forma de pago y token", async () => {
    const t = await contextoAdmin();
    for (const malo of [{ ...t.CONFIG, branchCode: "MX 25/../x" }, { ...t.CONFIG, payformIds: { efectivo: 0, tarjeta: 3 } }, { ...t.CONFIG, token: "con espacio" }, { ...t.CONFIG, activa: "si" }]) {
      expect((await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, malo, "PUT"))).status).toBe(400);
    }
  });

  it("staff, repartidor y otra organizacion no leen ni cambian la configuracion; un admin acotado no toca otra sucursal", async () => {
    const t = await contextoAdmin();
    expect((await t.app.request(t.base, authedJson(t.ctx.staff.staffSucursalA.token, t.CONFIG, "PUT"))).status).toBe(403);
    expect((await t.app.request(t.base, authedGet(t.ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await t.app.request(t.base, authedJson(t.ctx.staff.repartidor.token, t.CONFIG, "PUT"))).status).toBe(403);
    expect([403, 404]).toContain((await t.app.request(t.base, authedJson(t.ctx.staff.otroOrgOwner.token, t.CONFIG, "PUT"))).status);
    const deB = `/v1/restaurantes/${t.ctx.propertyIdA}/admin/pos/orderhub/sucursales/${t.ctx.propertyIdB}`;
    expect((await t.app.request(deB, authedJson(t.ctx.staff.adminSucursalA.token, t.CONFIG, "PUT"))).status).toBe(403);
    expect(await t.store.leerSucursalParaSistema(t.ctx.propertyIdA)).toBeNull();
    expect(await t.store.leerSucursalParaSistema(t.ctx.propertyIdB)).toBeNull();
  });

  it("base sin la migracion 108: 200 con disponible=false al leer y 503 al guardar", async () => {
    const t = await contextoAdmin({ storeDisponible: false });
    const get = await t.app.request(t.base, authedGet(t.ctx.staff.owner.token));
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ disponible: false, config: null });
    expect((await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, t.CONFIG, "PUT"))).status).toBe(503);
  });
});

describe("importador de catalogo y mapeo", () => {
  async function conCatalogo(catalogo: unknown, status = 200) {
    const t = await contextoAdmin({ responder: () => json(status, catalogo) });
    const catId = randomUUID();
    const taco = randomUUID();
    const agua = randomUUID();
    t.ctx.restaurantesRepo.seedCategory({ id: catId, organizationId: t.ctx.organizationId, name: "Tacos" });
    t.ctx.restaurantesRepo.seedProduct({ id: taco, organizationId: t.ctx.organizationId, categoryId: catId, name: "Taco al Pastor", description: null, searchKeywords: [] });
    t.ctx.restaurantesRepo.seedProduct({ id: agua, organizationId: t.ctx.organizationId, categoryId: catId, name: "Agua de horchata", description: null, searchKeywords: [] });
    await t.app.request(t.base, authedJson(t.ctx.staff.owner.token, t.CONFIG, "PUT"));
    return { ...t, taco, agua };
  }

  it("lee el catalogo con el token de la sucursal, empareja por nombre y deja lo demas para revision manual", async () => {
    const t = await conCatalogo([{ id: 1001, name: "TACO AL PASTOR" }, { id: 1002, name: "Agua Horchata 1L" }, { id: 2001, name: "Queso extra", tipo: "adicional" }]);
    const res = await t.app.request(`${t.base}/catalogo/importar`, authedJson(t.ctx.staff.owner.token, {}, "POST"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { emparejados: number; porRevisar: { productId: string; nombre: string }[]; posSinPareja: { id: number; nombre: string }[]; adicionalesEnPos: number };
    expect(body.emparejados).toBe(1);
    expect(body.porRevisar).toEqual([{ productId: t.agua, nombre: "Agua de horchata" }]);
    expect(body.posSinPareja).toEqual([{ id: 1002, nombre: "Agua Horchata 1L" }]);
    expect(body.adicionalesEnPos).toBe(1);
    const [url, init] = t.f.mock.calls[0]!;
    expect(String(url)).toBe("https://apiservices.xetuxcloud.com/api/runtime/getItemsCatalog?branch_code=MX00025");
    expect(new Headers(init!.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);

    const mapa = (await (await t.app.request(`${t.base}/mapa`, authedGet(t.ctx.staff.staffSucursalA.token))).json()) as { filas: { productId: string; posItemId: number | null; estado: string }[] };
    expect(mapa.filas).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: t.taco, posItemId: 1001, estado: "emparejado", origen: "importado" }),
      expect.objectContaining({ productId: t.agua, posItemId: null, estado: "por_revisar" }),
    ]));
  });

  it("la revision manual fija el id del POS y una nueva importacion no la pisa", async () => {
    const t = await conCatalogo([{ id: 1001, name: "Taco al pastor" }, { id: 1002, name: "Agua de horchata" }]);
    const put = await t.app.request(`${t.base}/mapa`, authedJson(t.ctx.staff.owner.token, { filas: [{ productId: t.agua, posItemId: 9009, posNombre: "Horchata" }] }, "PUT"));
    expect(put.status).toBe(200);
    await t.app.request(`${t.base}/catalogo/importar`, authedJson(t.ctx.staff.owner.token, {}, "POST"));
    const sistema = await t.store.leerMapaParaSistema(t.ctx.propertyIdA);
    expect(sistema).toEqual(expect.arrayContaining([{ productId: t.agua, variante: "", posItemId: 9009 }, { productId: t.taco, variante: "", posItemId: 1001 }]));
  });

  it("el mapeo manual rechaza productos de otra organizacion y solo lo cambia owner/admin", async () => {
    const t = await conCatalogo([]);
    expect((await t.app.request(`${t.base}/mapa`, authedJson(t.ctx.staff.owner.token, { filas: [{ productId: randomUUID(), posItemId: 1 }] }, "PUT"))).status).toBe(400);
    expect((await t.app.request(`${t.base}/mapa`, authedJson(t.ctx.staff.staffSucursalA.token, { filas: [{ productId: t.taco, posItemId: 1 }] }, "PUT"))).status).toBe(403);
    expect((await t.app.request(`${t.base}/catalogo/importar`, authedJson(t.ctx.staff.staffSucursalA.token, {}, "POST"))).status).toBe(403);
  });

  it("catalogo inalcanzable o con formato desconocido: 502 honesto, sin el token y sin escribir el mapa", async () => {
    const caido = await conCatalogo({}, 401);
    const r1 = await caido.app.request(`${caido.base}/catalogo/importar`, authedJson(caido.ctx.staff.owner.token, {}, "POST"));
    expect(r1.status).toBe(502);
    expect(await r1.text()).not.toContain(TOKEN);
    const raro = await conCatalogo({ algo: "distinto" });
    const r2 = await raro.app.request(`${raro.base}/catalogo/importar`, authedJson(raro.ctx.staff.owner.token, {}, "POST"));
    expect(r2.status).toBe(502);
    expect(((await r2.json()) as { llaves: string[] }).llaves).toEqual(["algo"]);
    expect(await raro.store.leerMapaParaSistema(raro.ctx.propertyIdA)).toEqual([]);
  });

  it("sin configuracion de la sucursal no hay nada que importar (409) y no se llama a la red", async () => {
    const t = await contextoAdmin();
    expect((await t.app.request(`${t.base}/catalogo/importar`, authedJson(t.ctx.staff.owner.token, {}, "POST"))).status).toBe(409);
    expect(t.f).not.toHaveBeenCalled();
  });
});

describe("pedido de punta a punta por el outbox con OrderHub", () => {
  async function setup(op: { activa: boolean; mapear?: boolean }) {
    const base = await buildTestDeps();
    const outbox = new InMemoryComandaOutboxStore();
    outbox.ponerModo(base.organizationId, "activo");
    const store = new InMemoryPosOrderHubStore();
    const f = fetchFalso(() => json(200, { success: true, logId: "log-e2e", posResponse: POS_OK }));
    const armado = construirPosOrderHub({ llave: LLAVE, engine: base.deps.engine, fetch: f as unknown as typeof fetch, storeFor: () => store });
    await store.guardarSucursal(base.organizationId, base.propertyId, {
      branchCode: "MX00025",
      keyXpedidos: "llave-xpedidos-0001",
      tokenCifrado: armado.deps.cifrarToken(TOKEN, base.organizationId, base.propertyId),
      payformEfectivo: 9,
      payformTarjeta: 3,
      activa: op.activa,
    });
    if (op.mapear !== false) await store.guardarMapa(base.organizationId, base.propertyId, [{ productId: base.products.cocaCola!, posItemId: 4001, posNombre: "Coca" }], "manual");
    const app = buildApp({ ...base.deps, softRestaurantStore: () => outbox, softRestaurantPort: armado.port, posOrderHub: armado.deps });
    const crear = () =>
      app.request(
        "/v1/restaurantes/los-taquitos-de-pm/orders",
        jsonRequestInit(
          { branch_slug: "fco-montejo", customer_name: "Cliente Voz", customer_phone: "9991234567", customer_address: "Calle 10 x 5 y 7", items: [{ product_id: base.products.cocaCola, requested_quantity: 2 }], source: "voice", payment_method: "efectivo" },
          { "x-atiende-tool-secret": "test-voice-tool-secret" },
        ),
      );
    return { base, outbox, store, f, crear };
  }

  it("sucursal activa y mapeada: el pedido de voz llega a OrderHub con el token descifrado y queda confirmado y en la bitacora", async () => {
    const t = await setup({ activa: true });
    const res = await t.crear();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { order: { id: string; total: number }; comanda?: { estado: string; folio: string | null } };
    expect(body.comanda).toMatchObject({ estado: "confirmada", folio: "555" });
    expect(t.f).toHaveBeenCalledTimes(1);
    const [url, init] = t.f.mock.calls[0]!;
    expect(String(url)).toBe("https://orderhub.xetuxbi.com/api/public/xpedidos/send?branch_code=MX00025");
    expect(new Headers(init!.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    const cuerpo = JSON.parse(String(init!.body));
    expect(cuerpo).toMatchObject({ keyXpedidos: "llave-xpedidos-0001", external_order_id: `ATI-${body.order.id}`, ordersCount: 1 });
    expect(cuerpo.orders[0].body[0]).toMatchObject({ product: { id: 4001 }, quantity: 2 });
    expect(cuerpo.orders[0].payment).toMatchObject({ id: 9, type: "cash", amount: body.order.total });
    expect(t.store.envios).toEqual([expect.objectContaining({ orderId: body.order.id, estado: "aceptado", httpStatus: 200, logId: "log-e2e", posId: "555" })]);
    expect(JSON.stringify(t.outbox.todas())).not.toContain(TOKEN);
  });

  it("sucursal configurada pero INACTIVA (omision): no se llama a OrderHub", async () => {
    const t = await setup({ activa: false });
    expect((await t.crear()).status).toBe(200);
    expect(t.f).not.toHaveBeenCalled();
    expect(t.store.envios).toEqual([]);
  });

  it("producto sin mapear: el pedido se crea, NO se envia y queda aviso de captura manual para el personal", async () => {
    const t = await setup({ activa: true, mapear: false });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await t.crear();
    expect(res.status).toBe(200);
    expect(t.f).not.toHaveBeenCalled();
    expect(t.outbox.todas()[0]).toMatchObject({ estado: "captura_manual", ultimoError: "rechazada:producto_inexistente" });
    const avisos = await t.base.restaurantesRepo.listStaffOrderNotifications(t.base.organizationId, null);
    expect(avisos.filter((n) => n.eventType === "order.problema")).toHaveLength(1);
    expect(t.store.envios).toEqual([expect.objectContaining({ estado: "no_enviado", detalle: "producto_sin_mapear" })]);
  });
});

describe("construccion de produccion", () => {
  const engine = { withAppSession: async () => { throw new Error("no deberia abrir sesion"); } } as unknown as Parameters<typeof construirPosOrderHubProduccion>[1];

  it("sin POS_CREDENTIALS_KEY queda apagado (undefined): el puerto del POS es el de siempre", () => {
    expect(construirPosOrderHubProduccion({ posCredentialsKey: null }, engine)).toBeUndefined();
    expect(construirPosOrderHubProduccion({}, engine)).toBeUndefined();
  });

  it("una llave mal formada no tumba el arranque: queda apagado y se registra sin el valor", () => {
    const errores: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errores.push(a.map(String).join(" ")); });
    expect(construirPosOrderHubProduccion({ posCredentialsKey: "no-es-una-llave" }, engine)).toBeUndefined();
    expect(errores.join(" ")).toContain("pos_orderhub_llave_invalida");
    expect(errores.join(" ")).not.toContain("no-es-una-llave");
  });

  it("con una llave valida arma el puerto enrutado real", () => {
    const armado = construirPosOrderHubProduccion({ posCredentialsKey: LLAVE.toString("base64") }, engine);
    expect(armado?.port.esReal).toBe(true);
    expect(armado?.port.nombre).toContain("orderhub");
  });
});
