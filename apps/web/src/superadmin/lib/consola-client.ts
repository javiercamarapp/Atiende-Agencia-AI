// Cliente y helpers puros del Resumen de la consola de superadmin (UNI-RES-superadmin).
// Lee SOLO endpoints que ya existen: GET /superadmin/consola/resumen y /superadmin/consola/agentes-actividad
// (apps/api/src/routes/superadmin-consola.ts, SA-L-05/06) y GET /superadmin/organizations. Cada fuente se pide POR
// SEPARADO desde la pagina: la que falla pinta su propio error sin tumbar a las demas.
//
// REGLA DE LA CASA: nunca inventar una cifra. Cada campo del resumen es `{ valor, codigo?, razon? }`; `valor: null` se
// pinta como "—" con su `razon`, jamas como 0.
import { etiquetasTraducidas, formatMoney, localeActivo, traductorActivo } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminConsola } from "@atiende/ui/i18n/superadmin/consola";
import { PAGINAS_SUPERADMIN, RUTAS_SIN_MENU } from "../rutas.ts";

export interface Campo<T> {
  readonly valor: T | null;
  readonly codigo?: string;
  readonly razon?: string;
}

export interface PuntoDia {
  readonly dia: string;
  readonly cantidad: number;
}

export interface OperacionVertical {
  readonly vertical: string;
  readonly total: number | null;
  readonly razon?: string;
  readonly serie14d: readonly PuntoDia[] | null;
}

export interface ConversacionVertical {
  readonly vertical: string;
  readonly total: number | null;
  readonly razon?: string;
}

export interface ConsolaResumen {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly generadoEn: string;
  readonly hoy: string;
  readonly organizaciones: Campo<{ total: number; demo: number; porVertical: readonly { vertical: string; total: number; demo: number }[] }>;
  readonly gastoIa: Campo<{
    totalUsd: number;
    llmUsd: number;
    otrosUsd: number;
    porCategoria: readonly { categoria: string; usd: number }[];
    serie14d: Campo<readonly { dia: string; usd: number }[]>;
    delta7d: Campo<{ actualUsd: number; previoUsd: number; deltaUsd: number; pct: number | null }>;
  }>;
  readonly tokens: Campo<{ total: number; entrada: number; salida: number }>;
  readonly operaciones: Campo<{
    total: number;
    porVertical: readonly OperacionVertical[];
    serie14d: readonly PuntoDia[];
    verticalesSinFuente: readonly string[];
  }>;
  readonly vozMinutos: Campo<number>;
  readonly sucursales: Campo<number>;
  readonly usuarios: Campo<{ total: number; staff: number; superadmins: number }>;
  readonly conversacionesWa: Campo<{ total: number; porVertical: readonly ConversacionVertical[] }>;
  readonly resueltasSinHumano: Campo<{ dia: string; resueltas: number; total: number; porcentaje: number | null; nota: string }>;
  readonly mrr: Campo<{ totalMxn: number; organizacionesConPrecio: number; organizacionesSinPrecio: number }>;
}

export interface AgenteActividad {
  readonly vertical: string;
  readonly role: string;
  readonly historico: { readonly llamadas: number; readonly costoUsd: number; readonly fallbacks: number };
  readonly ultimos30Dias: { readonly llamadas: number; readonly costoUsd: number; readonly fallbacks: number };
}

export interface CorridaCron {
  readonly cron: string;
  readonly vertical: string;
  readonly nombre: string;
  readonly estado: string;
  readonly terminoEn: string | null;
  readonly duracionMs: number | null;
  readonly fallosConsecutivos: number;
  readonly tareas: "no medido";
}

export interface AgentesActividad {
  readonly disponible: boolean;
  readonly hoy: string;
  readonly agentes: Campo<readonly AgenteActividad[]>;
  readonly ultimaCorrida: Campo<readonly CorridaCron[]>;
}

/** Un dato por cuenta: `{ valor: null, razon }` cuando no se pudo medir (se pinta "—" con su razon, nunca 0). */
export interface CampoCuenta<T> {
  readonly valor: T | null;
  readonly razon: string | null;
}

