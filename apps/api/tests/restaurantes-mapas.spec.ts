// Mapas, rastreo y buscador global (migracion 112): contratos HTTP, roles, alcance de sucursal, validacion de entradas y base sin migrar.
// Los permisos finos (turno del repartidor, cross-tenant en la base) los prueba scripts/verify-mapas contra Postgres real; aqui el doble en memoria
// solo registra lo que recibe.
import { describe, expect, it } from "vitest";
import { InMemoryMapasRepository, InMemoryPrivacidadRepository, MapasRechazadoError } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { leerPing } from "../src/routes/verticals/restaurantes/mapas.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

async function montar(opciones: { sinRepo?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const mapas = new InMemoryMapasRepository();
  const app = buildApp(opciones.sinRepo ? ctx.deps : { ...ctx.deps, mapasRepo: () => mapas });
  const p = (propertyId: string) => `/v1/restaurantes/${propertyId}`;
  return { ctx, app, mapas, p };
}

const PING = { lat: 20.975, lng: -89.615, precisionM: 12, rumbo: 90, velocidadMps: 8 };

describe("POST repartidor/ubicacion", () => {
  it("el repartidor registra su ubicacion (201) con la organizacion y la sucursal de la ruta; el segundo ping inmediato es 429", async () => {
    const { ctx, app, mapas, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/repartidor/ubicacion`;
    const r = await app.request(url, authedJson(ctx.staff.repartidor.token, PING));
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ resultado: "registrada", siguienteEnS: 10 });
    expect(mapas.ubicaciones[0]).toMatchObject({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, lat: 20.975, lng: -89.615, orderId: null, recordedAt: null });
    const r2 = await app.request(url, authedJson(ctx.staff.repartidor.token, PING));
    expect(r2.status).toBe(429);
    expect(r2.headers.get("retry-after")).toBe("10");
  });

  it("solo el repartidor: staff, owner y anonimo no; otra organizacion tampoco", async () => {
    const { ctx, app, mapas, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/repartidor/ubicacion`;
    expect((await app.request(url, authedJson(ctx.staff.staffSucursalA.token, PING))).status).toBe(403);
    expect((await app.request(url, authedJson(ctx.staff.owner.token, PING))).status).toBe(403);
    expect((await app.request(url, { method: "POST", body: JSON.stringify(PING), headers: { "content-type": "application/json" } })).status).toBe(401);
    expect([403, 404]).toContain((await app.request(url, authedJson(ctx.staff.otroOrgOwner.token, PING))).status);
    expect(mapas.ubicaciones).toHaveLength(0);
  });

  it("la base rechaza (fuera de turno o pedido ajeno): 403 con mensaje claro", async () => {
    const { ctx, app, mapas, p } = await montar();
    mapas.rechazoSiguiente = new MapasRechazadoError("sin_acceso", "x");
    const r = await app.request(`${p(ctx.propertyIdA)}/repartidor/ubicacion`, authedJson(ctx.staff.repartidor.token, PING));
    expect(r.status).toBe(403);
    expect(JSON.stringify(await r.json())).toContain("turno");
  });

  it("cuerpo invalido es 400", async () => {
    const { ctx, app, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/repartidor/ubicacion`;
    for (const malo of [{}, { lat: 20 }, { lat: 0, lng: 0 }, { lat: 91, lng: 0 }, { lat: "20", lng: -89 }, { ...PING, rumbo: 360 }, { ...PING, orderId: "x" }, { ...PING, extra: 1 }, { ...PING, recordedAt: "2020-01-01T00:00:00Z" }]) {
      expect((await app.request(url, authedJson(ctx.staff.repartidor.token, malo))).status).toBe(400);
    }
  });

  it("base sin la 112: 503 honesto; despliegue sin repositorio: 503", async () => {
    const { ctx, app, mapas, p } = await montar();
    mapas.disponible = false;
    expect((await app.request(`${p(ctx.propertyIdA)}/repartidor/ubicacion`, authedJson(ctx.staff.repartidor.token, PING))).status).toBe(503);
    const sin = await montar({ sinRepo: true });
    expect((await sin.app.request(`${sin.p(sin.ctx.propertyIdA)}/repartidor/ubicacion`, authedJson(sin.ctx.staff.repartidor.token, PING))).status).toBe(503);
  });

  it("leerPing: acepta un ping guardado de hace 5 min y normaliza la fecha", () => {
    const ahora = Date.parse("2026-12-14T18:00:00Z");
    expect(leerPing({ lat: 20.9, lng: -89.6, recordedAt: "2026-12-14T11:55:00-06:00" }, ahora).recordedAt).toBe("2026-12-14T17:55:00.000Z");
  });
});

describe("GET admin/mapas/en-vivo", () => {
  it("gestor de la sucursal: 200 con la lectura de ESA sucursal", async () => {
    const { ctx, app, mapas, p } = await montar();
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/mapas/en-vivo`, authedGet(ctx.staff.staffSucursalA.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: true, propertyId: ctx.propertyIdA, pedidos: [], repartidores: [] });
    expect(mapas.llamadas.at(-1)).toMatchObject({ metodo: "operacionEnVivo", organizationId: ctx.organizationId, args: [ctx.propertyIdA] });
  });

  it("staff de otra sucursal, repartidor, otra organizacion y anonimo: sin acceso", async () => {
    const { ctx, app, mapas, p } = await montar();
    expect((await app.request(`${p(ctx.propertyIdB)}/admin/mapas/en-vivo`, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/en-vivo`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect([403, 404]).toContain((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/en-vivo`, authedGet(ctx.staff.otroOrgOwner.token))).status);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/en-vivo`)).status).toBe(401);
    expect(mapas.llamadas).toHaveLength(0);
  });

  it("base sin la 112: 200 con disponible:false (nunca un 500)", async () => {
    const { ctx, app, mapas, p } = await montar();
    mapas.disponible = false;
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/mapas/en-vivo`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: false });
  });
});

