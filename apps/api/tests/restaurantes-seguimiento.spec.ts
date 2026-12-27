// Enlace de seguimiento para el cliente (migracion 220) y recorridos de demostracion. Los permisos y lo que la base deja ver los prueba
// scripts/verify-seguimiento-cliente contra Postgres real.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InMemoryDemoRepository, InMemoryMapasRepository, MapasRechazadoError, huellaSeguimiento } from "@atiende/domain-restaurantes";
import type { OperacionEnVivo, SeguimientoCrudo } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { TOPE_SEGUIMIENTO } from "../src/routes/verticals/restaurantes/seguimiento.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const PEDIDO = randomUUID();
const CRUDO: SeguimientoCrudo = {
  interno: { orderId: PEDIDO, esDemo: false },
  restaurante: "Restaurante de Prueba",
  sucursalNombre: "Centro",
  paso: "en_camino",
  conProblema: false,
  recibidoAt: "2026-12-27T18:00:00Z",
  salioAt: "2026-12-27T18:20:00Z",
  llegadaEstimadaAt: null,
  venceAt: "2026-12-28T00:00:00Z",
  sucursal: { lat: 20.97, lng: -89.62 },
  destino: { lat: 20.98, lng: -89.61, aproximado: false },
  otraEntrega: false,
  repartidor: { nombre: "Ramiro", ubicacion: { lat: 20.975, lng: -89.615, rumbo: 45, recordedAt: "2026-12-27T18:25:00Z", antiguedadS: 12 } },
};

async function montar(opciones: { readonly demo?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const mapas = new InMemoryMapasRepository();
  const demo = new InMemoryDemoRepository();
  if (opciones.demo) demo.markDemo(ctx.organizationId);
  const app = buildApp({ ...ctx.deps, mapasRepo: () => mapas, demoRepo: () => demo });
  const equipo = `/v1/restaurantes/${ctx.propertyIdA}/admin/mapas/pedidos/${PEDIDO}/seguimiento`;
  const abrir = (codigo: unknown, ip = "203.0.113.7") =>
    app.request("/v1/seguimiento", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ codigo }) });
  return { ctx, app, mapas, equipo, abrir };
}