/** Una cuenta en el Resumen: lo que hoy se mide por cuenta. Ventas, agentes activos y alertas abiertas por cuenta aun no tienen fuente. */
export interface CuentaResumen {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: "trial" | "active" | "suspended";
  readonly pedidos30d: CampoCuenta<number>;
  readonly gastoIaHoyUsd: CampoCuenta<number>;
}

async function getJson<T>(apiBaseUrl: string, token: string, ruta: string, mensajeError: string): Promise<T> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${ruta}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(mensajeError);
  return (await res.json()) as T;
}

// Textos que arma este modulo (errores, saludo, agentes, verticales): siguen al idioma activo de la consola.
const tr = traductorActivo(superadminComun, superadminConsola);

export const fetchConsolaResumen = (apiBaseUrl: string, token: string) =>
  getJson<ConsolaResumen>(apiBaseUrl, token, "/superadmin/consola/resumen", tr("superadmin.consola.error.resumen"));

export const fetchAgentesActividad = (apiBaseUrl: string, token: string) =>
  getJson<AgentesActividad>(apiBaseUrl, token, "/superadmin/consola/agentes-actividad", tr("superadmin.consola.error.agentes"));

interface FilaResumenCuenta {
  readonly id: string;
  readonly nombre: string;
  readonly slug: string;
  readonly estado: "trial" | "active" | "suspended";
  readonly operaciones30d: CampoCuenta<number>;
}

/**
 * Las cuentas con sus cifras: pedidos de 30 dias (GET /superadmin/organizaciones/resumen) y gasto de IA de hoy
 * (GET /superadmin/gasto-api/organizaciones del dia UTC, el mismo corte diario de core.llm_usage_daily). Si falla el gasto, la
 * columna queda en "—" con su razon y la tabla sigue; una cuenta sin uso registrado hoy gasto US$0.00 (dato medido, no inventado).
 */
export async function fetchCuentasResumen(apiBaseUrl: string, token: string, ahora: Date = new Date()): Promise<readonly CuentaResumen[]> {
  const dia = ahora.toISOString().slice(0, 10);
  const [resumen, gasto] = await Promise.all([
    getJson<{ organizaciones: FilaResumenCuenta[] }>(apiBaseUrl, token, "/superadmin/organizaciones/resumen", tr("superadmin.comun.error.organizaciones")),
    getJson<{ organizaciones: { organizationId: string; costMicroUsd: number }[] }>(apiBaseUrl, token, `/superadmin/gasto-api/organizaciones?from=${dia}&to=${dia}`, tr("superadmin.consola.cuentas.sinGasto")).then(
      (r) => new Map(r.organizaciones.map((o) => [o.organizationId, o.costMicroUsd / 1_000_000] as const)),
      () => null,
    ),
  ]);
  return resumen.organizaciones.map((o) => ({
    id: o.id,
    name: o.nombre,
    slug: o.slug,
    status: o.estado,
    pedidos30d: o.operaciones30d,
    gastoIaHoyUsd: gasto === null ? { valor: null, razon: tr("superadmin.consola.cuentas.sinGasto") } : { valor: gasto.get(o.id) ?? 0, razon: null },
  }));
}

// ---- saludo en hora de Mexico ---------------------------------------------------------------------------------------

const TZ = "America/Mexico_City";

/** Hora 0-23 en America/Mexico_City (no la del navegador: el Resumen habla del dia de negocio de Mexico). */
export function horaMexico(fecha: Date): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(fecha);
  return Number(h) % 24;
}

/** "Buenos días" / "Buenas tardes" / "Buenas noches", en el idioma activo. */
export function saludoMexico(fecha: Date = new Date()): string {
  const hora = horaMexico(fecha);
  if (hora >= 5 && hora < 12) return tr("superadmin.consola.saludo.manana");
  if (hora >= 12 && hora < 20) return tr("superadmin.consola.saludo.tarde"); // mismo corte que restaurantes: «buenas noches» desde las 20:00
  return tr("superadmin.consola.saludo.noche");
}

