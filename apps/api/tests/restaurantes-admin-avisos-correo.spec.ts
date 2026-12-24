// GET/PUT .../admin/avisos/correo: interruptores propios de owner/admin. La autoridad real se prueba en scripts/verify-correo-destinatarios.
import { describe, expect, it } from "vitest";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

async function construir(con0114 = true) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const guardadas: unknown[][] = [];
  const envolver = (s: TenantDbSession): TenantDbSession => ({
    exec: (sql) => s.exec(sql),
    query: async <T>(sql: string, params: unknown[] = []) => {
      if (/to_regprocedure/.test(sql)) return { rows: [{ existe: con0114 }] as T[] };
      if (/list_notification_preferences/.test(sql)) return { rows: guardadas.map((g) => ({ tipo: g[1], enabled: g[2] })).reverse() as T[] };
      if (/set_notification_preference/.test(sql)) {
        guardadas.push(params);
        return { rows: [] as T[] };
      }
      return s.query<T>(sql, params);
    },
  });
  const engine: TenancyEngine = { withAppSession: (claims, fn) => ctx.deps.engine.withAppSession(claims, (s) => fn(envolver(s))) };
  return { ctx, app: buildApp({ ...ctx.deps, engine }), ruta: `/v1/restaurantes/${ctx.propertyIdA}/admin/avisos/correo`, guardadas };
}

describe("avisos por correo", () => {
  it("encendidos por omision; cada interruptor se apaga por separado y solo para uno mismo", async () => {
    const { ctx, app, ruta, guardadas } = await construir();
    const t = ctx.staff.owner.token;
    expect(await (await app.request(ruta, authedGet(t))).json()).toEqual({ disponible: true, avisos: true, resumen: true });
    expect((await app.request(ruta, authedJson(t, { canal: "resumen", enabled: false }, "PUT"))).status).toBe(200);
    expect(guardadas).toEqual([[expect.any(String), "restaurantes.correo.resumen_dia", false]]);
    expect(await (await app.request(ruta, authedGet(t))).json()).toEqual({ disponible: true, avisos: true, resumen: false });
  });

  it("el personal no entra (403) y un cuerpo invalido es 400", async () => {
    const { ctx, app, ruta } = await construir();
    expect((await app.request(ruta, authedGet(ctx.staff.staffSucursalA.token))).status).toBe(403);
    expect((await app.request(ruta, authedJson(ctx.staff.staffSucursalA.token, { canal: "avisos", enabled: false }, "PUT"))).status).toBe(403);
    for (const cuerpo of [{ canal: "constructor", enabled: false }, { canal: "avisos" }, { enabled: true }]) expect((await app.request(ruta, authedJson(ctx.staff.owner.token, cuerpo, "PUT"))).status).toBe(400);
  });

  it("base sin la 0114: disponible false y el PUT responde 503 sin escribir", async () => {
    const { ctx, app, ruta, guardadas } = await construir(false);
    expect(await (await app.request(ruta, authedGet(ctx.staff.owner.token))).json()).toMatchObject({ disponible: false });
    expect((await app.request(ruta, authedJson(ctx.staff.owner.token, { canal: "avisos", enabled: false }, "PUT"))).status).toBe(503);
    expect(guardadas).toEqual([]);
  });
});
