// PostgresCoreRepository — adaptador de producción de `CoreRepository` +
// `CoreStaffRepository`, sobre el `TenantDbSession` genérico que ya define
// `@atiende/core-tenancy` (mismo contrato que consume `core-auth/src/middleware.ts`).
// Ejecuta las queries reales contra el esquema `core` de
// `migrations/0001_core_schema.sql`/`migrations/0002_staff_invite_schema.sql`.
//
// Implementa AMBAS interfaces con la MISMA clase (ver comentario de cabecera en
// `core-repository.ts`): esta clase no abre sesión por sí sola (mismo criterio que ya
// documentaba este archivo), así que es indistinta a si `db` es una sesión de sistema
// (`userId: null`, usada por `ProductionCoreRepository` para `findStaffInviteByTokenHash`/
// `acceptStaffInvite`, igual que ya hace para login) o una sesión real por-request con
// `auth.uid()` del staff autenticado (usada directo por las rutas de invitación vía
// `AppDeps.coreStaffRepo`, ver `apps/api/src/production/deps.ts`) — quien decide eso es
// el caller, nunca esta clase.
import type { TenantDbSession } from "@atiende/core-tenancy";
import { runWithSavepointFallback } from "./savepoint-fallback.ts";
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
  NotificationSeverity,
  ListNotificationsOptions,
  OrgAdminStaffLookupRow,
  OrganizationBillingRow,
  OrganizationMemberRow,
  OrganizationMemberWithRoleRow,
  ProspectoRow,
  RecordBillingWebhookEventInput,
  RevokeRefreshTokenInput,
  StaffInviteRow,
  StaffInviteStatus,
  StaffUserRow,
  SuperadminOrganizationBillingRow,
  SuperadminOrganizationRow,
  UpsertOrganizationBillingInput,
  ActivacionPorPago,
} from "./core-repository.ts";
import {
  MembershipRemovalError,
  MembershipRemovalUnavailableError,
  MembershipRoleUpdateError,
  NotificationNotFoundError,
  OrganizationBillingAccessDeniedError,
  OrganizationNotFoundError,
  ProspectoNotFoundError,
  StaffInviteInvalidError,
  StaffInviteCuentaError,
  StaffInviteYaMiembroError,
} from "./core-repository.ts";
import { isMigrationPendingError, isUndefinedFunctionError } from "./sql-errors.ts";

interface StaffUserRawRow {
  readonly id: string;
  readonly email: string;
  readonly full_name: string;
  readonly password_hash: string | null;
  readonly created_via: StaffUserRow["createdVia"];
  readonly email_verified_at: string | null;
  readonly sessions_revoked_at: string | null;
  /** `to_jsonb(...)->>`: "true"/"false", o null si la base no tiene la 0116. */
  readonly segundo_factor_activo?: string | null;
}

interface MembershipRawRow {
  readonly organization_id: string;
  readonly slug: string;
  readonly name: string;
  readonly vertical: string;
  readonly platform_role: MembershipRow["platformRole"];
  readonly vertical_role: string;
  readonly property_ids: readonly string[] | null;
}

interface StaffInviteRawRow {
  readonly id: string;
  readonly email: string;
  readonly organization_id: string;
  readonly platform_role: StaffInviteRow["platformRole"];
  readonly vertical_role: string;
  readonly property_ids: readonly string[] | null;
  readonly status: StaffInviteStatus;
  readonly invited_by: string;
  readonly expires_at: string;
  readonly accepted_at: string | null;
  readonly accepted_by: string | null;
  readonly created_at: string;
}

interface OrganizationMemberRawRow {
  readonly user_id: string;
  readonly email: string;
  readonly full_name: string;
  readonly property_ids: readonly string[] | null;
}

interface OrganizationMemberWithRoleRawRow {
  readonly user_id: string;
  readonly email: string;
  readonly full_name: string;
  readonly platform_role: OrganizationMemberWithRoleRow["platformRole"];
  readonly vertical_role: string;
  readonly property_ids: readonly string[] | null;
}

function mapOrganizationMemberWithRole(row: OrganizationMemberWithRoleRawRow): OrganizationMemberWithRoleRow {
  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    platformRole: row.platform_role,
    verticalRole: row.vertical_role,
    propertyIds: row.property_ids,
  };
}

interface NotificationRawRow {
  readonly id: string;
  readonly vertical: string | null;
  readonly titulo: string;
  readonly cuerpo: string | null;
  readonly entidad_tipo: string | null;
  readonly entidad_id: string | null;
  readonly created_at: string;
  readonly read_at: string | null;
  // Solo las trae `core.list_notifications_v2_for_staff` (migración 0039); la función de 0013 no.
  readonly organization_id?: string | null;
  readonly tipo?: string | null;
  readonly categoria?: string | null;
  readonly severidad?: NotificationSeverity | null;
  readonly enlace?: string | null;
}

function mapNotification(row: NotificationRawRow): NotificationRow {
  return {
    id: row.id,
    vertical: row.vertical,
    titulo: row.titulo,
    cuerpo: row.cuerpo,
    entidadTipo: row.entidad_tipo,
    entidadId: row.entidad_id,
    createdAt: row.created_at,
    readAt: row.read_at,
    organizationId: row.organization_id ?? null,
    tipo: row.tipo ?? null,
    categoria: row.categoria ?? null,
    severidad: row.severidad ?? "info",
    enlace: row.enlace ?? null,
  };
}

// core.prospecto: `list`/`create`/`update_prospecto_for_superadmin` devuelven la
// fila REAL de la tabla (`returns setof core.prospecto`/`returns core.prospecto`,
// ver la migración 0012) -- mismas columnas snake_case que la tabla, nunca una
// forma distinta por función.
interface ProspectoRawRow {
  readonly id: string;
  readonly empresa: string;
  readonly vertical: string;
  readonly ciudad: string | null;
  readonly contacto_nombre: string | null;
  readonly telefono: string | null;
  readonly correo: string | null;
  readonly estado: string;
  readonly fuente: string | null;
  readonly notas: string | null;
  readonly creado_por: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly necesita_seguimiento_desde: string | null;
}

function mapProspecto(row: ProspectoRawRow): ProspectoRow {
  return {
    id: row.id,
    empresa: row.empresa,
    vertical: row.vertical,
    ciudad: row.ciudad,
    contactoNombre: row.contacto_nombre,
    telefono: row.telefono,
    correo: row.correo,
    estado: row.estado,
    fuente: row.fuente,
    notas: row.notas,
    creadoPor: row.creado_por,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    necesitaSeguimientoDesde: row.necesita_seguimiento_desde,
  };
}

interface AcceptStaffInviteRawRow {
  readonly staff_id: string;
  readonly email: string;
  readonly organization_id: string;
  readonly vertical: string;
  readonly platform_role: AcceptStaffInviteResult["platformRole"];
  readonly vertical_role: string;
  readonly property_ids: readonly string[] | null;
}

function mapStaff(row: StaffUserRawRow): StaffUserRow {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    passwordHash: row.password_hash,
    createdVia: row.created_via,
    emailVerifiedAt: row.email_verified_at,
    sessionsRevokedAt: row.sessions_revoked_at,
    ...(row.segundo_factor_activo === "true" || row.segundo_factor_activo === "false" ? { segundoFactorActivo: row.segundo_factor_activo === "true" } : {}),
  };
}

