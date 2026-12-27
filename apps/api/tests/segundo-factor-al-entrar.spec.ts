// El segundo factor protege la entrada: con él activo ninguna puerta entrega sesión sin el código; sin él, nada cambia.
// SQL real (vencimiento, intentos, un uso, solo sistema): scripts/verify-reto-acceso.
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { computeTotp, hashInviteToken } from "@atiende/core-auth";
import { InMemoryStaffSecurityRepository, StaffSecurityUnavailableError } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { CLAVE_DE_PRUEBA, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";
import { jsonRequestInit } from "./fixtures.ts";

async function setup() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const core = ctx.deps.coreRepo as InMemoryCoreRepository;
  const security = new InMemoryStaffSecurityRepository(core);
  const app = buildApp({ ...ctx.deps, staffSecurityRepo: security });
  const { owner, admin, otroOrgOwner } = ctx.staff;
  const post = (ruta: string, cuerpo: unknown) => app.request(ruta, jsonRequestInit(cuerpo, { "x-forwarded-for": `10.${randomBytes(3).join(".")}` }));
  const activar = async (token: string) => {
    const { secret } = (await (await app.request("/auth/2fa/setup", authedJson(token, { password: CLAVE_DE_PRUEBA }))).json()) as { secret: string };
    const { backupCodes } = (await (await app.request("/auth/2fa/confirm", authedJson(token, { code: computeTotp(secret, Date.now()) }))).json()) as { backupCodes: string[] };
    return { secret, backupCodes, siguiente: () => computeTotp(secret, Date.now() + 30_000) };
  };
  const entrar = (s = owner) => post("/auth/login", { email: s.email, password: s.password });
  const reto = async (res: Response) => {
    expect(res.status).toBe(403);
    const cuerpo = (await res.json()) as Record<string, unknown>;
    expect(cuerpo).toMatchObject({ code: "second_factor_required" });
    expect(cuerpo).not.toHaveProperty("token");
    expect(cuerpo).not.toHaveProperty("refreshToken");
    return cuerpo["reto"] as string;
  };
  const canjear = (r: string, factor: object) => post("/auth/second-factor", { reto: r, ...factor });
  return { ctx, app, core, security, owner, admin, otroOrgOwner, post, activar, entrar, reto, canjear };
}

describe("con el factor activo ninguna entrada da sesión", () => {
  it("contraseña: reto y, con el código, sesión completa; el mismo reto no sirve dos veces", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    const r = await t.reto(await t.entrar());
    const ok = await t.canjear(r, { code: f.siguiente() });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ email: t.owner.email, token: expect.any(String), refreshToken: expect.any(String), organizations: expect.any(Array) });
    expect((await t.canjear(r, { backupCode: f.backupCodes[0] })).status).toBe(410);
  });

  it("enlace por correo y Google (canje del código de un uso)", async () => {
    const t = await setup();
    await t.activar(t.owner.token);
    await t.core.createAuthExchangeCode({ staffId: t.owner.id, codeHash: hashInviteToken("c1"), expiresAt: new Date(Date.now() + 60_000).toISOString() });
    await t.reto(await t.post("/auth/exchange-code", { code: "c1" }));
  });

  it("invitación para una cuenta que ya existía: el token no llega ni al reto, hay que entrar con esa cuenta (y su factor) primero", async () => {
    const t = await setup();
    const { siguiente } = await t.activar(t.otroOrgOwner.token);
    const org = (await t.core.findMembershipsByUserId(t.owner.id))[0]!;
    await t.core.createStaffInvite({ email: t.otroOrgOwner.email, organizationId: org.organizationId, platformRole: "admin", verticalRole: "admin", propertyIds: null, invitedBy: t.owner.id, tokenHash: hashInviteToken("inv"), expiresAt: new Date(Date.now() + 60_000).toISOString() });
    const sin = await t.post("/auth/accept-invite", { token: "inv", fullName: "Ana", password: randomBytes(9).toString("hex") });
    expect(sin.status).toBe(409);
    expect(await sin.json()).toEqual(expect.objectContaining({ code: "staff_invite_requiere_sesion" }));

    const reto = await t.reto(await t.entrar(t.otroOrgOwner));
    const { token } = (await (await t.canjear(reto, { code: siguiente() })).json()) as { token: string };
    const con = await t.app.request("/auth/accept-invite", authedJson(token, { token: "inv" }));
    expect(con.status).toBe(200);
    expect((await t.core.findMembershipsByUserId(t.otroOrgOwner.id)).map((m) => m.organizationId)).toContain(org.organizationId);
  });

  it("restablecer la contraseña no quita el factor ni inicia sesión", async () => {
    const t = await setup();
    await t.activar(t.owner.token);
    await t.security.createPasswordResetToken({ staffId: t.owner.id, tokenHash: hashInviteToken("rst"), expiresAt: new Date(Date.now() + 60_000).toISOString() });
    const nueva = randomBytes(9).toString("hex");
    expect(await (await t.post("/auth/password-reset/confirmar", { token: "rst", newPassword: nueva })).json()).toEqual({ ok: true });
    await t.reto(await t.post("/auth/login", { email: t.owner.email, password: nueva }));
  });
});

