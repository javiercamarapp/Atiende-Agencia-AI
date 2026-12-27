// Fase 10 restaurantes — ALTA Y GESTIÓN DE CUENTAS DE STAFF (gap real detectado
// durante la Fase 8 mientras se construía el rol "repartidor", ver
// `domain-restaurantes/src/roles.ts::REPARTIDOR_ROLES`): hasta esta fase, ninguna
// vertical de atiende-fusion tenía forma de dar de alta staff ADICIONAL desde el
// producto — el alta original de una organización es manual (seed/consola), y
// `core.staff_user.created_via` ya admitía el valor 'invite' desde
// `migrations/0001_core_schema.sql` sin que NINGÚN método lo produjera todavía (el
// propio comentario de esa migración lo declaraba fuera de alcance: "Escritura de
// gestión (crear org, invitar staff) queda para las rutas núcleo... fuera del
// alcance de esta migración").
//
// DECISIÓN DE DISEÑO (pedida explícitamente): el mecanismo (token con expiración,
// `core.staff_invite`, función SQL `core.accept_staff_invite`) es GENÉRICO — vive en
// `core` (`packages/db/migrations/0002_staff_invite_schema.sql`) y en los paquetes
// compartidos (`@atiende/db::CoreRepository`/`CoreStaffRepository`,
// `@atiende/core-auth::generateInviteToken`, `@atiende/core-authz::canInviteStaff`),
// exactamente como pide el gap: "si el mecanismo correcto es genérico... constrúyelo
// en el paquete compartido correspondiente". La ruta HTTP de ACEPTAR (lado del
// invitado, sin sesión todavía) también es genérica y ya vive en
// `routes/auth.ts::POST /auth/accept-invite` — no hay nada específico de
// restaurantes ahí, es el mismo JWT/login de siempre.
//
// Lo único que este archivo expone ÚNICAMENTE para restaurantes (por instrucción
// explícita de esta fase, "en esta pasada") es el lado del INVITADOR — crear/listar/
// revocar una invitación —, que SÍ necesita contexto de vertical concreto para su
// primer filtro de autorización (`STAFF_INVITE_ROLES` de domain-restaurantes: solo
// owner/admin de RESTAURANTES invitan, nunca "staff"/"repartidor"). Las otras 5
// verticales podrán exponer el mismo archivo (mismo patrón que
// `admin-branches.ts`/`admin-kpis.ts`) con su propia lista `X_STAFF_INVITE_ROLES`
// sin tocar ni una línea de `core`/`core-auth`/`core-authz` — el trabajo de fondo ya
// quedó hecho, esta fase solo decide no exponerlo TODAVÍA para no abrir superficie
// HTTP sin probarla en las otras 5.
import { Hono } from "hono";
import type { Context } from "hono";
import { authMiddleware, assertVerticalRole, dbSession, requirePropertyMembership, generateInviteToken } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { canInviteStaff } from "@atiende/core-authz";
import type { PlatformRole } from "@atiende/core-tenancy";
import { correoInvitacionStaff, isRestaurantesRole, MANAGER_ROLES, PLATFORM_ROLE_BY_VERTICAL_ROLE, STAFF_INVITE_ROLES } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository } from "@atiende/domain-restaurantes";
import { MembershipRemovalError, MembershipRemovalUnavailableError, MembershipRoleUpdateError, motorPorTramos } from "@atiende/db";
import type { CoreStaffRepository, OrganizationMemberRow, OrganizationMemberWithRoleRow, StaffInviteRow } from "@atiende/db";
import { Errors } from "../../../errors.ts";
import { rateLimitSinSesion } from "../../../limite-sin-sesion.ts";
import { readJsonCapped, requestActor } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { vistaMinimaPii } from "./pii-minimo.ts";
import { assertAdminGeneral, comparteSucursal, dentroDelAlcance, resolveEffectivePropertyIds } from "./admin-scope.ts";

// 7 días: razonable para que quien invita
// comparta el link sin presión y sin dejarlo abierto indefinidamente.
const STAFF_INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;

/** Invitaciones creadas por persona y por organización: holgado para dar de alta un equipo completo en una tarde. */
const INVITAR_RATE_LIMIT = { porPersona: 30, porOrganizacion: 60, windowMs: 60 * 60_000 } as const;
const REENVIO_RATE_LIMIT = { max: 20, windowMs: 5 * 60_000 } as const;
const INVITACION_NO_ENCONTRADA = "Invitación no encontrada, ya fue usada, o ya estaba revocada.";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Enmascara el correo del invitado antes de guardarlo en la bitácora de
 *  auditoría (`restaurantes.audit_log`, append-only e imborrable -- hallazgo
 *  no bloqueante del revisor independiente del PR #183: el correo COMPLETO ahí
 *  impide atender después una solicitud de borrado/ARCO sobre ese invitado, y
 *  el correo ya es visible de todas formas en `GET .../staff/invitaciones`
 *  mientras la invitación siga pendiente). Conserva el primer carácter + el
 *  dominio completo -- suficiente para reconocer a quién se invitó en el
 *  resumen, nunca el correo completo -- mismo criterio que
 *  el enmascarado de destinatarios de la plataforma. */