describe("alta y baja del enlace (equipo)", () => {
  it("el codigo sale una vez, trae 192 bits y a la base solo llega su huella", async () => {
    const { ctx, app, mapas, equipo } = await montar();
    const r = await app.request(equipo, authedJson(ctx.staff.staffSucursalA.token, {}));
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const { codigo } = (await r.json()) as { codigo: string };
    expect(Buffer.from(codigo, "base64url")).toHaveLength(24);
    const alta = mapas.llamadas.find((l) => l.metodo === "crearSeguimiento")!;
    expect(alta.args).toEqual([PEDIDO, huellaSeguimiento(codigo)]);
    expect(JSON.stringify(mapas.llamadas)).not.toContain(codigo);
    const otro = (await (await app.request(equipo, authedJson(ctx.staff.staffSucursalA.token, {}))).json()) as { codigo: string };
    expect(otro.codigo).not.toBe(codigo);
    expect(await (await app.request(equipo, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: true, vigentes: 2 });
    const baja = await app.request(equipo, { ...authedGet(ctx.staff.owner.token), method: "DELETE" });
    expect(await baja.json()).toEqual({ revocados: 2 });
  });

  it("repartidor, otra organizacion y anonimo no crean, no consultan ni desactivan", async () => {
    const { ctx, app, mapas, equipo } = await montar();
    for (const token of [ctx.staff.repartidor.token, ctx.staff.otroOrgOwner.token]) {
      expect([403, 404]).toContain((await app.request(equipo, authedJson(token, {}))).status);
      expect([403, 404]).toContain((await app.request(equipo, authedGet(token))).status);
      expect([403, 404]).toContain((await app.request(equipo, { ...authedGet(token), method: "DELETE" })).status);
    }
    expect((await app.request(equipo, { method: "POST" })).status).toBe(401);
    expect(mapas.llamadas).toHaveLength(0);
  });

  it("traduce lo que decide la base: otra sucursal 403, pedido ajeno 404, cerrado o tope 409, sin la 220 dice que no esta disponible", async () => {
    const { ctx, app, mapas, equipo } = await montar();
    const crear = () => app.request(equipo, authedJson(ctx.staff.staffSucursalA.token, {}));
    mapas.rechazoSiguiente = new MapasRechazadoError("sin_acceso", "x");
    expect((await crear()).status).toBe(403);
    mapas.rechazoSiguiente = new MapasRechazadoError("no_encontrado", "x");
    expect((await crear()).status).toBe(404);
    mapas.altaSeguimiento = "no_aplica";
    expect((await crear()).status).toBe(409);
    mapas.altaSeguimiento = "tope";
    expect((await crear()).status).toBe(409);
    mapas.disponible = false;
    expect((await crear()).status).toBe(503);
    expect(await (await app.request(equipo, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
  });
});

describe("lectura publica", () => {
  const CODIGO = "A".repeat(32);

  it("devuelve una lista cerrada de campos, sin ids, telefono ni direccion; no-store y no indexable", async () => {
    const { mapas, abrir } = await montar();
    // La base nunca manda estos campos; si un dia lo hiciera, no salen.
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), { ...CRUDO, telefono: "+529991234567", direccion: "Calle Privada 1" } as SeguimientoCrudo);
    const r = await abrir(CODIGO);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toContain("noindex");
    const cuerpo = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(cuerpo).sort()).toEqual(["conProblema", "demostracion", "destino", "llegadaEstimadaAt", "otraEntrega", "paso", "recibidoAt", "repartidor", "restaurante", "salioAt", "sucursal", "sucursalNombre", "venceAt"]);
    expect(cuerpo.repartidor).toEqual({ nombre: "Ramiro", ubicacion: { lat: 20.975, lng: -89.615, rumbo: 45, recordedAt: "2026-12-27T18:25:00Z", antiguedadS: 12 } });
    expect(cuerpo.demostracion).toBe(false);
    expect(JSON.stringify(cuerpo)).not.toMatch(new RegExp(`${PEDIDO}|Privada|9991234567`));
  });

  it("aunque la base mandara repartidor, no sale si el pedido no va en camino o tiene un problema", async () => {
    const { mapas, abrir } = await montar();
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), { ...CRUDO, paso: "preparando" });
    expect(((await (await abrir(CODIGO)).json()) as { repartidor: unknown }).repartidor).toBeNull();
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), { ...CRUDO, conProblema: true });
    expect(((await (await abrir(CODIGO)).json()) as { repartidor: unknown }).repartidor).toBeNull();
  });

  it("mientras hace otra entrega: conserva paso, hora y nombre, y no sale nada de la posicion aunque la base la mandara", async () => {
    const { mapas, abrir } = await montar();
    const hora = "2026-12-27T18:45:00Z";
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), { ...CRUDO, llegadaEstimadaAt: hora, otraEntrega: true });
    const texto = await (await abrir(CODIGO)).text();
    expect(JSON.parse(texto)).toMatchObject({ paso: "en_camino", llegadaEstimadaAt: hora, otraEntrega: true, repartidor: { nombre: "Ramiro", ubicacion: null }, demostracion: false });
    expect(texto).not.toMatch(/20\.975|89\.615|rumbo|recordedAt|antiguedad/);
    // Falla cerrada: sin el dato expreso de la base tampoco sale.
    const { otraEntrega: _, ...sinDato } = CRUDO;
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), sinDato as SeguimientoCrudo);
    expect(await (await abrir(CODIGO)).json()).toMatchObject({ otraEntrega: true, repartidor: { ubicacion: null } });
  });

  it("mal formado, inexistente y vencido o revocado responden byte por byte lo mismo", async () => {
    const { mapas, abrir } = await montar();
    mapas.seguimientos.set(huellaSeguimiento("B".repeat(32)), null);
    const textos = new Set<string>();
    for (const codigo of ["B".repeat(32), "C".repeat(32), "corto", 7, null, "../../etc", "A".repeat(33)]) {
      const r = await abrir(codigo);
      expect(r.status).toBe(404);
      textos.add(await r.text());
    }
    expect(textos.size).toBe(1);
  });

  it("topes: por codigo aunque cambie la IP, y por IP aunque cambie el codigo", async () => {
    const a = await montar();
    a.mapas.seguimientos.set(huellaSeguimiento(CODIGO), CRUDO);
    for (let i = 0; i < TOPE_SEGUIMIENTO.porCodigoMinuto; i++) expect((await a.abrir(CODIGO, `203.0.113.${i}`)).status).toBe(200);
    expect((await a.abrir(CODIGO, "198.51.100.9")).status).toBe(429);
    const b = await montar();
    for (let i = 0; i < TOPE_SEGUIMIENTO.porIpMinuto; i++) await b.abrir("corto");
    expect((await b.abrir("corto")).status).toBe(429);
    expect((await b.abrir("corto", "198.51.100.9")).status).toBe(404);
  });

  it("base sin la 220: 503 honesto, nunca 500", async () => {
    const { mapas, abrir } = await montar();
    mapas.disponible = false;
    expect((await abrir(CODIGO)).status).toBe(503);
  });
});

