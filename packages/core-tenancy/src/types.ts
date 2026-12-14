// Modelo de tenancy de dos niveles (organización → property).

/** Vertical soportada. Atiende opera solo restaurantes (decisión del 14-dic-2026).
 * La base conserva el CHECK histórico de `core.organization.vertical` con las
 * verticales retiradas; el código ya no crea ni sirve organizaciones de otra
 * vertical. */
export type Vertical = "restaurantes";

export const VERTICALS: readonly Vertical[] = ["restaurantes"] as const;

/** Verticales retiradas: pueden existir filas históricas con estos valores en la
 * base, pero ninguna ruta las crea ni las sirve. */
export const VERTICALES_RETIRADAS = ["hoteles", "rentas", "licitaciones", "citas", "despachos"] as const;

export function isVertical(value: string): value is Vertical {
  return (VERTICALS as readonly string[]).includes(value);
}

export interface Organization {
  readonly id: string; // uuid
  readonly vertical: Vertical; // fija de por vida — una org no cambia de vertical
  readonly name: string;
  readonly status: "trial" | "active" | "suspended";
  readonly createdAt: string;
  // Campos de plan/facturación deliberadamente AUSENTES — ver packages/billing.
}

/** Unidad operativa (sucursal) dentro de una organización. */
export interface Property {
  readonly id: string;
  readonly organizationId: string;
  readonly vertical: Vertical; // desnormalizado desde Organization, evita join en cada RLS check
  readonly name: string;
  readonly status: "active" | "inactive";
}

/** Techo común de rol que core-auth/middleware necesitan para autorizar SIN conocer el
 * detalle de la vertical. El rol fino vive en packages/domain-restaurantes. */
export type PlatformRole = "owner" | "admin" | "member" | "viewer";

export const PLATFORM_ROLES: readonly PlatformRole[] = ["owner", "admin", "member", "viewer"] as const;

export interface Membership {
  readonly userId: string;
  readonly organizationId: string;
  /** null = acceso a TODAS las properties de la org (equivalente a owner/admin de
   * plataforma); un array de propertyIds acota el alcance, igual que hotel_ids hoy. */
  readonly propertyIds: readonly string[] | null;
  readonly platformRole: PlatformRole;
  /** Rol específico de vertical — opaco para core-tenancy, se valida contra el enum de
   * packages/domain-<vertical> (nunca aquí). Ej.: "gm"|"frontdesk"|... para hoteles. */
  readonly verticalRole: string;
}

/** Claims mínimos que el resto del sistema necesita para escopar cualquier query.
 * core-auth produce esto a partir del JWT; core-tenancy lo consume para abrir la
 * sesión de base de datos. */
export interface TenantSessionClaims {
  readonly userId: string;
  readonly organizationId: string;
  readonly vertical: Vertical;
  readonly propertyIds: readonly string[] | null; // null = todas las properties de la org
}

export interface TenantDbSession {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
}

/**
 * Igual contrato que `PgliteEngine`/`EmbeddedPostgresEngine` de
 * hoteles/packages/db/src/engines.ts (withSession → `set local role authenticated` +
 * `set_config('request.jwt.claim.sub', ...)`), generalizado como interfaz de
 * core-tenancy en vez de vivir solo en packages/db.
 *
 * NOTA DE COMPATIBILIDAD (hecho estructural verificado, no una decisión de esta fase):
 * `auth.uid()` — nativo en el proyecto Supabase consolidado — lee el GUC
 * `request.jwt.claim.sub`. Esto es compatible TANTO con sesiones abiertas por
 * core-auth (JWT propio) COMO, mientras no se ejecute la migración pendiente de
 * restaurantes/citas, con sesiones de Supabase Auth real (que ya puebla ese mismo GUC
 * vía PostgREST). Las políticas RLS de core-tenancy se escriben contra `auth.uid()`
 * desde el día uno sin depender de qué sistema de auth resolvió esa sesión.
 */
export interface TenancyEngine {
  withAppSession<T>(
    claims: { userId: string | null },
    fn: (session: TenantDbSession) => Promise<T>,
  ): Promise<T>;
}
