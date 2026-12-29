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
import { etiquetasTraducidas, formatMoney as formatMoneyUi, traductorActivo, conPct } from "@atiende/ui";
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

export interface CapacidadesCuenta {
  /** `false` = ninguna sucursal tiene el agente de voz configurado. */
  readonly voz?: boolean;
  /** `true` = alguna sucursal tiene el agente de voz encendido. */
  readonly vozActiva?: boolean;
  /** `false` = ningun numero de WhatsApp conectado. */
  readonly whatsapp?: boolean;
  /** `false` = el agente de esta cuenta no recibe transferencias ni hay datos bancarios capturados. */
  readonly transferencias?: boolean;
}

/** Lo que el perfil operativo de la persona le permite (el cajero no despacha ni cancela). Solo llega al personal; ausente = puede. */
export interface PermisosOperador {
  readonly despachar: boolean;
  readonly cancelar: boolean;
}

export interface BranchOption {
  readonly propertyId: string;
  readonly name: string;
  readonly slug: string;
  /** 113: logo publico de la sucursal; ausente/null (base sin migrar o sin logo) = monograma. */
  readonly logoUrl?: string | null;
  /** Ultima venta directa (ISO); `null` o ausente = ninguna. Decide con cual sucursal abre el panel. */
  readonly ultimaVenta?: string | null;
  /** Que usa la cuenta (señales del servidor). Campo ausente = no se sabe: se muestra todo, como antes. */
  readonly capacidades?: CapacidadesCuenta;
  readonly operador?: PermisosOperador;
  /** "inactive" solo llega a dueño/administración de una cuenta que todavía no tiene ninguna sucursal activa. */
  readonly status?: "active" | "inactive";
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
  /** Dia de la ultima venta registrada (`YYYY-MM-DD`), aunque quede fuera del periodo. */
  readonly ultimaVenta?: string | null;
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
  /** Historial importado: lo tomo el personal, no el agente. */
  readonly importados?: { readonly orders: number; readonly revenue: number };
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

const tr = traductorActivo(restaurantesResumen);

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
    throw new DashboardError(body?.message ?? tr("restaurantes.resumen.errorLectura", { estado: String(res.status) }));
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

/** Con cual sucursal abrio esta pestaña cada cuenta (llave = sus sucursales): si entra un pedido en otra, el panel no salta de sucursal al navegar. */
const aperturas = new Map<string, string>();

// Sucursal activa: la elegida en el selector; sin eleccion guardada (o si ya no existe), la de ventas mas recientes y, sin ventas, la primera.
export function resolveActivePropertyId(branches: readonly BranchOption[], selectedPropertyId: string | null): string | null {
  if (branches.length === 0) return null;
  if (selectedPropertyId !== null && branches.some((b) => b.propertyId === selectedPropertyId)) return selectedPropertyId;
  const llave = branches.map((b) => b.propertyId).join();
  const previa = aperturas.get(llave);
  if (previa !== undefined) return previa;
  const inicial = branches.reduce((a, b) => ((b.ultimaVenta ?? "") > (a.ultimaVenta ?? "") ? b : a)).propertyId;
  aperturas.set(llave, inicial);
  return inicial;
}

const DIAS_PERIODO: ReadonlyArray<readonly [StatsPeriod, number]> = [["30", 30], ["90", 90], ["180", 180], ["365", 365]];
/** El periodo mas corto que alcanza la ultima venta (para abrir donde si hay datos). */
export function periodoConDatos(ultimaVenta: string, hoy: string): StatsPeriod {
  const dias = Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${ultimaVenta}T00:00:00Z`)) / 86_400_000);
  return DIAS_PERIODO.find(([, n]) => dias < n)?.[0] ?? "historico";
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
  return conPct(`${sign}${n.toFixed(digits)}`);
}

export function formatPct(n: number | null, digits = 0): string {
  if (n === null) return "Sin datos";
  return conPct(n.toFixed(digits));
}

export function formatDays(n: number | null): string {
  if (n === null) return "Sin datos";
  return n.toFixed(0);
}
