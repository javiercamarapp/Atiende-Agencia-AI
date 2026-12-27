// Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido no
// tiene UI: el panel de repartidor siempre estará vacío"): cliente real de
// `GET .../admin/staff/repartidores` (admin-staff.ts) — lista los miembros YA
// aceptados de la organización con `verticalRole === "repartidor"`, para poblar el
// selector de `PedidosPage` (ver `orders-client.ts::assignRepartidor`). Deliberadamente
// un archivo nuevo (no agregado a `orders-client.ts`): es un recurso distinto
// (staff/membership, no pedidos), mismo criterio de separación que ya usa el resto de
// este vertical (`orders-client.ts` vs. `dashboard-client.ts` vs. `catalog-client.ts`).
//
// Fase 14 — hallazgo de auditoría (severidad ALTA, "Invitaciones de staff (Fase 10)
// sin ninguna UI: imposible dar de alta staff o repartidores desde el producto"):
// admin-staff.ts ya exponía POST/GET/DELETE .../admin/staff/invitaciones desde Fase
// 10 (ver el comentario de cabecera de ese archivo para la decisión de diseño
// completa), pero ningún cliente de apps/web los llamaba todavía -- este archivo YA
// existía (fetchRepartidores, Fase 12) y es el lugar correcto para extenderlo (mismo
// recurso "staff", no uno nuevo): `createStaffInvite`/`fetchStaffInvites`/
// `revokeStaffInvite` son el CRUD real de invitaciones que StaffPage.tsx consume.
import { deleteJson, fetchJson, sendJson } from "./admin-client.ts";

export interface RepartidorMember {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly propertyIds: readonly string[] | null;
}

export async function fetchRepartidores(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<readonly RepartidorMember[]> {
  const body = await fetchJson<{ repartidores: RepartidorMember[] }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/repartidores`, token);
  return body.repartidores;
}

/** Mismos 4 roles que `RESTAURANTES_ROLES` de `@atiende/domain-restaurantes/src/roles.ts`
 * -- duplicado aquí a propósito, no importado: apps/web no depende de los paquetes de
 * dominio (ver el mismo criterio ya documentado en orders-client.ts para
 * order-lifecycle.ts). El servidor (admin-staff.ts::isRestaurantesRole) es SIEMPRE la
 * fuente real de verdad; este tipo solo evita que el <select> de StaffPage.tsx mande
 * un string arbitrario. */
export type StaffVerticalRole = "owner" | "admin" | "staff" | "repartidor";

export interface StaffInvite {
  readonly id: string;
  readonly email: string;
  readonly verticalRole: StaffVerticalRole;
  readonly propertyIds: readonly string[] | null;
  readonly status: string;
  /** Quien mira puede reenviarla o revocarla (su rango alcanza el de la invitación). */
  readonly puedeGestionar?: boolean;
  readonly expiresAt: string;
  readonly createdAt: string;
}

/** Respuesta de crear o reenviar. El enlace viaja solo en el correo a la persona invitada; `correoEncolado` dice si ese correo pudo salir. */
export interface SentStaffInvite extends StaffInvite {
  readonly correoEncolado: boolean;
}

export async function fetchStaffInvites(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<readonly StaffInvite[]> {
  const body = await fetchJson<{ invitations: StaffInvite[] }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/invitaciones`, token);
  return body.invitations;
}

export async function createStaffInvite(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  input: { readonly email: string; readonly verticalRole: StaffVerticalRole },
): Promise<SentStaffInvite> {
  return sendJson<SentStaffInvite>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/invitaciones`, token, "POST", input);
}

/** Manda un enlace nuevo; el del correo anterior deja de servir. */
export async function resendStaffInvite(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, inviteId: string): Promise<SentStaffInvite> {
  return sendJson<SentStaffInvite>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/invitaciones/${inviteId}/reenviar`, token, "POST", {});
}

/** Idempotente en el servidor solo para el PRIMER llamado -- una invitación ya
 * aceptada/revocada responde 404 ("Invitación no encontrada, ya fue usada, o ya
 * estaba revocada", ver admin-staff.ts), que `deleteJson` propaga como error real. */
export async function revokeStaffInvite(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, inviteId: string): Promise<void> {
  await deleteJson<{ ok: true }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/invitaciones/${inviteId}`, token);
}

// Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
// restaurantes permite gestionar roles desde el producto"): verificado contra el
// código real que ni siquiera restaurantes podía hacer esto — todo lo de arriba
// (createStaffInvite/fetchStaffInvites/revokeStaffInvite) solo fija el rol AL
// INVITAR, nunca después. `OrgMember` (a diferencia de `RepartidorMember`, Fase 12,
// deliberadamente sin rol) SÍ trae `verticalRole` — es el dato que la tabla nueva
// "Staff activo" necesita mostrar/editar.
/** Qué puede hacer una persona de sucursal: el encargado despacha y cancela; el cajero no. */
export type PerfilOperativo = "encargado" | "cajero";

export interface OrgMember {
  /** Solo en personal de sucursal, y solo si quien mira puede cambiarlo (dueño o administrador de todas las sucursales). */
  readonly perfilOperativo?: PerfilOperativo;
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly verticalRole: StaffVerticalRole;
  readonly propertyIds: readonly string[] | null;
}

export async function fetchOrgMembers(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<readonly OrgMember[]> {
  const body = await fetchJson<{ miembros: OrgMember[] }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/miembros`, token);
  return body.miembros;
}

/** Encargado o cajero. El servidor solo lo acepta de un dueño o administrador con acceso a todas las sucursales y lo deja en la bitácora. */
export async function guardarPerfilOperativo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, userId: string, perfil: PerfilOperativo): Promise<void> {
  await sendJson<{ ok: true }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/miembros/${userId}/perfil-operativo`, token, "PUT", { perfil });
}

/** Cambia el rol de un staff YA ACEPTADO — `admin-staff.ts::PATCH miembroItemPath`
 * reaplica la MISMA jerarquía de `canInviteStaff` que ya bloquea `createStaffInvite`
 * de arriba (nunca tocar/ascender a alguien de más alcance que el propio, nunca
 * auto-cambio de rol) — un 400/403/404 real, nunca un éxito fingido. */
export async function updateStaffRole(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  userId: string,
  verticalRole: StaffVerticalRole,
): Promise<OrgMember> {
  return sendJson<OrgMember>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/miembros/${userId}`, token, "PATCH", { verticalRole });
}

// FASE 3 (producto) — hallazgo real: hasta ahora no existía ninguna forma de dar de
// baja a un miembro de staff YA ACEPTADO (solo revocar una invitación pendiente, ver
// revokeStaffInvite arriba). `admin-staff.ts::DELETE miembroItemPath` bloquea la
// auto-baja y la baja del único owner restante ANTES de tocar la base -- un
// 400/403/404/503 real, nunca un éxito fingido (ver el comentario de cabecera de esa
// ruta para la autoridad real, `core.remove_membership`).
export async function removeStaffMember(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, userId: string): Promise<void> {
  await deleteJson<{ ok: true }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/staff/miembros/${userId}`, token);
}
