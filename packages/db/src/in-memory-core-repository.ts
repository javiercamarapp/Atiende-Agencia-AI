// InMemoryCoreRepository — implementación real (no un mock) de `CoreRepository` +
// `CoreStaffRepository` respaldada por Maps, con las mismas restricciones de
// integridad que el DDL de `migrations/0001_core_schema.sql`/
// `migrations/0002_staff_invite_schema.sql` (email único, membership por (userId,
// orgId), token de invitación único). Sirve para tests determinísticos de las rutas
// de login/invitación y como fallback dev/CI sin Postgres real — mismo rol que
// `InMemoryStateStore` en `@atiende/core-conversation`.
//
// Implementa AMBAS interfaces (ver comentario de cabecera en `core-repository.ts`
// para por qué existen separadas) porque en memoria no hay ninguna diferencia real
// de sesión/RLS que preservar — los tests que ejercitan invitaciones vía
// `AppDeps.coreStaffRepo` y los que ejercitan login vía `AppDeps.coreRepo` comparten
// la MISMA instancia (`coreStaffRepo: (_db) => coreRepo`, ver
// `apps/api/tests/fixtures.ts`), así que el estado siempre queda consistente entre
// ambos.
import { randomUUID } from "node:crypto";
import type {
  AcceptStaffInviteInput,
  AcceptStaffInviteResult,
  InvitacionPendiente,
  ReenviarStaffInviteInput,
  BillingWebhookEventMark,
  BillingWebhookTxRepository,
  BillingWebhookEventSummaryRow,
  BillingWebhookLogFilters,
  BillingWebhookLogPage,
  BillingWebhookLogRow,
  CoreRepository,
  CoreStaffRepository,
  CreateProspectoInput,
  CreateStaffInviteInput,
  MembershipRow,
  NotificationRow,
  ListNotificationsOptions,
  OrgAdminStaffLookupRow,
  OrganizationBillingRow,
  OrganizationMemberRow,
  OrganizationMemberWithRoleRow,
  ProspectoRow,
  RecordBillingWebhookEventInput,
  RevokeRefreshTokenInput,
  StaffInviteRow,
  StaffUserRow,
  SuperadminOrganizationBillingRow,
  SuperadminOrganizationRow,
  UpsertOrganizationBillingInput,
  ActivacionPorPago,
} from "./core-repository.ts";
import {
  MembershipRemovalError,
  MembershipRoleUpdateError,
  NotificationNotFoundError,
  OrganizationBillingAccessDeniedError,
  OrganizationNotFoundError,
  ProspectoNotFoundError,
  StaffInviteInvalidError,
  StaffInviteCuentaError,
  StaffInviteYaMiembroError,
} from "./core-repository.ts";

export interface SeedOrganization {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly vertical: string;
  /** Opcional (default 'active'/ahora) — decenas de fixtures existentes
   *  construyen `SeedOrganization` sin estos dos campos; solo
   *  `listAllOrganizationsForSuperadmin` los necesita de verdad. */
  readonly status?: "trial" | "active" | "suspended";
  readonly createdAt?: string;
  /** `core.organization.diseno` (0060; default `ds3` desde 0076). El web ya no lo lee: solo viaja en la sesion. */
  readonly diseno?: string | null;
  /** `core.organization.archived_at` (0109): con fecha, la organizacion no aparece en sesiones, listados ni totales. */
  readonly archivedAt?: string | null;
}

export interface SeedMembership {
  readonly userId: string;
  readonly organizationId: string;
  readonly platformRole: "owner" | "admin" | "member" | "viewer";
  readonly verticalRole: string;
  readonly propertyIds: readonly string[] | null;
}

