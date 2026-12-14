// Cobros y conciliacion (N4) y Automatizaciones (N8), migracion 117: contratos HTTP, roles, destino de la importacion, validacion y base sin
// migrar. Los permisos en la base (RLS, cross-tenant, definer) los prueba scripts/verify-cobros-propuestas contra Postgres real.
import { describe, expect, it } from "vitest";
import { CobrosRechazadoError, InMemoryCobrosRepository, InMemoryPropuestasRepository } from "@atiende/domain-restaurantes";
import type { Propuesta } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { leerRango } from "../src/routes/verticals/restaurantes/admin-cobros.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

async function montar(opciones: { sinRepos?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const cobros = new InMemoryCobrosRepository();
  const propuestas = new InMemoryPropuestasRepository();
  const app = buildApp(opciones.sinRepos ? ctx.deps : { ...ctx.deps, cobrosRepo: () => cobros, propuestasRepo: () => propuestas });
  const p = (propertyId: string) => `/v1/restaurantes/${propertyId}/admin`;
  return { ctx, app, cobros, propuestas, p };
}

const CSV = ["Order ID,Nombre del cliente,Fecha,Venta bruta,Comision,Pago neto", "RP-1,Ana Lopez,01/12/2026,300.00,60.00,240.00", "RP-2,Beto Paz,02/12/2026,200,40,160", "RP-3,Caro,mala,1,1,1"].join("\n");

describe("GET admin/cobros", () => {
  it("owner: 200 con el resumen por metodo de la sucursal de la ruta y el rango pedido", async () => {
    const { ctx, app, cobros, p } = await montar();
    cobros.lectura = {
      sucursales: [ctx.propertyIdA],
      metodos: [{ dia: "2026-12-01", propertyId: ctx.propertyIdA, metodo: "efectivo", source: "whatsapp", pedidos: 2, cobradoCentavos: 30000, propinaCentavos: 0 }],
      cierres: [{ dia: "2026-12-01", propertyId: ctx.propertyIdA, ventasCentavos: 30000, pedidos: 2 }],
      softrestaurant: [],
      plataformas: [],
      lotesImportados: 0,
    };
    const r = await app.request(`${p(ctx.propertyIdA)}/cobros?desde=2026-12-01&hasta=2026-12-07`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ disponible: true, alcance: "sucursal", desde: "2026-12-01", hasta: "2026-12-07", totales: { cobradoCentavos: 30000 } });
    expect((body.dias as { diferenciaCierreCentavos: number }[])[0]!.diferenciaCierreCentavos).toBe(0);
    expect(cobros.consultas.at(-1)).toEqual({ organizationId: ctx.organizationId, propertyIds: [ctx.propertyIdA], desde: "2026-12-01", hasta: "2026-12-07" });
  });

  it("alcance=cuenta: owner = todas (null); admin acotado = solo las suyas", async () => {
    const { ctx, app, cobros, p } = await montar();
    await app.request(`${p(ctx.propertyIdA)}/cobros?alcance=cuenta`, authedGet(ctx.staff.owner.token));
    expect(cobros.consultas.at(-1)!.propertyIds).toBeNull();
    await app.request(`${p(ctx.propertyIdA)}/cobros?alcance=cuenta`, authedGet(ctx.staff.adminSucursalA.token));
    expect(cobros.consultas.at(-1)!.propertyIds).toEqual([ctx.propertyIdA]);
  });

  it("staff y repartidor 403; otra organizacion no entra; anonimo 401", async () => {
    const { ctx, app, cobros, p } = await montar();
    expect((await app.request(`${p(ctx.propertyIdA)}/cobros`, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await app.request(`${p(ctx.propertyIdA)}/cobros`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect([403, 404]).toContain((await app.request(`${p(ctx.propertyIdA)}/cobros`, authedGet(ctx.staff.otroOrgOwner.token))).status);
    expect((await app.request(`${p(ctx.propertyIdA)}/cobros`)).status).toBe(401);
    expect(cobros.consultas).toHaveLength(0);
  });

  it("rango invalido 400; la base rechaza 403; base sin la 117 200 disponible:false; sin repositorio 503", async () => {
    const { ctx, app, cobros, p } = await montar();
    expect((await app.request(`${p(ctx.propertyIdA)}/cobros?desde=2026-12-09&hasta=2026-12-01`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    expect((await app.request(`${p(ctx.propertyIdA)}/cobros?alcance=todo`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    cobros.rechazoSiguiente = new CobrosRechazadoError("sin_acceso", "x");
    expect((await app.request(`${p(ctx.propertyIdA)}/cobros`, authedGet(ctx.staff.owner.token))).status).toBe(403);
    cobros.disponible = false;
    const r = await app.request(`${p(ctx.propertyIdA)}/cobros`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: false });
    const sin = await montar({ sinRepos: true });
    expect((await sin.app.request(`${sin.p(sin.ctx.propertyIdA)}/cobros`, authedGet(sin.ctx.staff.owner.token))).status).toBe(503);
  });

  it("leerRango: por omision los ultimos 7 dias y tope de 400", () => {
    expect(leerRango(undefined, undefined, Date.parse("2026-12-14T18:00:00Z"))).toEqual({ desde: "2026-12-08", hasta: "2026-12-14" });
    expect(() => leerRango("2025-01-01", "2026-12-14", 0)).toThrow();
  });
});

describe("liquidaciones: vista previa e importacion", () => {
  const cuerpo = (ctx: { propertyIdA: string }, extra: Record<string, unknown> = {}) => ({
    orgSlug: "los-taquitos-de-pm",
    propertyId: ctx.propertyIdA,
    plataforma: "rappi",
    archivoNombre: "rappi-dic.csv",
    contenido: CSV,
    ...extra,
  });

  it("la vista previa muestra organizacion y sucursal destino, el mapeo sugerido, sin la columna del cliente, y NO escribe", async () => {
    const { ctx, app, cobros, p } = await montar();
    const r = await app.request(`${p(ctx.propertyIdA)}/cobros/liquidaciones/vista-previa`, authedJson(ctx.staff.owner.token, cuerpo(ctx)));
    expect(r.status).toBe(200);
    const b = (await r.json()) as Record<string, unknown>;
    expect(b).toMatchObject({
      ok: true,
      escribio: false,
      organizacion: { id: ctx.organizationId, nombre: "Los Taquitos de PM" },
      sucursal: { propertyId: ctx.propertyIdA, nombre: "Francisco de Montejo" },
      aceptados: 2,
      rechazados: 1,
      periodoDesde: "2026-12-01",
      periodoHasta: "2026-12-02",
      totales: { bruto: 50000, comision: 10000, neto: 40000 },
    });
    expect(JSON.stringify(b.muestra)).not.toMatch(/Ana|Beto/);
    expect(cobros.importaciones).toHaveLength(0);
  });

  it("importa (201) solo los campos mapeados; repetir el mismo archivo es 200 sin duplicar", async () => {
    const { ctx, app, cobros, p } = await montar();
    const r = await app.request(`${p(ctx.propertyIdA)}/cobros/liquidaciones`, authedJson(ctx.staff.adminSucursalA.token, cuerpo(ctx)));
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ ok: true, creado: true, filas: 2, rechazados: 1 });
    expect(cobros.importaciones[0]).toMatchObject({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, plataforma: "rappi" });
    expect(JSON.stringify(cobros.importaciones[0]!.renglones)).not.toMatch(/Ana|Beto|nombre/i);
    expect(cobros.importaciones[0]!.huella).toMatch(/^[0-9a-f]{64}$/);
    const r2 = await app.request(`${p(ctx.propertyIdA)}/cobros/liquidaciones`, authedJson(ctx.staff.adminSucursalA.token, cuerpo(ctx)));
    expect(r2.status).toBe(200);
    expect(cobros.importaciones).toHaveLength(1);
  });

  it("otra organizacion en el cuerpo, sucursal fuera del alcance, staff y otra cuenta: 403 y nada escrito", async () => {
    const { ctx, app, cobros, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/cobros/liquidaciones`;
    expect((await app.request(url, authedJson(ctx.staff.owner.token, cuerpo(ctx, { orgSlug: "otro-restaurante" })))).status).toBe(403);
    expect((await app.request(url, authedJson(ctx.staff.adminSucursalA.token, cuerpo(ctx, { propertyId: ctx.propertyIdB })))).status).toBe(403);
    expect((await app.request(url, authedJson(ctx.staff.owner.token, cuerpo(ctx, { propertyId: ctx.otherPropertyId })))).status).toBe(403);
    expect((await app.request(url, authedJson(ctx.staff.staffSucursalA.token, cuerpo(ctx)))).status).toBe(403);
    expect([403, 404]).toContain((await app.request(url, authedJson(ctx.staff.otroOrgOwner.token, cuerpo(ctx)))).status);
    expect(cobros.importaciones).toHaveLength(0);
  });

  it("mapear una columna personal o faltar columnas: 422; cuerpo invalido: 400; base sin la 117: 503", async () => {
    const { ctx, app, cobros, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/cobros/liquidaciones`;
    const personal = await app.request(url, authedJson(ctx.staff.owner.token, cuerpo(ctx, { mapeo: { fecha: "Fecha", bruto: "Venta bruta", neto: "Pago neto", pedidoExterno: "Nombre del cliente" } })));
    expect(personal.status).toBe(422);
    expect(await personal.json()).toMatchObject({ motivo: "columna_personal" });
    expect((await app.request(url, authedJson(ctx.staff.owner.token, cuerpo(ctx, { contenido: "a,b\n1,2" })))).status).toBe(422);
    for (const malo of [cuerpo(ctx, { plataforma: "ifood" }), cuerpo(ctx, { archivoNombre: "../x.csv" }), cuerpo(ctx, { extra: 1 }), cuerpo(ctx, { mapeo: { telefono: "x" } })]) {
      expect((await app.request(url, authedJson(ctx.staff.owner.token, malo))).status).toBe(400);
    }
    cobros.disponible = false;
    expect((await app.request(url, authedJson(ctx.staff.owner.token, cuerpo(ctx)))).status).toBe(503);
  });

  it("GET liquidaciones: lotes del alcance; base sin la 117: disponible false", async () => {
    const { ctx, app, cobros, p } = await montar();
    cobros.lotes.push({ id: "l1", propertyId: ctx.propertyIdB, plataforma: "didi", archivoNombre: "d.csv", periodoDesde: "2026-12-01", periodoHasta: "2026-12-02", filas: 1, brutoCentavos: 1, comisionCentavos: 0, ajustesCentavos: 0, netoCentavos: 1, importadoAt: "2026-12-03T00:00:00Z" });
    const owner = await (await app.request(`${p(ctx.propertyIdA)}/cobros/liquidaciones`, authedGet(ctx.staff.owner.token))).json();
    expect(owner).toMatchObject({ disponible: true, lotes: [{ id: "l1" }] });
    const acotado = await (await app.request(`${p(ctx.propertyIdA)}/cobros/liquidaciones`, authedGet(ctx.staff.adminSucursalA.token))).json();
    expect(acotado).toMatchObject({ disponible: true, lotes: [] });
    cobros.disponible = false;
    expect(await (await app.request(`${p(ctx.propertyIdA)}/cobros/liquidaciones`, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
  });
});

function propuesta(extra: Partial<Propuesta>): Propuesta {
  return {
    id: "00000000-0000-0000-0000-0000000000f1",
    propertyId: null,
    tipo: "aviso_retraso",
    nivel: "A",
    estado: "pendiente",
    titulo: "Avisar retraso del pedido #12",
    payload: { borrador: "Hola, tu pedido #12 viene con retraso." },
    evidencia: {},
    resultado: null,
    propuestaAt: "2026-12-14T15:00:00Z",
    venceAt: "2026-12-14T16:00:00Z",
    decididaAt: null,
    motivo: null,
    ...extra,
  };
}

describe("admin/propuestas", () => {
  it("lista pendientes e historial; el staff tambien puede ver (la base filtra por tipo y sucursal)", async () => {
    const { ctx, app, propuestas, p } = await montar();
    propuestas.propuestas = [propuesta({}), propuesta({ id: "00000000-0000-0000-0000-0000000000f2", estado: "rechazada" })];
    const pend = await (await app.request(`${p(ctx.propertyIdA)}/propuestas`, authedGet(ctx.staff.staffSucursalA.token))).json();
    expect(pend).toMatchObject({ disponible: true, vista: "pendientes", propuestas: [{ estado: "pendiente" }] });
    const hist = await (await app.request(`${p(ctx.propertyIdA)}/propuestas?vista=historial`, authedGet(ctx.staff.owner.token))).json();
    expect(hist).toMatchObject({ propuestas: [{ estado: "rechazada" }] });
    expect((await app.request(`${p(ctx.propertyIdA)}/propuestas?vista=todo`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    expect((await app.request(`${p(ctx.propertyIdA)}/propuestas`, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
  });

  it("aprobar un aviso de retraso NO lo envia: resultado envio no_disponible; decidir dos veces 409", async () => {
    const { ctx, app, propuestas, p } = await montar();
    propuestas.propuestas = [propuesta({})];
    const url = `${p(ctx.propertyIdA)}/propuestas/00000000-0000-0000-0000-0000000000f1/decidir`;
    const r = await app.request(url, authedJson(ctx.staff.staffSucursalA.token, { decision: "aprobar", motivo: "le llamamos" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ estado: "aprobada", resultado: { envio: "no_disponible" } });
    expect(propuestas.decisiones[0]).toMatchObject({ organizationId: ctx.organizationId, decision: "aprobar", motivo: "le llamamos" });
    expect((await app.request(url, authedJson(ctx.staff.staffSucursalA.token, { decision: "rechazar" }))).status).toBe(409);
  });

  it("nivel C: 409 con el motivo de dos pasos; sin acceso 403; cuerpo o id invalido 400; base sin la 117 503", async () => {
    const { ctx, app, propuestas, p } = await montar();
    propuestas.propuestas = [propuesta({ nivel: "C", tipo: "diferencia_conciliacion" })];
    const url = `${p(ctx.propertyIdA)}/propuestas/00000000-0000-0000-0000-0000000000f1/decidir`;
    const c = await app.request(url, authedJson(ctx.staff.owner.token, { decision: "aprobar" }));
    expect(c.status).toBe(409);
    expect(JSON.stringify(await c.json())).toContain("dos pasos");
    expect((await app.request(`${p(ctx.propertyIdA)}/propuestas/00000000-0000-0000-0000-0000000000f9/decidir`, authedJson(ctx.staff.owner.token, { decision: "rechazar" }))).status).toBe(403);
    expect((await app.request(`${p(ctx.propertyIdA)}/propuestas/no-uuid/decidir`, authedJson(ctx.staff.owner.token, { decision: "rechazar" }))).status).toBe(400);
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { decision: "borrar" }))).status).toBe(400);
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { decision: "rechazar", motivo: "x".repeat(301) }))).status).toBe(400);
    propuestas.disponible = false;
    expect((await app.request(url, authedJson(ctx.staff.owner.token, { decision: "rechazar" }))).status).toBe(503);
    expect(await (await app.request(`${p(ctx.propertyIdA)}/propuestas`, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
  });
});
