// Las bitacoras de la consola se leen por dia: clave local «AAAA-MM-DD», su titulo y la hora de cada renglon, en el idioma activo.
import { localeActivo } from "@atiende/ui";

export function diaDeMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function tituloDia(dia: string): string {
  const [a = 0, m = 1, d = 1] = dia.split("-").map(Number);
  return new Date(a, m - 1, d).toLocaleDateString(localeActivo(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export const horaDe = (ms: number): string => new Date(ms).toLocaleTimeString(localeActivo(), { hour: "numeric", minute: "2-digit" });

/** Junta los elementos SEGUIDOS con la misma clave (no reordena ni junta lo que esta separado). */
export function agruparSeguidos<T>(filas: readonly T[], clave: (f: T) => string): readonly (readonly T[])[] {
  const grupos: T[][] = [];
  let previa: string | undefined;
  for (const f of filas) {
    const k = clave(f);
    if (k === previa) grupos[grupos.length - 1]!.push(f);
    else grupos.push([f]);
    previa = k;
  }
  return grupos;
}