describe("GET admin/mapas/resumen", () => {
  it("sucursal por omision; alcance=cuenta pide todas las sucursales visibles (null); los promedios sin muestra viajan como null", async () => {
    const { ctx, app, mapas, p } = await montar();
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/mapas/resumen`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as Record<string, unknown>;
    expect(cuerpo).toMatchObject({ disponible: true, alcance: "sucursal", sucursales: [ctx.propertyIdA], tiempoPromedioEntregaMin: null, tiempoPromedioTotalMin: null });
    await app.request(`${p(ctx.propertyIdA)}/admin/mapas/resumen?alcance=cuenta`, authedGet(ctx.staff.owner.token));
    expect(mapas.llamadas.at(-1)).toMatchObject({ metodo: "resumenEnVivo", args: [null] });
  });

  it("la venta del dia solo viaja a owner/admin; el staff recibe el resto igual", async () => {
    const { ctx, app, p } = await montar();
    const leer = async (token: string) => (await (await app.request(`${p(ctx.propertyIdA)}/admin/mapas/resumen`, authedGet(token))).json()) as Record<string, unknown>;
    const { ventaEntregadaHoyCentavos, ventaEnCaminoCentavos, generadoAt: _a, ...resto } = await leer(ctx.staff.owner.token);
    expect([typeof ventaEntregadaHoyCentavos, typeof ventaEnCaminoCentavos]).toEqual(["number", "number"]);
    const { generadoAt: _b, ...delStaff } = await leer(ctx.staff.staffSucursalA.token);
    expect(delStaff).toEqual(resto);
  });

  it("alcance invalido 400; repartidor 403; la base niega una sucursal fuera del alcance: 403", async () => {
    const { ctx, app, mapas, p } = await montar();
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/resumen?alcance=todo`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/resumen`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    mapas.rechazoSiguiente = new MapasRechazadoError("sin_acceso", "x");
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/resumen`, authedGet(ctx.staff.owner.token))).status).toBe(403);
  });
});

describe("GET admin/mapas/carga-cocina (114)", () => {
  it("sin historial: capacidadP90 null (no se inventa); con historial viaja el p90; base sin la 114: disponible false", async () => {
    const { ctx, app, mapas, p } = await montar();
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/mapas/carga-cocina`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: true, capacidadP90: null });
    expect(mapas.llamadas.at(-1)).toMatchObject({ metodo: "cargaCocina", args: [ctx.propertyIdA] });
    mapas.carga = { abiertos: 6, capacidadP90: 9, muestras: 30, horaLocal: 14, generadoAt: "x" };
    expect(await (await app.request(`${p(ctx.propertyIdA)}/admin/mapas/carga-cocina`, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ abiertos: 6, capacidadP90: 9 });
    mapas.disponible = false;
    expect(await (await app.request(`${p(ctx.propertyIdA)}/admin/mapas/carga-cocina`, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
  });

  it("repartidor 403; la base niega la sucursal: 403", async () => {
    const { ctx, app, mapas, p } = await montar();
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/carga-cocina`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    mapas.rechazoSiguiente = new MapasRechazadoError("sin_acceso", "x");
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/carga-cocina`, authedGet(ctx.staff.owner.token))).status).toBe(403);
  });
});

describe("GET admin/mapas/pedidos/:orderId/linea-de-tiempo", () => {
  it("200 con la linea de tiempo; pedido inexistente 404; id invalido 400", async () => {
    const { ctx, app, mapas, p } = await montar();
    const orderId = "00000000-0000-4000-8000-0000000000c3";
    mapas.lineas.set(orderId, {
      orderId, numero: 12, propertyId: ctx.propertyIdA, estado: "entregado", canal: "domicilio", createdAt: "2026-12-14T17:00:00Z", listoAt: null,
      salioAt: "2026-12-14T17:30:00Z", deliveredAt: "2026-12-14T17:50:00Z", estimatedDeliveryAt: null, origen: null,
      destino: { lat: 20.98, lng: -89.62, fuente: "cliente_ubicacion" }, repartidor: null, eventos: [],
    });
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/mapas/pedidos/${orderId}/linea-de-tiempo`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: true, numero: 12, salioAt: "2026-12-14T17:30:00Z" });
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/pedidos/00000000-0000-4000-8000-0000000000ff/linea-de-tiempo`, authedGet(ctx.staff.owner.token))).status).toBe(404);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/mapas/pedidos/no-es-uuid/linea-de-tiempo`, authedGet(ctx.staff.owner.token))).status).toBe(400);
  });
});