export class InMemoryCoreRepository implements CoreRepository, CoreStaffRepository {
  private readonly googleIdentities: Array<{ id: string; staffId: string; sub: string; email: string; linkedAt: string }> = [];
  private readonly staffById = new Map<string, StaffUserRow>();
  private readonly staffIdByEmail = new Map<string, string>();
  private readonly organizations = new Map<string, SeedOrganization>();
  private readonly memberships: SeedMembership[] = [];
  private readonly invitesById = new Map<string, StaffInviteRow>();
  private readonly inviteIdByTokenHash = new Map<string, string>();
  // Hallazgo de auditoría (severidad ALTA, "sin logout explícito en el panel") — jti -> revocado. Solo el `jti` se guarda, nunca el JWT completo
  // (mismo criterio que un password/token de invitación); ver `revokeRefreshToken`.
  private readonly revokedRefreshTokenJtis = new Set<string>();
  private readonly consumidosEn = new Map<string, number>();
  // Hallazgo de auditoría (rubro 2, severidad ALTA, "no hay forma de invalidar
  // sesiones activas de un usuario") — userId -> ISO 8601 del corte de
  // `revokeAllRefreshTokens`. Mapa aparte en vez de mutar el `StaffUserRow` guardado
  // en `staffById` para que `addStaff` (usado por decenas de fixtures existentes) no
  // tenga que empezar a conocer este campo — `findStaffByEmail`/`findStaffById` lo
  // mezclan al leer, mismo criterio que Postgres lo trae como columna de la misma
  // fila real (ver `postgres-core-repository.ts`).
  private readonly sessionsRevokedAtByUserId = new Map<string, string>();
  // "Sign in with Google" (ver `apps/api/src/routes/auth-google.ts`) — `sub` (subject
  // id del id_token de Google) -> staffId vinculado, mismo dato que
  // `core.staff_google_identity` en Postgres. Mapa aparte por el mismo motivo que
  // `sessionsRevokedAtByUserId` arriba: no forzar a cada fixture existente que
  // construye un `StaffUserRow` a conocer un campo que no le corresponde.
  private readonly staffIdByGoogleSub = new Map<string, string>();
  // "Continuar con correo" sin contraseña — tokenHash -> {staffId, expiresAt,
  // used}, mismo dato que `core.magic_link_token` en Postgres.
  private readonly magicLinkTokens = new Map<string, { staffId: string; expiresAt: string; used: boolean }>();
  // Código de intercambio de un solo uso (hallazgo P2, tokens en URL) — codeHash ->
  // {staffId, expiresAt, used}, mismo dato que `core.auth_exchange_code` en Postgres.
  private readonly authExchangeCodes = new Map<string, { staffId: string; expiresAt: string; used: boolean }>();
  // Back office de plataforma — mismo dato que `core.platform_superadmin`.
  private readonly platformSuperadmins = new Set<string>();
  // Infraestructura de notificaciones — mismo dato que `core.notification`, con
  // `staffUserId` guardado aparte (no expuesto en `NotificationRow`, mismo criterio
  // que `SeedMembership.userId` para membership) para poder filtrar por dueño.
  private readonly notifications = new Map<string, NotificationRow & { readonly staffUserId: string }>();
  // "notificationId" leída por CADA staff que la marcó — mismo dato que
  // `core.notification_read` (clave compuesta staff+notificación), aquí como
  // `Set<`${staffUserId}:${notificationId}`>` porque `NotificationRow.readAt` ya vive
  // mezclado por-lectura en `withReadAt` de abajo, nunca mutado en la fila guardada.
  private readonly notificationReadsByStaff = new Map<string, Set<string>>();
  // `readKey (\`${staffUserId}:${notificationId}\`) -> readAt` guardado aparte de
  // `notificationReadsByStaff` (que solo necesita saber SI se leyó, para `Set.has`)
  // porque el propio `NotificationRow` necesita el timestamp real -- misma
  // separación de mapas que `sessionsRevokedAtByUserId` arriba (nunca mutar la fila
  // guardada en `this.notifications`, mezclar solo al leer).
  private readonly readAtByKey = new Map<string, string>();
  // "Cerebro de ventas" — mismo dato que `core.prospecto`.
  private readonly prospectos = new Map<string, ProspectoRow>();
  // Suscripción SaaS propia de Atiende — mismo dato que `core.organization_billing`
  // (una fila por organización, ausente = nunca inició un checkout).
  private readonly organizationBilling = new Map<
    string,
    Omit<OrganizationBillingRow, "organizationId" | "vertical" | "ownerEmail">
  >();
  // Ledger anti-duplicado — mismo dato que `core.billing_webhook_event`
  // (event_id + processed_at). `Map` en vez de `Set` (a diferencia de la
  // versión original de este archivo) porque `listRecentBillingWebhookEventsForSuperadmin`/
  // `countBillingWebhookEventsForSuperadmin` necesitan de verdad el timestamp
  // real de cada evento, no solo si ya se vio -- mismo dato, misma fuente de
  // verdad, sin un mapa aparte.
  private readonly seenBillingWebhookEventIds = new Map<string, string>();
  // Ledger anti-reordenamiento — mismo dato que `core.billing_entity_order`.
  private readonly billingEntityOrder = new Map<string, number>();
  // Bitácora completa de intentos de webhook — mismo dato que
  // `core.billing_webhook_log` (`0018_billing_webhook_registro.sql`). Array
  // simple (no `Map`): a diferencia del ledger de arriba, esta tabla admite
  // MUCHAS filas por el mismo `providerEventId` (un rechazo/reintento no
  // dedupe contra sí mismo, ver el comentario de cabecera de la migración
  // para el porqué de que sea una tabla aparte del ledger).
  private readonly billingWebhookLog: BillingWebhookLogRow[] = [];
  private nextBillingWebhookLogId = 1;

  /** Solo para fixtures de prueba (`apps/api/tests/fixtures.ts`) — agrega una
   *  notificación ya creada (mismo criterio que `addStaff`/`addMembership`: nunca
   *  invocado desde código de producción, ahí el alta real vive donde sea que un
   *  dominio decida escribir `core.notification`). `readAt` se ignora aquí a
   *  propósito (siempre nace no leída, igual que una fila real recién insertada) —
   *  usa `markNotificationRead`/`markAllNotificationsRead` para simular que ya se
   *  leyó. */
  addNotification(
    staffUserId: string,
    notification: Omit<NotificationRow, "readAt" | "organizationId" | "tipo" | "categoria" | "severidad" | "enlace"> &
      Partial<Pick<NotificationRow, "organizationId" | "tipo" | "categoria" | "severidad" | "enlace">>,
  ): void {
    this.notifications.set(notification.id, {
      ...notification,
      organizationId: notification.organizationId ?? null,
      tipo: notification.tipo ?? null,
      categoria: notification.categoria ?? null,
      severidad: notification.severidad ?? "info",
      enlace: notification.enlace ?? null,
      readAt: null,
      staffUserId,
    });
  }

  /** Solo para fixtures de prueba (`apps/api/tests/fixtures.ts`) — mismo
   *  criterio que `addStaff`/`addMembership`, nunca invocado desde código de
   *  producción (ahí el alta real vive en la migración SQL). */
  addPlatformSuperadmin(staffId: string): void {
    this.platformSuperadmins.add(staffId);
  }

  addStaff(staff: StaffUserRow): void {
    if (this.staffIdByEmail.has(staff.email)) {
      throw new Error(`ya existe un staff_user con email "${staff.email}"`);
    }
    this.staffById.set(staff.id, staff);
    this.staffIdByEmail.set(staff.email, staff.id);
  }

  /** Paridad en memoria de `core.change_staff_password`/`consume_password_reset_token`:
   *  fija el hash nuevo y corta las sesiones previas al inicio del segundo actual. */
  setPasswordAndRevokeSessions(staffId: string, passwordHash: string): void {
    const staff = this.staffById.get(staffId);
    if (!staff) return;
    this.staffById.set(staffId, { ...staff, passwordHash });
    this.sessionsRevokedAtByUserId.set(staffId, new Date(Math.floor(Date.now() / 1000) * 1000).toISOString());
  }

  /** Paridad en memoria de `core.revoke_all_staff_sessions`: corte truncado a segundo, sin tocar la contrasena. */
  revokeSessionsAtSecond(staffId: string): void {
    this.sessionsRevokedAtByUserId.set(staffId, new Date(Math.floor(Date.now() / 1000) * 1000).toISOString());
  }

