// Reparto fase 1 (migracion 119). Las reglas de permisos, candado y ventana viven en la base (Postgres real en scripts/verify-reparto-fase1); aqui:
// roles de la ruta, validacion de forma, traduccion de SQLSTATE a HTTP (409 ya asignado, 403, 404, 503 sin migrar), que la organizacion y la
// sucursal salgan de la sesion (nunca del cliente) y que el mensaje para el grupo no lleve PII por omision.
import { describe, expect, it } from "vitest";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

type Manejador = (params: unknown[]) => unknown[] | Error;

function pgError(code: string, message = `sqlstate ${code}`): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

async function contexto(manejadores: Record<string, Manejador>) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const llamadas: Array<{ funcion: string; params: unknown[] }> = [];
  const envolver = (session: TenantDbSession): TenantDbSession => ({
    exec: (sql) => session.exec(sql),
    query: async <T>(sql: string, params?: unknown[]) => {
      const funcion = Object.keys(manejadores).find((f) => sql.includes(f));
      if (funcion) {
        llamadas.push({ funcion, params: params ?? [] });
        const r = manejadores[funcion]!(params ?? []);
        if (r instanceof Error) throw r;
        return { rows: r as T[] };
      }
      return session.query<T>(sql, params);
    },
  });
  const engine: TenancyEngine = { withAppSession: (claims, fn) => ctx.deps.engine.withAppSession(claims, (s) => fn(envolver(s))) };
  return { ctx, app: buildApp({ ...ctx.deps, engine }), llamadas };
}

const URL = (p: string, resto: string) => `/v1/restaurantes/${p}/admin/reparto/${resto}`;
const ORDER = "00000000-0000-0000-0000-00000000c0c1";
const CONFIG = { mensajeDatosCompletos: false, desempateSegundos: 60, sinRepartidorMin: 8, noSalioMin: 20, vigilanciaActiva: true, agenteSinRespuestaMin: 10, sinPedidosMin: 90, escalarTrasMin: 15, escalarTrasIntentos: null };
const ASIGNACION = { repartidor_externo_id: null, nombre: "Juan Ficticio", telefono: "9990000010", primera_asignacion_at: "2026-12-14T18:00:00Z", asignado_at: "2026-12-14T18:00:00Z", desempate_hasta: "2026-12-14T18:01:00Z" };

describe("config de reparto", () => {
  it("GET: valores por omision (solo colonia en el mensaje, 60 s de desempate) para el equipo; repartidor y otra organizacion no", async () => {
    const { ctx, app } = await contexto({ "from restaurantes.reparto_config": () => [] });
    const res = await app.request(URL(ctx.propertyIdA, "config"), authedGet(ctx.staff.staffSucursalA.token));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ disponible: true, mensajeDatosCompletos: false, desempateSegundos: 60, configurado: false });
    expect((await app.request(URL(ctx.propertyIdA, "config"), authedGet(ctx.staff.repartidor.token))).status).toBe(403);
    expect([403, 404]).toContain((await app.request(URL(ctx.propertyIdA, "config"), authedGet(ctx.staff.otroOrgOwner.token))).status);
  });

  it("PUT: solo owner/admin de toda la organizacion; la organizacion sale de la sesion; fuera de rango 400; sin migrar 503", async () => {
    const { ctx, app, llamadas } = await contexto({ "reparto_guardar_config": () => [{}], "from restaurantes.reparto_config": () => [] });
    expect((await app.request(URL(ctx.propertyIdA, "config"), authedJson(ctx.staff.staffSucursalA.token, CONFIG, "PUT"))).status).toBe(403);
    expect((await app.request(URL(ctx.propertyIdA, "config"), authedJson(ctx.staff.adminSucursalA.token, CONFIG, "PUT"))).status).toBe(403);
    expect((await app.request(URL(ctx.propertyIdA, "config"), authedJson(ctx.staff.owner.token, { ...CONFIG, desempateSegundos: 9999 }, "PUT"))).status).toBe(400);
    const ok = await app.request(URL(ctx.propertyIdA, "config"), authedJson(ctx.staff.owner.token, CONFIG, "PUT"));
    expect(ok.status).toBe(200);
    const guardado = llamadas.find((l) => l.funcion === "reparto_guardar_config")!;
    expect(guardado.params).toEqual([ctx.organizationId, false, 60, 8, 20, true, 10, 90, 15, null]);

    const sinMigrar = await contexto({ "reparto_guardar_config": () => pgError("42883", "function restaurantes.reparto_guardar_config(uuid, boolean) does not exist") });
    expect((await sinMigrar.app.request(URL(sinMigrar.ctx.propertyIdA, "config"), authedJson(sinMigrar.ctx.staff.owner.token, CONFIG, "PUT"))).status).toBe(503);
  });
});