// ---- rutas --------------------------------------------------------------------------------------------------------

const RUTAS_CONOCIDAS: ReadonlySet<string> = new Set([...PAGINAS_SUPERADMIN.map((r) => r.to), ...RUTAS_SIN_MENU]);

/** Una pildora o flecha solo se pinta si su destino existe en `rutas.ts`: cero botones muertos. La pestana (`?tab=`) no cuenta. */
export function rutaExiste(to: string): boolean {
  return RUTAS_CONOCIDAS.has(to.split("?")[0] ?? to);
}

// ---- agrupacion de roles del gateway en las tarjetas de "Orquestacion de agentes" -------------------------------------

export interface GrupoAgente {
  readonly clave: string;
  readonly nombre: string;
  /** Ruta de la ficha del agente (pestana de Agentes). */
  readonly ruta: string;
  readonly incluye: (role: string) => boolean;
}

// `nombre` se lee en cada render (getter): sigue al idioma activo.
export const GRUPOS_AGENTE: readonly GrupoAgente[] = [
  {
    clave: "whatsapp",
    get nombre() {
      return tr("superadmin.consola.agente.whatsapp");
    },
    ruta: "/superadmin/agentes?tab=whatsapp",
    incluye: (r) => r.endsWith(":whatsapp_agent") || r.endsWith(":whatsapp_agent_escalated"),
  },
];

export interface ActividadGrupo {
  readonly grupo: GrupoAgente;
  readonly llamadas: number;
  readonly costoUsd: number;
}

/** Suma el historico por grupo. `llamadas === 0` => "Sin corridas registradas." (nunca un 0 inventado). */
export function actividadPorGrupo(filas: readonly AgenteActividad[]): readonly ActividadGrupo[] {
  return GRUPOS_AGENTE.map((grupo) => {
    const propias = filas.filter((f) => grupo.incluye(f.role));
    return { grupo, llamadas: propias.reduce((s, f) => s + f.historico.llamadas, 0), costoUsd: propias.reduce((s, f) => s + f.historico.costoUsd, 0) };
  });
}

/** Costo historico por agente/rol para la dona: los 4 grupos y "Otros roles" (p. ej. los data_chat). Solo segmentos con costo. */
export function costoPorAgente(filas: readonly AgenteActividad[]): readonly { etiqueta: string; valor: number }[] {
  const segmentos = actividadPorGrupo(filas).map((a) => ({ etiqueta: a.grupo.nombre, valor: a.costoUsd }));
  const otros = filas.filter((f) => !GRUPOS_AGENTE.some((g) => g.incluye(f.role))).reduce((s, f) => s + f.historico.costoUsd, 0);
  if (otros > 0) segmentos.push({ etiqueta: tr("superadmin.consola.otrosRoles"), valor: otros });
  return segmentos.filter((s) => s.valor > 0);
}

// ---- formatos -----------------------------------------------------------------------------------------------------

/** Meta de MRR del tablero (el odometro del Resumen se mide contra ella). */
export const META_MRR_MXN = 1_000_000;

export const usd = (n: number): string => `US$${formatMoney(n)}`;

export function fechaHoraCorta(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(localeActivo(), { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

// Atiende solo opera restaurantes; una fila historica de una vertical retirada se muestra con su clave tal cual (`?? vertical`).
const VERTICALES_CONSOLA = ["restaurantes", "plataforma"] as const;
/** Nombre visible de cada vertical, en el idioma activo (traduce en cada lectura). */
export const NOMBRE_VERTICAL: Readonly<Record<string, string>> = etiquetasTraducidas(VERTICALES_CONSOLA, (v) => `superadmin.comun.vertical.${v}` as const, superadminComun);

/** Ventana de la serie diaria que el endpoint entrega (14 dias): 7d recorta; 30d y Todo muestran lo que hay, y se dice. */
export const DIAS_SERIE = 14;
export function ventanaSerie<T>(serie: readonly T[], rango: "7" | "30" | "todo"): readonly T[] {
  return rango === "7" ? serie.slice(-7) : serie;
}
