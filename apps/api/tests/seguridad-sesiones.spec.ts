// Sesiones y formas de entrar: un refresh token sirve una vez, un corte de sesiones alcanza a todo lo emitido antes, las formas nuevas de entrar piden la
// contrasena y ninguna respuesta dice si una cuenta existe.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signOAuthState, verifyRefreshToken } from "@atiende/core-auth";
import { getAccountLoginLockout, resetDefaultLoginLockoutForTests, resetDefaultRateLimiterForTests } from "@atiende/core-ratelimit";
import { InMemoryCoreRepository, InMemoryStaffSecurityRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { corteDeSesiones, generarTokenDeCuenta, tokenAnteriorAlCorte } from "../src/corte-sesiones.ts";
import type { AppDeps } from "../src/deps.ts";
import { authedJson, buildRestaurantesKpiTestContext, CLAVE_DE_PRUEBA } from "./restaurantes-admin-kpis-fixtures.ts";
import { jsonRequestInit } from "./fixtures.ts";

interface Sesion {
  readonly token: string;
  readonly refreshToken: string;
  readonly organizations: { readonly id: string }[];
}

async function contexto(over: Partial<AppDeps> = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const core = ctx.deps.coreRepo as unknown as InMemoryCoreRepository;
  const deps: AppDeps = { ...ctx.deps, env: { ...ctx.deps.env, resend: { ...ctx.deps.env.resend, apiKey: "re_prueba" } }, staffSecurityRepo: new InMemoryStaffSecurityRepository(core), ...over };
  const app = buildApp(deps);
  const post = (ruta: string, cuerpo: unknown, ip = "10.1.1.1") => app.request(ruta, jsonRequestInit(cuerpo, { "x-forwarded-for": ip }));
  const entrar = async () => (await (await post("/auth/login", { email: ctx.staff.owner.email, password: CLAVE_DE_PRUEBA })).json()) as Sesion;
  return { ...ctx, core, deps, app, post, entrar };
}

const correos: { to: string[]; text: string }[] = [];
beforeEach(() => {
  resetDefaultRateLimiterForTests();
  resetDefaultLoginLockoutForTests();
  correos.length = 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    correos.push(JSON.parse(init.body as string));
    return new Response("{}", { status: 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const enlaceDe = (i: number, llave = "token"): string => new URL(/https?:\/\/\S+/.exec(correos[i]!.text)![0]).searchParams.get(llave)!;

describe("refresh token", () => {
  it("de varias renovaciones simultáneas con el mismo token solo una recibe sesión", async () => {
    const t = await contexto();
    const { refreshToken } = await t.entrar();
    const res = await Promise.all([1, 2, 3, 4].map(() => t.post("/auth/refresh", { refreshToken })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 429, 429, 429]);
  });

  it("volver a presentar uno gastado hace rato termina también la sesión que nació de él", async () => {
    const t = await contexto();
    const { refreshToken } = await t.entrar();
    const nueva = (await (await t.post("/auth/refresh", { refreshToken })).json()) as Sesion;
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ["Date"] });
    expect((await t.post("/auth/refresh", { refreshToken })).status).toBe(401);
    expect((await t.post("/auth/refresh", { refreshToken: nueva.refreshToken })).status).toBe(401);
    expect((await t.post("/auth/refresh", { refreshToken: (await t.entrar()).refreshToken })).status).toBe(200);
  });

  it("cerrar sesión con un token ya renovado cierra la sesión vigente", async () => {
    const t = await contexto();
    const { refreshToken } = await t.entrar();
    const nueva = (await (await t.post("/auth/refresh", { refreshToken })).json()) as Sesion;
    await t.post("/auth/logout", { refreshToken });
    expect((await t.post("/auth/refresh", { refreshToken: nueva.refreshToken })).status).toBe(401);
  });

  it("una renovación en vuelo cuando se cortan las sesiones no sobrevive al corte", async () => {
    const t = await contexto();
    const { refreshToken, token } = await t.entrar();
    const original = t.core.consumirRefreshToken.bind(t.core);
    vi.spyOn(t.core, "consumirRefreshToken").mockImplementationOnce(async (x) => {
      const r = await original(x);
      await t.app.request("/auth/revoke-sessions", authedJson(token, {}));
      return r;
    });
    const enVuelo = (await (await t.post("/auth/refresh", { refreshToken })).json()) as Sesion;
    expect((await t.post("/auth/refresh", { refreshToken: enVuelo.refreshToken })).status).toBe(401);
  });

  it("elegir organización exige una sesión viva, no solo un token de acceso que aún no vence", async () => {
    const t = await contexto();
    const s = await t.entrar();
    const elegir = (cuerpo: object) => t.app.request("/auth/select-org", authedJson(s.token, { organizationId: t.organizationId, ...cuerpo }));
    expect((await elegir({})).status).toBe(401);
    const otra = (await (await elegir({ refreshToken: s.refreshToken })).json()) as Sesion;
    expect((await verifyRefreshToken(otra.refreshToken, t.deps.env.jwtSecret)).sub).toBe(t.staff.owner.id);
    // No se gastó la de quien cambia, y al cerrarla ya no sirve para abrir más.
    await t.post("/auth/logout", { refreshToken: s.refreshToken });
    expect((await elegir({ refreshToken: s.refreshToken })).status).toBe(401);
  });
});

describe("una sesión nueva nace de una sesión viva", () => {
  it("la que se abre al elegir organización termina junto con el inicio de sesión del que viene", async () => {
    const t = await contexto();
    const s = await t.entrar();
    const nueva = (await (await t.post("/auth/refresh", { refreshToken: s.refreshToken })).json()) as Sesion;
    const elegida = (await (await t.app.request("/auth/select-org", authedJson(nueva.token, { organizationId: t.organizationId, refreshToken: nueva.refreshToken }))).json()) as Sesion;
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ["Date"] });
    expect((await t.post("/auth/refresh", { refreshToken: s.refreshToken })).status).toBe(401);
    expect((await t.post("/auth/refresh", { refreshToken: elegida.refreshToken })).status).toBe(401);
  });

  it("«cerrar las demás» no entrega sesión, ni corta ninguna, a quien solo conserva un token de acceso", async () => {
    const t = await contexto();
    const cerrada = await t.entrar();
    const viva = await t.entrar();
    await t.post("/auth/logout", { refreshToken: cerrada.refreshToken });
    const cerrarTodas = (s: Sesion, cuerpo: object) => t.app.request("/auth/sessions/cerrar-todas", authedJson(s.token, cuerpo));
    expect((await cerrarTodas(cerrada, {})).status).toBe(401);
    expect((await cerrarTodas(cerrada, { refreshToken: cerrada.refreshToken })).status).toBe(401);
    const nueva = await cerrarTodas(viva, { refreshToken: viva.refreshToken });
    expect(nueva.status).toBe(200);
    expect((await t.post("/auth/refresh", { refreshToken: ((await nueva.json()) as Sesion).refreshToken })).status).toBe(200);
  });

  it("probar contraseñas con una sesión abierta se topa por cuenta, aunque cambie de red o de pantalla", async () => {
    const t = await contexto();
    const { token } = await t.entrar();
    const con = (ruta: string, cuerpo: object, ip: string) => {
      const init = authedJson(token, cuerpo);
      return t.app.request(ruta, { ...init, headers: { ...(init.headers as Record<string, string>), "x-forwarded-for": ip } });
    };
    for (let i = 0; i < 10; i++) expect((await con("/auth/change-password", { currentPassword: `mala-${i}`, newPassword: "otra-distinta-9" }, `10.2.0.${i}`)).status).toBe(422);
    expect((await con("/auth/change-password", { currentPassword: "mala", newPassword: "otra-distinta-9" }, "10.3.0.1")).status).toBe(429);
  });
});

describe("enlaces pendientes", () => {
  it("el sello del token detecta un corte posterior y otra cuenta; los de antes de llevar sello se dejan a su caducidad", () => {
    const id = "8f14e45f-ceea-467f-a9d6-0c5b1b2f3a4d";
    const { tokenPlain } = generarTokenDeCuenta({ id, sessionsRevokedAt: null });
    expect(tokenAnteriorAlCorte(tokenPlain, { id })).toBe(false);
    expect(tokenAnteriorAlCorte(tokenPlain, { id, sessionsRevokedAt: "2026-12-27T10:00:00Z" })).toBe(true);
    expect(tokenAnteriorAlCorte(tokenPlain, { id: id.replace("8f", "9f") })).toBe(true);
    expect(tokenAnteriorAlCorte("x".repeat(43), { id })).toBe(false);
    expect(corteDeSesiones({ sessionsRevokedAt: "nada" })).toBe(0);
  });

  it("cambiar la contraseña deja sin efecto el enlace de acceso y el de restablecer que ya se habían pedido", async () => {
    const t = await contexto();
    const { token } = await t.entrar();
    await t.post("/auth/magic-link/iniciar", { email: t.staff.owner.email, vertical: "restaurantes" });
    await t.post("/auth/password-reset/solicitar", { email: t.staff.owner.email, vertical: "restaurantes" });
    const [acceso, restablecer] = [enlaceDe(0), enlaceDe(1)];
    const nueva = "contraseña-nueva-9";
    expect((await t.app.request("/auth/change-password", authedJson(token, { currentPassword: CLAVE_DE_PRUEBA, newPassword: nueva }))).status).toBe(200);
    const verificar = await t.app.request(`/auth/magic-link/verify?token=${acceso}&vertical=restaurantes`);
    expect(new URL(verificar.headers.get("location")!).searchParams.get("magic_link_error")).toBe("invalido_o_expirado");
    expect((await t.post("/auth/password-reset/confirmar", { token: restablecer, newPassword: "otra-distinta-9" })).status).toBe(400);
    expect((await t.post("/auth/login", { email: t.staff.owner.email, password: nueva })).status).toBe(200);
  });

  it("sin cortes de por medio los dos enlaces funcionan", async () => {
    const t = await contexto();
    await t.post("/auth/magic-link/iniciar", { email: t.staff.owner.email, vertical: "restaurantes" });
    const destino = new URL((await t.app.request(`/auth/magic-link/verify?token=${enlaceDe(0)}&vertical=restaurantes`)).headers.get("location")!);
    expect((await t.post("/auth/exchange-code", { code: destino.searchParams.get("code") })).status).toBe(200);
    await t.post("/auth/password-reset/solicitar", { email: t.staff.owner.email, vertical: "restaurantes" });
    expect((await t.post("/auth/password-reset/confirmar", { token: enlaceDe(1), newPassword: "otra-distinta-9" })).status).toBe(200);
  });
});

describe("pedir un correo de acceso", () => {
  it.each(["/auth/magic-link/iniciar", "/auth/password-reset/solicitar"])("%s responde sin esperar a buscar la cuenta ni a mandar el correo", async (ruta) => {
    const pendientes: Promise<unknown>[] = [];
    const t = await contexto({ enSegundoPlano: (p) => void pendientes.push(p) });
    const buscar = vi.spyOn(t.core, "findStaffByEmail");
    for (const email of [t.staff.owner.email, "nadie@correo.mx"]) {
      buscar.mockClear();
      const res = t.post(ruta, { email, vertical: "restaurantes" });
      expect((await res).status).toBe(200);
      expect(await (await res).json()).toEqual({ ok: true });
    }
    expect(pendientes).toHaveLength(2);
    await Promise.all(pendientes);
    expect(correos).toHaveLength(1);
  });

  it("un destinatario tiene tope aunque pidan desde muchas conexiones, y una conexión tiene tope aunque pida para muchos", async () => {
    const t = await contexto();
    for (let i = 0; i < 9; i++) expect((await t.post("/auth/magic-link/iniciar", { email: t.staff.owner.email, vertical: "restaurantes" }, `10.2.${i}.1`)).status).toBe(200);
    expect(correos).toHaveLength(5);
    const estados = [];
    for (let i = 0; i < 31; i++) estados.push((await t.post("/auth/password-reset/solicitar", { email: `p${i}@correo.mx`, vertical: "restaurantes" }, "10.9.9.9")).status);
    expect(estados.at(-2)).toBe(200);
    expect(estados.at(-1)).toBe(429);
  });
});

describe("entrar con contraseña", () => {
  it("una cuenta sin contraseña cuesta lo mismo que una que no existe, y el señuelo nunca abre", async () => {
    const t = await contexto();
    t.core.addStaff({ id: "2f14e45f-ceea-467f-a9d6-0c5b1b2f3a4d", email: "sin@correo.mx", fullName: "Sin", passwordHash: null, createdVia: "seed", emailVerifiedAt: null });
    for (const email of ["sin@correo.mx", "nadie@correo.mx"]) expect((await t.post("/auth/login", { email, password: "atiende-decoy-password-no-account" })).status).toBe(401);
  });

  it("muchas contraseñas malas contra una cuenta desde IP distintas pausan solo la contraseña", async () => {
    const t = await contexto();
    for (let i = 0; i < 50; i++) await getAccountLoginLockout().recordFailure(t.staff.owner.email);
    const res = await t.post("/auth/login", { email: t.staff.owner.email, password: CLAVE_DE_PRUEBA }, "10.3.3.3");
    expect(res.status).toBe(429);
    expect(((await res.json()) as { message: string }).message).toContain("enlace por correo");
    expect((await t.post("/auth/login", { email: t.staff.admin.email, password: CLAVE_DE_PRUEBA }, "10.3.3.3")).status).toBe(200);
    await t.post("/auth/magic-link/iniciar", { email: t.staff.owner.email, vertical: "restaurantes" });
    expect(correos).toHaveLength(1);
  });

  it("una sola IP que prueba muchos correos se topa", async () => {
    const t = await contexto();
    vi.spyOn(t.core, "findStaffByEmail").mockResolvedValue(null);
    const estados = new Set<number>();
    // Mismo correo cada 4 intentos: ni el tope ni el bloqueo por IP+correo se alcanzan.
    for (let i = 0; i < 101; i++) estados.add((await t.post("/auth/login", { email: `p${Math.floor(i / 4)}@correo.mx`, password: "x" }, "10.4.4.4")).status);
    expect(estados).toEqual(new Set([401, 429]));
  }, 30_000);
});

describe("agregar una forma de entrar pide la contraseña actual", () => {
  it("segundo factor", async () => {
    const t = await contexto();
    const activar = (cuerpo: object) => t.app.request("/auth/2fa/setup", authedJson(t.staff.owner.token, cuerpo));
    expect((await activar({})).status).toBe(400);
    expect((await activar({ password: "otra-cosa" })).status).toBeGreaterThanOrEqual(400);
    expect((await t.deps.staffSecurityRepo!.getTotpStatus(t.staff.owner.id)).pending).toBe(false);
  });

  it("Google: ni sin contraseña ni desde otro navegador", async () => {
    const t = await contexto();
    const deps: AppDeps = { ...t.deps, env: { ...t.deps.env, googleOAuth: { clientId: "c", clientSecret: "s", redirectBaseUrl: "https://app.test.invalid" } } };
    const app = buildApp(deps);
    const iniciar = (cuerpo: object) => app.request("/auth/google/vincular/iniciar", authedJson(t.staff.owner.token, { orgSlug: "los-taquitos-de-pm", ...cuerpo }));
    expect((await iniciar({})).status).toBe(400);
    const ok = await iniciar({ password: CLAVE_DE_PRUEBA });
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Secure/i);
    const state = new URL(((await ok.json()) as { url: string }).url).searchParams.get("state")!;
    const vincular = vi.spyOn(t.core, "linkGoogleIdentity");
    for (const headers of [{}, { cookie: `atiende_oauth=${"A".repeat(43)}` }] as Record<string, string>[]) {
      const cb = await app.request(`/auth/google/callback?code=x&state=${state}`, { headers });
      expect(new URL(cb.headers.get("location")!).searchParams.get("google_link")).toBe("state_invalido");
    }
    const sinHuella = await signOAuthState({ purpose: "login", vertical: "restaurantes", nonce: "n", codeVerifier: "v", redirectUri: "r" }, deps.env.jwtSecret);
    const cb = await app.request(`/auth/google/callback?code=x&state=${sinHuella}`, { headers: { cookie: cookie.split(";")[0]! } });
    expect(new URL(cb.headers.get("location")!).searchParams.get("google_error")).toBe("state_invalido");
    expect(vincular).not.toHaveBeenCalled();
  });

  it("entrar con Google desde otro dominio propio pasa primero por el dominio al que regresa", async () => {
    const t = await contexto();
    const app = buildApp({ ...t.deps, env: { ...t.deps.env, googleOAuth: { clientId: "c", clientSecret: "s", redirectBaseUrl: "https://app.test.invalid" } } });
    const ir = async (ruta: string, host: string) => new URL((await app.request(ruta, { headers: { host } })).headers.get("location")!);
    expect((await ir("/auth/google/iniciar?vertical=restaurantes", "otro.test.invalid")).host).toBe("app.test.invalid");
    expect((await ir("/auth/google/iniciar?vertical=restaurantes&canonico=1", "otro.test.invalid")).searchParams.get("state")).toBeTruthy();
    expect((await ir("/auth/google/iniciar?vertical=restaurantes", "app.test.invalid")).searchParams.get("state")).toBeTruthy();
  });
});
