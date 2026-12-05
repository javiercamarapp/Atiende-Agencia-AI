// Vista previa de voz: cada sesion abre audio en vivo con el proveedor, pagado con la llave de la PLATAFORMA. Los topes deben seguir al usuario
// (no al origen de red, que se puede cambiar) y sumar un tope diario por organizacion, igual que la prueba del agente de WhatsApp.
import { describe, expect, it } from "vitest";
import { FakeVoiceProvider, InMemoryVozRepository, actorHash } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import * as vozAdmin from "../src/routes/verticals/restaurantes/voz-admin.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const limites = (vozAdmin as unknown as { VOZ_PREVIEW_LIMITES?: { porUsuarioPor10Min: number; porOrganizacionPorDia: number } }).VOZ_PREVIEW_LIMITES;

async function construir() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const voz = new InMemoryVozRepository();
  voz.seedProperty(ctx.propertyIdA, ctx.organizationId);
  const provider = new FakeVoiceProvider();
  // Secreto de firma de la vista previa, armado en ejecucion (solo necesita el largo minimo).
  const secreto = Array.from({ length: 40 }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");
  const deps: AppDeps = { ...ctx.deps, vozRepo: () => voz, voiceProvider: provider, env: { ...ctx.deps.env, voicePreviewTokenSecret: secreto } };
  const app = buildApp(deps);
  const pedir = (token: string, ip: string) => app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/voz/preview/sesion`, authedJson(token, {}, "POST", { "x-forwarded-for": ip }));
  return { ctx, provider, pedir };
}

describe("vista previa de voz: topes", () => {
  it("el tope por usuario no se reinicia al cambiar de origen de red", async () => {
    const tope = limites?.porUsuarioPor10Min;
    expect(tope).toBeGreaterThan(0);
    const s = await construir();
    let ultimo = 0;
    for (let i = 0; i <= (tope ?? 0); i += 1) ultimo = (await s.pedir(s.ctx.staff.owner.token, `198.51.100.${i + 1}`)).status;
    expect(ultimo).toBe(429);
    expect(s.provider.emitidas).toHaveLength(tope ?? 0);
  });

  it("tope diario por organizacion: agotado, ningun usuario de esa organizacion emite otra sesion (429 con su motivo)", async () => {
    const tope = limites?.porOrganizacionPorDia;
    expect(tope).toBeGreaterThan(0);
    const s = await construir();
    for (let i = 0; i < (tope ?? 0); i += 1) await s.ctx.restaurantesRepo.consumeRateLimit("voz-preview-org", actorHash(s.ctx.organizationId), tope ?? 0, 86_400);
    for (const token of [s.ctx.staff.owner.token, s.ctx.staff.admin.token]) {
      const res = await s.pedir(token, "203.0.113.9");
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ code: "voz_preview_tope" });
    }
    expect(s.provider.emitidas).toHaveLength(0);
  });

  it("dentro de los topes la sesion se emite como siempre", async () => {
    const s = await construir();
    expect((await s.pedir(s.ctx.staff.owner.token, "203.0.113.9")).status).toBe(201);
    expect(s.provider.emitidas).toHaveLength(1);
  });
});
