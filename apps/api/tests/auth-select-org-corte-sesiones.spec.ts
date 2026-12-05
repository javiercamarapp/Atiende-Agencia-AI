// Endurecimiento: un access token emitido ANTES del corte de sesiones de la cuenta (cierre de todas las sesiones,
// cambio o restablecimiento de contraseña) no puede canjearse por una sesión nueva. /auth/select-org y
// /auth/sessions/cerrar-todas emiten refresh token a partir de un access token, así que revisan el mismo corte que
// /auth/refresh; y la sesión que emite /auth/select-org queda registrada en «Sesiones activas».
import { describe, expect, it } from "vitest";
import { InMemoryStaffSecurityRepository } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { buildLicitacionesTestContext, authedJson } from "./licitaciones-fixtures.ts";
import { TEST_ENV } from "./fixtures.ts";

function json(body: unknown): RequestInit {
  return { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } };
}

async function setup() {
  const ctx = await buildLicitacionesTestContext(buildApp);
  const core = ctx.deps.coreRepo as InMemoryCoreRepository;
  const security = new InMemoryStaffSecurityRepository(core);
  const deps = { ...ctx.deps, staffSecurityRepo: security, env: { ...TEST_ENV } };
  return { ctx, core, security, app: buildApp(deps) };
}

async function login(app: ReturnType<typeof buildApp>, cuenta: { email: string; password: string }) {
  const res = await app.request("/auth/login", json({ email: cuenta.email, password: cuenta.password }));
  expect(res.status).toBe(200);
  return (await res.json()) as { token: string; refreshToken: string };
}

describe("POST /auth/select-org respeta el corte de sesiones", () => {
  it("sin corte: emite token y refresh token válidos, y la sesión queda registrada", async () => {
    const { app, ctx } = await setup();
    const a = await login(app, ctx.staff.owner);
    const res = await app.request("/auth/select-org", authedJson(a.token, { organizationId: ctx.organizationId }));
    expect(res.status).toBe(200);
    const nueva = (await res.json()) as { token: string; refreshToken: string };
    const lista = await app.request("/auth/sessions/listar", authedJson(nueva.token, { refreshToken: nueva.refreshToken }));
    const { sessions } = (await lista.json()) as { sessions: Array<{ current: boolean }> };
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect((await app.request("/auth/refresh", json({ refreshToken: nueva.refreshToken }))).status).toBe(200);
  });

  it("access token emitido antes del corte: 401 y ningún token en la respuesta", async () => {
    const { app, ctx } = await setup();
    const a = await login(app, ctx.staff.owner);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await app.request("/auth/revoke-sessions", authedJson(a.token, {}))).status).toBe(200);

    const res = await app.request("/auth/select-org", authedJson(a.token, { organizationId: ctx.organizationId }));
    expect(res.status).toBe(401);
    const texto = await res.text();
    expect(texto).not.toContain("refreshToken");
    expect(texto).not.toMatch(/"token"/);
  });

  it("una organización ajena sigue dando 403 (el corte no cambia la regla de membresía)", async () => {
    const { app, ctx } = await setup();
    const a = await login(app, ctx.staff.owner);
    const res = await app.request("/auth/select-org", authedJson(a.token, { organizationId: "00000000-0000-4000-8000-00000000dead" }));
    expect(res.status).toBe(403);
  });
});

describe("POST /auth/sessions/cerrar-todas respeta el corte de sesiones", () => {
  it("access token emitido antes de un corte previo: 401, no entrega una sesión nueva", async () => {
    const { app, ctx } = await setup();
    const a = await login(app, ctx.staff.owner);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await app.request("/auth/revoke-sessions", authedJson(a.token, {}))).status).toBe(200);

    const res = await app.request("/auth/sessions/cerrar-todas", authedJson(a.token, {}));
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain("refreshToken");
  });

  it("una sesión iniciada después del corte sí puede cerrar las demás", async () => {
    const { app, ctx } = await setup();
    const a = await login(app, ctx.staff.owner);
    expect((await app.request("/auth/revoke-sessions", authedJson(a.token, {}))).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1100));
    const b = await login(app, ctx.staff.owner);
    expect((await app.request("/auth/sessions/cerrar-todas", authedJson(b.token, {}))).status).toBe(200);
  });
});
