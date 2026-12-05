// Endurecimiento de POST /auth/accept-invite: aceptar una invitación solo emite sesión cuando ESA aceptación creó la
// cuenta. Si el correo invitado ya tenía cuenta, se agrega la membresía y la persona entra con sus propias
// credenciales; la contraseña escrita en el formulario no reemplaza la existente.
import { describe, expect, it } from "vitest";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";
import { ultimoTokenInvitacion } from "./support/token-invitacion.ts";

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("POST /auth/accept-invite con un correo que ya tiene cuenta", () => {
  it("agrega la membresía pero NO emite sesión: pide iniciar sesión con las credenciales propias", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const existente = ctx.staff.otroOrgOwner;

    const invite = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/staff/invitaciones`, authedJson(ctx.staff.owner.token, { email: existente.email, verticalRole: "staff" }, "POST"));
    expect(invite.status).toBe(201);
    const token = ultimoTokenInvitacion(ctx.restaurantesRepo.getOutbox(), existente.email);

    const accept = await app.request("/auth/accept-invite", json({ token, fullName: "Otro Nombre", password: "una-contraseña-distinta-9" }));
    expect(accept.status).toBe(200);
    const cuerpo = (await accept.json()) as Record<string, unknown>;
    expect(cuerpo).not.toHaveProperty("token");
    expect(cuerpo).not.toHaveProperty("refreshToken");
    expect(cuerpo).not.toHaveProperty("organizations");
    expect(cuerpo).toEqual({ requiereInicioSesion: true, vertical: "restaurantes" });

    // La membresía sí quedó agregada.
    const membresias = await (ctx.deps.coreRepo as InMemoryCoreRepository).findMembershipsByUserId(existente.id);
    expect(membresias.map((m) => m.organizationId)).toContain(ctx.organizationId);

    // La contraseña del formulario NO sustituye la de la cuenta: la propia sigue sirviendo y la escrita no.
    const conLaEscrita = await app.request("/auth/login", json({ email: existente.email, password: "una-contraseña-distinta-9" }));
    expect(conLaEscrita.status).toBe(401);
    const conLaPropia = await app.request("/auth/login", json({ email: existente.email, password: existente.password }));
    expect(conLaPropia.status).toBe(200);
    const sesion = (await conLaPropia.json()) as { organizations: Array<{ id: string }> };
    expect(sesion.organizations.map((o) => o.id)).toContain(ctx.organizationId);
  });

  it("un correo SIN cuenta sigue recibiendo sesión al aceptar (la cuenta nace con su propia contraseña)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);

    const invite = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/staff/invitaciones`, authedJson(ctx.staff.owner.token, { email: "nueva-persona@lostaquitos.mx", verticalRole: "staff" }, "POST"));
    expect(invite.status).toBe(201);
    const token = ultimoTokenInvitacion(ctx.restaurantesRepo.getOutbox(), "nueva-persona@lostaquitos.mx");

    const accept = await app.request("/auth/accept-invite", json({ token, fullName: "Nueva Persona", password: "correcto-caballo-batería" }));
    expect(accept.status).toBe(200);
    const sesion = (await accept.json()) as { token?: string; refreshToken?: string; email?: string };
    expect(typeof sesion.token).toBe("string");
    expect(typeof sesion.refreshToken).toBe("string");
    expect(sesion.email).toBe("nueva-persona@lostaquitos.mx");
  });

  it("el repositorio informa si la aceptación creó la cuenta", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const core = ctx.deps.coreRepo as InMemoryCoreRepository;
    const { hashInviteToken } = await import("@atiende/core-auth");

    for (const [email, esperado] of [[ctx.staff.otroOrgOwner.email, false], ["alta-nueva@lostaquitos.mx", true]] as const) {
      const invite = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/staff/invitaciones`, authedJson(ctx.staff.owner.token, { email, verticalRole: "staff" }, "POST"));
      expect(invite.status).toBe(201);
      const token = ultimoTokenInvitacion(ctx.restaurantesRepo.getOutbox(), email);
      const r = await core.acceptStaffInvite({ tokenHash: hashInviteToken(token), fullName: "X", passwordHash: "scrypt$no-importa" });
      expect((r as { userCreated?: boolean }).userCreated, email).toBe(esperado);
    }
  });
});
