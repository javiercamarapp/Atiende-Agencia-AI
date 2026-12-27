// Funciones puras del Resumen de restaurantes (saludo en la zona de la sucursal, delta honesto, fecha de la
// ultima conversacion). Aparte de Dashboard.tsx para probarlas sin DOM.
import { localeActivo, traductorActivo } from "@atiende/ui";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";

const tr = traductorActivo(restaurantesResumen);
/** Misma forma que el `delta` de `StatCard` (@atiende/ui no exporta el tipo por nombre). */
export interface DeltaKpi {
  readonly pct: number;
  readonly bueno: boolean;
}

/** Hora local (0-23) de `fecha` en la zona IANA `zona`; sin zona valida cae a la del navegador. */
export function horaEnZona(fecha: Date, zona: string | null): number {
  if (zona) {
    try {
      const h = new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        hourCycle: "h23",
        timeZone: zona,
      })
        .formatToParts(fecha)
        .find((p) => p.type === "hour")?.value;
      const n = h === undefined ? NaN : Number(h);
      if (Number.isInteger(n) && n >= 0 && n <= 23) return n;
    } catch {
      // zona invalida: se usa la del navegador
    }
  }
  return fecha.getHours();
}

/** "Buenos dias" / "Buenas tardes" / "Buenas noches" (en el idioma activo) segun la hora de la SUCURSAL (misma regla que `saludoPorHora`). */
export function saludoEnZona(fecha: Date, zona: string | null): string {
  const hora = horaEnZona(fecha, zona);
  if (hora >= 5 && hora < 12) return tr("restaurantes.resumen.saludo.manana");
  if (hora >= 12 && hora < 20) return tr("restaurantes.resumen.saludo.tarde");
  return tr("restaurantes.resumen.saludo.noche");
}

/** Variacion contra el periodo anterior: `null` = no hay base (la tarjeta dice "sin periodo comparable"), nunca un 0 % inventado. */
export function deltaDe(pct: number | null | undefined): DeltaKpi | null {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  return { pct: Math.round(pct * 10) / 10, bueno: pct >= 0 };
}

/** Sin numero conectado y con mas de una semana sin ventas, comparar contra el periodo anterior mide que falta conectar la cuenta, no que el negocio cayo. */
export function comparacionEnganosa(whatsappConectado: boolean | undefined, ultimaVenta: string | null | undefined, hoy: string): boolean {
  if (whatsappConectado !== false || !ultimaVenta) return false;
  return Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${ultimaVenta}T00:00:00Z`) > 7 * 86_400_000;
}

/** "2 oct, 14:05" en la zona de la sucursal (locale activo: es-MX / en-US); fecha invalida = null (no se pinta nada). */
export function cuandoEnZona(iso: string, zona: string | null): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const opciones: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  };
  try {
    return new Intl.DateTimeFormat(
      localeActivo(),
      zona ? { ...opciones, timeZone: zona } : opciones,
    ).format(d);
  } catch {
    return new Intl.DateTimeFormat(localeActivo(), opciones).format(d);
  }
}

/** La actividad mas reciente (ISO) de una lista, sin asumir el orden del servidor. */
export function actividadMasReciente(
  items: readonly { readonly actividadEn: string }[],
): string | null {
  let mejor: { iso: string; t: number } | null = null;
  for (const it of items) {
    const t = Date.parse(it.actividadEn);
    if (Number.isNaN(t)) continue;
    if (mejor === null || t > mejor.t) mejor = { iso: it.actividadEn, t };
  }
  return mejor?.iso ?? null;
}

/** «miércoles 23 de diciembre» en la zona de la sucursal. */
export function fechaLarga(zona: string | null): string {
  const o: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" };
  try {
    return new Intl.DateTimeFormat(localeActivo(), zona ? { ...o, timeZone: zona } : o).format(new Date());
  } catch {
    return new Intl.DateTimeFormat(localeActivo(), o).format(new Date());
  }
}