  /** Paridad en memoria de la verificacion de correo (`email_verified_at` solo se fija una vez). */
  markEmailVerified(staffId: string): void {
    const staff = this.staffById.get(staffId);
    if (staff && !staff.emailVerifiedAt) this.staffById.set(staffId, { ...staff, emailVerifiedAt: new Date().toISOString() });
  }

  addOrganization(org: SeedOrganization): void {
    this.organizations.set(org.id, org);
  }

  addMembership(membership: SeedMembership): void {
    if (this.memberships.some((m) => m.userId === membership.userId && m.organizationId === membership.organizationId)) {
      throw new Error(`ya existe membership (${membership.userId}, ${membership.organizationId})`);
    }
    this.memberships.push(membership);
  }

  /** Cuentas con segundo factor confirmado (paridad con la columna de la 0116). `null` = base sin la 0116. Lo mantiene InMemoryStaffSecurityRepository. */
  conSegundoFactor: Set<string> | null = null;

  /** Adjunta `sessionsRevokedAt` (mapa aparte, ver comentario de cabecera) a la fila
   *  guardada de `staffById` — nunca muta el `StaffUserRow` original. */
  private withSessionsRevokedAt(staff: StaffUserRow): StaffUserRow {
    return { ...staff, sessionsRevokedAt: this.sessionsRevokedAtByUserId.get(staff.id) ?? null, ...(this.conSegundoFactor ? { segundoFactorActivo: this.conSegundoFactor.has(staff.id) } : {}) };
  }

  async findStaffByEmail(email: string): Promise<StaffUserRow | null> {
    const id = this.staffIdByEmail.get(email);
    if (!id) return null;
    const staff = this.staffById.get(id);
    return staff ? this.withSessionsRevokedAt(staff) : null;
  }

  async findStaffById(id: string): Promise<StaffUserRow | null> {
    const staff = this.staffById.get(id);
    return staff ? this.withSessionsRevokedAt(staff) : null;
  }

  /** Mismo filtro que las migraciones 0109/0110: `archived_at` con fecha = archivada. */
  private estaArchivada(organizationId: string): boolean {
    return Boolean(this.organizations.get(organizationId)?.archivedAt);
  }

  async findMembershipsByUserId(userId: string): Promise<readonly MembershipRow[]> {
    return this.memberships
      .filter((m) => m.userId === userId && !this.estaArchivada(m.organizationId))
      .map((m) => {
        const org = this.organizations.get(m.organizationId);
        if (!org) throw new Error(`membership apunta a organización inexistente "${m.organizationId}"`);
        return {
          organizationId: org.id,
          organizationSlug: org.slug,
          organizationName: org.name,
          vertical: org.vertical,
          platformRole: m.platformRole,
          verticalRole: m.verticalRole,
          propertyIds: m.propertyIds,
        };
      });
  }

  async findDisenoPorOrganizacion(organizationIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const salida = new Map<string, string>();
    for (const id of organizationIds) {
      const diseno = this.organizations.get(id)?.diseno;
      if (diseno) salida.set(id, diseno);
    }
    return salida;
  }

  // ---- CoreStaffRepository (sesión real por-request en producción; aquí, misma
  // instancia compartida — ver comentario de cabecera del archivo) ----

  async createStaffInvite(input: CreateStaffInviteInput): Promise<StaffInviteRow> {
    if (this.inviteIdByTokenHash.has(input.tokenHash)) {
      throw new Error("ya existe una invitación con ese tokenHash (colisión de token, no debería pasar nunca)");
    }
    const row: StaffInviteRow = {
      id: randomUUID(),
      email: input.email,
      organizationId: input.organizationId,
      platformRole: input.platformRole,
      verticalRole: input.verticalRole,
      propertyIds: input.propertyIds,
      status: "pending",
      invitedBy: input.invitedBy,
      expiresAt: input.expiresAt,
      acceptedAt: null,
      acceptedBy: null,
      createdAt: new Date().toISOString(),
    };
    this.invitesById.set(row.id, row);
    this.inviteIdByTokenHash.set(input.tokenHash, row.id);
    return row;
  }