function mapStaffInvite(row: StaffInviteRawRow): StaffInviteRow {
  return {
    id: row.id,
    email: row.email,
    organizationId: row.organization_id,
    platformRole: row.platform_role,
    verticalRole: row.vertical_role,
    propertyIds: row.property_ids,
    status: row.status,
    invitedBy: row.invited_by,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    acceptedBy: row.accepted_by,
    createdAt: row.created_at,
  };
}

// `core.get_organization_billing_for_checkout`/`_for_webhook`/`_info` devuelven
// TODAS la misma forma (ver la migración) -- un solo raw row + un solo mapper
// para las 3.
interface OrganizationBillingRawRow {
  readonly organization_id: string;
  readonly vertical: string;
  readonly owner_email: string | null;
  readonly stripe_customer_id: string | null;
  readonly stripe_subscription_id: string | null;
  readonly price_id: string | null;
  readonly seats: number;
  readonly status: OrganizationBillingRow["status"];
  readonly current_period_end: string | null;
}

function mapOrganizationBilling(row: OrganizationBillingRawRow): OrganizationBillingRow {
  return {
    organizationId: row.organization_id,
    vertical: row.vertical,
    ownerEmail: row.owner_email,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    priceId: row.price_id,
    seats: row.seats,
    status: row.status,
    currentPeriodEnd: row.current_period_end,
  };
}

// `core.list_organization_billing_for_superadmin` — ver
// `packages/db/migrations/0013_superadmin_facturacion.sql`.
interface OrganizationBillingSuperadminRawRow {
  readonly organization_id: string;
  readonly vertical: string;
  readonly name: string;
  readonly slug: string;
  readonly org_status: SuperadminOrganizationRow["status"];
  readonly created_at: string;
  readonly billing_status: OrganizationBillingRow["status"];
  readonly seats: number;
  readonly staff_count: string;
  readonly price_id: string | null;
  readonly stripe_customer_id: string | null;
  readonly stripe_subscription_id: string | null;
  readonly current_period_end: string | null;
  readonly last_applied_event_unix: string | null;
}

function mapOrganizationBillingSuperadmin(row: OrganizationBillingSuperadminRawRow): SuperadminOrganizationBillingRow {
  return {
    organizationId: row.organization_id,
    vertical: row.vertical,
    name: row.name,
    slug: row.slug,
    orgStatus: row.org_status,
    createdAt: row.created_at,
    billingStatus: row.billing_status,
    seats: row.seats,
    staffCount: Number(row.staff_count),
    priceId: row.price_id,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    currentPeriodEnd: row.current_period_end,
    lastAppliedEventUnix: row.last_applied_event_unix === null || row.last_applied_event_unix === undefined ? null : Number(row.last_applied_event_unix),
  };
}

// `core.list_billing_webhook_log_for_superadmin` — ver
// `packages/db/migrations/0018_billing_webhook_registro.sql`.
interface BillingWebhookLogRawRow {
  readonly id: string;
  readonly provider_event_id: string | null;
  readonly event_type: string | null;
  readonly organization_id: string | null;
  readonly organization_name: string | null;
  readonly organization_slug: string | null;
  readonly result: BillingWebhookLogRow["result"];
  readonly reason: string;
  readonly created_at: string;
  readonly total_count: string;
}

function mapBillingWebhookLog(row: BillingWebhookLogRawRow): BillingWebhookLogRow {
  return {
    id: row.id,
    providerEventId: row.provider_event_id,
    eventType: row.event_type,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    organizationSlug: row.organization_slug,
    result: row.result,
    reason: row.reason,
    createdAt: row.created_at,
  };
}

// Fase de compatibilidad `0018_billing_webhook_registro.sql` — ver el
// comentario de cabecera de `isUndefinedFunctionError`/`findStaffForOrgAdmin`
// arriba para el patrón completo (mergear a `main` despliega el código de
// inmediato; la migración se aplica después, a mano). Advertencia una sola
// vez por proceso, separada de `warnedAboutMissingOrgAdminFunctions` (son 2
// migraciones distintas, cada una con su propia bandera).
let warnedAboutMissingBillingWebhookLog = false;
function warnMissingBillingWebhookLogOnce(): void {
  if (warnedAboutMissingBillingWebhookLog) return;
  warnedAboutMissingBillingWebhookLog = true;
  console.warn(
    "PostgresCoreRepository: core.record_billing_webhook_event/core.list_billing_webhook_log_for_superadmin " +
      "no existen todavía (SQLSTATE 42883) -- degradando a un no-op best-effort (escritura) / 'no disponible " +
      "aún' (lectura). Aplica packages/db/migrations/0018_billing_webhook_registro.sql (o su espejo en " +
      "supabase/migrations/) para habilitar la bitácora de webhooks de billing.",
  );
}

// Fase 3 caller-binding — SQLSTATE 42883 (`undefined_function`) es lo que Postgres
// real lanza cuando `core.find_staff_for_org_admin`/`core.is_staff_org_member_for_
// org_admin` todavía no existen (migración `0017_caller_binding_fase3.sql` sin
// aplicar) -- ver el comentario de cabecera de `findStaffForOrgAdmin`/
// `isStaffOrgMember` para el porqué completo del fallback que dispara esto. El
// driver `pg` (usado por `ManagedPostgresEngine`, ver `managed-postgres-engine.ts`)
// propaga el error crudo con `.code` = el SQLSTATE, mismo patrón ya usado en este
// archivo para P0001 (`acceptStaffInvite`/`updateMemberVerticalRole`).
// `isUndefinedFunctionError` vive en `./sql-errors.ts` (hallazgo no-bloqueante #5
// de la auditoría a1: estaba triplicada, copia-pegada, en este archivo y en dos
// más de `apps/api`).

// Una sola advertencia por proceso (nunca por request -- evitaría inundar logs bajo
// tráfico real mientras la migración sigue pendiente de aplicar a mano).
let warnedAboutMissingOrgAdminFunctions = false;
function warnMissingOrgAdminFunctionsOnce(): void {
  if (warnedAboutMissingOrgAdminFunctions) return;
  warnedAboutMissingOrgAdminFunctions = true;
  console.warn(
    "PostgresCoreRepository: core.find_staff_for_org_admin/core.is_staff_org_member_for_org_admin " +
      "no existen todavía (SQLSTATE 42883) -- degradando al camino anterior a la Fase 3 " +
      "(core.find_staff_by_email/core.find_memberships_by_user_id + verificación de " +
      "owner/admin en TypeScript). Aplica packages/db/migrations/0017_caller_binding_fase3.sql " +
      "(o su espejo en supabase/migrations/) para usar las funciones nuevas.",
  );
}

export class PostgresCoreRepository implements CoreRepository, CoreStaffRepository {
  constructor(private readonly db: TenantDbSession) {}

  // `core.staff_user` tiene RLS con una sola policy (`id = auth.uid()`) y sin
  // GRANT directo al rol `authenticated` (mismo criterio que
  // `core.staff_google_identity`) -- login ocurre ANTES de que exista un
  // `auth.uid()` real, así que una query cruda aquí siempre regresaba cero
  // filas en producción (hallazgo crítico, ver 0011_login_lookup_security_
  // definer.sql). `core.find_staff_by_email` es `security definer`, mismo
  // patrón exacto que `core.find_staff_by_google_sub` (0008).
  async findStaffByEmail(email: string): Promise<StaffUserRow | null> {
    const { rows } = await this.db.query<StaffUserRawRow>(
      `select id, email, full_name, password_hash, created_via, email_verified_at, sessions_revoked_at,
              to_jsonb(s)->>'segundo_factor_activo' as segundo_factor_activo
       from core.find_staff_by_email($1) s;`,
      [email],
    );
    return rows[0] ? mapStaff(rows[0]) : null;
  }

