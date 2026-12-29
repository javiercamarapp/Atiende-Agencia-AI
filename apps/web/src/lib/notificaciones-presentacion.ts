// Textos, íconos y orden de las notificaciones (la página y el panel de la campana). Las categorias son las del catalogo compartido
// (`CATEGORIAS_NOTIFICACION` de @atiende/db); `apps/web/tests/notificaciones-presentacion.spec.ts` falla si
// el catalogo agrega una categoria sin su rotulo aqui.
import { etiquetasTraducidas, localeActivo, traductorActivo } from "@atiende/ui";
import { notif } from "@atiende/ui/i18n/notif";
import { BadgeCheck, Bot, Rocket, type LucideIcon } from "lucide-react";
import { AlertTriangle, CalendarCheck, ClipboardList, CreditCard, FileText, LineChart, ShieldCheck, Sparkles } from "@atiende/ui/iconos";
import type { NotificacionFila, NotificacionSeveridad } from "./notificaciones-client.ts";

const CATEGORIAS = ["onboarding", "operacion", "agentes", "aprobaciones", "automatizaciones", "cobranza", "fiscal", "seguridad", "salud", "cierres", "cfo"] as const;

/** Rotulo de cada categoria en el idioma activo. */
export const CATEGORIAS_ROTULO: Readonly<Record<string, string>> = etiquetasTraducidas(CATEGORIAS, (c) => `notif.cat.${c}` as const, notif);

export function rotuloCategoria(categoria: string | null): string | null {
  if (!categoria) return null;
  return CATEGORIAS_ROTULO[categoria] ?? categoria.charAt(0).toUpperCase() + categoria.slice(1).replace(/_/g, " ");
}

/** Rotulo del badge de severidad («Requiere atención», «Crítica»). */
export const SEVERIDAD_ROTULO: Readonly<Record<NotificacionSeveridad, string>> = etiquetasTraducidas(["info", "atencion", "critica"] as const, (x) => `notif.severidad.${x}` as const, notif);

const t = traductorActivo(notif);

/** "hace un momento" / "hace N min" / "hace N h" / "hace N d" / fecha corta de CDMX. Sin libreria de fechas relativas. */
export function formatoRelativo(iso: string, ahoraMs: number = Date.now()): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return "";
  const min = Math.floor((ahoraMs - ms) / 60_000);
  if (min < 1) return t("notif.hace.momento");
  if (min < 60) return t("notif.hace.min", { n: min });
  const horas = Math.floor(min / 60);
  if (horas < 24) return t("notif.hace.horas", { n: horas });
  const dias = Math.floor(horas / 24);
  if (dias < 7) return t("notif.hace.dias", { n: dias });
  return new Date(ms).toLocaleDateString(localeActivo(), { day: "numeric", month: "short", timeZone: "America/Mexico_City" });
}

/** Ícono del tema (la severidad va aparte, en su color y con su palabra). */
const ICONOS: Readonly<Record<(typeof CATEGORIAS)[number], LucideIcon>> = {
  onboarding: Rocket,
  operacion: ClipboardList,
  agentes: Bot,
  aprobaciones: BadgeCheck,
  automatizaciones: Sparkles,
  cobranza: CreditCard,
  fiscal: FileText,
  seguridad: ShieldCheck,
  salud: AlertTriangle,
  cierres: CalendarCheck,
  cfo: LineChart,
};
export function iconoCategoria(categoria: string | null): LucideIcon {
  return ICONOS[categoria as (typeof CATEGORIAS)[number]] ?? ClipboardList;
}

/** Lo que hay al otro lado del enlace: el botón dice a dónde lleva, porque ahí no se resuelve nada. Gana la primera que coincide. */
const DESTINOS = [
  [/[?&]pedido=/, "pedido"],
  [/\/operacion\/agregados/, "agregado"],
  [/\/(pedidos|en-vivo|historial|reparto)\b/, "pedidos"],
  [/\/conversaciones\?ver=llamadas/, "llamadas"],
  [/\/conversaciones\b/, "conversacion"],
  [/\/agentes\/automatizaciones/, "propuesta"],
  [/\/cierres\b/, "cierre"],
  [/\/plan\b|tab=(planes|contratos)/, "plan"],
  [/\/agente-(voz|whatsapp|ajustes)|\/superadmin\/agentes/, "agente"],
  [/\/configuracion\b|\/whatsapp$/, "ajuste"],
  [/\/campanas\b/, "campana"],
  [/\/cfo\b/, "estadisticas"],
  [/\/comandas-pos/, "comanda"],
  [/\/staff\b/, "equipo"],
  [/\/sucursales\b/, "sucursal"],
  [/\/superadmin\/(salud|operacion)/, "tarea"],
  [/\/costos-facturacion/, "costo"],
  [/\/superadmin\/organizaciones/, "cuenta"],
] as const;
export function accionDeEnlace(enlace: string): string {
  return t(`notif.ir.${DESTINOS.find(([re]) => re.test(enlace))?.[1] ?? "abrir"}`);
}

/** Lo crítico sin leer arriba; lo demás, por hora. */
export function ordenarNotificaciones(filas: readonly NotificacionFila[]): NotificacionFila[] {
  const urge = (n: NotificacionFila) => Number(n.severidad === "critica" && n.readAt === null);
  return [...filas].sort((a, b) => urge(b) - urge(a) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