describe("asignacion de repartidor externo", () => {
  it("asigna con nombre y telefono capturados; la sucursal y el pedido van a la base tal cual", async () => {
    const { ctx, app, llamadas } = await contexto({ "reparto_asignar": () => [{ ...ASIGNACION, resultado: "asignado" }] });
    const res = await app.request(URL(ctx.propertyIdA, `pedidos/${ORDER}/asignar`), authedJson(ctx.staff.staffSucursalA.token, { nombre: " Juan  Ficticio ", telefono: "999 000 0010" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ resultado: "asignado", asignacion: { nombre: "Juan Ficticio", desempateHasta: "2026-12-14T18:01:00.000Z" } });
    expect(llamadas[0]!.params).toEqual([ctx.organizationId, ctx.propertyIdA, ORDER, null, "Juan Ficticio", "9990000010"]);
  });

  it("pasada la ventana la base responde 23505: 409; sin permiso 403; telefono invalido 400; pedido no uuid 400", async () => {
    const ya = await contexto({ "reparto_asignar": () => pgError("23505") });
    expect((await ya.app.request(URL(ya.ctx.propertyIdA, `pedidos/${ORDER}/asignar`), authedJson(ya.ctx.staff.owner.token, { nombre: "Otro", telefono: "9990000011" }))).status).toBe(409);
    const sin = await contexto({ "reparto_asignar": () => pgError("42501") });
    expect((await sin.app.request(URL(sin.ctx.propertyIdA, `pedidos/${ORDER}/asignar`), authedJson(sin.ctx.staff.owner.token, { repartidorExternoId: ORDER }))).status).toBe(403);
    expect((await sin.app.request(URL(sin.ctx.propertyIdA, `pedidos/${ORDER}/asignar`), authedJson(sin.ctx.staff.owner.token, { nombre: "X", telefono: "12" }))).status).toBe(400);
    expect((await sin.app.request(URL(sin.ctx.propertyIdA, "pedidos/no-es-uuid/asignar"), authedJson(sin.ctx.staff.owner.token, { nombre: "X", telefono: "9990000011" }))).status).toBe(400);
    expect((await sin.app.request(URL(sin.ctx.propertyIdA, `pedidos/${ORDER}/asignar`), authedJson(sin.ctx.staff.repartidor.token, { nombre: "X", telefono: "9990000011" }))).status).toBe(403);
  });

  it("liberar devuelve si habia asignacion", async () => {
    const { ctx, app } = await contexto({ "reparto_liberar": () => [{ liberado: true }] });
    const res = await app.request(URL(ctx.propertyIdA, `pedidos/${ORDER}/asignacion`), authedJson(ctx.staff.staffSucursalA.token, undefined, "DELETE"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ liberado: true });
  });
});

describe("pedido, metricas y vigilancia", () => {
  it("el mensaje para el grupo no lleva nombre ni direccion cuando la base no los entrega", async () => {
    const { ctx, app } = await contexto({
      "reparto_datos_mensaje": () => [
        { marca: "Terranorte", order_number: 1042, colonia: "Centro", referencia: "Portón verde", forma_pago: "efectivo", pago_transferencia_estado: null, total: "250.00", paga_con: null, datos_completos: false, cliente_nombre: null, cliente_direccion: null, estado: "preparando", canal: "domicilio", salio_at: null },
      ],
      "from restaurantes.asignacion_reparto": () => [],
    });
    const res = await app.request(URL(ctx.propertyIdA, `pedidos/${ORDER}`), authedGet(ctx.staff.staffSucursalA.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mensaje: string; asignacion: unknown; admiteRepartidor: boolean };
    expect(body.mensaje.split("\n")[0]).toBe("TERRANORTE PARA CENTRO $250");
    expect(body.mensaje).not.toMatch(/Cliente:|Dirección:/);
    expect(body.asignacion).toBeNull();
    expect(body.admiteRepartidor).toBe(true);
  });

  it("metricas con promedios; dias fuera de rango 400", async () => {
    const { ctx, app } = await contexto({
      "from restaurantes.asignacion_reparto a": () => [{ order_id: ORDER, order_number: 7, created_at: "2026-12-14T18:00:00Z", promovido_at: null, primera_asignacion_at: "2026-12-14T18:05:00Z", salio_at: "2026-12-14T18:12:00Z" }],
    });
    const res = await app.request(URL(ctx.propertyIdA, "metricas?dias=7"), authedGet(ctx.staff.staffSucursalA.token));
    expect(await res.json()).toMatchObject({ disponible: true, promedioAsignacionMin: 5, promedioSalidaMin: 7, dias: 7 });
    expect((await app.request(URL(ctx.propertyIdA, "metricas?dias=90"), authedGet(ctx.staff.staffSucursalA.token))).status).toBe(400);
  });

  it("vigilancia: sin canal conectado = «sin_canal», nunca alarma; sin migrar = disponible:false", async () => {
    const { ctx, app } = await contexto({
      "agente_vigilancia_estado": () => [{ canal_conectado: false, vigilancia_activa: true, agente_sin_respuesta_min: 10, sin_pedidos_min: 90, ultimo_mensaje_at: null, ultima_respuesta_at: null, pendientes_atrasados: 0, ultimo_pedido_at: null }],
    });
    expect(await (await app.request(URL(ctx.propertyIdA, "vigilancia"), authedGet(ctx.staff.staffSucursalA.token))).json()).toMatchObject({ disponible: true, estado: "sin_canal" });
    const sinMigrar = await contexto({ "agente_vigilancia_estado": () => pgError("42883", "function restaurantes.agente_vigilancia_estado(uuid) does not exist") });
    expect(await (await sinMigrar.app.request(URL(sinMigrar.ctx.propertyIdA, "vigilancia"), authedGet(sinMigrar.ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
  });
});
