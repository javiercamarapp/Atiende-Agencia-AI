// L-01 -- segundo factor TOTP por HTTP real (Hono + repos en memoria).
// El SQL/RLS real se prueba en scripts/verify-staff-2fa; aqui se prueba la logica de rutas.
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeTotp } from "@atiende/core-auth";
import { InMemoryStaffSecurityRepository } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { CLAVE_DE_PRUEBA, buildRestaurantesKpiTestContext, authedJson } from "./restaurantes-admin-kpis-fixtures.ts";
import { TEST_ENV } from "./fixtures.ts";

afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const security = new InMemoryStaffSecurityRepository(ctx.deps.coreRepo as InMemoryCoreRepository);
  const deps = { ...ctx.deps, staffSecurityRepo: security };
  return { ctx, security, app: buildApp(deps) };
}

type App = ReturnType<typeof buildApp>;

/** Alta completa: devuelve el secreto y los codigos de respaldo. */
async function enroll(app: App, token: string): Promise<{ secret: string; backupCodes: string[] }> {
  const setup = await app.request("/auth/2fa/setup", authedJson(token, { password: CLAVE_DE_PRUEBA }));
  expect(setup.status).toBe(201);
  const { secret } = (await setup.json()) as { secret: string };
  const confirm = await app.request("/auth/2fa/confirm", authedJson(token, { code: computeTotp(secret, Date.now()) }));
  expect(confirm.status).toBe(200);
  const { backupCodes } = (await confirm.json()) as { backupCodes: string[] };
  return { secret, backupCodes };
}

describe("POST /auth/2fa/setup, /confirm y GET /status", () => {
  it("requiere sesion; el estado inicial es 'disponible, sin activar'", async () => {
    const { app, ctx } = await setup();
    expect((await app.request("/auth/2fa/status")).status).toBe(401);
    const res = await app.request("/auth/2fa/status", authedJson(ctx.staff.owner.token));
    expect(await res.json()).toEqual({ available: true, enabled: false, pending: false, lockedUntil: null, backupCodesRemaining: 0 });
  });

  it("alta: setup devuelve secreto y otpauth (el secreto se guarda CIFRADO); confirmar con codigo correcto activa y entrega 8 respaldos una vez", async () => {
    const { app, ctx, security } = await setup();
    const res = await app.request("/auth/2fa/setup", authedJson(ctx.staff.owner.token, { password: CLAVE_DE_PRUEBA }));
    const body = (await res.json()) as { secret: string; otpauthUrl: string };
    expect(body.otpauthUrl).toContain(`otpauth://totp/Atiende:${encodeURIComponent(ctx.staff.owner.email)}`);
    const stored = await security.getTotpSecret(ctx.staff.owner.id);
    expect(stored?.secretCiphertext).not.toContain(body.secret);
    expect((await (await app.request("/auth/2fa/status", authedJson(ctx.staff.owner.token))).json()) as { pending: boolean }).toMatchObject({ pending: true, enabled: false });

    const confirm = await app.request("/auth/2fa/confirm", authedJson(ctx.staff.owner.token, { code: computeTotp(body.secret, Date.now()) }));
    expect(confirm.status).toBe(200);
    const { backupCodes } = (await confirm.json()) as { backupCodes: string[] };
    expect(backupCodes).toHaveLength(8);
    expect((await (await app.request("/auth/2fa/status", authedJson(ctx.staff.owner.token))).json()) as { enabled: boolean }).toMatchObject({ enabled: true, backupCodesRemaining: 8 });
  });

  it("confirmar con codigo incorrecto -> 422 (nunca 401) y cuenta el fallo; 5 fallos -> 429 bloqueado", async () => {
    const { app, ctx } = await setup();
    await app.request("/auth/2fa/setup", authedJson(ctx.staff.owner.token, { password: CLAVE_DE_PRUEBA }));
    for (let i = 0; i < 4; i += 1) {
      const bad = await app.request("/auth/2fa/confirm", authedJson(ctx.staff.owner.token, { code: "000000" }));
      expect(bad.status).toBe(422);
      expect(((await bad.json()) as { code: string }).code).toBe("second_factor_invalid");
    }
    const locked = await app.request("/auth/2fa/confirm", authedJson(ctx.staff.owner.token, { code: "000000" }));
    expect(locked.status).toBe(429);
    expect(((await locked.json()) as { code: string }).code).toBe("second_factor_locked");
  });

  it("formato de codigo invalido -> 400; setup con 2FA activo -> 409", async () => {
    const { app, ctx } = await setup();
    await app.request("/auth/2fa/setup", authedJson(ctx.staff.owner.token, { password: CLAVE_DE_PRUEBA }));
    expect((await app.request("/auth/2fa/confirm", authedJson(ctx.staff.owner.token, { code: "abc" }))).status).toBe(400);
    await enroll(app, ctx.staff.admin.token);
    expect((await app.request("/auth/2fa/setup", authedJson(ctx.staff.admin.token, { password: CLAVE_DE_PRUEBA }))).status).toBe(409);
  });

  it("aislamiento entre usuarios: el 2FA de uno no afecta el estado de otro", async () => {
    const { app, ctx } = await setup();
    await enroll(app, ctx.staff.owner.token);
    const other = await app.request("/auth/2fa/status", authedJson(ctx.staff.admin.token));
    expect(await other.json()).toMatchObject({ enabled: false });
  });
});

