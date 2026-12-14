// Lógica de datos del dashboard de KPIs (Fase 3) — separada de Dashboard.tsx a
// propósito, mismo motivo que auth-client.ts: probarla con vitest en entorno "node"
// (sin DOM) mientras el componente solo la conecta a estado/render real. Llama a las
// rutas GET /v1/restaurantes/:propertyId/admin/kpis/* de apps/api (ver diseño Fase 3
// §2) — `fetchImpl` inyectado, nunca `globalThis.fetch` directo.
//
// `StatsPeriod` se REDECLARA aquí (en vez de importarse de @atiende/domain-restaurantes)
// a propósito: apps/web no depende de ningún paquete domain-* (ver package.json —
// solo react/react-dom/react-router-dom), mismo aislamiento que ya mantiene
// auth-client.ts al no importar tipos de @atiende/core-auth. Los valores deben
// mantenerse en sync con `STATS_PERIODS` de packages/domain-restaurantes/src/kpis.ts.
import { etiquetasTraducidas, formatMoney as formatMoneyUi } from "@atiende/ui";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";

export type StatsPeriod = "today" | "7" | "30" | "90" | "180" | "365" | "historico";

const PERIODOS: readonly StatsPeriod[] = ["today", "7", "30", "90", "180", "365", "historico"];
const ETIQUETAS_PERIODO = etiquetasTraducidas<StatsPeriod>(PERIODOS, (p) => `restaurantes.resumen.periodo.${p}` as const, restaurantesResumen);

/** `label` se traduce en cada lectura al idioma activo (i18n); en espanol, «Hoy», «7 días»… como siempre. */
export const PERIOD_OPTIONS: ReadonlyArray<{ readonly id: StatsPeriod; readonly label: string }> = PERIODOS.map((id) => ({
  id,
  get label() {
    return ETIQUETAS_PERIODO[id];
  },
}));

export interface BranchOption {
  readonly propertyId: string;
  readonly name: string;
  readonly slug: string;
  /** 113: logo publico de la sucursal; ausente/null (base sin migrar o sin logo) = monograma. */
  readonly logoUrl?: string | null;
}

export interface SalesKpis {
  readonly revenue: number;
  readonly orders: number;
  readonly customers: number;
  readonly averageOrder: number;
  readonly revenueChangePct: number | null;
  readonly ordersChangePct: number | null;
  readonly customersChangePct: number | null;
  readonly avgOrderChangePct: number | null;
  readonly periodLabel: string;
}

export interface SalesTrendPoint {
  readonly label: string;
  readonly revenue: number;
  readonly orders: number;
}

export interface ChannelKpis {
  readonly totalOrders: number;
  readonly totalRevenue: number;
  readonly voice: { readonly orders: number; readonly completed: number; readonly cancelled: number; readonly revenue: number };
  readonly whatsapp: { readonly orders: number; readonly completed: number; readonly cancelled: number; readonly revenue: number };
  readonly whatsappConversations: { readonly total: number; readonly withOrder: number; readonly averageMessages: number };
  readonly aiAdoptionPct: number | null;
  readonly aiRevenuePct: number | null;
  /** R-30: periodo real de las cifras de canales (la API lo declara; `acotado:false` = todo el histórico). */
  readonly periodo: { readonly acotado: boolean; readonly etiqueta: string };
}

export interface CustomerKpis {
  readonly totalCustomers: number;
  readonly averageOrderValue: number | null;
  readonly recurringCustomerPct: number | null;
  readonly topCustomer: { readonly name: string | null; readonly phone: string; readonly orderCount: number } | null;
  readonly avgDaysSinceLastOrder: number | null;
  readonly tierDistribution: {
    readonly metric: "gasto" | "frecuencia" | "sin_datos";
    readonly BLACK: number;
    readonly PLATINUM: number;
    readonly GOLD: number;
    readonly BLUE: number;
    readonly withoutTier: number;
  };
}

export interface DashboardData {
  readonly sales: SalesKpis;
  readonly trend: readonly SalesTrendPoint[];
  readonly channels: ChannelKpis;
  readonly customers: CustomerKpis;
}

// Hallazgo de auditoría (severidad ALTA, "duplicado en TODAS las verticales":
// "Expiración del JWT (15 min) no se maneja: el panel queda muerto sin refresh ni
// redirección"): `fetchJson` envuelve cada llamada con `withAuthRefresh`
// (../../lib/authed-fetch.ts) — un 401 dispara UN intento de POST /auth/refresh
// con el refreshToken persistido bajo "atiende.restaurantes.session" (mismo
// lib/auth-client.ts genérico que ya usa RestaurantesShell.tsx, restaurantes no
// tiene un lib/auth-client.ts propio como el resto de las verticales) y reintenta
// la request original una sola vez con el token nuevo. Firma SIN CAMBIOS.
import { apiBaseUrlFromRequestUrl, defaultBrowserStorage, withAuthRefresh, SessionExpiredError } from "../../lib/authed-fetch.ts";
import type { AuthedFetchContext } from "../../lib/authed-fetch.ts";
import { clearSession, persistSession, readPersistedSession } from "../../lib/auth-client.ts";
import type { LoginSession } from "../../lib/auth-client.ts";

