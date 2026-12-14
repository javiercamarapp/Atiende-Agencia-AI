// Productores de notificaciones de restaurantes: alertas de voz (costo del dia y tasa de error).
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../src/app.ts";
import { buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";
import { InMemoryVozKpiRepository, diaVacio } from "@atiende/domain-restaurantes";
import { conEmisiones } from "./support/emisiones.ts";

describe("alertas de voz (costo del dia y tasa de error)", () => {
  afterEach(() => vi.useRealTimers());

  async function setup(opciones: { alEmitir?: () => number } = {}) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T18:00:00Z"));
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const kpi = new InMemoryVozKpiRepository();
    kpi.hoy = "2026-03-10";
    kpi.dias.set(`${ctx.organizationId}:${ctx.propertyIdA}`, [{ ...diaVacio("2026-03-10"), llamadas: 6, erroresProveedor: 3, costoVozMicroUsd: 5_000_000, costoTotalCentavosMxn: 10000 }]);
    const { deps, emisiones } = conEmisiones({ ...ctx.deps, vozKpiRepo: () => kpi }, opciones);
    const app = buildApp(deps);
    const base = `/v1/restaurantes/${ctx.propertyIdA}/admin/voz`;
    await app.request(`${base}/alertas/config`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${ctx.staff.owner.token}` }, body: JSON.stringify({ umbralCostoDiaCentavosMxn: 8000, umbralTasaErrorPct: 40, minLlamadasTasaError: 3 }) });
    const evaluar = () => app.request(`${base}/alertas/evaluar`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ctx.staff.owner.token}` }, body: "{}" });
    return { ctx, emisiones, evaluar };
  }

  it("la evaluacion que dispara costo y tasa de error por primera vez emite UNA por tipo con clave sucursal + dia, a owner/admin y sin cifras; la segunda evaluacion no emite", async () => {
    const { ctx, emisiones, evaluar } = await setup();
    expect((await evaluar()).status).toBe(200);
    expect(emisiones.map((e) => e.evento)).toEqual(["restaurantes.costo.umbral_voz", "restaurantes.voz.tasa_error_alta"]);
    expect(emisiones[0]).toMatchObject({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, categoria: "cierres", enlace: "/restaurantes/{orgSlug}/agente-voz", dedupeKey: `restaurantes.costo.umbral_voz:${ctx.propertyIdA}:2026-03-10`, roles: null });
    expect(emisiones[1]).toMatchObject({ categoria: "salud", dedupeKey: `restaurantes.voz.tasa_error_alta:${ctx.propertyIdA}:2026-03-10` });
    // «Sin cifras»: el texto visible no trae el costo ni el umbral. Solo se revisan los campos de texto de la persona; los identificadores
    // (UUID, clave de dedupe, enlace) llevan digitos aleatorios y harian la aserción intermitente.
    const ID = new Set(["evento", "organizationId", "propertyId", "categoria", "enlace", "dedupeKey", "severidad", "tipo"]);
    for (const e of emisiones) {
      const textos = Object.entries(e as unknown as Record<string, unknown>).filter(([k, v]) => !ID.has(k) && typeof v === "string").map(([, v]) => v as string);
      expect(textos.length).toBeGreaterThan(0);
      for (const t of textos) expect(t).not.toMatch(/\b(?:10[,. ]?000|8[,. ]?000)\b|\$\s?\d|MXN/);
    }
    expect((await evaluar()).status).toBe(200);
    expect(emisiones).toHaveLength(2);
  });

  it("una emision que falla (base sin migrar) no cambia la respuesta de la evaluacion", async () => {
    const { evaluar } = await setup({
      alEmitir: () => {
        throw Object.assign(new Error("function core.emit_notification does not exist"), { code: "42883" });
      },
    });
    const res = await evaluar();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { alertas: unknown[] }).alertas).toHaveLength(2);
  });
});