export function enmascararCorreoInvitado(email: string): string {
  const arroba = email.indexOf("@");
  if (arroba <= 0) return "***";
  return `${email[0]}***@${email.slice(arroba + 1)}`;
}

interface CreateInviteBody {
  readonly email?: unknown;
  readonly verticalRole?: unknown;
}

/**
 * Al dar de baja o cambiar de rol a alguien dejan de valer, en la misma transacción, las invitaciones pendientes dirigidas a esa persona y las que
 * creó y su rol nuevo ya no le permitiría crear (`nuevoRol` null = ya no pertenece). Devuelve cuántas revocó.
 */
async function revocarInvitacionesDe(repo: CoreStaffRepository, organizationId: string, persona: { readonly userId: string; readonly email: string }, nuevoRol: PlatformRole | null): Promise<number> {
  const correo = persona.email.trim().toLowerCase();
  let revocadas = 0;
  for (const i of await repo.listPendingStaffInvites(organizationId)) {
    const suya = i.invitedBy === persona.userId && (nuevoRol === null || !canInviteStaff(nuevoRol, i.platformRole));
    if ((suya || i.email.trim().toLowerCase() === correo) && (await repo.revokeStaffInvite(i.id, organizationId))) revocadas += 1;
  }
  return revocadas;
}

function serializeInvite(invite: StaffInviteRow) {
  return {
    id: invite.id,
    email: invite.email,
    verticalRole: invite.verticalRole,
    propertyIds: invite.propertyIds,
    status: invite.status,
    expiresAt: invite.expiresAt,
    createdAt: invite.createdAt,
  };
}

/**
 * Correo real vía `restaurantes.messaging_outbox` con el enlace de activación
 * ya armado — best-effort: un fallo al encolar el correo NUNCA debe revertir
 * la invitación que sí quedó creada (`createStaffInvite`, ya persistida por
 * el caller ANTES de invocar esto, misma sesión de staff).
 *
 * SAVEPOINT (corrección de revisión sobre PR #176, mismo patrón que
 * `order-notifications.ts::tryNotifyStaffNewOrder`): esta ruta corre en la
 * sesión de STAFF del request, en la MISMA transacción que ya persistió
 * `createStaffInvite`. Sin `runWithRowSavepoint`, un error real de Postgres
 * en el encolado (deadlock/timeout transitorio, o `42501` del guard) deja la
 * transacción en 25P02 y el `commit;` que sigue
 * (`managed-postgres-engine.ts`) revierte también la invitación con
 * `AbortedTransactionCommitError` -> 500, justo lo que este best-effort
 * promete que nunca pasa. Exportada para poder probarla directamente con
 * `PostgresRestaurantesRepository` + `AbortAwareFakeSession` sin pasar por la
 * ruta HTTP completa (ver `restaurantes-admin-staff-savepoint.spec.ts`).
 */
export async function tryEnqueueStaffInviteEmail(
  repo: RestaurantesRepository,
  organizationId: string,
  inviteId: string,
  email: string,
  correo: { readonly asunto: string; readonly html: string; readonly texto: string },
  /** Distinta por envío (parte del hash del token): con la misma llave, la cola ignora el reenvío de un correo que ya salió. */
  llaveEnvio: string,
): Promise<boolean> {
  try {
    await repo.runWithRowSavepoint(() =>
      repo.enqueueMessagingOutbox(organizationId, "email", "staff.invite", `staff-invite:${inviteId}:${llaveEnvio}`, {
        to: email,
        subject: correo.asunto,
        html: correo.html,
        text: correo.texto,
      }),
    );
    return true;
  } catch (err) {
    console.error("admin-staff: best-effort staff invite email enqueue failed:", err);
    return false;
  }
}

// Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido no
// tiene UI"): un miembro YA ACEPTADO (`core.membership`), a diferencia de
// `serializeInvite` de arriba (una invitación PENDIENTE, sin `userId` real todavía) —
// esto es justo lo que el selector de `PATCH .../admin/orders/:orderId/assign-
// repartidor` (admin-orders.ts) necesita: a QUIÉN se le puede despachar un pedido.
function serializeMember(member: OrganizationMemberRow) {
  return {
    id: member.userId,
    email: member.email,
    fullName: member.fullName,
    propertyIds: member.propertyIds,
  };
}

// Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
// restaurantes permite gestionar roles desde el producto"): a diferencia de
// `serializeMember` de arriba (Fase 12, deliberadamente sin rol — ese selector ya
// conoce el rol, lo pidió como filtro), este SÍ incluye `verticalRole` — es
// justo el dato que la tabla nueva "Staff activo" necesita mostrar/editar.
function serializeMemberWithRole(member: OrganizationMemberWithRoleRow) {
  return {
    id: member.userId,
    email: member.email,
    fullName: member.fullName,
    verticalRole: member.verticalRole,
    propertyIds: member.propertyIds,
  };
}

