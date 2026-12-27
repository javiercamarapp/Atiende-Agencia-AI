import { describe, expect, it } from "vitest";
import { InMemoryCoreRepository } from "../src/in-memory-core-repository.ts";
import { MembershipRoleUpdateError, OrganizationBillingAccessDeniedError, OrganizationNotFoundError, StaffInviteInvalidError } from "../src/core-repository.ts";

describe("InMemoryCoreRepository", () => {
  it("resuelve staff por email y por id, null si no existe", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addStaff({
      id: "staff-1",
      email: "dueño@lostaquitos.mx",
      fullName: "Dueño de prueba",
      passwordHash: "scrypt$16384$8$1$aa$bb",
      createdVia: "seed",
      emailVerifiedAt: "2026-01-01T00:00:00.000Z",
    });

    expect((await repo.findStaffByEmail("dueño@lostaquitos.mx"))?.id).toBe("staff-1");
    expect(await repo.findStaffByEmail("no-existe@x.mx")).toBeNull();
    expect((await repo.findStaffById("staff-1"))?.email).toBe("dueño@lostaquitos.mx");
    expect(await repo.findStaffById("no-existe")).toBeNull();
  });

  it("findMembershipsByUserId trae el nombre/slug/vertical de la organización unida", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addOrganization({ id: "org-1", slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", vertical: "restaurantes" });
    repo.addStaff({
      id: "staff-1",
      email: "a@x.mx",
      fullName: "A",
      passwordHash: null,
      createdVia: "invite",
      emailVerifiedAt: null,
    });
    repo.addMembership({
      userId: "staff-1",
      organizationId: "org-1",
      platformRole: "owner",
      verticalRole: "owner",
      propertyIds: null,
    });

    const memberships = await repo.findMembershipsByUserId("staff-1");
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({
      organizationId: "org-1",
      organizationSlug: "los-taquitos-de-pm",
      vertical: "restaurantes",
      platformRole: "owner",
      propertyIds: null,
    });
  });

  it("rechaza un segundo staff_user con el mismo email (igual que el UNIQUE real)", () => {
    const repo = new InMemoryCoreRepository();
    repo.addStaff({ id: "1", email: "dup@x.mx", fullName: "A", passwordHash: null, createdVia: "seed", emailVerifiedAt: null });
    expect(() =>
      repo.addStaff({ id: "2", email: "dup@x.mx", fullName: "B", passwordHash: null, createdVia: "seed", emailVerifiedAt: null }),
    ).toThrow();
  });
});

// Hallazgo de auditoría (severidad ALTA, "sin logout explícito en el panel") — ver packages/db/migrations/0003_refresh_token_revocation.sql.
describe("InMemoryCoreRepository — revocación de refresh tokens (logout)", () => {
  it("un jti no revocado responde false; tras revokeRefreshToken responde true", async () => {
    const repo = new InMemoryCoreRepository();
    expect(await repo.isRefreshTokenRevoked("jti-1")).toBe(false);

    await repo.revokeRefreshToken({ jti: "jti-1", userId: "staff-1", expiresAt: new Date(Date.now() + 86_400_000).toISOString() });

    expect(await repo.isRefreshTokenRevoked("jti-1")).toBe(true);
  });

  it("revocar dos veces el mismo jti no lanza (idempotente, igual que el logout real)", async () => {
    const repo = new InMemoryCoreRepository();
    const input = { jti: "jti-2", userId: "staff-1", expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
    await expect(repo.revokeRefreshToken(input)).resolves.toBeUndefined();
    await expect(repo.revokeRefreshToken(input)).resolves.toBeUndefined();
    expect(await repo.isRefreshTokenRevoked("jti-2")).toBe(true);
  });

  it("revocar un jti no afecta a otro jti distinto (revocación selectiva, no todo el usuario)", async () => {
    const repo = new InMemoryCoreRepository();
    await repo.revokeRefreshToken({ jti: "jti-a", userId: "staff-1", expiresAt: new Date().toISOString() });
    expect(await repo.isRefreshTokenRevoked("jti-a")).toBe(true);
    expect(await repo.isRefreshTokenRevoked("jti-b")).toBe(false);
  });
});

// Hallazgo de auditoría (rubro 2, severidad ALTA, "no hay forma de invalidar sesiones
// activas de un usuario") — ver packages/db/migrations/0006_revoke_all_sessions.sql.
describe("InMemoryCoreRepository — revocación de TODAS las sesiones de un usuario", () => {
  it("findStaffById/findStaffByEmail traen sessionsRevokedAt null antes de revocar", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addStaff({ id: "staff-1", email: "a@x.mx", fullName: "A", passwordHash: null, createdVia: "seed", emailVerifiedAt: null });

    expect((await repo.findStaffById("staff-1"))?.sessionsRevokedAt).toBeNull();
    expect((await repo.findStaffByEmail("a@x.mx"))?.sessionsRevokedAt).toBeNull();
  });

  it("revokeAllRefreshTokens fija sessionsRevokedAt (ISO 8601) para ESE usuario, sin tocar a otros", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addStaff({ id: "staff-1", email: "a@x.mx", fullName: "A", passwordHash: null, createdVia: "seed", emailVerifiedAt: null });
    repo.addStaff({ id: "staff-2", email: "b@x.mx", fullName: "B", passwordHash: null, createdVia: "seed", emailVerifiedAt: null });

    await repo.revokeAllRefreshTokens("staff-1");

    const revoked = await repo.findStaffById("staff-1");
    expect(typeof revoked?.sessionsRevokedAt).toBe("string");
    expect(new Date(revoked!.sessionsRevokedAt!).toString()).not.toBe("Invalid Date");

    // staff-2 nunca se tocó.
    expect((await repo.findStaffById("staff-2"))?.sessionsRevokedAt).toBeNull();
  });
});

