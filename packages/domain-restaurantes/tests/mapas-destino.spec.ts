// Destino geocodificado del pedido (migracion 112): orden de precision, nunca un punto inventado, solo a domicilio, best-effort al crear el pedido
// y degradacion con SAVEPOINT del adaptador Postgres contra la base sin la 112.
import { describe, expect, it } from "vitest";
import { createOrder } from "../src/orders.ts";
import { resolverDestino } from "../src/mapas/destino.ts";
import { PostgresMapasRepository, camelizar } from "../src/mapas/postgres-repository.ts";
import { MapasRechazadoError } from "../src/mapas/tipos.ts";
import type { KnownZone } from "../src/types.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const ORG = "00000000-0000-0000-0000-000000000001";
const zona = (name: string, lat: number | null, lng: number | null): KnownZone => ({ id: name, organizationId: ORG, name, lat, lng, createdAt: "2026-01-01T00:00:00Z" });

function pgError(code: string): Error & { code: string } {
  const err = new Error(code === "42883" ? "function restaurantes.mapas_x(uuid) does not exist" : `pg ${code}`) as Error & { code: string };
  err.code = code;
  return err;
}

describe("resolverDestino", () => {
  it("el pin del cliente gana sobre el link y la colonia", () => {
    expect(
      resolverDestino({ ubicacionEntrega: { fuente: "pin", lat: 20.98, lng: -89.62 }, mapsUrl: "https://www.google.com/maps?q=20.1,-89.1", colonia: "Centro", zonas: [zona("Centro", 20.96, -89.62)] }),
    ).toEqual({ lat: 20.98, lng: -89.62, fuente: "cliente_ubicacion" });
  });

  it("la ubicacion compartida por WhatsApp cuenta como pin del cliente", () => {
    expect(resolverDestino({ ubicacion: { lat: 21.01, lng: -89.6 } })).toEqual({ lat: 21.01, lng: -89.6, fuente: "cliente_ubicacion" });
  });

  it("un link de Maps con coordenadas es direccion geocodificada; el link corto no da punto", () => {
    expect(resolverDestino({ mapsUrl: "https://www.google.com/maps?q=20.9671,-89.6237" })).toEqual({ lat: 20.9671, lng: -89.6237, fuente: "direccion_geocodificada" });
    expect(resolverDestino({ mapsUrl: "https://maps.app.goo.gl/abc123" })).toBeNull();
  });

  it("el link guardado en el domicilio del cliente se usa si el pedido no trae pin ni link", () => {
    expect(resolverDestino({ mapsUrlGuardado: "https://www.google.com/maps?q=20.95,-89.61", colonia: "Centro", zonas: [zona("Centro", 20.96, -89.62)] })).toEqual({
      lat: 20.95,
      lng: -89.61,
      fuente: "direccion_geocodificada",
    });
  });

  it("como ultimo recurso, el centro de la colonia marcado como aproximado", () => {
    expect(resolverDestino({ colonia: "Garcia Gineres", zonas: [zona("García Ginerés", 20.98, -89.63)] })).toEqual({ lat: 20.98, lng: -89.63, fuente: "zona_centroide" });
  });

  it("sin datos, zona sin coordenadas, punto 0,0 o pedido para recoger: null (nunca un punto inventado)", () => {
    expect(resolverDestino({})).toBeNull();
    expect(resolverDestino({ colonia: "Centro", zonas: [zona("Centro", null, null)] })).toBeNull();
    expect(resolverDestino({ ubicacion: { lat: 0, lng: 0 } })).toBeNull();
    expect(resolverDestino({ canal: "recoger", ubicacion: { lat: 21.01, lng: -89.6 } })).toBeNull();
  });
});

describe("createOrder fija el destino (best-effort)", () => {
  const base = (fx: ReturnType<typeof buildRestaurantFixture>) => ({
    organizationId: fx.organizationId,
    branchSlug: "fco-montejo",
    customerName: "Ana",
    customerPhone: "9990001111",
    customerAddress: "Calle 80 #30",
    items: [{ productId: fx.products.cocaCola, requestedQuantity: 1 }],
    source: "web" as const,
  });

  it("guarda el pin del cliente", async () => {
    const fx = buildRestaurantFixture();
    const order = await createOrder(fx.repo, { ...base(fx), ubicacionEntrega: { fuente: "pin", lat: 20.98, lng: -89.62 } });
    expect(fx.repo.destinosPedido.get(order.id)).toEqual({ lat: 20.98, lng: -89.62, fuente: "cliente_ubicacion" });
  });

  it("usa el link guardado del domicilio del cliente", async () => {
    const fx = buildRestaurantFixture();
    const primero = await createOrder(fx.repo, base(fx));
    expect(fx.repo.destinosPedido.has(primero.id)).toBe(false);
    fx.repo.mapsUrlDomicilios.set(`${primero.customerId}|Calle 80 #30`, "https://www.google.com/maps?q=20.95,-89.61");
    const order = await createOrder(fx.repo, { ...base(fx), customerPhone: "9990001111", idempotencyKey: "otra" , items: [{ productId: fx.products.cocaCola, requestedQuantity: 2 }] });
    expect(fx.repo.destinosPedido.get(order.id)).toEqual({ lat: 20.95, lng: -89.61, fuente: "direccion_geocodificada" });
  });

  it("base sin la 112: el pedido se crea igual y no se guarda destino", async () => {
    const fx = buildRestaurantFixture();
    fx.repo.destinoPedidoDisponible = false;
    const order = await createOrder(fx.repo, { ...base(fx), ubicacionEntrega: { fuente: "pin", lat: 20.98, lng: -89.62 } });
    expect(order.id).toBeTruthy();
    expect(fx.repo.destinosPedido.size).toBe(0);
  });

  it("pedido para recoger: sin destino", async () => {
    const fx = buildRestaurantFixture();
    const { customerAddress: _sinDomicilio, ...sinDomicilio } = base(fx);
    const order = await createOrder(fx.repo, { ...sinDomicilio, canal: "recoger", ubicacion: { lat: 20.98, lng: -89.62 } });
    expect(fx.repo.destinosPedido.has(order.id)).toBe(false);
  });
});