describe("recorridos de demostracion", () => {
  const enVivo = (propertyId: string): OperacionEnVivo => ({ propertyId, generadoAt: new Date().toISOString(), sucursal: { lat: 20.97, lng: -89.62 }, pedidos: [], repartidores: [] });
  const relleno = [{ id: PEDIDO, numero: 12, cliente: "Cliente ficticio", destino: null }];

  it("una cuenta REAL nunca los recibe: respuesta intacta y ni siquiera se consultan pedidos de demostracion", async () => {
    const { ctx, app, mapas, abrir } = await montar();
    mapas.demostracion = relleno;
    mapas.enVivo = enVivo(ctx.propertyIdA);
    const base = `/v1/restaurantes/${ctx.propertyIdA}/admin/mapas`;
    expect(await (await app.request(`${base}/en-vivo?demostracion=1`, authedGet(ctx.staff.owner.token))).json()).toEqual({ disponible: true, ...mapas.enVivo });
    const resumen = (await (await app.request(`${base}/resumen?demostracion=1`, authedGet(ctx.staff.owner.token))).json()) as Record<string, unknown>;
    expect(resumen).toMatchObject({ pedidosEnCamino: 0, repartidoresEnRuta: [] });
    expect(resumen).not.toHaveProperty("demostracion");
    expect(mapas.llamadas.some((l) => l.metodo === "pedidosDeDemostracion")).toBe(false);
    mapas.seguimientos.set(huellaSeguimiento("A".repeat(32)), { ...CRUDO, repartidor: { nombre: "Ramiro", ubicacion: null } });
    expect(await (await abrir("A".repeat(32))).json()).toMatchObject({ demostracion: false, repartidor: { ubicacion: null }, llegadaEstimadaAt: null });
  });

  it("en una cuenta marcada se mueven, van etiquetados y el resumen cuenta lo mismo; no se escribe nada", async () => {
    const { ctx, app, mapas } = await montar({ demo: true });
    mapas.demostracion = relleno;
    mapas.enVivo = enVivo(ctx.propertyIdA);
    const base = `/v1/restaurantes/${ctx.propertyIdA}/admin/mapas`;
    const r = (await (await app.request(`${base}/en-vivo?demostracion=1`, authedGet(ctx.staff.owner.token))).json()) as OperacionEnVivo;
    expect(r).toMatchObject({ demostracion: true, pedidos: [{ id: PEDIDO, estado: "en_camino", demostracion: true }], repartidores: [{ demostracion: true, estadoUbicacion: "reciente" }] });
    expect(await (await app.request(`${base}/resumen?demostracion=1`, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ demostracion: true, pedidosEnCamino: 1, repartidoresEnRuta: [{ pedidosEnCamino: 1 }] });
    // Una pantalla que no los pide (y por eso no pinta la etiqueta) recibe la lectura real.
    expect(await (await app.request(`${base}/en-vivo`, authedGet(ctx.staff.owner.token))).json()).toEqual({ disponible: true, ...mapas.enVivo });
    expect(mapas.ubicaciones).toHaveLength(0);
    expect(new Set(mapas.llamadas.map((l) => l.metodo))).toEqual(new Set(["operacionEnVivo", "pedidosDeDemostracion", "resumenEnVivo"]));
  });
});

describe("cuenta de demostracion con varias entregas", () => {
  const CODIGO = "D".repeat(32);
  const demo = { ...CRUDO, interno: { orderId: PEDIDO, esDemo: true }, llegadaEstimadaAt: "2026-12-27T18:45:00Z", repartidor: { nombre: "Ramiro", ubicacion: null } };

  it("la siguiente parada ve la moto calculada; la que espera, no: ni posicion ni horas del recorrido", async () => {
    const { mapas, abrir } = await montar({ demo: true });
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), demo);
    const siguiente = (await (await abrir(CODIGO)).json()) as { repartidor: { ubicacion: unknown } };
    expect(siguiente).toMatchObject({ demostracion: true, otraEntrega: false });
    expect(siguiente.repartidor.ubicacion).not.toBeNull();
    mapas.seguimientos.set(huellaSeguimiento(CODIGO), { ...demo, otraEntrega: true });
    expect(await (await abrir(CODIGO)).json()).toMatchObject({ demostracion: true, otraEntrega: true, salioAt: CRUDO.salioAt, llegadaEstimadaAt: demo.llegadaEstimadaAt, repartidor: { nombre: "Ramiro", ubicacion: null } });
  });
});

describe("GET repartidor/paradas", () => {
  it("solo el repartidor y solo lo suyo; sin la 112 lo dice", async () => {
    const { ctx, app, mapas } = await montar();
    const url = `/v1/restaurantes/${ctx.propertyIdA}/repartidor/paradas`;
    mapas.paradas = [{ orderId: PEDIDO, destino: null, sucursal: { lat: 20.97, lng: -89.62 } }];
    expect((await app.request(url, authedGet(ctx.staff.owner.token))).status).toBe(403);
    expect(await (await app.request(url, authedGet(ctx.staff.repartidor.token))).json()).toEqual({ disponible: true, paradas: mapas.paradas });
    expect(mapas.llamadas.at(-1)).toMatchObject({ metodo: "paradasRepartidor", organizationId: ctx.organizationId, args: [ctx.staff.repartidor.id] });
    mapas.disponible = false;
    expect(await (await app.request(url, authedGet(ctx.staff.repartidor.token))).json()).toMatchObject({ disponible: false });
  });
});