export { SessionExpiredError };

export class DashboardError extends Error {}

/** Contexto de refresh de sesion de restaurantes, reutilizado por los demas clientes de este vertical (chat con datos). */
export function restaurantesAuthContext(): AuthedFetchContext<LoginSession> {
  return defaultAuthCtx();
}

function defaultAuthCtx(): AuthedFetchContext<LoginSession> {
  const storage = defaultBrowserStorage();
  return {
    vertical: "restaurantes",
    store: {
      read: () => (storage ? readPersistedSession(storage) : null),
      persist: (session) => {
        if (storage) persistSession(storage, session);
      },
      clear: () => {
        if (storage) clearSession(storage);
      },
    },
  };
}

async function fetchJson<T>(fetchImpl: typeof fetch, url: string, token: string, authCtx: AuthedFetchContext<LoginSession> = defaultAuthCtx()): Promise<T> {
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), authCtx, token, (t) => fetchImpl(url, { headers: { authorization: `Bearer ${t}` } }));
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new DashboardError(body?.message ?? `No se pudo cargar ${url} (${res.status}).`);
  }
  return (await res.json()) as T;
}

/** Helper de descubrimiento (ver admin-kpis.ts): la sesión de login no trae ningún
 * propertyId (solo {id, slug, nombre, vertical, rol}), pero las rutas de KPIs cuelgan
 * de `:propertyId`. Se resuelve UNA vez al entrar al dashboard. */
export async function fetchBranches(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string): Promise<readonly BranchOption[]> {
  const body = await fetchJson<{ branches: readonly BranchOption[] }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${orgSlug}/admin/branches`, token);
  return body.branches;
}

// Hallazgo de auditoría (rubro 19, multi-organización, severidad MEDIA, "cadena de
// restaurantes con 2+ sucursales solo opera la primera"): RestaurantesShell.tsx
// fijaba `branches[0]!.propertyId` sin importar cuántas sucursales trajera
// `fetchBranches` de arriba, aunque GET .../admin/branches ya devuelve la lista
// COMPLETA de sucursales activas de la organización -- una cadena real con más de
// una sucursal jamás podía operar la segunda en adelante desde el panel (Pedidos,
// Historial, el propio Dashboard de KPIs, todos colgados de ese único `propertyId`
// fijo). MISMO patrón exacto que ya resolvió esto en hoteles/despachos/rentas
// (`resolveActivePropertyId` de hoteles/lib/discovery-client.ts, leído primero como
// plantilla): función pura que respeta la selección del staff en el selector nuevo
// de RestaurantesShell.tsx y solo cae a la primera sucursal como default inicial (o
// si la selección persistida quedó obsoleta -- sucursal reasignada/dada de baja
// entre sesiones).
export function resolveActivePropertyId(branches: readonly BranchOption[], selectedPropertyId: string | null): string | null {
  if (branches.length === 0) return null;
  if (selectedPropertyId !== null && branches.some((b) => b.propertyId === selectedPropertyId)) return selectedPropertyId;
  return branches[0]!.propertyId;
}

/** Canales de los ultimos 30 dias (misma ruta que el Resumen): lo usa el Resumen del agente de voz. */
export async function fetchChannelKpis(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, period: StatsPeriod = "30"): Promise<ChannelKpis> {
  return fetchJson<ChannelKpis>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/kpis/channels?period=${period}`, token);
}

export async function fetchDashboardData(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  period: StatsPeriod,
): Promise<DashboardData> {
  const base = `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/kpis`;
  const [sales, trendBody, channels, customers] = await Promise.all([
    fetchJson<SalesKpis>(fetchImpl, `${base}/sales?period=${period}`, token),
    fetchJson<{ buckets: readonly SalesTrendPoint[] }>(fetchImpl, `${base}/sales/trend?period=${period}`, token),
    fetchJson<ChannelKpis>(fetchImpl, `${base}/channels?period=${period}`, token),
    fetchJson<CustomerKpis>(fetchImpl, `${base}/customers`, token),
  ]);
  return { sales, trend: trendBody.buckets, channels, customers };
}

// ---- Formato — nunca un cero/porcentaje fingido: null se pinta "—"/"Sin datos" ----

export function formatMoney(n: number | null): string {
  if (n === null) return "—";
  return `$${formatMoneyUi(n)}`;
}

export function formatInt(n: number | null): string {
  if (n === null) return "—";
  return n.toLocaleString("es-MX");
}

export function formatSignedPct(n: number | null, digits = 1): string {
  if (n === null) return "—";
  const sign = n >= 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}%`;
}

export function formatPct(n: number | null, digits = 0): string {
  if (n === null) return "Sin datos";
  return `${n.toFixed(digits)}%`;
}

export function formatDays(n: number | null): string {
  if (n === null) return "Sin datos";
  return n.toFixed(0);
}