  async listPendingStaffInvites(organizationId: string): Promise<readonly StaffInviteRow[]> {
    return [...this.invitesById.values()]
      .filter((i) => i.organizationId === organizationId && i.status === "pending")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async revokeStaffInvite(id: string, organizationId: string): Promise<boolean> {
    const invite = this.invitesById.get(id);
    if (!invite || invite.organizationId !== organizationId || invite.status !== "pending") return false;
    this.invitesById.set(id, { ...invite, status: "revoked" });
    return true;
  }

  async reenviarStaffInvite(input: ReenviarStaffInviteInput): Promise<StaffInviteRow | null> {
    const invite = this.invitesById.get(input.id);
    if (!invite || invite.organizationId !== input.organizationId || invite.status !== "pending") return null;
    for (const [hash, id] of this.inviteIdByTokenHash) if (id === input.id) this.inviteIdByTokenHash.delete(hash);
    const row: StaffInviteRow = { ...invite, invitedBy: input.invitedBy, expiresAt: input.expiresAt };
    this.invitesById.set(input.id, row);
    this.inviteIdByTokenHash.set(input.tokenHash, input.id);
    return row;
  }

  // Fase 12 — ver el contrato completo (y el gap de RLS real que este método existe
  // para corregir) en `core-repository.ts`/`postgres-core-repository.ts`. En memoria
  // no hay ninguna sesión/RLS que emular (mismo criterio que el resto de este
  // archivo): solo filtra `this.memberships` por organización + vertical_role exacto.
  async listMembersByVerticalRole(organizationId: string, verticalRole: string): Promise<readonly OrganizationMemberRow[]> {
    return this.memberships
      .filter((m) => m.organizationId === organizationId && m.verticalRole === verticalRole)
      .map((m) => {
        const staff = this.staffById.get(m.userId);
        if (!staff) throw new Error(`membership apunta a staff_user inexistente "${m.userId}"`);
        return { userId: staff.id, email: staff.email, fullName: staff.fullName, propertyIds: m.propertyIds };
      });
  }

  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto") — igual criterio que
  // `listMembersByVerticalRole` de arriba: en memoria no hay ninguna sesión/RLS que
  // emular (mismo criterio que el resto de este archivo), solo filtra
  // `this.memberships` por organización, sin el filtro de `vertical_role`.
  async listOrgMembers(organizationId: string): Promise<readonly OrganizationMemberWithRoleRow[]> {
    return this.memberships
      .filter((m) => m.organizationId === organizationId)
      .map((m) => {
        const staff = this.staffById.get(m.userId);
        if (!staff) throw new Error(`membership apunta a staff_user inexistente "${m.userId}"`);
        return { userId: staff.id, email: staff.email, fullName: staff.fullName, platformRole: m.platformRole, verticalRole: m.verticalRole, propertyIds: m.propertyIds };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA) — a diferencia
  // de `listOrgMembers`/`listMembersByVerticalRole` (solo lectura, sin emular RLS a
  // propósito), esta es una ESCRITURA de privilegio: en producción real, la
  // autoridad completa (rango de `canInviteStaff` aplicado tanto al rol ACTUAL como
  // al rol NUEVO del target, más el bloqueo de auto-cambio de rol) vive en
  // `core.update_membership_role` (`security definer`, ver
  // `migrations/0007_update_membership_role.sql`) -- el caller HTTP (`admin-
  // staff.ts`) ya reaplica esa MISMA jerarquía en la capa TS ANTES de llamar aquí
  // (defensa en profundidad, mismo patrón exacto que `canInviteStaff` ya aplica al
  // invitar), así que esta implementación en memoria solo necesita el caso real que
  // le falta a esa capa TS: el target simplemente no existe en la organización (ni
  // el chequeo de rango ni el de auto-cambio dependen de qué adaptador corre por
  // debajo).
  async updateMemberVerticalRole(
    organizationId: string,
    targetUserId: string,
    newPlatformRole: "owner" | "admin" | "member" | "viewer",
    newVerticalRole: string,
  ): Promise<OrganizationMemberWithRoleRow> {
    const idx = this.memberships.findIndex((m) => m.organizationId === organizationId && m.userId === targetUserId);
    if (idx < 0) throw new MembershipRoleUpdateError("el staff indicado no pertenece a esta organización.");
    const current = this.memberships[idx]!;
    const updated: SeedMembership = { ...current, platformRole: newPlatformRole, verticalRole: newVerticalRole };
    this.memberships[idx] = updated;
    const staff = this.staffById.get(targetUserId);
    if (!staff) throw new Error(`membership apunta a staff_user inexistente "${targetUserId}"`);
    return { userId: staff.id, email: staff.email, fullName: staff.fullName, platformRole: updated.platformRole, verticalRole: updated.verticalRole, propertyIds: updated.propertyIds };
  }

  // FASE 3 (producto, restaurantes) — mismo criterio EXACTO que
  // `updateMemberVerticalRole` de arriba: en producción real, la autoridad completa
  // (jerarquía de rango, bloqueo de auto-baja, protección del último owner) vive en
  // `core.remove_membership` (`security definer`, ver `migrations/
  // 0024_remove_membership.sql`) -- el caller HTTP (`admin-staff.ts`) ya reaplica esa
  // MISMA jerarquía en la capa TS ANTES de llamar aquí (defensa en profundidad, mismo
  // patrón que el resto de este archivo), así que esta implementación en memoria solo
  // necesita el caso real que le falta a esa capa TS: el target simplemente no existe
  // en la organización.
  async removeMembership(organizationId: string, targetUserId: string): Promise<void> {
    const idx = this.memberships.findIndex((m) => m.organizationId === organizationId && m.userId === targetUserId);
    if (idx < 0) throw new MembershipRemovalError("el staff indicado no pertenece a esta organización.");
    this.memberships.splice(idx, 1);
  }

  // Fase 3 caller-binding — en memoria no hay ninguna sesión/RLS que emular (mismo
  // criterio que el resto de esta clase): la autoridad real (`auth.uid()` owner/
  // admin de `organizationId`) vive en `core.find_staff_for_org_admin`, ya
  // verificada por Postgres real (ver `scripts/verify-caller-binding-fase3/`) — este
  // adaptador solo necesita el mismo lookup por correo, GLOBAL (no acotado a la
  // organización, mismo criterio que `findStaffByEmail`), sin `passwordHash`.
  async findStaffForOrgAdmin(_organizationId: string, email: string): Promise<OrgAdminStaffLookupRow | null> {
    const staff = await this.findStaffByEmail(email);
    return staff ? { id: staff.id, email: staff.email, fullName: staff.fullName } : null;
  }

  async isStaffOrgMember(organizationId: string, targetUserId: string): Promise<boolean> {
    return this.memberships.some((m) => m.organizationId === organizationId && m.userId === targetUserId);
  }

  // ---- CoreRepository (sesión de sistema, igual que login) ----

  async findStaffInviteByTokenHash(tokenHash: string): Promise<StaffInviteRow | null> {
    const id = this.inviteIdByTokenHash.get(tokenHash);
    return id ? (this.invitesById.get(id) ?? null) : null;
  }

  async consultarInvitacionPendiente(tokenHash: string): Promise<InvitacionPendiente | null> {
    const invite = await this.findStaffInviteByTokenHash(tokenHash);
    const org = invite ? this.organizations.get(invite.organizationId) : undefined;
    if (!invite || !org || org.archivedAt || invite.status !== "pending" || new Date(invite.expiresAt).getTime() < Date.now()) return null;
    const cuenta = await this.findStaffByEmail(invite.email);
    return {
      email: invite.email,
      organizationId: org.id,
      organizationName: org.name,
      verticalRole: invite.verticalRole,
      propertyIds: invite.propertyIds,
      cuentaId: cuenta?.id ?? null,
      yaMiembro: this.memberships.some((m) => m.userId === cuenta?.id && m.organizationId === org.id),
    };
  }

  async acceptStaffInvite(input: AcceptStaffInviteInput): Promise<AcceptStaffInviteResult> {
    const invite = await this.findStaffInviteByTokenHash(input.tokenHash);
    if (!invite || invite.status !== "pending" || new Date(invite.expiresAt).getTime() < Date.now()) {
      throw new StaffInviteInvalidError();
    }

    let staff = await this.findStaffByEmail(invite.email);
    if ((staff?.id ?? null) !== input.cuentaId) throw new StaffInviteCuentaError();
    if (staff && this.memberships.some((m) => m.userId === staff!.id && m.organizationId === invite.organizationId)) throw new StaffInviteYaMiembroError();
    if (!staff) {
      staff = {
        id: randomUUID(),
        email: invite.email,
        fullName: input.fullName,
        passwordHash: input.passwordHash,
        createdVia: "invite",
        emailVerifiedAt: new Date().toISOString(),
      };
      this.staffById.set(staff.id, staff);
      this.staffIdByEmail.set(staff.email, staff.id);
    }

    const membership: SeedMembership = {
      userId: staff.id,
      organizationId: invite.organizationId,
      platformRole: invite.platformRole,
      verticalRole: invite.verticalRole,
      propertyIds: invite.propertyIds,
    };
    this.memberships.push(membership);

    this.invitesById.set(invite.id, { ...invite, status: "accepted", acceptedAt: new Date().toISOString(), acceptedBy: staff.id });

    const org = this.organizations.get(invite.organizationId);
    if (!org) throw new Error(`invitación apunta a organización inexistente "${invite.organizationId}"`);

    return {
      staffId: staff.id,
      email: staff.email,
      organizationId: invite.organizationId,
      vertical: org.vertical,
      platformRole: invite.platformRole,
      verticalRole: invite.verticalRole,
      propertyIds: invite.propertyIds,
    };
  }

  // ---- Hallazgo de auditoría (severidad ALTA, "sin logout explícito en el panel") — ver el comentario de `revokeRefreshToken`/`isRefreshTokenRevoked` en
  // `core-repository.ts` para el contrato completo. `userId`/`expiresAt` no se
  // guardan aquí (el Set solo necesita el `jti` para responder `isRefreshTokenRevoked`)
  // — la versión Postgres sí los persiste, para auditoría y para un futuro job de
  // limpieza por expiración natural. ----

  async revokeRefreshToken(input: RevokeRefreshTokenInput): Promise<void> {
    this.revokedRefreshTokenJtis.add(input.jti);
  }

  async consumirRefreshToken(input: RevokeRefreshTokenInput & { readonly familia: string | null }): Promise<"ok" | "reciente" | "repetido"> {
    if (input.familia !== null && this.revokedRefreshTokenJtis.has(input.familia)) return "repetido";
    if (!this.revokedRefreshTokenJtis.has(input.jti)) {
      this.revokedRefreshTokenJtis.add(input.jti);
      this.consumidosEn.set(input.jti, Date.now());
      return "ok";
    }
    if (Date.now() - (this.consumidosEn.get(input.jti) ?? 0) < 30_000) return "reciente";
    if (input.familia !== null) this.revokedRefreshTokenJtis.add(input.familia);
    return "repetido";
  }

  async isRefreshTokenRevoked(jti: string): Promise<boolean> {
    return this.revokedRefreshTokenJtis.has(jti);
  }

  // ---- Hallazgo de auditoría (rubro 2, severidad ALTA, "no hay forma de invalidar
  // sesiones activas de un usuario") — ver el comentario de `sessionsRevokedAtByUserId`
  // arriba y el contrato completo en `core-repository.ts::revokeAllRefreshTokens`. ----

  async revokeAllRefreshTokens(userId: string): Promise<void> {
    this.sessionsRevokedAtByUserId.set(userId, new Date().toISOString());
  }

  // ---- "Sign in with Google" — ver el contrato completo en
  // `core-repository.ts::findStaffByGoogleSub`/`linkGoogleIdentity`. ----

  async findStaffByGoogleSub(sub: string): Promise<StaffUserRow | null> {
    const staffId = this.staffIdByGoogleSub.get(sub);
    if (!staffId) return null;
    const staff = this.staffById.get(staffId);
    return staff ? this.withSessionsRevokedAt(staff) : null;
  }

  async linkGoogleIdentity(input: { readonly staffId: string; readonly sub: string; readonly email: string }): Promise<void> {
    const existingStaffId = this.staffIdByGoogleSub.get(input.sub);
    if (existingStaffId && existingStaffId !== input.staffId) return; // mismo criterio no-op que el `on conflict ... where` de Postgres.
    if (!existingStaffId) this.googleIdentities.push({ id: randomUUID(), staffId: input.staffId, sub: input.sub, email: input.email, linkedAt: new Date().toISOString() });
    this.staffIdByGoogleSub.set(input.sub, input.staffId);
  }

  /** Paridad en memoria de `core.list_google_identities` (sin `sub`). */
  listGoogleIdentitiesFor(staffId: string): Array<{ id: string; email: string; linkedAt: string }> {
    return this.googleIdentities.filter((g) => g.staffId === staffId).map((g) => ({ id: g.id, email: g.email, linkedAt: g.linkedAt }));
  }

  /** Paridad en memoria de `core.unlink_google_identity`: solo borra una identidad de ESA cuenta. */
  unlinkGoogleIdentityFor(staffId: string, identityId: string): boolean {
    const i = this.googleIdentities.findIndex((g) => g.id === identityId && g.staffId === staffId);
    if (i < 0) return false;
    this.staffIdByGoogleSub.delete(this.googleIdentities[i]!.sub);
    this.googleIdentities.splice(i, 1);
    return true;
  }

  // ---- "Continuar con correo" sin contraseña — ver el contrato completo en
  // `core-repository.ts::createMagicLinkToken`/`consumeMagicLinkToken`. ----

  async createMagicLinkToken(input: { readonly staffId: string; readonly tokenHash: string; readonly expiresAt: string }): Promise<void> {
    this.magicLinkTokens.set(input.tokenHash, { staffId: input.staffId, expiresAt: input.expiresAt, used: false });
  }

  async consumeMagicLinkToken(tokenHash: string): Promise<StaffUserRow | null> {
    const entry = this.magicLinkTokens.get(tokenHash);
    if (!entry || entry.used || new Date(entry.expiresAt).getTime() <= Date.now()) return null;
    entry.used = true;
    const staff = this.staffById.get(entry.staffId);
    return staff ? this.withSessionsRevokedAt(staff) : null;
  }

  // ---- Código de intercambio de un solo uso (hallazgo P2, tokens en URL) — ver
  // el contrato completo en `core-repository.ts::createAuthExchangeCode`/
  // `consumeAuthExchangeCode`. ----

  async createAuthExchangeCode(input: { readonly staffId: string; readonly codeHash: string; readonly expiresAt: string }): Promise<void> {
    this.authExchangeCodes.set(input.codeHash, { staffId: input.staffId, expiresAt: input.expiresAt, used: false });
  }

  async consumeAuthExchangeCode(codeHash: string): Promise<StaffUserRow | null> {
    const entry = this.authExchangeCodes.get(codeHash);
    if (!entry || entry.used || new Date(entry.expiresAt).getTime() <= Date.now()) return null;
    entry.used = true;
    const staff = this.staffById.get(entry.staffId);
    return staff ? this.withSessionsRevokedAt(staff) : null;
  }

  // ---- Back office de plataforma — ver el contrato completo en
  // `core-repository.ts::isPlatformSuperadmin`/`listAllOrganizationsForSuperadmin`/
  // `countStaffByOrganizationForSuperadmin`. ----

  async isPlatformSuperadmin(staffId: string): Promise<boolean> {
    return this.platformSuperadmins.has(staffId);
  }

  async listAllOrganizationsForSuperadmin(callerId: string): Promise<readonly SuperadminOrganizationRow[]> {
    if (!this.platformSuperadmins.has(callerId)) return [];
    return [...this.organizations.values()].filter((org) => !org.archivedAt).map((org) => ({
      id: org.id,
      vertical: org.vertical,
      name: org.name,
      slug: org.slug,
      status: org.status ?? "active",
      createdAt: org.createdAt ?? new Date(0).toISOString(),
    }));
  }

  async countStaffByOrganizationForSuperadmin(callerId: string): Promise<ReadonlyMap<string, number>> {
    if (!this.platformSuperadmins.has(callerId)) return new Map();
    const counts = new Map<string, number>();
    for (const m of this.memberships) {
      if (this.estaArchivada(m.organizationId)) continue;
      counts.set(m.organizationId, (counts.get(m.organizationId) ?? 0) + 1);
    }
    return counts;
  }

  // ---- Infraestructura de notificaciones — ver el contrato completo en
  // `core-repository.ts`. En memoria no hay ninguna sesión/RLS que emular (mismo
  // criterio que el resto de este archivo): solo filtra `this.notifications` por
  // `staffUserId` y resuelve `readAt` contra `notificationReadsByStaff`. ----

  private withReadAt(n: NotificationRow & { readonly staffUserId: string }, staffId: string): NotificationRow {
    const readKey = `${staffId}:${n.id}`;
    const read = this.notificationReadsByStaff.get(staffId)?.has(n.id) ?? false;
    return {
      id: n.id,
      vertical: n.vertical,
      titulo: n.titulo,
      cuerpo: n.cuerpo,
      entidadTipo: n.entidadTipo,
      entidadId: n.entidadId,
      createdAt: n.createdAt,
      readAt: read ? (this.readAtByKey.get(readKey) ?? new Date().toISOString()) : null,
      organizationId: n.organizationId,
      tipo: n.tipo,
      categoria: n.categoria,
      severidad: n.severidad,
      enlace: n.enlace,
    };
  }

  async listNotificationsForStaff(staffId: string, options: ListNotificationsOptions = {}): Promise<readonly NotificationRow[]> {
    const read = this.notificationReadsByStaff.get(staffId);
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    return [...this.notifications.values()]
      .filter((n) => n.staffUserId === staffId)
      .filter((n) => options.before === undefined || n.createdAt < options.before)
      .filter((n) => options.categoria === undefined || n.categoria === options.categoria)
      .filter((n) => !options.soloNoLeidas || !(read?.has(n.id) ?? false))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((n) => this.withReadAt(n, staffId));
  }

  async countUnreadNotificationsForStaff(staffId: string): Promise<number> {
    const read = this.notificationReadsByStaff.get(staffId);
    return [...this.notifications.values()].filter((n) => n.staffUserId === staffId && !(read?.has(n.id) ?? false)).length;
  }

  async markNotificationRead(staffId: string, notificationId: string): Promise<void> {
    const notification = this.notifications.get(notificationId);
    if (!notification || notification.staffUserId !== staffId) throw new NotificationNotFoundError();
    let read = this.notificationReadsByStaff.get(staffId);
    if (!read) {
      read = new Set<string>();
      this.notificationReadsByStaff.set(staffId, read);
    }
    if (!read.has(notificationId)) {
      read.add(notificationId);
      this.readAtByKey.set(`${staffId}:${notificationId}`, new Date().toISOString());
    }
  }

  async markAllNotificationsRead(staffId: string): Promise<number> {
    let read = this.notificationReadsByStaff.get(staffId);
    if (!read) {
      read = new Set<string>();
      this.notificationReadsByStaff.set(staffId, read);
    }
    let affected = 0;
    const now = new Date().toISOString();
    for (const n of this.notifications.values()) {
      if (n.staffUserId !== staffId || read.has(n.id)) continue;
      read.add(n.id);
      this.readAtByKey.set(`${staffId}:${n.id}`, now);
      affected += 1;
    }
    return affected;
  }

  // ---- "Cerebro de ventas" — ver el contrato completo en `core-repository.ts`. En
  // memoria, el chequeo de autorización espeja el `where core.is_platform_superadmin
  // (p_caller_id)` real: `list` devuelve vacío, `create`/`update` lanzan. ----

  async listProspectosForSuperadmin(callerId: string): Promise<readonly ProspectoRow[]> {
    if (!this.platformSuperadmins.has(callerId)) return [];
    return [...this.prospectos.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createProspectoForSuperadmin(callerId: string, input: CreateProspectoInput): Promise<ProspectoRow> {
    if (!this.platformSuperadmins.has(callerId)) throw new Error("forbidden");
    const now = new Date().toISOString();
    const row: ProspectoRow = {
      id: randomUUID(),
      empresa: input.empresa,
      vertical: input.vertical,
      ciudad: input.ciudad,
      contactoNombre: input.contactoNombre,
      telefono: input.telefono,
      correo: input.correo,
      estado: "nuevo",
      fuente: input.fuente,
      notas: input.notas,
      creadoPor: callerId,
      createdAt: now,
      updatedAt: now,
      necesitaSeguimientoDesde: null,
    };
    this.prospectos.set(row.id, row);
    return row;
  }

  async updateProspectoForSuperadmin(callerId: string, prospectoId: string, estado: string | null, notas: string | null): Promise<ProspectoRow> {
    if (!this.platformSuperadmins.has(callerId)) throw new Error("forbidden");
    const current = this.prospectos.get(prospectoId);
    if (!current) throw new ProspectoNotFoundError();
    // Cualquier actualización real desmarca `necesitaSeguimientoDesde` --
    // mismo criterio que `core.update_prospecto_for_superadmin` real (ver
    // `packages/db/migrations/0016_superadmin_acciones.sql`).
    const updated: ProspectoRow = { ...current, estado: estado ?? current.estado, notas: notas ?? current.notas, updatedAt: new Date().toISOString(), necesitaSeguimientoDesde: null };
    this.prospectos.set(prospectoId, updated);
    return updated;
  }

  /** Solo para tests -- marca un prospecto como "necesita seguimiento" sin
   *  pasar por la automatización real (que este repo en memoria no simula,
   *  mismo criterio que `InMemorySaludRepository.seedOutboxHealth`). */
  seedProspectoNecesitaSeguimiento(prospectoId: string, desde: string): void {
    const current = this.prospectos.get(prospectoId);
    if (!current) return;
    this.prospectos.set(prospectoId, { ...current, necesitaSeguimientoDesde: desde });
  }

  // ---- Suscripción SaaS propia de Atiende — ver el contrato completo (y el
  // porqué de cada método) en `core-repository.ts`. En memoria no hay ninguna
  // sesión/RLS que emular (mismo criterio que el resto de este archivo): solo
  // espeja la autorización que `core.get_organization_billing_for_checkout`
  // aplica DENTRO de la función SQL real. ----

  /** Primer 'owner' por antigüedad de membership — en memoria `this.memberships`
   *  ya está en orden de inserción (nunca se reordena), mismo criterio que
   *  `order by m.created_at asc limit 1` de la función SQL real. */
  private resolveOrganizationOwnerEmail(organizationId: string): string | null {
    const ownerMembership = this.memberships.find((m) => m.organizationId === organizationId && m.platformRole === "owner");
    if (!ownerMembership) return null;
    return this.staffById.get(ownerMembership.userId)?.email ?? null;
  }

  private buildOrganizationBillingRow(organizationId: string): OrganizationBillingRow {
    const org = this.organizations.get(organizationId);
    if (!org) throw new Error(`buildOrganizationBillingRow: organización inexistente "${organizationId}" (el caller debe chequear existencia antes de llamar esto).`);
    const billing = this.organizationBilling.get(organizationId);
    return {
      organizationId,
      vertical: org.vertical,
      ownerEmail: this.resolveOrganizationOwnerEmail(organizationId),
      stripeCustomerId: billing?.stripeCustomerId ?? null,
      stripeSubscriptionId: billing?.stripeSubscriptionId ?? null,
      priceId: billing?.priceId ?? null,
      seats: billing?.seats ?? 0,
      status: billing?.status ?? "sin_suscripcion",
      currentPeriodEnd: billing?.currentPeriodEnd ?? null,
    };
  }

  async getOrganizationBillingForCheckout(callerId: string, organizationId: string): Promise<OrganizationBillingRow> {
    if (!this.organizations.has(organizationId)) throw new OrganizationNotFoundError();
    const isOrgAdmin = this.memberships.some(
      (m) => m.organizationId === organizationId && m.userId === callerId && (m.platformRole === "owner" || m.platformRole === "admin"),
    );
    if (!isOrgAdmin && !this.platformSuperadmins.has(callerId)) throw new OrganizationBillingAccessDeniedError();
    return this.buildOrganizationBillingRow(organizationId);
  }

  async getOrganizationBillingForWebhook(organizationId: string): Promise<OrganizationBillingRow | null> {
    if (!this.organizations.has(organizationId)) return null;
    return this.buildOrganizationBillingRow(organizationId);
  }

  async upsertOrganizationBilling(input: UpsertOrganizationBillingInput): Promise<OrganizationBillingRow> {
    // Mismo candado que el `foreign key` real de `core.organization_billing.
    // organization_id` (ver la migración) -- nunca se inserta una fila de
    // billing huérfana.
    if (!this.organizations.has(input.organizationId)) throw new OrganizationNotFoundError();
    this.organizationBilling.set(input.organizationId, {
      stripeCustomerId: input.stripeCustomerId,
      stripeSubscriptionId: input.stripeSubscriptionId,
      priceId: input.priceId,
      seats: input.seats,
      status: input.status,
      currentPeriodEnd: input.currentPeriodEnd,
    });
    return this.buildOrganizationBillingRow(input.organizationId);
  }

  async activateOrganizationOnPayment(organizationId: string): Promise<ActivacionPorPago> {
    // Misma regla que core.organization_activate_on_payment (0072): solo 'trial' -> 'active'; suspendida nunca se reactiva.
    const org = this.organizations.get(organizationId);
    if (!org) return "no_existe";
    const status = org.status ?? "active";
    if (status === "trial") {
      this.organizations.set(organizationId, { ...org, status: "active" });
      return "activada";
    }
    return status === "active" ? "ya_activa" : "suspendida";
  }

  async markBillingWebhookEventSeen(eventId: string): Promise<BillingWebhookEventMark> {
    if (this.seenBillingWebhookEventIds.has(eventId)) return "duplicado";
    this.seenBillingWebhookEventIds.set(eventId, new Date().toISOString());
    return "nuevo";
  }

  async getBillingEntityOrder(entityId: string): Promise<number | null> {
    return this.billingEntityOrder.has(entityId) ? this.billingEntityOrder.get(entityId)! : null;
  }

  async sealBillingEntityOrder(entityId: string, createdUnix: number): Promise<void> {
    this.billingEntityOrder.set(entityId, createdUnix);
  }

  /** Emula el ROLLBACK de la transacción real: si `fn` lanza, la marca de visto, el sello de
   *  orden y el estado de billing vuelven a como estaban antes de empezar. */
  async withBillingWebhookTransaction<T>(fn: (tx: BillingWebhookTxRepository) => Promise<T>): Promise<T> {
    const vistos = new Map(this.seenBillingWebhookEventIds);
    const orden = new Map(this.billingEntityOrder);
    const billing = new Map(this.organizationBilling);
    try {
      return await fn(this);
    } catch (err) {
      for (const [destino, copia] of [
        [this.seenBillingWebhookEventIds, vistos],
        [this.billingEntityOrder, orden],
        [this.organizationBilling, billing],
      ] as const) {
        (destino as Map<string, unknown>).clear();
        for (const [k, v] of copia as Map<string, unknown>) (destino as Map<string, unknown>).set(k, v);
      }
      throw err;
    }
  }

  // ---- /superadmin/facturacion — ver el contrato completo en
  // `core-repository.ts`. En memoria no hay ninguna sesión/RLS que emular
  // (mismo criterio que el resto de este archivo): solo espeja el chequeo
  // `is_platform_superadmin` que las funciones SQL reales aplican DENTRO. ----

  async listOrganizationBillingForSuperadmin(callerId: string): Promise<readonly SuperadminOrganizationBillingRow[]> {
    if (!this.platformSuperadmins.has(callerId)) return [];
    const staffCounts = new Map<string, number>();
    for (const m of this.memberships) {
      staffCounts.set(m.organizationId, (staffCounts.get(m.organizationId) ?? 0) + 1);
    }
    return [...this.organizations.values()]
      .filter((org) => !org.archivedAt)
      .map((org) => {
        const billing = this.organizationBilling.get(org.id);
        const lastAppliedEventUnix = billing?.stripeCustomerId ? (this.billingEntityOrder.get(billing.stripeCustomerId) ?? null) : null;
        return {
          organizationId: org.id,
          vertical: org.vertical,
          name: org.name,
          slug: org.slug,
          orgStatus: org.status ?? "active",
          createdAt: org.createdAt ?? new Date(0).toISOString(),
          billingStatus: billing?.status ?? "sin_suscripcion",
          seats: billing?.seats ?? 0,
          staffCount: staffCounts.get(org.id) ?? 0,
          priceId: billing?.priceId ?? null,
          stripeCustomerId: billing?.stripeCustomerId ?? null,
          stripeSubscriptionId: billing?.stripeSubscriptionId ?? null,
          currentPeriodEnd: billing?.currentPeriodEnd ?? null,
          lastAppliedEventUnix,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listRecentBillingWebhookEventsForSuperadmin(callerId: string, limit: number): Promise<readonly BillingWebhookEventSummaryRow[]> {
    if (!this.platformSuperadmins.has(callerId)) return [];
    const bounded = Math.max(1, Math.min(Math.trunc(limit) || 20, 200));
    return [...this.seenBillingWebhookEventIds.entries()]
      .map(([eventId, processedAt]) => ({ eventId, processedAt }))
      .sort((a, b) => b.processedAt.localeCompare(a.processedAt))
      .slice(0, bounded);
  }

  async countBillingWebhookEventsForSuperadmin(callerId: string): Promise<number> {
    if (!this.platformSuperadmins.has(callerId)) return 0;
    return this.seenBillingWebhookEventIds.size;
  }

  // ---- Bitácora de webhooks (`0018_billing_webhook_registro.sql`) — en
  // memoria siempre "disponible: true" (no hay ninguna migración pendiente
  // que simular aquí, mismo criterio que el resto de este archivo: solo
  // espeja el chequeo `is_platform_superadmin`, nunca la fase de
  // compatibilidad de despliegue que sí vive en `postgres-core-repository.ts`). ----

  async recordBillingWebhookEvent(input: RecordBillingWebhookEventInput): Promise<void> {
    const organization = input.organizationId ? this.organizations.get(input.organizationId) : undefined;
    this.billingWebhookLog.push({
      id: String(this.nextBillingWebhookLogId++),
      providerEventId: input.providerEventId,
      eventType: input.eventType,
      organizationId: organization ? input.organizationId : null,
      organizationName: organization?.name ?? null,
      organizationSlug: organization?.slug ?? null,
      result: input.result,
      reason: input.reason,
      createdAt: new Date().toISOString(),
    });
  }

  async listBillingWebhookLogForSuperadmin(callerId: string, filters: BillingWebhookLogFilters): Promise<BillingWebhookLogPage> {
    if (!this.platformSuperadmins.has(callerId)) return { disponible: true, rows: [], total: 0 };
    const matching = this.billingWebhookLog
      .filter((row) => filters.result === undefined || row.result === filters.result)
      .filter((row) => filters.eventType === undefined || row.eventType === filters.eventType)
      .filter((row) => filters.organizationId === undefined || row.organizationId === filters.organizationId)
      .filter((row) => filters.desde === undefined || row.createdAt >= filters.desde)
      .filter((row) => filters.hasta === undefined || row.createdAt <= filters.hasta)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || Number(b.id) - Number(a.id));
    const limit = Math.max(1, Math.min(Math.trunc(filters.limit) || 50, 200));
    const offset = Math.max(0, Math.trunc(filters.offset) || 0);
    return { disponible: true, rows: matching.slice(offset, offset + limit), total: matching.length };
  }
}