/** Nombres de las sucursales a las que da acceso una invitación. Best-effort en su propio SAVEPOINT: sin nombres, el correo y la pantalla lo omiten. */
export async function sucursalesDeInvitacion(repo: RestaurantesRepository, organizationId: string, propertyIds: readonly string[] | null): Promise<readonly string[]> {
  try {
    const activas = await repo.runWithRowSavepoint(() => repo.listBranchesForOrganization(organizationId));
    if (propertyIds === null) return activas.length > 1 ? ["Todas"] : activas.map((b) => b.name);
    return activas.filter((b) => propertyIds.includes(b.propertyId)).map((b) => b.name);
  } catch (err) {
    console.error("admin-staff: invitación sin nombre de sucursal:", err instanceof Error ? err.name : typeof err);
    return [];
  }
}

/** Arma y encola el correo de una invitación recién creada o reenviada. Es la ÚNICA vía por la que viaja el token: nunca vuelve a quien invita.
 *  `false` = no se pudo encolar o la plataforma no tiene correo configurado; la pantalla lo dice y ofrece reenviar. */
async function enviarInvitacion(deps: AppDeps, repo: RestaurantesRepository, quienInvita: string, invite: StaffInviteRow, token: { readonly tokenPlain: string; readonly tokenHash: string }): Promise<boolean> {
  const restaurante = (await deps.coreRepo.findMembershipsByUserId(quienInvita).catch(() => [])).find((m) => m.organizationId === invite.organizationId)?.organizationName ?? null;
  const correo = correoInvitacionStaff({
    email: invite.email,
    restaurante,
    sucursales: await sucursalesDeInvitacion(repo, invite.organizationId, invite.propertyIds),
    verticalRole: isRestaurantesRole(invite.verticalRole) ? invite.verticalRole : "staff",
    acceptUrl: `${deps.env.appBaseUrl}/aceptar-invitacion?token=${encodeURIComponent(token.tokenPlain)}`,
    expiresAtTexto: new Intl.DateTimeFormat("es-MX", { dateStyle: "long", timeZone: "America/Mexico_City" }).format(new Date(invite.expiresAt)),
  });
  const encolado = await tryEnqueueStaffInviteEmail(repo, invite.organizationId, invite.id, invite.email, correo, token.tokenHash.slice(0, 16));
  return encolado && deps.env.resend.apiKey !== null;
}

interface UpdateMemberRoleBody {
  readonly verticalRole?: unknown;
}

