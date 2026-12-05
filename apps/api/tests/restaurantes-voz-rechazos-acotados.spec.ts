// La bitacora de voz (`voice_tool_audit`) es permanente: no se edita, no se borra y no tiene purga. Un cliente sin credencial valida no debe poder
// hacerla crecer sin tope ni mantener ocupada la base: (1) las filas de rechazo de autenticacion se acotan por organizacion y ventana, y
// (2) hay un tope de solicitudes por origen ANTES de abrir la sesion de base y de autenticar. El trafico legitimo no cambia.
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import * as voz from "../src/routes/verticals/restaurantes/voice-auth.ts";
import { buildTestDeps, jsonRequestInit } from "./fixtures.ts";

const ORG = "los-taquitos-de-pm";
const LEGADO = { "x-atiende-tool-secret": "test-voice-tool-secret" };
// Valor cualquiera que no coincide con ningun secreto configurado (armado en ejecucion).
const AJENO = { "x-atiende-tool-secret": ["no", "es", "el", "secreto"].join("-") };
const limites = voz as unknown as { VOZ_RECHAZOS_AUDITADOS?: { max: number; windowMs: number }; VOZ_PREVIO_A_AUTENTICAR?: { max: number; windowMs: number } };

async function preparar() {
  const ctx = await buildTestDeps();
  const app = buildApp(ctx.deps);
  const buscar = (headers: Record<string, string>) => app.request(`/v1/restaurantes/${ORG}/products/search`, jsonRequestInit({ query: "coca", branch_slug: "fco-montejo" }, headers));
  const rechazos = () => ctx.restaurantesRepo.voiceToolAudit.filter((f) => f.outcome === "denied");
  return { ctx, app, buscar, rechazos };
}

describe("voz: rechazos de autenticacion acotados", () => {
  it("muchos intentos con credencial invalida dejan un numero acotado de filas en la bitacora, y todos reciben 401", async () => {
    const tope = limites.VOZ_RECHAZOS_AUDITADOS?.max;
    expect(tope).toBeGreaterThan(0);
    const s = await preparar();
    const intentos = (tope ?? 0) + 40;
    for (let i = 0; i < intentos; i += 1) expect((await s.buscar(AJENO)).status).toBe(401);
    expect(s.rechazos()).toHaveLength(tope ?? 0);
  });

  it("los intentos con token invalido y con secreto invalido comparten el mismo tope por organizacion", async () => {
    const tope = limites.VOZ_RECHAZOS_AUDITADOS?.max ?? 0;
    const s = await preparar();
    for (let i = 0; i < tope + 5; i += 1) {
      await s.buscar(AJENO);
      await s.buscar({ "x-atiende-call-token": "v1.abc" });
    }
    expect(s.rechazos()).toHaveLength(tope);
  });

  it("agotado el tope de rechazos, una llamada legitima sigue funcionando y su fila se registra", async () => {
    const tope = limites.VOZ_RECHAZOS_AUDITADOS?.max ?? 0;
    const s = await preparar();
    for (let i = 0; i < tope + 5; i += 1) await s.buscar(AJENO);
    const antes = s.ctx.restaurantesRepo.voiceToolAudit.filter((f) => f.outcome === "ok").length;
    expect((await s.buscar(LEGADO)).status).toBe(200);
    expect(s.ctx.restaurantesRepo.voiceToolAudit.filter((f) => f.outcome === "ok")).toHaveLength(antes + 1);
  });
});

describe("voz: tope por origen antes de autenticar", () => {
  it("pasado el tope, las solicitudes siguientes reciben 429 sin tocar la base ni la bitacora", async () => {
    const tope = limites.VOZ_PREVIO_A_AUTENTICAR?.max;
    expect(tope).toBeGreaterThan(0);
    const s = await preparar();
    for (let i = 0; i < (tope ?? 0); i += 1) await s.buscar(AJENO);
    const filas = s.ctx.restaurantesRepo.voiceToolAudit.length;
    const extra = await s.buscar(AJENO);
    expect(extra.status).toBe(429);
    expect(s.ctx.restaurantesRepo.voiceToolAudit).toHaveLength(filas);
    // Tambien la emision del token de llamada, que autentica con el mismo secreto.
    const emision = await s.app.request(`/v1/restaurantes/${ORG}/voice/call-token`, jsonRequestInit({ call_id: "c-1", caller_phone: "9991234567", branch_slug: "fco-montejo" }, AJENO));
    expect(emision.status).toBe(429);
  });

  it("el tope es por restaurante: otro restaurante desde el mismo origen no queda bloqueado", async () => {
    const tope = limites.VOZ_PREVIO_A_AUTENTICAR?.max ?? 0;
    const s = await preparar();
    for (let i = 0; i <= tope; i += 1) await s.buscar(AJENO);
    const otro = await s.app.request(`/v1/restaurantes/otro-restaurante/products/search`, jsonRequestInit({ query: "coca", branch_slug: "x" }, AJENO));
    expect(otro.status).not.toBe(429);
  });
});
