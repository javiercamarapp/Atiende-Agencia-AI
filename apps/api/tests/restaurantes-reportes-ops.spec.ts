// Paginas «ops» (migracion 116): contratos HTTP de Indicadores de operacion, metas, Solicitudes y matriz de Disponibilidad. Roles, alcance por sucursal,
// validacion, bitacora y base sin migrar. Los permisos finos en la base (cross-tenant, anon, admin acotado) los prueba scripts/verify-reportes-ops.
import { describe, expect, it } from "vitest";
import { CONTEOS_VACIOS, InMemoryReportesOpsRepository, ReportesOpsRechazadoError } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { hoyEnZona } from "../src/routes/verticals/restaurantes/reportes-ops.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

async function montar(opciones: { sinRepo?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const ops = new InMemoryReportesOpsRepository();
  const app = buildApp(opciones.sinRepo ? ctx.deps : { ...ctx.deps, reportesOpsRepo: () => ops });
  const p = (propertyId: string) => `/v1/restaurantes/${propertyId}/admin`;
  return { ctx, app, ops, p };
}

const METAS = { metaCancelacionPct: 5, metaQuejaPct: 2.5, metaDemoraPct: null };

describe("GET kpis/operacion", () => {
  it("owner: indicadores del periodo contra el anterior de igual duracion, con metas y sin dato cuando no hay denominador", async () => {
    const { ctx, app, ops, p } = await montar();
    ops.conteosPorDesde.set("2026-12-08", { ...CONTEOS_VACIOS, pedidos: 10, cancelados: 2, canceladosSinProducto: 1, entregados: 8, entregadosConQueja: 1 });
    ops.conteosPorDesde.set("2026-12-01", { ...CONTEOS_VACIOS, pedidos: 4, cancelados: 2 });
    ops.metas.set(ctx.organizationId, METAS);
    const r = await app.request(`${p(ctx.propertyIdA)}/kpis/operacion?desde=2026-12-08&hasta=2026-12-14`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { indicadores: unknown[]; puedeEditarMetas: boolean };
    expect(body).toMatchObject({ disponible: true, periodo: { desde: "2026-12-08", hasta: "2026-12-14" }, anterior: { desde: "2026-12-01", hasta: "2026-12-07" }, canceladosSinProducto: 1, puedeEditarMetas: true, metas: METAS });
    expect(body.indicadores[0]).toMatchObject({ clave: "cancelacion", valor: 0.2, anterior: 0.5, meta: 5, cumpleMeta: false });
    expect(body.indicadores[2]).toMatchObject({ clave: "demora", valor: null });
    expect(ops.llamadasIndicadores.map((l) => [l.desde, l.propertyIds])).toEqual([["2026-12-08", null], ["2026-12-01", null]]);
  });

  it("sin fechas usa los ultimos 7 dias; solo una fecha o un periodo invalido es 400", async () => {
    const { ctx, app, ops, p } = await montar();
    const r = await app.request(`${p(ctx.propertyIdA)}/kpis/operacion`, authedGet(ctx.staff.admin.token));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { indicadores: unknown[]; puedeEditarMetas: boolean };
    expect(body.puedeEditarMetas).toBe(false);
    expect(ops.llamadasIndicadores[0]?.hasta).toBe(hoyEnZona("America/Mexico_City"));
    for (const q of ["?desde=2026-12-01", "?desde=2026-12-14&hasta=2026-12-01", "?desde=2026-02-30&hasta=2026-03-02", "?desde=2024-01-01&hasta=2026-12-14"]) {
      expect((await app.request(`${p(ctx.propertyIdA)}/kpis/operacion${q}`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    }
  });

  it("el admin acotado consulta solo su sucursal; staff, repartidor, otra organizacion y anonimo no", async () => {
    const { ctx, app, ops, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/kpis/operacion?desde=2026-12-08&hasta=2026-12-14`;
    expect((await app.request(url, authedGet(ctx.staff.adminSucursalA.token))).status).toBe(200);
    expect(ops.llamadasIndicadores[0]?.propertyIds).toEqual([ctx.propertyIdA]);
    expect((await app.request(url, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await app.request(url, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect([403, 404]).toContain((await app.request(url, authedGet(ctx.staff.otroOrgOwner.token))).status);
    expect((await app.request(url)).status).toBe(401);
    expect(ops.llamadasIndicadores.every((l) => l.organizationId === ctx.organizationId)).toBe(true);
  });

  it("base sin la 116: disponible false honesto; rechazo de la base 403; despliegue sin repositorio 503", async () => {
    const { ctx, app, ops, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/kpis/operacion?desde=2026-12-08&hasta=2026-12-14`;
    ops.rechazoSiguiente = new ReportesOpsRechazadoError("sin_acceso", "x");
    expect((await app.request(url, authedGet(ctx.staff.owner.token))).status).toBe(403);
    ops.noDisponible = true;
    const r = await app.request(url, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: false });
    const sin = await montar({ sinRepo: true });
    expect((await sin.app.request(`${sin.p(sin.ctx.propertyIdA)}/kpis/operacion`, authedGet(sin.ctx.staff.owner.token))).status).toBe(503);
  });
});

describe("PUT kpis/operacion/metas", () => {
  it("solo el dueno guarda las metas y queda en la bitacora con antes y despues", async () => {
    const { ctx, app, ops, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/kpis/operacion/metas`;
    const r = await app.request(url, authedJson(ctx.staff.owner.token, METAS, "PUT"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ metas: METAS });
    expect(ops.guardados).toEqual([{ organizationId: ctx.organizationId, actorUserId: ctx.staff.owner.id, metas: METAS }]);
    const audit = ctx.restaurantesRepo.auditLog.find((a) => a.action === "configuracion.metas_operacion_actualizadas");
    expect(audit).toMatchObject({ organizationId: ctx.organizationId, antes: "cancelación: sin meta; quejas: sin meta; demoras: sin meta", despues: "cancelación: 5%; quejas: 2.5%; demoras: sin meta" });
    for (const token of [ctx.staff.admin.token, ctx.staff.staffSucursalA.token, ctx.staff.otroOrgOwner.token]) {
      expect([403, 404]).toContain((await app.request(url, authedJson(token, METAS, "PUT"))).status);
    }
    expect(ops.guardados).toHaveLength(1);
  });

  it("cuerpo invalido 400; base sin la 116 503", async () => {
    const { ctx, app, ops, p } = await montar();
    const url = `${p(ctx.propertyIdA)}/kpis/operacion/metas`;
    for (const malo of [{}, { ...METAS, metaQuejaPct: 120 }, { ...METAS, metaQuejaPct: 1.25 }, { ...METAS, extra: 1 }]) {
      expect((await app.request(url, authedJson(ctx.staff.owner.token, malo, "PUT"))).status).toBe(400);
    }
    ops.noDisponible = true;
    expect((await app.request(url, authedJson(ctx.staff.owner.token, METAS, "PUT"))).status).toBe(503);
  });
});

describe("GET solicitudes", () => {
  it("owner y admin general listan con filtros validados; admin acotado y staff no", async () => {
    const { ctx, app, ops, p } = await montar();
    ops.solicitudesPorOrg.set(ctx.organizationId, [
      { id: "s1", tipo: "exportacion", accion: "historial.exportado", estado: "completada", origen: "staff", actorNombre: "Owner", propertyId: null, sucursal: null, detalle: "formato=xlsx", creadaAt: "2026-12-14T10:00:00.000Z" },
      { id: "s2", tipo: "cierre", accion: "cierre.dia_automatico", estado: "completada", origen: "sistema", actorNombre: null, propertyId: ctx.propertyIdA, sucursal: "Centro", detalle: "dia 2026-12-13", creadaAt: "2026-12-14T06:00:00.000Z" },
    ]);
    const url = `${p(ctx.propertyIdA)}/solicitudes`;
    const r = await app.request(`${url}?tipo=cierre&desde=2026-12-01&hasta=2026-12-14&limite=10`, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: true, items: [{ id: "s2", origen: "sistema" }], limite: 10 });
    expect(ops.llamadasSolicitudes[0]).toMatchObject({ organizationId: ctx.organizationId, tipo: "cierre", desde: "2026-12-01", hasta: "2026-12-14", limite: 10 });
    expect((await app.request(url, authedGet(ctx.staff.admin.token))).status).toBe(200);
    expect((await app.request(url, authedGet(ctx.staff.adminSucursalA.token))).status).toBe(403);
    expect((await app.request(url, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    for (const q of ["?tipo=pedidos", "?desde=ayer", "?desde=2026-12-14&hasta=2026-12-01", "?limite=0", "?limite=501"]) {
      expect((await app.request(`${url}${q}`, authedGet(ctx.staff.owner.token))).status).toBe(400);
    }
  });
});

describe("GET catalogo/matriz", () => {
  it("owner la edita, staff acotado no la ve; base sin la 116 honesta", async () => {
    const { ctx, app, ops, p } = await montar();
    ops.matrizPorOrg.set(ctx.organizationId, { sucursales: [{ id: ctx.propertyIdA, nombre: "Centro" }], productos: [{ id: "p1", nombre: "Taco", categoria: null, precioBase: 25 }], celdas: [] });
    const url = `${p(ctx.propertyIdA)}/catalogo/matriz`;
    const r = await app.request(url, authedGet(ctx.staff.owner.token));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ disponible: true, puedeEditar: true, productos: [{ id: "p1" }] });
    expect((await app.request(url, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await app.request(url, authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    ops.noDisponible = true;
    expect(await (await app.request(url, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
  });
});