describe("POST /auth/2fa/backup-codes y /disable", () => {
  it("regenerar exige segundo factor; los codigos viejos dejan de servir", async () => {
    const { app, ctx } = await setup();
    const { backupCodes } = await enroll(app, ctx.staff.owner.token);
    expect((await app.request("/auth/2fa/backup-codes", authedJson(ctx.staff.owner.token, { code: "000000" }))).status).toBe(422);
    const res = await app.request("/auth/2fa/backup-codes", authedJson(ctx.staff.owner.token, { backupCode: backupCodes[0] }));
    expect(res.status).toBe(200);
    const fresh = ((await res.json()) as { backupCodes: string[] }).backupCodes;
    expect(fresh).toHaveLength(8);
    const old = await app.request("/auth/2fa/backup-codes", authedJson(ctx.staff.owner.token, { backupCode: backupCodes[2] }));
    expect(old.status).toBe(422);
  });

  it("desactivar exige contrasena actual Y segundo factor", async () => {
    const { app, ctx } = await setup();
    const { backupCodes } = await enroll(app, ctx.staff.owner.token);
    const badPassword = await app.request("/auth/2fa/disable", authedJson(ctx.staff.owner.token, { password: "mala", backupCode: backupCodes[0] }));
    expect(badPassword.status).toBe(422);
    expect(((await badPassword.json()) as { code: string }).code).toBe("current_password_invalid");
    const ok = await app.request("/auth/2fa/disable", authedJson(ctx.staff.owner.token, { password: ctx.staff.owner.password, backupCode: backupCodes[0] }));
    expect(ok.status).toBe(200);
    expect(await (await app.request("/auth/2fa/status", authedJson(ctx.staff.owner.token))).json()).toMatchObject({ enabled: false });
  });
});

describe("base sin migrar (compatibilidad)", () => {
  it("status responde available:false; setup responde 503; sin puerto igual", async () => {
    const { app, ctx, security } = await setup();
    security.available = false;
    expect(await (await app.request("/auth/2fa/status", authedJson(ctx.staff.owner.token))).json()).toMatchObject({ available: false, enabled: false });
    const setupRes = await app.request("/auth/2fa/setup", authedJson(ctx.staff.owner.token, { password: CLAVE_DE_PRUEBA }));
    expect(setupRes.status).toBe(503);
    expect(((await setupRes.json()) as { code: string }).code).toBe("two_factor_unavailable");

    const bare = buildApp(ctx.deps); // sin staffSecurityRepo
    expect(await (await bare.request("/auth/2fa/status", authedJson(ctx.staff.owner.token))).json()).toMatchObject({ available: false });
    expect((await bare.request("/auth/2fa/setup", authedJson(ctx.staff.owner.token, { password: CLAVE_DE_PRUEBA }))).status).toBe(503);
  });
});

describe("avisos por correo de la verificacion en dos pasos", () => {
  it("uno al activarla y otro al desactivarla; ninguno lleva el secreto ni los codigos de respaldo", async () => {
    const { ctx, security } = await setup();
    const app = buildApp({ ...ctx.deps, staffSecurityRepo: security, env: { ...TEST_ENV, resend: { apiKey: "clave-de-prueba", from: "atiende <n@atiende.ai>" } } });
    const sent: Array<{ to: string[]; subject: string; html: string; text: string }> = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response("{}", { status: 200 });
    });
    const { secret, backupCodes } = await enroll(app, ctx.staff.owner.token);
    const fuera = await app.request("/auth/2fa/disable", authedJson(ctx.staff.owner.token, { password: ctx.staff.owner.password, backupCode: backupCodes[0] }));
    expect(fuera.status).toBe(200);
    expect(sent.map((m) => m.subject)).toEqual(["Activaste la verificación en dos pasos", "Desactivaste la verificación en dos pasos"]);
    expect(sent.every((m) => m.to[0] === ctx.staff.owner.email)).toBe(true);
    for (const oculto of [secret, ...backupCodes]) expect(JSON.stringify(sent)).not.toContain(oculto);
  });
});