describe("PostgresMapasRepository con SAVEPOINT", () => {
  it("base sin la 112: cada lectura responde disponible:false y la sesion sigue utilizable", async () => {
    const s = new AbortAwareFakeSession([{ match: /restaurantes\.mapas_|repartidor_ubicacion|pedido_destino/, respond: () => pgError("42883") }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    const repo = new PostgresMapasRepository(s);
    expect(await repo.operacionEnVivo(ORG, ORG)).toEqual({ disponible: false, valor: null });
    expect(await repo.resumenEnVivo(ORG, null)).toEqual({ disponible: false, valor: null });
    expect(await repo.lineaTiempo(ORG, ORG)).toEqual({ disponible: false, valor: null });
    expect(await repo.calorEntregas(ORG, { desde: "2026-01-01T00:00:00Z", hasta: "2026-01-02T00:00:00Z", decimales: 3, propertyIds: null })).toEqual({ disponible: false, valor: null });
    expect(await repo.buscar(ORG, "maria", 8)).toEqual({ disponible: false, valor: null });
    expect(await repo.registrarUbicacion({ organizationId: ORG, propertyId: ORG, orderId: null, lat: 20.9, lng: -89.6, precisionM: null, rumbo: null, velocidadMps: null, recordedAt: null })).toBe("no_disponible");
    expect(await repo.fijarDestino(ORG, ORG, { lat: 20.9, lng: -89.6, fuente: "zona_centroide" })).toBe("no_disponible");
    expect(await repo.mapsUrlGuardado(ORG, ORG, null)).toBeNull();
    expect(await repo.purgarUbicaciones(10)).toBeNull();
    expect(s.calls.filter((c) => c.startsWith("rollback to savepoint")).length).toBe(9);
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("42501 y 22023 de la base se traducen a MapasRechazadoError; la sesion queda utilizable", async () => {
    const s = new AbortAwareFakeSession([
      { match: /mapas_operacion_en_vivo/, respond: () => pgError("42501") },
      { match: /mapas_buscar/, respond: () => pgError("22023") },
      { match: /select 1/, respond: () => [{ ok: 1 }] },
    ]);
    const repo = new PostgresMapasRepository(s);
    await expect(repo.operacionEnVivo(ORG, ORG)).rejects.toMatchObject({ motivo: "sin_acceso" });
    await expect(repo.buscar(ORG, "x", 8)).rejects.toBeInstanceOf(MapasRechazadoError);
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("el ping devuelve muy_frecuente tal cual; el resumen convierte promedios y conserva null", async () => {
    const s = new AbortAwareFakeSession([
      { match: /repartidor_ubicacion_registrar/, respond: () => [{ r: "muy_frecuente" }] },
      { match: /mapas_resumen_en_vivo/, respond: () => [{ v: { alcance: "cuenta", tiempo_promedio_entrega_min: "20.5", tiempo_promedio_total_min: null, entregados_hoy: 1 } }] },
    ]);
    const repo = new PostgresMapasRepository(s);
    expect(await repo.registrarUbicacion({ organizationId: ORG, propertyId: ORG, orderId: null, lat: 20.9, lng: -89.6, precisionM: null, rumbo: null, velocidadMps: null, recordedAt: null })).toBe("muy_frecuente");
    const r = await repo.resumenEnVivo(ORG, null);
    expect(r.disponible && r.valor.tiempoPromedioEntregaMin).toBe(20.5);
    expect(r.disponible && r.valor.tiempoPromedioTotalMin).toBeNull();
    expect(r.disponible && r.valor.entregadosHoy).toBe(1);
  });

  it("camelizar solo cambia claves, nunca valores", () => {
    expect(camelizar({ destino_fuente: "cliente_ubicacion", repartidores: [{ precision_m: null, estado_ubicacion: "sin_ubicacion" }] })).toEqual({
      destinoFuente: "cliente_ubicacion",
      repartidores: [{ precisionM: null, estadoUbicacion: "sin_ubicacion" }],
    });
  });
});