describe("el reto", () => {
  it("vence a los 5 minutos", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    const r = await t.reto(await t.entrar());
    t.security.now = () => Date.now() + 5 * 60_000 + 1;
    expect((await t.canjear(r, { backupCode: f.backupCodes[0] })).status).toBe(410);
  });

  it("es de una sola cuenta: el código válido de otra persona no lo abre", async () => {
    const t = await setup();
    await t.activar(t.owner.token);
    const otra = await t.activar(t.admin.token);
    const r = await t.reto(await t.entrar());
    expect((await t.canjear(r, { code: otra.siguiente() })).status).toBe(422);
    expect((await t.canjear(r, { backupCode: otra.backupCodes[0] })).status).toBe(422);
  });

  it("código de recuperación: el segundo uso se rechaza aunque el reto sea nuevo", async () => {
    const t = await setup();
    const { backupCodes } = await t.activar(t.owner.token);
    expect((await t.canjear(await t.reto(await t.entrar()), { backupCode: backupCodes[0] })).status).toBe(200);
    expect((await t.canjear(await t.reto(await t.entrar()), { backupCode: backupCodes[0] })).status).toBe(422);
  });

  it("código de la app repetido en otro reto: rechazado", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    const codigo = f.siguiente();
    expect((await t.canjear(await t.reto(await t.entrar()), { code: codigo })).status).toBe(200);
    expect((await t.canjear(await t.reto(await t.entrar()), { code: codigo })).status).toBe(422);
  });

  it("5 fallos bloquean la CUENTA: pedir otro reto no da más intentos, ni con un código bueno", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    const r = await t.reto(await t.entrar());
    const estados: number[] = [];
    for (let i = 0; i < 5; i++) estados.push((await t.canjear(r, { code: "000000" })).status);
    expect(estados).toEqual([422, 422, 422, 422, 429]);
    expect((await t.canjear(r, { backupCode: f.backupCodes[0] })).status).toBe(410);
    expect((await t.canjear(await t.reto(await t.entrar()), { backupCode: f.backupCodes[0] })).status).toBe(429);
  });

  it("dos canjes a la vez con factores válidos distintos: una sola sesión", async () => {
    const t = await setup();
    const { backupCodes } = await t.activar(t.owner.token);
    const r = await t.reto(await t.entrar());
    const estados = (await Promise.all([t.canjear(r, { backupCode: backupCodes[0] }), t.canjear(r, { backupCode: backupCodes[1] })])).map((x) => x.status).sort();
    expect(estados).toEqual([200, 410]);
  });

  it("cerrar todas las sesiones anula los retos pendientes; uno inventado no dice nada", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    t.security.now = () => Date.now() - 5_000;
    const r = await t.reto(await t.entrar());
    t.security.now = () => Date.now();
    await t.security.revokeAllSessions(t.owner.id);
    expect((await t.canjear(r, { backupCode: f.backupCodes[0] })).status).toBe(410);
    expect((await t.canjear("x".repeat(43), { code: "123456" })).status).toBe(410);
    expect((await t.canjear(r, {})).status).toBe(400);
  });
});

describe("quien ya entró no vuelve a escribirlo", () => {
  it("la sesión de antes de activarlo y la verificada renuevan y cambian de cuenta", async () => {
    const t = await setup();
    const previa = (await (await t.entrar()).json()) as { token: string; refreshToken: string };
    const f = await t.activar(t.owner.token);
    expect((await t.post("/auth/refresh", { refreshToken: previa.refreshToken })).status).toBe(200);
    const s = (await (await t.canjear(await t.reto(await t.entrar()), { code: f.siguiente() })).json()) as { token: string; refreshToken: string; organizations: { id: string }[] };
    expect((await t.app.request("/auth/select-org", authedJson(s.token, { organizationId: s.organizations[0]!.id, refreshToken: s.refreshToken }))).status).toBe(200);
    expect((await t.post("/auth/refresh", { refreshToken: s.refreshToken })).status).toBe(200);
  });
});

describe("quien no lo activó, y los fallos", () => {
  it("sin factor (o a medio activar) entra directo y no se consulta nada del segundo factor", async () => {
    const t = await setup();
    await t.app.request("/auth/2fa/setup", authedJson(t.owner.token, { password: CLAVE_DE_PRUEBA }));
    const espias = (["getTotpStatus", "getTotpSecret", "crearRetoAcceso"] as const).map((m) => vi.spyOn(t.security, m));
    expect((await t.entrar()).status).toBe(200);
    expect((await t.entrar(t.admin)).status).toBe(200);
    for (const e of espias) expect(e).not.toHaveBeenCalled();
  });

  it("base sin la 0116: todos entran como hoy y no se ofrece activarlo", async () => {
    const t = await setup();
    t.core.conSegundoFactor = null;
    expect((await t.entrar()).status).toBe(200);
    expect(await (await t.app.request("/auth/2fa/status", authedJson(t.owner.token))).json()).toMatchObject({ available: false });
    expect((await t.app.request("/auth/2fa/setup", authedJson(t.owner.token, { password: CLAVE_DE_PRUEBA }))).status).toBe(503);
  });

  it("activo y algo falla: nunca una sesión", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    const r = await t.reto(await t.entrar());
    vi.spyOn(t.security, "crearRetoAcceso").mockRejectedValueOnce(new Error("sin conexión")).mockRejectedValueOnce(new StaffSecurityUnavailableError());
    expect((await t.entrar()).status).toBe(500);
    expect((await t.entrar()).status).toBe(503);
    vi.spyOn(t.security, "getTotpSecret").mockRejectedValueOnce(new Error("sin conexión"));
    expect((await t.canjear(r, { backupCode: f.backupCodes[0] })).status).toBe(500);
    vi.spyOn(t.security, "consumirRetoAcceso").mockResolvedValueOnce(null);
    expect((await t.canjear(r, { backupCode: f.backupCodes[0] })).status).toBe(410);
  });

  it("al quitarlo se vuelve a entrar directo", async () => {
    const t = await setup();
    const f = await t.activar(t.owner.token);
    expect((await t.app.request("/auth/2fa/disable", authedJson(t.owner.token, { password: t.owner.password, backupCode: f.backupCodes[0] }))).status).toBe(200);
    expect((await t.entrar()).status).toBe(200);
  });
});