describe("InMemoryCoreRepository — invitación de staff (Fase 10)", () => {
  function seedOwner(repo: InMemoryCoreRepository) {
    repo.addOrganization({ id: "org-1", slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", vertical: "restaurantes" });
    repo.addStaff({ id: "owner-1", email: "dueño@x.mx", fullName: "Dueño", passwordHash: "hash", createdVia: "seed", emailVerifiedAt: "2026-01-01T00:00:00.000Z" });
    repo.addMembership({ userId: "owner-1", organizationId: "org-1", platformRole: "owner", verticalRole: "owner", propertyIds: null });
  }

  it("createStaffInvite -> listPendingStaffInvites la trae 'pending'", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);

    const invite = await repo.createStaffInvite({
      email: "nuevo@x.mx",
      organizationId: "org-1",
      platformRole: "member",
      verticalRole: "staff",
      propertyIds: null,
      tokenHash: "hash-token-1",
      invitedBy: "owner-1",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(invite.status).toBe("pending");

    const pending = await repo.listPendingStaffInvites("org-1");
    expect(pending).toHaveLength(1);
    expect(pending[0]?.email).toBe("nuevo@x.mx");
  });

  it("acceptStaffInvite crea el staff_user y la membership, y marca la invitación 'accepted'", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);
    await repo.createStaffInvite({
      email: "repartidor@x.mx",
      organizationId: "org-1",
      platformRole: "member",
      verticalRole: "repartidor",
      propertyIds: ["prop-1"],
      tokenHash: "hash-token-2",
      invitedBy: "owner-1",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const result = await repo.acceptStaffInvite({ tokenHash: "hash-token-2", fullName: "Repartidor Nuevo", passwordHash: "hash-nuevo", cuentaId: null });
    expect(result.email).toBe("repartidor@x.mx");
    expect(result.organizationId).toBe("org-1");
    expect(result.vertical).toBe("restaurantes");
    expect(result.verticalRole).toBe("repartidor");
    expect(result.propertyIds).toEqual(["prop-1"]);

    const staff = await repo.findStaffByEmail("repartidor@x.mx");
    expect(staff?.id).toBe(result.staffId);
    expect(staff?.createdVia).toBe("invite");

    const memberships = await repo.findMembershipsByUserId(result.staffId);
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ organizationId: "org-1", verticalRole: "repartidor", platformRole: "member" });

    const pending = await repo.listPendingStaffInvites("org-1");
    expect(pending).toHaveLength(0);
  });

  it("acceptStaffInvite lanza StaffInviteInvalidError si el token no existe", async () => {
    const repo = new InMemoryCoreRepository();
    await expect(repo.acceptStaffInvite({ tokenHash: "no-existe", fullName: "X", passwordHash: "h", cuentaId: null })).rejects.toThrow(StaffInviteInvalidError);
  });

  it("acceptStaffInvite lanza StaffInviteInvalidError si ya fue aceptada (no se puede reusar)", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);
    await repo.createStaffInvite({
      email: "una-vez@x.mx",
      organizationId: "org-1",
      platformRole: "member",
      verticalRole: "staff",
      propertyIds: null,
      tokenHash: "hash-token-3",
      invitedBy: "owner-1",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    await repo.acceptStaffInvite({ tokenHash: "hash-token-3", fullName: "Una Vez", passwordHash: "h", cuentaId: null });
    await expect(repo.acceptStaffInvite({ tokenHash: "hash-token-3", fullName: "Otra Vez", passwordHash: "h", cuentaId: null })).rejects.toThrow(StaffInviteInvalidError);
  });

  it("acceptStaffInvite lanza StaffInviteInvalidError si ya expiró", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);
    await repo.createStaffInvite({
      email: "expirada@x.mx",
      organizationId: "org-1",
      platformRole: "member",
      verticalRole: "staff",
      propertyIds: null,
      tokenHash: "hash-token-4",
      invitedBy: "owner-1",
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    await expect(repo.acceptStaffInvite({ tokenHash: "hash-token-4", fullName: "Tarde", passwordHash: "h", cuentaId: null })).rejects.toThrow(StaffInviteInvalidError);
  });

  // Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido
  // no tiene UI"): a diferencia de `createStaffInvite`/`listPendingStaffInvites`
  // (invitaciones PENDIENTES, sin membership real todavía), esto lista miembros YA
  // ACEPTADOS -- el selector real de `assign-repartidor` necesita esto, no invitaciones.
  it("listMembersByVerticalRole trae solo los miembros YA aceptados con ese vertical_role exacto de esa organización", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addOrganization({ id: "org-1", slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", vertical: "restaurantes" });
    repo.addOrganization({ id: "org-2", slug: "otro", name: "Otro Restaurante", vertical: "restaurantes" });
    seedOwner(repo);
    repo.addStaff({ id: "rep-1", email: "rep1@x.mx", fullName: "Repartidor Uno", passwordHash: "h", createdVia: "invite", emailVerifiedAt: "2026-01-01T00:00:00.000Z" });
    repo.addMembership({ userId: "rep-1", organizationId: "org-1", platformRole: "member", verticalRole: "repartidor", propertyIds: ["prop-1"] });
    repo.addStaff({ id: "staff-a", email: "staff-a@x.mx", fullName: "Staff A", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addMembership({ userId: "staff-a", organizationId: "org-1", platformRole: "member", verticalRole: "staff", propertyIds: null });
    repo.addStaff({ id: "rep-otra-org", email: "rep-otra@x.mx", fullName: "Repartidor de otra org", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addMembership({ userId: "rep-otra-org", organizationId: "org-2", platformRole: "member", verticalRole: "repartidor", propertyIds: null });

    const repartidores = await repo.listMembersByVerticalRole("org-1", "repartidor");
    expect(repartidores).toHaveLength(1);
    expect(repartidores[0]).toMatchObject({ userId: "rep-1", email: "rep1@x.mx", fullName: "Repartidor Uno", propertyIds: ["prop-1"] });

    // Ni el "staff" de gestión de la misma org, ni el repartidor de OTRA org, aparecen.
    expect(repartidores.map((m) => m.userId)).not.toContain("staff-a");
    expect(repartidores.map((m) => m.userId)).not.toContain("rep-otra-org");
  });

  it("listMembersByVerticalRole -- una invitación todavía 'pending' (sin aceptar) nunca cuenta como miembro", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);
    await repo.createStaffInvite({
      email: "pendiente@x.mx",
      organizationId: "org-1",
      platformRole: "member",
      verticalRole: "repartidor",
      propertyIds: null,
      tokenHash: "hash-pendiente",
      invitedBy: "owner-1",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    expect(await repo.listMembersByVerticalRole("org-1", "repartidor")).toEqual([]);
  });

  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto"): a diferencia de
  // `listMembersByVerticalRole` (filtra por un `verticalRole` exacto), esto trae
  // TODOS los miembros ya aceptados de la organización con su rol actual -- la
  // tabla nueva "Staff activo" del panel.
  it("listOrgMembers trae TODOS los miembros ya aceptados de la organización (sin filtro de rol), ordenados por nombre", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addOrganization({ id: "org-1", slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", vertical: "restaurantes" });
    repo.addOrganization({ id: "org-2", slug: "otro", name: "Otro Restaurante", vertical: "restaurantes" });
    seedOwner(repo);
    repo.addStaff({ id: "rep-1", email: "rep1@x.mx", fullName: "Ana Repartidora", passwordHash: "h", createdVia: "invite", emailVerifiedAt: "2026-01-01T00:00:00.000Z" });
    repo.addMembership({ userId: "rep-1", organizationId: "org-1", platformRole: "member", verticalRole: "repartidor", propertyIds: ["prop-1"] });
    repo.addStaff({ id: "de-otra-org", email: "otra@x.mx", fullName: "De Otra Organización", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addMembership({ userId: "de-otra-org", organizationId: "org-2", platformRole: "owner", verticalRole: "owner", propertyIds: null });

    const miembros = await repo.listOrgMembers("org-1");
    expect(miembros.map((m) => m.userId)).toEqual(["rep-1", "owner-1"]); // orden alfabético: "Ana Repartidora" < "Dueño"
    expect(miembros.find((m) => m.userId === "owner-1")).toMatchObject({ platformRole: "owner", verticalRole: "owner" });
    expect(miembros.find((m) => m.userId === "rep-1")).toMatchObject({ platformRole: "member", verticalRole: "repartidor", propertyIds: ["prop-1"] });
    expect(miembros.map((m) => m.userId)).not.toContain("de-otra-org");
  });

  it("updateMemberVerticalRole cambia platformRole+verticalRole y el cambio persiste en listOrgMembers", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);
    repo.addStaff({ id: "staff-1", email: "staff@x.mx", fullName: "Staff Uno", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addMembership({ userId: "staff-1", organizationId: "org-1", platformRole: "member", verticalRole: "staff", propertyIds: null });

    const result = await repo.updateMemberVerticalRole("org-1", "staff-1", "admin", "admin");
    expect(result).toMatchObject({ userId: "staff-1", platformRole: "admin", verticalRole: "admin" });

    const miembros = await repo.listOrgMembers("org-1");
    expect(miembros.find((m) => m.userId === "staff-1")).toMatchObject({ platformRole: "admin", verticalRole: "admin" });
  });

  it("updateMemberVerticalRole lanza MembershipRoleUpdateError si el target no pertenece a esa organización", async () => {
    const repo = new InMemoryCoreRepository();
    repo.addOrganization({ id: "org-1", slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", vertical: "restaurantes" });
    repo.addOrganization({ id: "org-2", slug: "otro", name: "Otro Restaurante", vertical: "restaurantes" });
    seedOwner(repo);
    repo.addStaff({ id: "de-otra-org", email: "otra@x.mx", fullName: "De Otra Organización", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addMembership({ userId: "de-otra-org", organizationId: "org-2", platformRole: "owner", verticalRole: "owner", propertyIds: null });

    await expect(repo.updateMemberVerticalRole("org-1", "de-otra-org", "admin", "admin")).rejects.toThrow(MembershipRoleUpdateError);
    // Nunca se filtró/tocó la membership de la otra organización.
    expect((await repo.listOrgMembers("org-2")).find((m) => m.userId === "de-otra-org")?.verticalRole).toBe("owner");
  });

  it("revokeStaffInvite marca 'revoked' y ya no aparece en listPendingStaffInvites; devuelve false si no existe/no es de esa org", async () => {
    const repo = new InMemoryCoreRepository();
    seedOwner(repo);
    const invite = await repo.createStaffInvite({
      email: "revocada@x.mx",
      organizationId: "org-1",
      platformRole: "member",
      verticalRole: "staff",
      propertyIds: null,
      tokenHash: "hash-token-5",
      invitedBy: "owner-1",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    expect(await repo.revokeStaffInvite(invite.id, "otra-org")).toBe(false);
    expect(await repo.revokeStaffInvite("id-inexistente", "org-1")).toBe(false);

    expect(await repo.revokeStaffInvite(invite.id, "org-1")).toBe(true);
    expect(await repo.listPendingStaffInvites("org-1")).toHaveLength(0);
    expect(await repo.revokeStaffInvite(invite.id, "org-1")).toBe(false);
  });
});

// Suscripción SaaS propia de Atiende (auditoría, hallazgo P1 #6) — ver el
// contrato completo en `core-repository.ts` y el esquema real en
// `packages/db/migrations/0009_billing_saas_schema.sql`.
describe("InMemoryCoreRepository — suscripción SaaS propia (checkout/webhook)", () => {
  function seedOrgWithOwner(repo: InMemoryCoreRepository) {
    repo.addOrganization({ id: "org-1", slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", vertical: "restaurantes" });
    repo.addStaff({ id: "owner-1", email: "dueño@x.mx", fullName: "Dueño", passwordHash: "h", createdVia: "seed", emailVerifiedAt: "2026-01-01T00:00:00.000Z" });
    repo.addMembership({ userId: "owner-1", organizationId: "org-1", platformRole: "owner", verticalRole: "owner", propertyIds: null });
    repo.addStaff({ id: "member-1", email: "miembro@x.mx", fullName: "Miembro", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addMembership({ userId: "member-1", organizationId: "org-1", platformRole: "member", verticalRole: "staff", propertyIds: null });
  }

  it("getOrganizationBillingForCheckout: el owner ve su propia organización, sin suscripción todavía", async () => {
    const repo = new InMemoryCoreRepository();
    seedOrgWithOwner(repo);

    const billing = await repo.getOrganizationBillingForCheckout("owner-1", "org-1");
    expect(billing).toMatchObject({
      organizationId: "org-1",
      ownerEmail: "dueño@x.mx",
      stripeCustomerId: null,
      status: "sin_suscripcion",
      seats: 0,
    });
  });

  it("getOrganizationBillingForCheckout: un 'member' (ni owner ni admin) es rechazado", async () => {
    const repo = new InMemoryCoreRepository();
    seedOrgWithOwner(repo);
    await expect(repo.getOrganizationBillingForCheckout("member-1", "org-1")).rejects.toThrow(OrganizationBillingAccessDeniedError);
  });

  it("getOrganizationBillingForCheckout: un superadmin de plataforma puede administrar el billing de cualquier organización", async () => {
    const repo = new InMemoryCoreRepository();
    seedOrgWithOwner(repo);
    repo.addStaff({ id: "super-1", email: "super@atiende.ai", fullName: "Superadmin", passwordHash: "h", createdVia: "seed", emailVerifiedAt: null });
    repo.addPlatformSuperadmin("super-1");

    await expect(repo.getOrganizationBillingForCheckout("super-1", "org-1")).resolves.toMatchObject({ organizationId: "org-1" });
  });

  it("getOrganizationBillingForCheckout: organización inexistente lanza OrganizationNotFoundError", async () => {
    const repo = new InMemoryCoreRepository();
    await expect(repo.getOrganizationBillingForCheckout("quien-sea", "no-existe")).rejects.toThrow(OrganizationNotFoundError);
  });

  it("getOrganizationBillingForWebhook: null si la organización no existe; nunca lanza (el webhook la descarta con ack)", async () => {
    const repo = new InMemoryCoreRepository();
    expect(await repo.getOrganizationBillingForWebhook("no-existe")).toBeNull();
  });

  it("upsertOrganizationBilling reemplaza la fila completa; getOrganizationBillingForWebhook la refleja de inmediato", async () => {
    const repo = new InMemoryCoreRepository();
    seedOrgWithOwner(repo);

    await repo.upsertOrganizationBilling({
      organizationId: "org-1",
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      priceId: "price_1",
      seats: 5,
      status: "activa",
      currentPeriodEnd: "2026-02-01T00:00:00.000Z",
    });

    const billing = await repo.getOrganizationBillingForWebhook("org-1");
    expect(billing).toMatchObject({ stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", priceId: "price_1", seats: 5, status: "activa" });

    // Un segundo upsert (p. ej. `customer.subscription.deleted`) REEMPLAZA, nunca acumula.
    await repo.upsertOrganizationBilling({
      organizationId: "org-1",
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      priceId: "price_1",
      seats: 5,
      status: "cancelada",
      currentPeriodEnd: null,
    });
    expect((await repo.getOrganizationBillingForWebhook("org-1"))?.status).toBe("cancelada");
  });

  it("markBillingWebhookEventSeen: 'nuevo' la primera vez, 'duplicado' en reintentos (dedupe del ledger)", async () => {
    const repo = new InMemoryCoreRepository();
    expect(await repo.markBillingWebhookEventSeen("evt_1")).toBe("nuevo");
    expect(await repo.markBillingWebhookEventSeen("evt_1")).toBe("duplicado");
    expect(await repo.markBillingWebhookEventSeen("evt_2")).toBe("nuevo");
  });

  it("getBillingEntityOrder/sealBillingEntityOrder: null antes de sellar, valor real después (orden del ledger)", async () => {
    const repo = new InMemoryCoreRepository();
    expect(await repo.getBillingEntityOrder("cus_1")).toBeNull();
    await repo.sealBillingEntityOrder("cus_1", 1_000);
    expect(await repo.getBillingEntityOrder("cus_1")).toBe(1_000);
    await repo.sealBillingEntityOrder("cus_1", 2_000);
    expect(await repo.getBillingEntityOrder("cus_1")).toBe(2_000);
  });
});