  async findStaffById(id: string): Promise<StaffUserRow | null> {
    const { rows } = await this.db.query<StaffUserRawRow>(
      `select id, email, full_name, password_hash, created_via, email_verified_at, sessions_revoked_at,
              to_jsonb(s)->>'segundo_factor_activo' as segundo_factor_activo
       from core.find_staff_by_id($1) s;`,
      [id],
    );
    return rows[0] ? mapStaff(rows[0]) : null;
  }

  async findMembershipsByUserId(userId: string): Promise<readonly MembershipRow[]> {
    const { rows } = await this.db.query<MembershipRawRow>(
      `select organization_id, slug, name, vertical, platform_role, vertical_role, property_ids
       from core.find_memberships_by_user_id($1);`,
      [userId],
    );
    return rows.map((row) => ({
      organizationId: row.organization_id,
      organizationSlug: row.slug,
      organizationName: row.name,
      vertical: row.vertical,
      platformRole: row.platform_role,
      verticalRole: row.vertical_role,
      propertyIds: row.property_ids,
    }));
  }

  // Migracion 0060: columna aparte (no cambia la firma de core.find_memberships_by_user_id). Dentro de un SAVEPOINT porque
  // la sesion puede ser una transaccion compartida; contra la base sin migrar (42703) el mapa queda vacio = diseno actual.
  async findDisenoPorOrganizacion(organizationIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (organizationIds.length === 0) return new Map();
    return runWithSavepointFallback({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<{ id: string; diseno: string }>(
          `select id, diseno from core.organization where id = any($1::uuid[]) and diseno is not null;`,
          [[...organizationIds]],
        );
        return new Map(rows.map((r) => [r.id, r.diseno] as const));
      },
      isRecoverable: (err) => isMigrationPendingError(err),
      fallback: async () => new Map<string, string>(),
    });
  }

  // ---- CoreStaffRepository — RLS real de `core.staff_invite` es la autoridad
  // (owner/admin de la organización), esta clase solo ejecuta el SQL. ----

  async createStaffInvite(input: CreateStaffInviteInput): Promise<StaffInviteRow> {
    const { rows } = await this.db.query<StaffInviteRawRow>(
      `insert into core.staff_invite (email, organization_id, platform_role, vertical_role, property_ids, token_hash, invited_by, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id, email, organization_id, platform_role, vertical_role, property_ids, status, invited_by, expires_at, accepted_at, accepted_by, created_at;`,
      [input.email, input.organizationId, input.platformRole, input.verticalRole, input.propertyIds, input.tokenHash, input.invitedBy, input.expiresAt],
    );
    const row = rows[0];
    if (!row) throw new Error("core.staff_invite: insert no devolvió fila (no debería pasar nunca).");
    return mapStaffInvite(row);
  }

  async listPendingStaffInvites(organizationId: string): Promise<readonly StaffInviteRow[]> {
    const { rows } = await this.db.query<StaffInviteRawRow>(
      `select id, email, organization_id, platform_role, vertical_role, property_ids, status, invited_by, expires_at, accepted_at, accepted_by, created_at
       from core.staff_invite
       where organization_id = $1 and status = 'pending'
       order by created_at desc;`,
      [organizationId],
    );
    return rows.map(mapStaffInvite);
  }

  async revokeStaffInvite(id: string, organizationId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ id: string }>(
      `update core.staff_invite set status = 'revoked'
       where id = $1 and organization_id = $2 and status = 'pending'
       returning id;`,
      [id, organizationId],
    );
    return rows.length > 0;
  }

  async reenviarStaffInvite(input: ReenviarStaffInviteInput): Promise<StaffInviteRow | null> {
    const { rows } = await this.db.query<StaffInviteRawRow>(
      `update core.staff_invite set token_hash = $3, expires_at = $4, invited_by = $5
       where id = $1 and organization_id = $2 and status = 'pending'
       returning id, email, organization_id, platform_role, vertical_role, property_ids, status, invited_by, expires_at, accepted_at, accepted_by, created_at;`,
      [input.id, input.organizationId, input.tokenHash, input.expiresAt, input.invitedBy],
    );
    return rows[0] ? mapStaffInvite(rows[0]) : null;
  }

  // Fase 12 — hallazgo de auditoría ("asignar repartidor a un pedido no tiene UI"):
  // `core.membership` restringe SELECT a `user_id = auth.uid()` (política "staff ve su
  // propia membership", `0001_core_schema.sql`) -- una query directa aquí NUNCA vería
  // las filas de OTRO miembro, aunque este método SÍ corra sobre la sesión real
  // por-request (`auth.uid()` = el staff autenticado que llama, a diferencia de
  // `findMembershipsByUserId` de arriba cuando lo invoca `ProductionCoreRepository` en
  // sesión de sistema). Por eso usa la función `security definer`
  // `core.list_org_members_by_vertical_role` (`0004_list_org_members_by_vertical_
  // role.sql`, mismo patrón exacto que `core.has_property_access`/
  // `core.accept_staff_invite`): valida DENTRO de la función que quien llama
  // (`auth.uid()`) es TAMBIÉN miembro de esa misma organización -- defensa en
  // profundidad real, no una promesa de la capa TS -- y solo entonces devuelve
  // id/email/nombre/propertyIds de los miembros con el `vertical_role` exacto pedido.
  async listMembersByVerticalRole(organizationId: string, verticalRole: string): Promise<readonly OrganizationMemberRow[]> {
    const { rows } = await this.db.query<OrganizationMemberRawRow>(
      `select user_id, email, full_name, property_ids from core.list_org_members_by_vertical_role($1, $2);`,
      [organizationId, verticalRole],
    );
    return rows.map((row) => ({
      userId: row.user_id,
      email: row.email,
      fullName: row.full_name,
      propertyIds: row.property_ids,
    }));
  }

  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto") — mismo criterio EXACTO
  // que `listMembersByVerticalRole` de arriba (función `security definer`,
  // `core.list_org_members`, ver `migrations/0007_update_membership_role.sql`):
  // RLS de `core.membership` restringe SELECT a la fila propia, así que sin esta
  // función un owner/admin autenticado real nunca vería la fila de un compañero.
  async listOrgMembers(organizationId: string): Promise<readonly OrganizationMemberWithRoleRow[]> {
    const { rows } = await this.db.query<OrganizationMemberWithRoleRawRow>(`select * from core.list_org_members($1);`, [organizationId]);
    return rows.map(mapOrganizationMemberWithRole);
  }

  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA) — ver el
  // comentario de cabecera de `core.update_membership_role`
  // (`migrations/0007_update_membership_role.sql`) para la jerarquía real que la
  // función SQL aplica (la AUTORIDAD real, nunca solo la capa TS). Igual criterio de
  // traducción de excepción que `acceptStaffInvite` de abajo: SQLSTATE P0001 ->
  // error tipado — a diferencia de `StaffInviteInvalidError` (mensaje único a
  // propósito), aquí se preserva el mensaje real (ver el comentario de
  // `MembershipRoleUpdateError`, ninguno de sus casos es sensible de ocultar).
  async updateMemberVerticalRole(
    organizationId: string,
    targetUserId: string,
    newPlatformRole: "owner" | "admin" | "member" | "viewer",
    newVerticalRole: string,
  ): Promise<OrganizationMemberWithRoleRow> {
    try {
      const { rows } = await this.db.query<OrganizationMemberWithRoleRawRow>(`select * from core.update_membership_role($1, $2, $3, $4);`, [
        organizationId,
        targetUserId,
        newPlatformRole,
        newVerticalRole,
      ]);
      const row = rows[0];
      if (!row) throw new MembershipRoleUpdateError("el staff indicado no pertenece a esta organización.");
      return mapOrganizationMemberWithRole(row);
    } catch (err) {
      if (err instanceof MembershipRoleUpdateError) throw err;
      const pgErr = err as { code?: string; message?: string } | null;
      if (pgErr?.code === "P0001") throw new MembershipRoleUpdateError(pgErr.message ?? "No se pudo cambiar el rol de ese staff.");
      throw err;
    }
  }

  // FASE 3 (producto, restaurantes) — ver el comentario de cabecera de
  // `migrations/0024_remove_membership.sql` para la autoridad real (jerarquía,
  // auto-baja, último owner). REGLA DURA DE COMPATIBILIDAD (AGENTS.md): esta es una
  // capacidad NUEVA -- a diferencia de `updateMemberVerticalRole` (cuya migración ya
  // estaba en `main` cuando se escribió esta clase), el código que llama a este
  // método se despliega en el MISMO PR que la migración `0024`, así que la base real
  // (Supabase, ~30 migraciones atrás al momento de mergear) puede no tenerla
  // aplicada todavía -- `core.remove_membership` lanzaría SQLSTATE 42883
  // (`undefined_function`). Sin camino anterior al que degradar (esta capacidad no
  // existía antes de esta fase), así que el fallback es un error tipado honesto
  // (`MembershipRemovalUnavailableError`, nunca un 500) -- el caller HTTP
  // (`admin-staff.ts`) lo traduce a 503. `runWithSavepointFallback` (no un try/catch
  // simple) porque esta llamada corre dentro de la transacción compartida del
  // request de staff (`dbSession`/`withAppSession`) -- un 42883 sin SAVEPOINT deja
  // la transacción abortada y el resto del request (incluido su `commit` final)
  // fallaría con 25P02 (ver savepoint-fallback.ts para el mecanismo completo).
  async removeMembership(organizationId: string, targetUserId: string): Promise<void> {
    return runWithSavepointFallback<void>({
      session: this.db,
      savepointName: "sp_core_remove_membership",
      primary: async () => {
        try {
          await this.db.query(`select core.remove_membership($1, $2);`, [organizationId, targetUserId]);
        } catch (err) {
          const pgErr = err as { code?: string; message?: string } | null;
          if (pgErr?.code === "P0001") throw new MembershipRemovalError(pgErr.message ?? "No se pudo dar de baja a ese staff.");
          throw err;
        }
      },
      isRecoverable: (err) => (err as { code?: string } | null)?.code === "42883",
      fallback: () => {
        throw new MembershipRemovalUnavailableError();
      },
    });
  }

  // Fase 3 caller-binding (ver `packages/db/migrations/0017_caller_binding_
  // fase3.sql`) — `core.find_staff_for_org_admin`/`core.is_staff_org_member_for_
  // org_admin` validan DENTRO de la función que `auth.uid()` (esta sesión real
  // por-request) es owner/admin de `organizationId` antes de devolver nada.
  //
  // ORDEN DE DESPLIEGUE (hallazgo de revisión real: mergear a `main` despliega el
  // código de inmediato, pero la base de datos REAL va detrás -- las migraciones se
  // aplican después, a mano): si el código nuevo llegara ANTES que esta migración,
  // las dos llamadas de abajo fallarían con SQLSTATE 42883 (`undefined_function`) --
  // exactamente el mismo síntoma que "invitar/administrar staff quedó roto" en las 5
  // verticales. Ambos métodos detectan ese código de error EXPLÍCITO (nunca cualquier
  // error) y degradan al camino ANTERIOR a esta fase: las funciones viejas
  // `core.find_staff_by_email`/`core.find_memberships_by_user_id` (sin el guard de
  // solo-sistema -- si las nuevas no existen todavía, el guard tampoco, misma
  // migración) sobre ESTA MISMA sesión real por-request, con la MISMA restricción de
  // autorización que impondría la función nueva aplicada aquí en TypeScript
  // (`assertCallerIsOrgAdminForFallback`: `auth.uid()` debe ser owner/admin de
  // `organizationId`, vía una query directa a `core.membership` que la policy RLS
  // "staff ve su propia membership" ya deja pasar sin necesitar `security definer`
  // porque el caller consulta su PROPIA fila) -- nunca más ancho que lo que la
  // función nueva habría permitido, y sin exponer `password_hash` (el fallback de
  // `findStaffForOrgAdmin` solo selecciona `id, email, full_name`, igual que la
  // función nueva). Cualquier otro código de error (o ausencia de `.code`) se
  // repropaga tal cual -- este fallback SOLO existe para el caso "función todavía no
  // aplicada", nunca para enmascarar un fallo real. Advertencia en stderr una sola
  // vez por proceso (`warnMissingOrgAdminFunctionsOnce`), para que quede evidencia en
  // logs de que la migración sigue pendiente sin inundar la salida en cada request.
  // Hallazgo ALTO de auditoría (a1, r3, verificado contra main en b4e5a83) — el
  // catch de 42883 de arriba NUNCA tenía SAVEPOINT: en Postgres real, el error de
  // `core.find_staff_for_org_admin($1, $2)` deja la transacción del request
  // ABORTADA (ver diseño completo en `../savepoint-fallback.ts`), así que las DOS
  // consultas del camino de respaldo (`assertCallerIsOrgAdminForFallback` +
  // `core.find_staff_by_email`) fallaban con SQLSTATE 25P02 -- un 500 genérico, no
  // el 404/lista-vacía honesta que este fallback dice cubrir. Exactamente el mismo
  // síntoma que el comentario de cabecera de `findStaffForOrgAdmin` describe como
  // el problema a resolver ("invitar/administrar staff quedó roto en las 5
  // verticales"), pero sin arreglarlo de verdad contra la base real sin migrar.
  async findStaffForOrgAdmin(organizationId: string, email: string): Promise<OrgAdminStaffLookupRow | null> {
    return runWithSavepointFallback({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<{ id: string; email: string; full_name: string }>(
          `select id, email, full_name from core.find_staff_for_org_admin($1, $2);`,
          [organizationId, email],
        );
        const row = rows[0];
        return row ? { id: row.id, email: row.email, fullName: row.full_name } : null;
      },
      isRecoverable: isUndefinedFunctionError,
      fallback: async () => {
        warnMissingOrgAdminFunctionsOnce();
        await this.assertCallerIsOrgAdminForFallback(organizationId);
        const { rows } = await this.db.query<{ id: string; email: string; full_name: string }>(
          `select id, email, full_name from core.find_staff_by_email($1);`,
          [email],
        );
        const row = rows[0];
        return row ? { id: row.id, email: row.email, fullName: row.full_name } : null;
      },
    });
  }

  // Mismo hallazgo/mismo fix que findStaffForOrgAdmin de arriba.
  async isStaffOrgMember(organizationId: string, targetUserId: string): Promise<boolean> {
    return runWithSavepointFallback({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<{ is_staff_org_member_for_org_admin: boolean }>(
          `select core.is_staff_org_member_for_org_admin($1, $2) as is_staff_org_member_for_org_admin;`,
          [organizationId, targetUserId],
        );
        return rows[0]?.is_staff_org_member_for_org_admin ?? false;
      },
      isRecoverable: isUndefinedFunctionError,
      fallback: async () => {
        warnMissingOrgAdminFunctionsOnce();
        await this.assertCallerIsOrgAdminForFallback(organizationId);
        const { rows } = await this.db.query<{ organization_id: string }>(
          `select organization_id from core.find_memberships_by_user_id($1);`,
          [targetUserId],
        );
        return rows.some((r) => r.organization_id === organizationId);
      },
    });
  }

  // Autorización de respaldo (solo se usa dentro del fallback de arriba): replica,
  // como query directa, la MISMA condición que exige `core.find_staff_for_org_admin`/
  // `core.is_staff_org_member_for_org_admin` dentro de su propio cuerpo SQL --
  // `auth.uid()` (el caller real de esta sesión por-request) con `platform_role`
  // owner/admin en `organizationId`. `core.membership` tiene `grant select ... to
  // authenticated` (ver `0001_core_schema.sql`) y su policy RLS ya acota a la fila
  // propia del caller (`user_id = auth.uid()`) -- no hace falta `security definer`
  // para esta lectura puntual. Lanza con SQLSTATE 42501 (mismo código que usaría la
  // función nueva) si el caller no calificó.
  private async assertCallerIsOrgAdminForFallback(organizationId: string): Promise<void> {
    const { rows } = await this.db.query<{ platform_role: string }>(
      `select platform_role from core.membership where organization_id = $1 and user_id = auth.uid() and platform_role in ('owner', 'admin');`,
      [organizationId],
    );
    if (rows.length === 0) {
      const err = new Error("find_staff_for_org_admin (fallback pre-migración): se requiere ser owner/admin de la organización") as Error & { code?: string };
      err.code = "42501";
      throw err;
    }
  }

  // ---- CoreRepository — sesión de sistema (igual que login), ver comentario de
  // cabecera de `core-repository.ts`. ----

  async findStaffInviteByTokenHash(tokenHash: string): Promise<StaffInviteRow | null> {
    const { rows } = await this.db.query<StaffInviteRawRow>(
      `select id, email, organization_id, platform_role, vertical_role, property_ids, status, invited_by, expires_at, accepted_at, accepted_by, created_at
       from core.staff_invite where token_hash = $1;`,
      [tokenHash],
    );
    return rows[0] ? mapStaffInvite(rows[0]) : null;
  }

  // `core.staff_invite` no es legible sin `auth.uid()` (RLS), así que lo que haría la invitación se averigua ensayando la función SQL dentro de un
  // SAVEPOINT que SIEMPRE se deshace. A mano y no con `runWithSavepointFallback`: ese ayudante sigue adelante sin transacción abierta, y aquí eso
  // dejaría escrito el ensayo; sin transacción el `savepoint` lanza (25P01) y no se ejecuta nada.
  async consultarInvitacionPendiente(tokenHash: string): Promise<InvitacionPendiente | null> {
    let ensayo: { readonly fila: AcceptStaffInviteResult; readonly organizacion: string | null; readonly propertyIds: readonly string[] | null } | null = null;
    await this.db.exec("savepoint sp_consulta_invitacion");
    try {
      const fila = await this.ejecutarAcceptStaffInvite(tokenHash, "consulta", "consulta");
      const despues = await this.findMembershipsByUserId(fila.staffId);
      const suya = despues.find((m) => m.organizationId === fila.organizationId);
      ensayo = { fila, organizacion: suya?.organizationName ?? null, propertyIds: suya?.propertyIds ?? null };
    } catch (err) {
      if (!(err instanceof StaffInviteInvalidError)) throw err;
    } finally {
      await this.db.exec("rollback to savepoint sp_consulta_invitacion");
      await this.db.exec("release savepoint sp_consulta_invitacion");
    }
    // Sin organización visible: está archivada (0109) y nadie puede entrar a ella.
    if (!ensayo || ensayo.organizacion === null) return null;
    const cuenta = await this.findStaffById(ensayo.fila.staffId);
    const antes = cuenta ? await this.findMembershipsByUserId(cuenta.id) : [];
    return {
      email: ensayo.fila.email,
      organizationId: ensayo.fila.organizationId,
      organizationName: ensayo.organizacion,
      verticalRole: ensayo.fila.verticalRole,
      propertyIds: ensayo.propertyIds,
      cuentaId: cuenta?.id ?? null,
      yaMiembro: antes.some((m) => m.organizationId === ensayo.fila.organizationId),
    };
  }

  // Las comprobaciones posteriores a la escritura lanzan, y con eso `withAppSession` revierte todo: exige su propia transacción (así la llama
  // `ProductionCoreRepository`), nunca una compartida donde alguien atrape el error y siga.
  async acceptStaffInvite(input: AcceptStaffInviteInput): Promise<AcceptStaffInviteResult> {
    if (input.cuentaId !== null) {
      // Dos invitaciones de la misma persona a la vez: la segunda espera y ya ve la membresía que dejó la primera.
      await this.db.query(`select pg_advisory_xact_lock(hashtextextended($1, 0));`, [`staff-invite:${input.cuentaId}`]);
      const antes = await this.findMembershipsByUserId(input.cuentaId);
      const fila = await this.ejecutarAcceptStaffInvite(input.tokenHash, input.fullName, input.passwordHash);
      if (fila.staffId !== input.cuentaId) throw new StaffInviteCuentaError();
      if (antes.some((m) => m.organizationId === fila.organizationId)) throw new StaffInviteYaMiembroError();
      return fila;
    }
    const fila = await this.ejecutarAcceptStaffInvite(input.tokenHash, input.fullName, input.passwordHash);
    // El hash lleva sal aleatoria: solo coincide si ESTA llamada creó la cuenta.
    if ((await this.findStaffById(fila.staffId))?.passwordHash !== input.passwordHash) throw new StaffInviteCuentaError();
    return fila;
  }

  private async ejecutarAcceptStaffInvite(tokenHash: string, fullName: string, passwordHash: string): Promise<AcceptStaffInviteResult> {
    try {
      const { rows } = await this.db.query<AcceptStaffInviteRawRow>(`select * from core.accept_staff_invite($1, $2, $3);`, [
        tokenHash,
        fullName,
        passwordHash,
      ]);
      const row = rows[0];
      if (!row) throw new StaffInviteInvalidError();
      return {
        staffId: row.staff_id,
        email: row.email,
        organizationId: row.organization_id,
        vertical: row.vertical,
        platformRole: row.platform_role,
        verticalRole: row.vertical_role,
        propertyIds: row.property_ids,
      };
    } catch (err) {
      // `core.accept_staff_invite` lanza una excepción SQL con SQLSTATE P0001
      // (`raise exception`) para los 3 casos de token inválido (ver la migración) —
      // se traduce aquí al mismo error tipado que usa el adaptador en memoria, para
      // que la ruta HTTP nunca tenga que distinguir "vengo de Postgres" de "vengo de
      // InMemory".
      if (err instanceof StaffInviteInvalidError) throw err;
      const code = (err as { code?: string } | null)?.code;
      if (code === "P0001") throw new StaffInviteInvalidError();
      throw err;
    }
  }

  // ---- Hallazgo de auditoría (severidad ALTA, "sin logout explícito en el panel") — sesión de sistema (igual que login/accept-invite arriba). Ambas rutas
  // pasan por funciones SQL `security definer` (`migrations/0003_refresh_token_
  // revocation.sql`) por el MISMO motivo que `core.accept_staff_invite`: el rol
  // `authenticated` sin `auth.uid()` (sesión de sistema) no tiene ningún GRANT directo
  // sobre `core.revoked_refresh_token`. ----

  async revokeRefreshToken(input: RevokeRefreshTokenInput): Promise<void> {
    await this.db.query(`select core.revoke_refresh_token($1, $2, $3);`, [input.jti, input.userId, input.expiresAt]);
  }

  async consumirRefreshToken(input: RevokeRefreshTokenInput & { readonly familia: string | null }): Promise<"ok" | "reciente" | "repetido"> {
    return runWithSavepointFallback<"ok" | "reciente" | "repetido">({
      session: this.db,
      savepointName: "sp_consumir_refresh_token",
      primary: async () => {
        const { rows } = await this.db.query<{ resultado: string }>(`select core.consumir_refresh_token($1, $2, $3, $4) as resultado;`, [input.jti, input.userId, input.expiresAt, input.familia]);
        const r = rows[0]?.resultado;
        return r === "ok" || r === "reciente" ? r : "repetido";
      },
      isRecoverable: (err) => (err as { code?: string } | null)?.code === "42883",
      fallback: async () => {
        // Sin la 0120, el bloqueo por token evita que dos peticiones simultáneas pasen las dos.
        await this.db.query(`select pg_advisory_xact_lock(hashtextextended($1, 0));`, [`refresh:${input.jti}`]);
        if ((await this.isRefreshTokenRevoked(input.jti)) || (input.familia !== null && (await this.isRefreshTokenRevoked(input.familia)))) return "repetido";
        await this.revokeRefreshToken(input);
        return "ok";
      },
    });
  }

  async isRefreshTokenRevoked(jti: string): Promise<boolean> {
    const { rows } = await this.db.query<{ revoked: boolean }>(`select core.is_refresh_token_revoked($1) as revoked;`, [jti]);
    return rows[0]?.revoked ?? false;
  }

  // ---- Hallazgo de auditoría (rubro 2, severidad ALTA, "no hay forma de invalidar
  // sesiones activas de un usuario") — ver `migrations/0006_revoke_all_sessions.sql`.
  // `security definer`, mismo motivo/mismo patrón exacto que `revokeRefreshToken`
  // arriba: `authenticated` solo tiene GRANT de SELECT sobre `core.staff_user`, nunca
  // UPDATE (ver `0001_core_schema.sql`). ----

  async revokeAllRefreshTokens(userId: string): Promise<void> {
    await this.db.query(`select core.revoke_all_refresh_tokens($1);`, [userId]);
  }

  async findStaffByGoogleSub(sub: string): Promise<StaffUserRow | null> {
    const { rows } = await this.db.query<StaffUserRawRow>(
      `select id, email, full_name, password_hash, created_via, email_verified_at, sessions_revoked_at,
              to_jsonb(s)->>'segundo_factor_activo' as segundo_factor_activo
       from core.find_staff_by_google_sub($1) s;`,
      [sub],
    );
    return rows[0] ? mapStaff(rows[0]) : null;
  }

  async linkGoogleIdentity(input: { readonly staffId: string; readonly sub: string; readonly email: string }): Promise<void> {
    await this.db.query(`select core.link_google_identity($1, $2, $3);`, [input.staffId, input.sub, input.email]);
  }

  async createMagicLinkToken(input: { readonly staffId: string; readonly tokenHash: string; readonly expiresAt: string }): Promise<void> {
    await this.db.query(`select core.create_magic_link_token($1, $2, $3);`, [input.staffId, input.tokenHash, input.expiresAt]);
  }

  async consumeMagicLinkToken(tokenHash: string): Promise<StaffUserRow | null> {
    const { rows } = await this.db.query<StaffUserRawRow>(
      `select id, email, full_name, password_hash, created_via, email_verified_at, sessions_revoked_at,
              to_jsonb(s)->>'segundo_factor_activo' as segundo_factor_activo
       from core.consume_magic_link_token($1) s;`,
      [tokenHash],
    );
    return rows[0] ? mapStaff(rows[0]) : null;
  }

  async createAuthExchangeCode(input: { readonly staffId: string; readonly codeHash: string; readonly expiresAt: string }): Promise<void> {
    await this.db.query(`select core.create_auth_exchange_code($1, $2, $3);`, [input.staffId, input.codeHash, input.expiresAt]);
  }

  async consumeAuthExchangeCode(codeHash: string): Promise<StaffUserRow | null> {
    const { rows } = await this.db.query<StaffUserRawRow>(
      `select id, email, full_name, password_hash, created_via, email_verified_at, sessions_revoked_at,
              to_jsonb(s)->>'segundo_factor_activo' as segundo_factor_activo
       from core.consume_auth_exchange_code($1) s;`,
      [codeHash],
    );
    return rows[0] ? mapStaff(rows[0]) : null;
  }

  async isPlatformSuperadmin(staffId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ is_platform_superadmin: boolean }>(`select core.is_platform_superadmin($1) as is_platform_superadmin;`, [staffId]);
    return rows[0]?.is_platform_superadmin ?? false;
  }

  async listAllOrganizationsForSuperadmin(callerId: string): Promise<readonly SuperadminOrganizationRow[]> {
    const { rows } = await this.db.query<{ id: string; vertical: string; name: string; slug: string; status: "trial" | "active" | "suspended"; created_at: string }>(
      `select id, vertical, name, slug, status, created_at from core.list_all_organizations_for_superadmin($1);`,
      [callerId],
    );
    return rows.map((r) => ({ id: r.id, vertical: r.vertical, name: r.name, slug: r.slug, status: r.status, createdAt: r.created_at }));
  }

  async countStaffByOrganizationForSuperadmin(callerId: string): Promise<ReadonlyMap<string, number>> {
    const { rows } = await this.db.query<{ organization_id: string; staff_count: string }>(
      `select organization_id, staff_count from core.count_staff_by_organization_for_superadmin($1);`,
      [callerId],
    );
    return new Map(rows.map((r) => [r.organization_id, Number(r.staff_count)]));
  }

  // ---- Infraestructura de notificaciones — ver el comentario de cabecera de
  // `supabase/migrations/20240101000115_0013_notifications_schema.sql`: las 4
  // funciones son `security definer` que reciben `p_staff_id` explícito, mismo
  // criterio que login/`isPlatformSuperadmin` — ninguna depende de `auth.uid()`. ----

  // Lectura con el productor compartido (migración 0039): intenta las funciones v2 dentro de un SAVEPOINT y,
  // contra la base sin migrar (42883/42P01/42703), cae a las de 0013 -- la sesión puede ser una transacción
  // compartida, donde un try/catch sin SAVEPOINT dejaría la transacción abortada (25P02).
  async listNotificationsForStaff(staffId: string, options: ListNotificationsOptions = {}): Promise<readonly NotificationRow[]> {
    return runWithSavepointFallback({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<NotificationRawRow>(
          `select id, organization_id, vertical, tipo, categoria, severidad, titulo, cuerpo, enlace, entidad_tipo, entidad_id, created_at, read_at
           from core.list_notifications_v2_for_staff($1::uuid, $2::int, $3::timestamptz, $4::boolean, $5::text);`,
          [staffId, options.limit ?? 50, options.before ?? null, options.soloNoLeidas ?? false, options.categoria ?? null],
        );
        return rows.map(mapNotification);
      },
      isRecoverable: (err) => isMigrationPendingError(err),
      fallback: async () => {
        // Base sin 0039: solo existen las filas de 0013 (sin categoría). Los filtros se aplican aquí para no
        // devolver algo distinto de lo pedido.
        if (options.categoria !== undefined) return [];
        const { rows } = await this.db.query<NotificationRawRow>(
          `select id, vertical, titulo, cuerpo, entidad_tipo, entidad_id, created_at, read_at
           from core.list_notifications_for_staff($1);`,
          [staffId],
        );
        const before = options.before === undefined ? null : new Date(options.before).getTime();
        return rows
          .filter((r) => before === null || new Date(r.created_at).getTime() < before)
          .filter((r) => !options.soloNoLeidas || r.read_at === null)
          .slice(0, Math.min(Math.max(options.limit ?? 50, 1), 100))
          .map(mapNotification);
      },
    });
  }

  async countUnreadNotificationsForStaff(staffId: string): Promise<number> {
    return runWithSavepointFallback({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<{ count_unread_notifications_v2_for_staff: number }>(
          `select core.count_unread_notifications_v2_for_staff($1) as count_unread_notifications_v2_for_staff;`,
          [staffId],
        );
        return rows[0]?.count_unread_notifications_v2_for_staff ?? 0;
      },
      isRecoverable: (err) => isMigrationPendingError(err),
      fallback: async () => {
        const { rows } = await this.db.query<{ count_unread_notifications_for_staff: number }>(
          `select core.count_unread_notifications_for_staff($1) as count_unread_notifications_for_staff;`,
          [staffId],
        );
        return rows[0]?.count_unread_notifications_for_staff ?? 0;
      },
    });
  }

  async markNotificationRead(staffId: string, notificationId: string): Promise<void> {
    try {
      await this.db.query(`select core.mark_notification_read($1, $2);`, [staffId, notificationId]);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "P0002") throw new NotificationNotFoundError();
      throw err;
    }
  }

  async markAllNotificationsRead(staffId: string): Promise<number> {
    const { rows } = await this.db.query<{ mark_all_notifications_read: number }>(
      `select core.mark_all_notifications_read($1) as mark_all_notifications_read;`,
      [staffId],
    );
    return rows[0]?.mark_all_notifications_read ?? 0;
  }

  // ---- "Cerebro de ventas" — ver el comentario de cabecera de
  // `supabase/migrations/20240101000114_0012_superadmin_prospectos.sql`: las 3
  // funciones son `security definer`, validan `is_platform_superadmin(p_caller_id)`
  // DENTRO de la función SQL. ----

  async listProspectosForSuperadmin(callerId: string): Promise<readonly ProspectoRow[]> {
    const { rows } = await this.db.query<ProspectoRawRow>(
      `select id, empresa, vertical, ciudad, contacto_nombre, telefono, correo, estado, fuente, notas, creado_por, created_at, updated_at, necesita_seguimiento_desde
       from core.list_prospectos_for_superadmin($1);`,
      [callerId],
    );
    return rows.map(mapProspecto);
  }

  async createProspectoForSuperadmin(callerId: string, input: CreateProspectoInput): Promise<ProspectoRow> {
    const { rows } = await this.db.query<ProspectoRawRow>(
      `select id, empresa, vertical, ciudad, contacto_nombre, telefono, correo, estado, fuente, notas, creado_por, created_at, updated_at, necesita_seguimiento_desde
       from core.create_prospecto_for_superadmin($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
      [callerId, input.empresa, input.vertical, input.ciudad, input.contactoNombre, input.telefono, input.correo, input.fuente, input.notas],
    );
    const row = rows[0];
    if (!row) throw new Error("create_prospecto_for_superadmin no devolvió ninguna fila.");
    return mapProspecto(row);
  }

  async updateProspectoForSuperadmin(callerId: string, prospectoId: string, estado: string | null, notas: string | null): Promise<ProspectoRow> {
    try {
      const { rows } = await this.db.query<ProspectoRawRow>(
        `select id, empresa, vertical, ciudad, contacto_nombre, telefono, correo, estado, fuente, notas, creado_por, created_at, updated_at, necesita_seguimiento_desde
         from core.update_prospecto_for_superadmin($1, $2, $3, $4);`,
        [callerId, prospectoId, estado, notas],
      );
      const row = rows[0];
      if (!row) throw new ProspectoNotFoundError();
      return mapProspecto(row);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "P0002") throw new ProspectoNotFoundError();
      throw err;
    }
  }

  // ---- Suscripción SaaS propia de Atiende — ver el contrato completo en
  // `core-repository.ts` y el esquema real en
  // `packages/db/migrations/0009_billing_saas_schema.sql`. ----

  async getOrganizationBillingForCheckout(callerId: string, organizationId: string): Promise<OrganizationBillingRow> {
    try {
      const { rows } = await this.db.query<OrganizationBillingRawRow>(
        `select * from core.get_organization_billing_for_checkout($1, $2);`,
        [callerId, organizationId],
      );
      const row = rows[0];
      if (!row) throw new OrganizationNotFoundError();
      return mapOrganizationBilling(row);
    } catch (err) {
      // `core.get_organization_billing_for_checkout` lanza SQLSTATE P0001 (`raise
      // exception`) para los 2 casos ("la organización no existe" / "no tienes
      // autoridad") -- se distingue por el MENSAJE (a diferencia de
      // `StaffInviteInvalidError`, aquí ambos mensajes son reales/no sensibles, ver
      // el comentario de cabecera de la migración) para devolver el error tipado
      // correcto de cada caso, nunca uno genérico.
      if (err instanceof OrganizationNotFoundError) throw err;
      const pgErr = err as { code?: string; message?: string } | null;
      if (pgErr?.code === "P0001") {
        if (pgErr.message?.includes("no existe")) throw new OrganizationNotFoundError(pgErr.message);
        throw new OrganizationBillingAccessDeniedError(pgErr.message ?? undefined);
      }
      throw err;
    }
  }

  async getOrganizationBillingForWebhook(organizationId: string): Promise<OrganizationBillingRow | null> {
    const { rows } = await this.db.query<OrganizationBillingRawRow>(
      `select * from core.get_organization_billing_for_webhook($1);`,
      [organizationId],
    );
    return rows[0] ? mapOrganizationBilling(rows[0]) : null;
  }

  async upsertOrganizationBilling(input: UpsertOrganizationBillingInput): Promise<OrganizationBillingRow> {
    await this.db.query(
      `select core.upsert_organization_billing($1, $2, $3, $4, $5, $6, $7);`,
      [
        input.organizationId,
        input.stripeCustomerId,
        input.stripeSubscriptionId,
        input.priceId,
        input.seats,
        input.status,
        input.currentPeriodEnd,
      ],
    );
    const { rows } = await this.db.query<OrganizationBillingRawRow>(
      `select * from core.get_organization_billing_for_webhook($1);`,
      [input.organizationId],
    );
    const row = rows[0];
    if (!row) throw new Error("upsertOrganizationBilling: la organización dejó de existir entre el upsert y la lectura (no debería pasar nunca).");
    return mapOrganizationBilling(row);
  }

  async activateOrganizationOnPayment(organizationId: string): Promise<ActivacionPorPago> {
    // Base sin la 0072 (42883): vacio honesto, nunca un 500 del webhook. SAVEPOINT por si la sesion es compartida.
    return runWithSavepointFallback<ActivacionPorPago>({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<{ resultado: string }>(`select core.organization_activate_on_payment($1) as resultado;`, [organizationId]);
        const r = rows[0]?.resultado;
        return r === "activada" || r === "ya_activa" || r === "suspendida" || r === "no_existe" ? r : "no_existe";
      },
      isRecoverable: (err) => isMigrationPendingError(err, "organization_activate_on_payment"),
      fallback: async () => "no_disponible",
    });
  }

  async markBillingWebhookEventSeen(eventId: string): Promise<BillingWebhookEventMark> {
    const { rows } = await this.db.query<{ mark_billing_webhook_event_seen: boolean }>(
      `select core.mark_billing_webhook_event_seen($1) as mark_billing_webhook_event_seen;`,
      [eventId],
    );
    return rows[0]?.mark_billing_webhook_event_seen ? "nuevo" : "duplicado";
  }

  async getBillingEntityOrder(entityId: string): Promise<number | null> {
    const { rows } = await this.db.query<{ get_billing_entity_order: string | null }>(
      `select core.get_billing_entity_order($1) as get_billing_entity_order;`,
      [entityId],
    );
    const value = rows[0]?.get_billing_entity_order;
    return value === null || value === undefined ? null : Number(value);
  }

  async sealBillingEntityOrder(entityId: string, createdUnix: number): Promise<void> {
    await this.db.query(`select core.seal_billing_entity_order($1, $2);`, [entityId, createdUnix]);
  }

  /** Este repositorio ya vive sobre UNA sesión/transacción (`this.db`): `fn` corre en ella y, si
   *  lanza, el ROLLBACK de quien abrió la sesión (`withAppSession`) deshace todo junto. */
  withBillingWebhookTransaction<T>(fn: (tx: BillingWebhookTxRepository) => Promise<T>): Promise<T> {
    return fn(this);
  }

  // ---- Bitácora de webhooks (`0018_billing_webhook_registro.sql`) — ver el
  // contrato completo (best-effort en escritura, "vacío honesto" en lectura
  // ante SQLSTATE 42883) en `core-repository.ts`.
  //
  // Hallazgo BLOQUEANTE de revisión (PR #158, ronda 1) — ambos métodos corrían
  // dentro del `withAppSession` propio de su caller (`apps/api/src/production/
  // core-repository.ts`) con un `try/catch` SIMPLE alrededor de la query, sin
  // `SAVEPOINT`: exactamente el mismo defecto que `findStaffForOrgAdmin`/
  // `isStaffOrgMember` de arriba describían como corregido, pero introducido de
  // nuevo por `feat(billing): registra cada intento de webhook` (main, DESPUÉS de
  // la base de esta rama). Contra la base real sin la migración 0018, el catch de
  // 42883 sin SAVEPOINT dejaba la transacción del request ABORTADA; antes de la
  // defensa `managed-postgres-engine.ts::withAppSession` (este mismo PR) eso era
  // inofensivo por pura coincidencia (ninguna otra query corría después en la
  // misma sesión), pero con la defensa activa el `COMMIT` sobre esa transacción
  // abortada devuelve el tag `ROLLBACK` y dispara `AbortedTransactionCommitError`:
  // `GET /superadmin/facturacion` (bitácora) pasa de "no disponible" honesto a 500
  // contra la base real, y cada webhook de Stripe entrante deja un
  // `AbortedTransactionCommitError` en stderr (lo sigue absorbiendo
  // `registrarWebhook`, `apps/api/src/routes/billing.ts`, así que el webhook en sí
  // no se rompe). Mismo fix que arriba: `runWithSavepointFallback`. ----

  async recordBillingWebhookEvent(input: RecordBillingWebhookEventInput): Promise<void> {
    await runWithSavepointFallback({
      session: this.db,
      primary: async () => {
        await this.db.query(`select core.record_billing_webhook_event($1, $2, $3, $4, $5);`, [
          input.providerEventId,
          input.eventType,
          input.organizationId,
          input.result,
          input.reason,
        ]);
      },
      // Best-effort por contrato (ver el comentario de cabecera de
      // `CoreRepository.recordBillingWebhookEvent` en `core-repository.ts`):
      // SIEMPRE recuperable -- ningún error de esta escritura debe tumbar la
      // respuesta real de `POST /billing/webhook`. El `ROLLBACK TO SAVEPOINT` dentro
      // de `runWithSavepointFallback` deja la sesión utilizable de nuevo sin
      // importar el código de error (a diferencia del `try/catch` simple anterior).
      isRecoverable: () => true,
      fallback: async (err) => {
        if (isUndefinedFunctionError(err)) {
          warnMissingBillingWebhookLogOnce();
          return;
        }
        // CUALQUIER otro error (p.ej. una desconexión transitoria) se registra en
        // stderr para diagnóstico, pero NUNCA se repropaga -- mismo contrato que
        // antes de este fix.
        console.error("PostgresCoreRepository.recordBillingWebhookEvent: escritura best-effort falló (no bloquea el webhook):", err);
      },
    });
  }

  async listBillingWebhookLogForSuperadmin(callerId: string, filters: BillingWebhookLogFilters): Promise<BillingWebhookLogPage> {
    return runWithSavepointFallback<BillingWebhookLogPage>({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<BillingWebhookLogRawRow>(
          `select id, provider_event_id, event_type, organization_id, organization_name, organization_slug, result, reason, created_at, total_count
           from core.list_billing_webhook_log_for_superadmin($1, $2, $3, $4, $5, $6, $7, $8);`,
          [
            callerId,
            filters.result ?? null,
            filters.eventType ?? null,
            filters.organizationId ?? null,
            filters.desde ?? null,
            filters.hasta ?? null,
            Math.trunc(filters.limit),
            Math.trunc(filters.offset),
          ],
        );
        const total = rows[0] ? Number(rows[0].total_count) : 0;
        return { disponible: true, rows: rows.map(mapBillingWebhookLog), total };
      },
      isRecoverable: isUndefinedFunctionError,
      fallback: async () => {
        warnMissingBillingWebhookLogOnce();
        return { disponible: false, rows: [], total: 0 };
      },
    });
  }

  // ---- /superadmin/facturacion — ver el contrato completo (y el límite honesto
  // sobre `core.billing_webhook_event`) en `core-repository.ts` y
  // `packages/db/migrations/0013_superadmin_facturacion.sql`. ----

  async listOrganizationBillingForSuperadmin(callerId: string): Promise<readonly SuperadminOrganizationBillingRow[]> {
    const { rows } = await this.db.query<OrganizationBillingSuperadminRawRow>(
      `select organization_id, vertical, name, slug, org_status, created_at, billing_status, seats, staff_count,
              price_id, stripe_customer_id, stripe_subscription_id, current_period_end, last_applied_event_unix
       from core.list_organization_billing_for_superadmin($1);`,
      [callerId],
    );
    return rows.map(mapOrganizationBillingSuperadmin);
  }

  async listRecentBillingWebhookEventsForSuperadmin(callerId: string, limit: number): Promise<readonly BillingWebhookEventSummaryRow[]> {
    const { rows } = await this.db.query<{ event_id: string; processed_at: string }>(
      `select event_id, processed_at from core.list_recent_billing_webhook_events_for_superadmin($1, $2);`,
      [callerId, Math.trunc(limit)],
    );
    return rows.map((r) => ({ eventId: r.event_id, processedAt: r.processed_at }));
  }

  async countBillingWebhookEventsForSuperadmin(callerId: string): Promise<number> {
    const { rows } = await this.db.query<{ count_billing_webhook_events_for_superadmin: string }>(
      `select core.count_billing_webhook_events_for_superadmin($1) as count_billing_webhook_events_for_superadmin;`,
      [callerId],
    );
    return Number(rows[0]?.count_billing_webhook_events_for_superadmin ?? 0);
  }
}