describe("GET admin/mapas/calor", () => {
  it("rango por omision de 30 dias, precision 3, solo celdas agregadas", async () => {
    const { ctx, app, mapas, p } = await montar();
    mapas.calor = [{ lat: 20.981, lng: -89.623, entregas: 4, aproximadas: 1 }];
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/mapas/calor`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as { celdas: unknown[]; precision: number; desde: string; hasta: string };
    expect(cuerpo.celdas).toEqual([{ lat: 20.981, lng: -89.623, entregas: 4, aproximadas: 1 }]);
    expect(cuerpo.precision).toBe(3);
    expect(Date.parse(cuerpo.hasta) - Date.parse(cuerpo.desde)).toBe(30 * 24 * 3600 * 1000);
    expect(mapas.llamadas.at(-1)).toMatchObject({ metodo: "calorEntregas", args: [{ decimales: 3, propertyIds: [ctx.propertyIdA] }] });
  });

  it("rango invertido, mayor a 366 dias o precision invalida: 400", async () => {
    const { ctx, app, p } = await montar();
    const u = (q: string) => app.request(`${p(ctx.propertyIdA)}/admin/mapas/calor?${q}`, authedGet(ctx.staff.owner.token));
    expect((await u("desde=2026-12-10T00:00:00Z&hasta=2026-12-01T00:00:00Z")).status).toBe(400);
    expect((await u("desde=2024-01-01T00:00:00Z&hasta=2026-12-01T00:00:00Z")).status).toBe(400);
    expect((await u("precision=5")).status).toBe(400);
    expect((await u("desde=ayer")).status).toBe(400);
  });
});

describe("GET admin/buscar", () => {
  it("devuelve clientes, pedidos y productos con el maximo de 8 por tipo", async () => {
    const { ctx, app, mapas, p } = await montar();
    mapas.busqueda = { clientes: [{ id: "c", nombre: "Maria", telefono: "********4567", pedidos: 3, ultimoPedidoAt: null }], pedidos: [], productos: [] };
    const r = await app.request(`${p(ctx.propertyIdA)}/admin/buscar?q=${encodeURIComponent("4567")}`, authedGet(ctx.staff.staffSucursalA.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: true, clientes: [{ telefono: "********4567" }], pedidos: [], productos: [] });
    expect(mapas.llamadas.at(-1)).toMatchObject({ metodo: "buscar", args: ["4567", 8] });
  });

  it("q de menos de 2 o mas de 80 caracteres: 400; repartidor 403; anonimo 401", async () => {
    const { ctx, app, p } = await montar();
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/buscar?q=a`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/buscar?q=${"x".repeat(81)}`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/buscar?q=maria`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect((await app.request(`${p(ctx.propertyIdA)}/admin/buscar?q=maria`)).status).toBe(401);
  });
});

describe("purga de ubicaciones en el cron existente /internal/restaurantes/privacidad-retencion", () => {
  const SECRET = { "x-atiende-internal-secret": "test-internal-secret" };

  it("borra los pings de mas de 7 dias en su propio lote y lo reporta; sin la 112, disponible:false sin tumbar la purga de privacidad", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const mapas = new InMemoryMapasRepository();
    const viejo = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
    mapas.ubicaciones.push(
      { organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, orderId: null, lat: 20.9, lng: -89.6, precisionM: null, rumbo: null, velocidadMps: null, recordedAt: viejo },
      { organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, orderId: null, lat: 20.9, lng: -89.6, precisionM: null, rumbo: null, velocidadMps: null, recordedAt: new Date().toISOString() },
    );
    const app = buildApp({ ...ctx.deps, privacidadRepo: () => new InMemoryPrivacidadRepository(), mapasRepo: () => mapas });
    const r = (await (await app.request("/internal/restaurantes/privacidad-retencion", { method: "POST", headers: SECRET })).json()) as Record<string, unknown>;
    expect(r).toMatchObject({ ok: true, ubicacionesRepartidor: { disponible: true, borradas: 1, lotes: 1 } });
    expect(mapas.ubicaciones).toHaveLength(1);
    mapas.disponible = false;
    const r2 = (await (await app.request("/internal/restaurantes/privacidad-retencion", { method: "POST", headers: SECRET })).json()) as Record<string, unknown>;
    expect(r2).toMatchObject({ ok: true, ubicacionesRepartidor: { disponible: false, borradas: 0 } });
  });
});