export function restaurantesAdminStaffRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const collectionPath = "/v1/restaurantes/:propertyId/admin/staff/invitaciones";
  const itemPath = "/v1/restaurantes/:propertyId/admin/staff/invitaciones/:inviteId";
  // Fase 12 — ver comentario de `serializeMember`/el describe de abajo: miembros YA
  // aceptados con `verticalRole === "repartidor"`, para el selector real de
  // `assign-repartidor`. Ruta separada de `collectionPath`/`itemPath` (invitaciones) a
  // propósito -- son dos recursos distintos (invitación pendiente vs. membership ya
  // aceptada) y `STAFF_INVITE_ROLES` (solo owner/admin) es deliberadamente MÁS angosto
  // que `MANAGER_ROLES` (owner/admin/staff, quien de verdad despacha pedidos día a
  // día) -- gatearla con `STAFF_INVITE_ROLES` le negaría el selector a un manager
  // "staff" que SÍ puede despachar vía admin-orders.ts.
  const repartidoresPath = "/v1/restaurantes/:propertyId/admin/staff/repartidores";
  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto"): dos rutas nuevas,
  // separadas de `collectionPath`/`itemPath` (invitaciones PENDIENTES) por el mismo
  // motivo que `repartidoresPath` (recurso distinto: membership YA ACEPTADA) —
  // `miembrosPath` lista TODOS los miembros con su rol actual, `miembroItemPath`
  // cambia el rol de uno. Gateadas con `STAFF_INVITE_ROLES` (mismo umbral que
  // invitar — cambiar el rol de alguien es, al menos, igual de sensible que darlo de
  // alta).
  const miembrosPath = "/v1/restaurantes/:propertyId/admin/staff/miembros";
  const miembroItemPath = "/v1/restaurantes/:propertyId/admin/staff/miembros/:userId";

  app.use(collectionPath, authMiddleware(deps.env), dbSession(motorPorTramos(deps.engine)), requirePropertyMembership("propertyId"));
  app.use(`${itemPath}/reenviar`, authMiddleware(deps.env), dbSession(motorPorTramos(deps.engine)), requirePropertyMembership("propertyId"));
  app.use(itemPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use(repartidoresPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use(miembrosPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use(miembroItemPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use(`${miembroItemPath}/perfil-operativo`, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  app.post(collectionPath, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const organizationId = c.get("organizationId");
    const staffId = c.get("userId");

    const raw = await readJsonCapped<CreateInviteBody>(c.req.raw, 2 * 1024);
    if (typeof raw.email !== "string" || !EMAIL_RE.test(raw.email.trim())) throw Errors.validation("email inválido");
    if (typeof raw.verticalRole !== "string" || !isRestaurantesRole(raw.verticalRole)) {
      throw Errors.validation(`verticalRole inválido — se esperaba uno de: owner, admin, staff, repartidor.`);
    }
    const email = raw.email.trim().toLowerCase();
    const verticalRole = raw.verticalRole;
    const targetPlatformRole: PlatformRole = PLATFORM_ROLE_BY_VERTICAL_ROLE[verticalRole];

    // Segunda capa (además de `assertVerticalRole(STAFF_INVITE_ROLES)` de arriba):
    // jerarquía real de `core-authz`, genérica a las 6 verticales — un admin nunca da
    // de alta a otro owner, aunque "admin" sí esté en STAFF_INVITE_ROLES.
    const inviterPlatformRole = c.get("platformRole");
    if (!inviterPlatformRole || !canInviteStaff(inviterPlatformRole, targetPlatformRole)) {
      throw Errors.staffInviteRolInsuficiente();
    }

    // Cada invitación manda un correo real a un tercero: se acota antes de consultar o escribir nada.
    const cupo =
      (await rateLimitSinSesion(c, `admin:staff-invitar:${organizationId}:${staffId}`, INVITAR_RATE_LIMIT.porPersona, INVITAR_RATE_LIMIT.windowMs, { category: "admin" })) &&
      (await rateLimitSinSesion(c, `admin:staff-invitar-org:${organizationId}`, INVITAR_RATE_LIMIT.porOrganizacion, INVITAR_RATE_LIMIT.windowMs, { category: "admin" }));
    if (!cupo) throw Errors.tooManyRequests("Demasiadas invitaciones en poco tiempo. Intenta de nuevo más tarde.");

    // Ya es staff de esta organización -> conflicto explícito en vez de una
    // invitación fantasma que nunca podría "vincularse" dos veces al mismo membership.
    //
    // Hallazgo de seguridad (Fase 3 caller-binding, ver `packages/db/migrations/
    // 0017_caller_binding_fase3.sql`): ANTES, este lookup por correo pasaba por
    // `deps.coreRepo` (sesión de sistema fija, `core.find_staff_by_email`/
    // `find_memberships_by_user_id` sin atar a `auth.uid()`) -- ahora esas dos
    // funciones son de solo-sistema, así que aquí se usa `deps.coreStaffRepo(c.get
    // ("db"))` (sesión REAL por-request, `auth.uid()` = este admin autenticado) +
    // las funciones nuevas `core.find_staff_for_org_admin`/`core.is_staff_org_
    // member_for_org_admin`, que exigen DENTRO de la función que el caller sea
    // owner/admin de `organizationId` -- defensa en profundidad real, no solo el
    // `assertVerticalRole(STAFF_INVITE_ROLES)` de arriba. `existingStaff` nunca trae
    // `passwordHash` (a diferencia del `StaffUserRow` que devolvía `findStaffByEmail`).
    const staffRepo = deps.coreStaffRepo(c.get("db"));
    const existingStaff = await staffRepo.findStaffForOrgAdmin(organizationId, email);
    if (existingStaff) {
      const alreadyMember = await staffRepo.isStaffOrgMember(organizationId, existingStaff.id);
      if (alreadyMember) {
        throw Errors.conflict("Ese correo ya es staff de esta organización.");
      }
    }

    // El invitado NUNCA gana un alcance de properties más amplio que el de quien
    // invita — mismo criterio de "nunca ensanchar el alcance" que ya aplica
    // `resolveEffectivePropertyIds` en el resto de rutas admin de este vertical.
    const propertyIds = await resolveEffectivePropertyIds(deps, c, organizationId, null);

    const { tokenPlain, tokenHash } = generateInviteToken();
    const expiresAt = new Date(Date.now() + STAFF_INVITE_TTL_MS).toISOString();

    // Una sola invitación viva por correo: con dos, la de menor rango podría aceptarse después. La vencida se retira para poder invitar de nuevo.
    for (const previa of await staffRepo.listPendingStaffInvites(organizationId)) {
      if (previa.email.trim().toLowerCase() !== email) continue;
      if (new Date(previa.expiresAt).getTime() > Date.now()) throw Errors.conflict("Ya hay una invitación pendiente para ese correo: reenvíala o revócala.");
      await staffRepo.revokeStaffInvite(previa.id, organizationId);
    }

    const invite = await staffRepo.createStaffInvite({
      email,
      organizationId,
      platformRole: targetPlatformRole,
      verticalRole,
      propertyIds,
      tokenHash,
      invitedBy: staffId,
      expiresAt,
    });

    // Best-effort: un fallo al encolar NUNCA revierte la invitación; la respuesta dice si el correo salió, sin el token.
    const correoEncolado = await enviarInvitacion(deps, deps.restaurantesRepo(c.get("db")), staffId, invite, { tokenPlain, tokenHash });

    // Hallazgo de auditoría (observabilidad) — trazabilidad de acciones
    // administrativas de staff: quién (actorUserId), qué (evento), sobre qué
    // (email/verticalRole invitados) y cuándo (campo `ts` de `logEvent`), con el
    // `requestId` del propio request para correlacionar contra el resto de logs
    // de esta misma llamada HTTP (ver `../../../logger.ts`).
    logEvent(c, "info", "restaurantes_admin_staff_invitado", {
      actorUserId: staffId,
      organizationId,
      propertyIds,
      inviteId: invite.id,
      invitedEmail: email,
      verticalRole,
    });

    // FASE 3 (producto) — "invitación ... de staff" (ver
    // packages/domain-restaurantes/migrations/019_restaurantes_audit_log.sql).
    // Correo ENMASCARADO (corrección de revisión sobre el PR #183, ver
    // `enmascararCorreoInvitado` arriba) -- sigue siendo el dato mínimo
    // indispensable para reconocer a quién se invitó (mandato de la fase: "sin
    // PII innecesaria", no "sin ningún dato identificador"), pero nunca el
    // correo completo en una tabla append-only que nadie puede borrar. Best-
    // effort real, nunca revierte la invitación ya creada.
    await deps.restaurantesRepo(c.get("db")).registrarAuditoria({
      organizationId,
      actorUserId: staffId,
      action: "staff.invitado",
      entityType: "staff",
      entityId: invite.id,
      campo: "email,verticalRole",
      antes: null,
      despues: `${enmascararCorreoInvitado(email)} (${verticalRole})`,
    });

    return c.json({ ...serializeInvite(invite), puedeGestionar: true, correoEncolado }, 201);
  });

  app.get(collectionPath, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const organizationId = c.get("organizationId");
    const alcance = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    const rol = c.get("platformRole");
    const invites = (await deps.coreStaffRepo(c.get("db")).listPendingStaffInvites(organizationId)).filter((i) => dentroDelAlcance(alcance, i.propertyIds));
    return c.json({ invitations: invites.map((i) => ({ ...serializeInvite(i), puedeGestionar: rol !== undefined && canInviteStaff(rol, i.platformRole) })) });
  });

  /** La invitación pendiente que quien llama SÍ puede reenviar o revocar: dentro de sus sucursales (si no, 404: tampoco la ve) y de su rango (403). */
  async function invitacionGestionable(c: Context<CoreAuthHonoEnv>): Promise<StaffInviteRow> {
    const organizationId = c.get("organizationId");
    const alcance = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    const invite = (await deps.coreStaffRepo(c.get("db")).listPendingStaffInvites(organizationId)).find((i) => i.id === c.req.param("inviteId"));
    if (!invite || !dentroDelAlcance(alcance, invite.propertyIds)) throw Errors.notFound(INVITACION_NO_ENCONTRADA);
    const rol = c.get("platformRole");
    if (!rol || !canInviteStaff(rol, invite.platformRole)) throw Errors.staffInviteRolInsuficiente();
    return invite;
  }

  app.post(`${itemPath}/reenviar`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const staffId = c.get("userId");
    const permitido = await rateLimitSinSesion(c, `admin:staff-reenviar:${requestActor(c.req.raw, staffId)}`, REENVIO_RATE_LIMIT.max, REENVIO_RATE_LIMIT.windowMs, { category: "admin" });
    if (!permitido) throw Errors.tooManyRequests("Demasiados reenvíos en poco tiempo. Intenta de nuevo en unos minutos.");
    const { id, organizationId } = await invitacionGestionable(c);
    const token = generateInviteToken();
    const invite = await deps.coreStaffRepo(c.get("db")).reenviarStaffInvite({ id, organizationId, tokenHash: token.tokenHash, invitedBy: staffId, expiresAt: new Date(Date.now() + STAFF_INVITE_TTL_MS).toISOString() });
    if (!invite) throw Errors.notFound(INVITACION_NO_ENCONTRADA);
    const correoEncolado = await enviarInvitacion(deps, deps.restaurantesRepo(c.get("db")), staffId, invite, token);
    logEvent(c, "info", "restaurantes_admin_staff_invitacion_reenviada", { actorUserId: staffId, organizationId, inviteId: id });
    return c.json({ ...serializeInvite(invite), puedeGestionar: true, correoEncolado });
  });

  app.delete(itemPath, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const { id: inviteId, organizationId } = await invitacionGestionable(c);
    const revoked = await deps.coreStaffRepo(c.get("db")).revokeStaffInvite(inviteId, organizationId);
    if (!revoked) throw Errors.notFound(INVITACION_NO_ENCONTRADA);
    logEvent(c, "info", "restaurantes_admin_staff_invitacion_revocada", { actorUserId: c.get("userId"), organizationId, inviteId });

    // FASE 3 (producto) — "baja ... de staff": revocar una invitación PENDIENTE
    // es la única forma real de "baja" que existe hoy en restaurantes (no hay
    // ruta para dar de baja a un miembro YA ACEPTADO -- ver knownGaps del PR).
    await deps.restaurantesRepo(c.get("db")).registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "staff.invitacion_revocada",
      entityType: "staff",
      entityId: inviteId,
      campo: null,
      antes: null,
      despues: null,
    });

    return c.json({ ok: true });
  });

  // Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido
  // no tiene UI: el panel de repartidor siempre estará vacío"). `MANAGER_ROLES`
  // (owner/admin/staff), no `STAFF_INVITE_ROLES` -- ver comentario de
  // `repartidoresPath` arriba. Usa `deps.coreStaffRepo(c.get("db"))` (fábrica
  // por-request, `auth.uid()` real de este mismo staff autenticado) + la función
  // `security definer` `core.list_org_members_by_vertical_role` (ver
  // `packages/db/migrations/0004_list_org_members_by_vertical_role.sql`) -- MISMO
  // mecanismo que usa ahora `admin-orders.ts::assign-repartidor` para su propia
  // validación (antes rota en producción real, ver el comentario de esa migración).
  app.get(repartidoresPath, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const organizationId = c.get("organizationId");
    const alcance = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    const members = (await deps.coreStaffRepo(c.get("db")).listMembersByVerticalRole(organizationId, "repartidor")).filter((m) => comparteSucursal(alcance, m.propertyIds));
    // El correo es con lo que esa persona entra: el mostrador solo necesita reconocerla por su nombre.
    const minima = vistaMinimaPii(c);
    return c.json({ repartidores: members.map((m) => ({ ...serializeMember(m), ...(minima ? { email: enmascararCorreoInvitado(m.email) } : {}) })) });
  });

  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto"): verificado contra el
  // código real que ni siquiera restaurantes podía hacer esto -- `POST
  // collectionPath` de arriba solo fija el rol AL INVITAR, ningún endpoint cambiaba
  // el rol de un staff YA ACEPTADO. Lista TODOS los miembros (no solo
  // "repartidor") con su `verticalRole` actual, para la tabla nueva "Staff activo"
  // del panel.
  app.get(miembrosPath, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const organizationId = c.get("organizationId");
    // Un administrador de sucursal ve a quien puede gestionar (y a sí mismo), no el directorio completo de la organización.
    const alcance = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    const members = (await deps.coreStaffRepo(c.get("db")).listOrgMembers(organizationId)).filter((m) => m.userId === c.get("userId") || dentroDelAlcance(alcance, m.propertyIds));
    // Perfil de cada `staff` (Encargado por omision, o Cajero). Sin lectura posible (base sin migrar, administrador de una sola sucursal): el panel lo oculta.
    const repo = deps.restaurantesRepo(c.get("db"));
    const perfiles = repo.leerPerfilesOperativos ? await repo.leerPerfilesOperativos(organizationId, members.filter((m) => m.verticalRole === "staff").map((m) => m.userId)) : null;
    return c.json({
      perfilesDisponibles: perfiles !== null,
      miembros: members.map((m) => ({ ...serializeMemberWithRole(m), ...(perfiles !== null && m.verticalRole === "staff" ? { perfilOperativo: perfiles.get(m.userId) ?? "encargado" } : {}) })),
    });
  });

  // Cambia el `verticalRole` (y su `platformRole` mapeado) de un staff YA ACEPTADO.
  // Autorización en DOS capas, mismo criterio exacto que `POST collectionPath`
  // (invitar) de arriba:
  //   1. `assertVerticalRole(STAFF_INVITE_ROLES)` -- primer filtro (quién llega
  //      siquiera a la ruta).
  //   2. `canInviteStaff` aplicado DOS veces (al rol ACTUAL del target y al rol
  //      NUEVO que se le quiere asignar) -- la MISMA jerarquía que ya aplica al
  //      invitar, reutilizada tal cual (nunca se reimplementa): un admin nunca toca
  //      a un owner, ni puede ascender a nadie por encima de su propio rango.
  // La AUTORIDAD real, sin embargo, es `core.update_membership_role` (`security
  // definer`, ver `packages/db/migrations/0007_update_membership_role.sql`) --
  // reaplica esta MISMA regla dentro de la función SQL (más el bloqueo de
  // auto-cambio de rol) y es quien de verdad escribe `core.membership`; estas dos
  // capas de TS son solo el primer filtro/mejor mensaje de error, nunca la única
  // barrera (mismo principio "RLS real, TS es defensa en profundidad" del resto del
  // monorepo).
  app.patch(miembroItemPath, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const organizationId = c.get("organizationId");
    const callerUserId = c.get("userId");
    const targetUserId = c.req.param("userId");

    if (targetUserId === callerUserId) throw Errors.validation("No puedes cambiar tu propio rol.");

    const raw = await readJsonCapped<UpdateMemberRoleBody>(c.req.raw, 1 * 1024);
    if (typeof raw.verticalRole !== "string" || !isRestaurantesRole(raw.verticalRole)) {
      throw Errors.validation(`verticalRole inválido — se esperaba uno de: owner, admin, staff, repartidor.`);
    }
    const newVerticalRole = raw.verticalRole;
    const newPlatformRole: PlatformRole = PLATFORM_ROLE_BY_VERTICAL_ROLE[newVerticalRole];

    const members = await deps.coreStaffRepo(c.get("db")).listOrgMembers(organizationId);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) throw Errors.notFound("Ese staff no pertenece a esta organización.");

    const callerPlatformRole = c.get("platformRole");
    if (!callerPlatformRole || !canInviteStaff(callerPlatformRole, target.platformRole) || !canInviteStaff(callerPlatformRole, newPlatformRole)) {
      throw Errors.staffRoleChangeRolInsuficiente();
    }
    if (!dentroDelAlcance(await resolveEffectivePropertyIds(deps, c, organizationId, null), target.propertyIds)) throw Errors.staffInviteFueraDeAlcance();

    try {
      const updated = await deps.coreStaffRepo(c.get("db")).updateMemberVerticalRole(organizationId, targetUserId, newPlatformRole, newVerticalRole);
      await revocarInvitacionesDe(deps.coreStaffRepo(c.get("db")), organizationId, target, newPlatformRole);

      // FASE 3 (producto) — "cambio de rol de staff". Nunca guarda el correo del
      // target aquí (ya visible en `target.email` del listado, no hace falta
      // duplicarlo en la bitácora) -- solo el id de usuario + el rol antes/
      // después, el resumen mínimo que la fase pide.
      await deps.restaurantesRepo(c.get("db")).registrarAuditoria({
        organizationId,
        actorUserId: callerUserId,
        action: "staff.rol_actualizado",
        entityType: "staff",
        entityId: targetUserId,
        campo: "verticalRole",
        antes: target.verticalRole,
        despues: newVerticalRole,
      });

      return c.json(serializeMemberWithRole(updated));
    } catch (err) {
      if (err instanceof MembershipRoleUpdateError) throw Errors.forbidden(err.message);
      throw err;
    }
  });

  // Perfil operativo (migracion 090): marca a un `staff` como CAJERO (captura, acepta y prepara; no despacha ni cancela) o ENCARGADO (todo; es
  // el valor por omision). Es una bandera de la membresia, no un rol nuevo. Autoridad real: `restaurantes.staff_perfil_operativo_guardar`
  // (solo owner/admin con alcance de toda la organizacion); aqui el primer filtro y el mejor mensaje.
  app.put(`${miembroItemPath}/perfil-operativo`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    // Solo el dueño o un admin con alcance de TODA la organizacion (mismo helper que el resto de escrituras globales; la funcion SQL lo repite).
    await assertAdminGeneral(deps, c);
    const organizationId = c.get("organizationId");
    const callerUserId = c.get("userId");
    const targetUserId = c.req.param("userId");
    const raw = await readJsonCapped<{ perfil?: unknown }>(c.req.raw, 1 * 1024);
    if (raw.perfil !== null && raw.perfil !== "encargado" && raw.perfil !== "cajero") {
      throw Errors.validation('perfil: se esperaba "encargado", "cajero" o null.');
    }
    const members = await deps.coreStaffRepo(c.get("db")).listOrgMembers(organizationId);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) throw Errors.notFound("Ese staff no pertenece a esta organización.");
    if (target.verticalRole !== "staff") throw Errors.conflict("El perfil operativo solo aplica al personal de sucursal (staff).");
    const repo = deps.restaurantesRepo(c.get("db"));
    let resultado;
    try {
      resultado = await repo.guardarPerfilOperativo(organizationId, targetUserId, raw.perfil);
      if (!resultado.disponible) throw Errors.serviceUnavailable("Esta función requiere la migración 090 de restaurantes, aún no aplicada en esta base.");
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "42501") throw Errors.forbidden("Solo el dueño o un administrador con acceso a todas las sucursales puede cambiar el perfil.");
      if (code === "P0404") throw Errors.notFound("Ese staff no pertenece a esta organización.");
      throw err;
    }
    if (!resultado.antesDisponible) logEvent(c, "error", "restaurantes_perfil_operativo_antes_no_disponible", { organizationId, targetUserId });
    // Bitacora OBLIGATORIA (no traga errores): si no se puede escribir, la transaccion del request se revierte y el cambio de permisos no queda.
    await repo.registrarAuditoriaObligatoria({
      organizationId,
      actorUserId: callerUserId,
      action: "staff.perfil_operativo_actualizado",
      entityType: "staff",
      entityId: targetUserId,
      campo: "perfilOperativo",
      antes: resultado.antesDisponible ? (resultado.antes ?? "encargado") : null,
      despues: raw.perfil ?? "encargado",
    });
    return c.json({ ok: true, perfil: raw.perfil });
  });

  // FASE 3 (producto) — hallazgo real: hasta ahora NO existía ninguna forma de dar
  // de baja a un miembro de staff YA ACEPTADO (`core.membership`) -- solo revocar
  // una invitación PENDIENTE (`DELETE itemPath` de arriba). Mismo umbral de
  // autorización EXACTO que `PATCH miembroItemPath` (STAFF_INVITE_ROLES + jerarquía
  // real de `canInviteStaff`, aplicada al rol ACTUAL del target) -- decisión
  // explícita de esta fase para el caso límite:
  //   1. Nunca auto-baja (un staff no puede darse de baja a sí mismo por esta vía)
  //      -- bloqueado ANTES de tocar la base, mismo criterio que "nunca auto-cambio
  //      de rol" del PATCH de arriba.
  //   2. "No dejar la organización sin ningún owner" -- si el target es el ÚNICO
  //      owner, la baja se rechaza (aunque quien la pida sea OTRO owner de igual
  //      rango, la única combinación que la jerarquía permitiría).
  // La AUTORIDAD real, sin embargo, es `core.remove_membership` (`security
  // definer`, ver `packages/db/migrations/0024_remove_membership.sql`) -- estas
  // dos capas de TS son solo el primer filtro/mejor mensaje de error, nunca la
  // única barrera (mismo principio "RLS real, TS es defensa en profundidad" del
  // resto del monorepo). `MembershipRemovalUnavailableError` (SQLSTATE 42883, la
  // migración 0024 todavía no se aplicó a la base real) se traduce a un 503
  // honesto -- REGLA DURA de compatibilidad de AGENTS.md: esta es una capacidad
  // NUEVA sin camino anterior al que degradar, nunca un 500 genérico.
  app.delete(miembroItemPath, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const organizationId = c.get("organizationId");
    const callerUserId = c.get("userId");
    const targetUserId = c.req.param("userId");

    if (targetUserId === callerUserId) throw Errors.staffRemovalAutoBaja();

    const members = await deps.coreStaffRepo(c.get("db")).listOrgMembers(organizationId);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) throw Errors.notFound("Ese staff no pertenece a esta organización.");

    const callerPlatformRole = c.get("platformRole");
    if (!callerPlatformRole || !canInviteStaff(callerPlatformRole, target.platformRole)) {
      throw Errors.staffRemovalRolInsuficiente();
    }
    if (!dentroDelAlcance(await resolveEffectivePropertyIds(deps, c, organizationId, null), target.propertyIds)) throw Errors.staffInviteFueraDeAlcance();

    // Caso límite decidido explícitamente para esta fase (ver comentario de
    // cabecera): nunca dejar la organización sin ningún owner.
    if (target.verticalRole === "owner" && members.filter((m) => m.platformRole === "owner").length <= 1) {
      throw Errors.staffRemovalSinOwner();
    }

    try {
      await deps.coreStaffRepo(c.get("db")).removeMembership(organizationId, targetUserId);
    } catch (err) {
      if (err instanceof MembershipRemovalError) throw Errors.forbidden(err.message);
      if (err instanceof MembershipRemovalUnavailableError) throw Errors.serviceUnavailable(err.message);
      throw err;
    }

    const invitacionesRevocadas = await revocarInvitacionesDe(deps.coreStaffRepo(c.get("db")), organizationId, target, null);

    logEvent(c, "info", "restaurantes_admin_staff_dado_de_baja", { actorUserId: callerUserId, organizationId, targetUserId, invitacionesRevocadas });

    // BAJA INMEDIATA: borrar la membresia ya corta la API (cada request contrasta la membresia EN VIVO) y arrastra el vinculo de celular del
    // repartidor (`core.chofer_login_telefono` cae en cascada). Ademas, si la persona se queda SIN ninguna membresia, se invalidan todos sus
    // refresh tokens para que nadie pueda reemitir sesiones con ellos. Corre DESPUES del commit (la baja ya es visible) y es best-effort: un
    // fallo aqui se registra pero no deshace la baja (el control real sigue siendo la membresia). Si conserva membresia en otra organizacion
    // no se toca su sesion.
    c.get("postCommitTasks").push(async () => {
      // Hasta 3 intentos (la baja ya es visible; si TODOS fallan el refresh token seguiria vivo hasta 30 dias, asi que se deja un error con nombre
      // propio para alertar: `restaurantes_baja_revocacion_sesiones_FALLIDA`, y el corte por sesion lo puede repetir un admin con "cerrar sesiones").
      let ultimoError = "desconocido";
      for (let intento = 1; intento <= 3; intento += 1) {
        try {
          const restantes = await deps.coreRepo.findMembershipsByUserId(targetUserId);
          if (restantes.length === 0 && !(await deps.coreRepo.isPlatformSuperadmin(targetUserId))) {
            await deps.coreRepo.revokeAllRefreshTokens(targetUserId);
          }
          return;
        } catch (err) {
          ultimoError = err instanceof Error ? err.message : "desconocido";
          logEvent(c, "warn", "restaurantes_admin_staff_baja_revocar_sesiones_reintento", { organizationId, targetUserId, intento, error: ultimoError });
        }
      }
      logEvent(c, "error", "restaurantes_baja_revocacion_sesiones_FALLIDA", { organizationId, targetUserId, error: ultimoError });
    });

    // FASE 3 (producto) — "baja ... de staff" (ver migrations/
    // 019_restaurantes_audit_log.sql). Nunca guarda el correo del target (ya
    // visible en el listado mientras existió, no hace falta duplicarlo en una
    // bitácora append-only) -- solo el id de usuario + el rol que tenía.
    await deps.restaurantesRepo(c.get("db")).registrarAuditoria({
      organizationId,
      actorUserId: callerUserId,
      action: "staff.baja",
      entityType: "staff",
      entityId: targetUserId,
      campo: "verticalRole",
      antes: target.verticalRole,
      despues: null,
    });

    return c.json({ ok: true });
  });

  return app;
}
