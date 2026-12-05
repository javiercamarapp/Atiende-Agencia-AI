// Endurecimiento: una cuenta nacida por registro autoservicio cuyo correo NUNCA se verificó no acredita que su
// contraseña sea de la dueña del buzón. Cuando la persona demuestra el buzón por otra vía (acepta una invitación
// enviada a ese correo, o entra con Google con ese correo), esa cuenta se re-inicializa: la contraseña anterior deja de
// servir, se cortan sus sesiones y el correo queda verificado.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";
import { buildTestDeps, jsonRequestInit } from "./fixtures.ts";
import { startFakeGoogleOAuthServer, type FakeGoogleOAuthServer } from "./support/fakeGoogleOAuth.ts";
import { ultimoTokenInvitacion } from "./support/token-invitacion.ts";

const CORREO = "persona-por-llegar@ejemplo.mx";
const CLAVE_ANTERIOR = "clave-puesta-en-el-registro-1";

async function sembrarAutoservicio(core: InMemoryCoreRepository, emailVerifiedAt: string | null): Promise<string> {
  const id = randomUUID();
  core.addStaff({ id, email: CORREO, fullName: "Nombre Del Registro", passwordHash: await hashPassword(CLAVE_ANTERIOR), createdVia: "registro_autoservicio", emailVerifiedAt });
  return id;
}

describe("aceptar una invitación con una cuenta autoservicio sin verificar", () => {
  it("la cuenta se re-inicializa con la contraseña del formulario: la anterior deja de servir y el correo queda verificado", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const core = ctx.deps.coreRepo as InMemoryCoreRepository;
    const id = await sembrarAutoservicio(core, null);

    const invite = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/staff/invitaciones`, authedJson(ctx.staff.owner.token, { email: CORREO, verticalRole: "staff" }, "POST"));
    expect(invite.status).toBe(201);
    const accept = await app.request("/auth/accept-invite", jsonRequestInit({ token: ultimoTokenInvitacion(ctx.restaurantesRepo.getOutbox(), CORREO), fullName: "La Persona Real", password: "la-clave-de-la-persona-9" }));
    expect(accept.status).toBe(200);
    const sesion = (await accept.json()) as { token?: string; refreshToken?: string };
    expect(typeof sesion.token).toBe("string");
    expect(typeof sesion.refreshToken).toBe("string");

    const cuenta = await core.findStaffById(id);
    expect(cuenta?.emailVerifiedAt).not.toBeNull();
    expect(cuenta?.fullName).toBe("La Persona Real");
    expect(cuenta?.sessionsRevokedAt).toBeTruthy();
    expect((await app.request("/auth/login", jsonRequestInit({ email: CORREO, password: CLAVE_ANTERIOR }))).status).toBe(401);
    expect((await app.request("/auth/login", jsonRequestInit({ email: CORREO, password: "la-clave-de-la-persona-9" }))).status).toBe(200);
    // La sesión recién emitida sigue sirviendo después del corte.
    expect((await app.request("/auth/refresh", jsonRequestInit({ refreshToken: sesion.refreshToken }))).status).toBe(200);
  });

  it("una cuenta autoservicio YA verificada es una cuenta existente normal: conserva su contraseña y no recibe sesión", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    await sembrarAutoservicio(ctx.deps.coreRepo as InMemoryCoreRepository, new Date().toISOString());

    await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/staff/invitaciones`, authedJson(ctx.staff.owner.token, { email: CORREO, verticalRole: "staff" }, "POST"));
    const accept = await app.request("/auth/accept-invite", jsonRequestInit({ token: ultimoTokenInvitacion(ctx.restaurantesRepo.getOutbox(), CORREO), fullName: "Otro", password: "otra-clave-distinta-9" }));
    expect(await accept.json()).toEqual({ requiereInicioSesion: true, vertical: "restaurantes" });
    expect((await app.request("/auth/login", jsonRequestInit({ email: CORREO, password: CLAVE_ANTERIOR }))).status).toBe(200);
    expect((await app.request("/auth/login", jsonRequestInit({ email: CORREO, password: "otra-clave-distinta-9" }))).status).toBe(401);
  });
});

describe("entrar con Google con una cuenta autoservicio sin verificar", () => {
  let fakeGoogle: FakeGoogleOAuthServer;
  beforeEach(async () => {
    fakeGoogle = await startFakeGoogleOAuthServer();
  });
  afterEach(async () => {
    await fakeGoogle.close();
  });

  async function entrarConGoogle(verificada: boolean) {
    const base = await buildTestDeps();
    const core = base.deps.coreRepo as InMemoryCoreRepository;
    const id = await sembrarAutoservicio(core, verificada ? new Date().toISOString() : null);
    const deps = {
      ...base.deps,
      env: {
        ...base.deps.env,
        googleOAuth: { clientId: fakeGoogle.clientId, clientSecret: fakeGoogle.clientSecret, redirectBaseUrl: base.deps.env.appBaseUrl.replace("app.test.invalid", "api.test.invalid") },
        googleStaffAuth: { authBaseUrl: fakeGoogle.baseUrl, tokenUrl: fakeGoogle.tokenUrl, jwksUrl: fakeGoogle.jwksUrl, issuer: fakeGoogle.issuer },
      },
    };
    const app = buildApp(deps);
    fakeGoogle.setNextUser({ sub: "google-sub-autoservicio", email: CORREO, emailVerified: true, name: "La Persona Real" });
    const iniciar = await app.request("/auth/google/iniciar?vertical=restaurantes");
    const authorized = await fetch(iniciar.headers.get("location")!, { redirect: "manual" });
    const cb = new URL(authorized.headers.get("location")!);
    const callback = await app.request(`/auth/google/callback?code=${cb.searchParams.get("code")}&state=${cb.searchParams.get("state")}`);
    expect(callback.status).toBe(302);
    expect(new URL(callback.headers.get("location")!).searchParams.get("code")).toBeTruthy();
    return { app, core, id };
  }

  it("sin verificar: la contraseña anterior se borra, se cortan sesiones y el correo queda verificado", async () => {
    const { app, core, id } = await entrarConGoogle(false);
    const cuenta = await core.findStaffById(id);
    expect(cuenta?.passwordHash).toBeNull();
    expect(cuenta?.emailVerifiedAt).not.toBeNull();
    expect(cuenta?.sessionsRevokedAt).toBeTruthy();
    expect((await app.request("/auth/login", jsonRequestInit({ email: CORREO, password: CLAVE_ANTERIOR }))).status).toBe(401);
  });

  it("ya verificada: no se toca la contraseña (la cuenta ya acreditó su buzón)", async () => {
    const { app, core, id } = await entrarConGoogle(true);
    expect((await core.findStaffById(id))?.passwordHash).not.toBeNull();
    expect((await app.request("/auth/login", jsonRequestInit({ email: CORREO, password: CLAVE_ANTERIOR }))).status).toBe(200);
  });
});
