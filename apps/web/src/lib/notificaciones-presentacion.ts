// Textos y estilos de la pagina de notificaciones. Las categorias son las del catalogo compartido
// (`CATEGORIAS_NOTIFICACION` de @atiende/db); `apps/web/tests/notificaciones-presentacion.spec.ts` falla si
// el catalogo agrega una categoria sin su rotulo aqui.
import { etiquetasTraducidas, localeActivo, traductorActivo } from "@atiende/ui";
import { notif } from "@atiende/ui/i18n/notif";
import type { NotificacionSeveridad } from "./notificaciones-client.ts";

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
