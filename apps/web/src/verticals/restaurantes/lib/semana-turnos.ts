// Los turnos de la semana como tramos para dibujar: quién cubre cada hora, qué día no cubre nadie y qué ratos quedan sueltos. Puro: con test.
import type { TurnoWire } from "./conversaciones-client.ts";

/** Como se lee la semana: lunes primero (0 = domingo en el contrato). */
export const SEMANA = [1, 2, 3, 4, 5, 6, 0] as const;
export type DiaSemana = (typeof SEMANA)[number];
const DIA_MIN = 1440;

export interface Rato {
  readonly desde: number;
  readonly hasta: number;
}

const aMin = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const deMin = (min: number): string => `${String(Math.floor((min % DIA_MIN) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Horas del turno en minutos; si termina antes de empezar, termina al día siguiente. `null` mientras falta una hora. */
export function ratoDe(t: Pick<TurnoWire, "inicia" | "termina">): Rato | null {
  const desde = aMin(t.inicia);
  const hasta = aMin(t.termina);
  if (desde === null || hasta === null || desde === hasta) return null;
  return { desde, hasta: hasta <= desde ? hasta + DIA_MIN : hasta };
}

/** Días sin nadie asignado en ningún turno. */
export function diasSinCubrir(turnos: readonly TurnoWire[]): readonly number[] {
  return SEMANA.filter((d) => !turnos.some((tu) => tu.miembros.length > 0 && tu.dias.includes(d)));
}

/** Las horas que se cubren en la semana: de la primera entrada a la última salida. Lo de fuera no es un hueco, es que no se trabaja. */
export function jornada(turnos: readonly TurnoWire[]): Rato | null {
  const ratos = turnos.flatMap((t) => ratoDe(t) ?? []);
  return ratos.length === 0 ? null : { desde: Math.min(...ratos.map((r) => r.desde)), hasta: Math.max(...ratos.map((r) => r.hasta)) };
}

/** Ratos de la jornada en que ese día no contesta nadie. */
export function huecosDe(turnos: readonly TurnoWire[], dia: number): readonly Rato[] {
  const total = jornada(turnos);
  if (!total) return [];
  const cubiertos = turnos.flatMap((t) => (t.miembros.length > 0 && t.dias.includes(dia) ? (ratoDe(t) ?? []) : [])).sort((a, b) => a.desde - b.desde);
  const huecos: Rato[] = [];
  let desde = total.desde;
  for (const r of cubiertos) {
    if (r.desde > desde) huecos.push({ desde, hasta: r.desde });
    desde = Math.max(desde, r.hasta);
  }
  if (desde < total.hasta) huecos.push({ desde, hasta: total.hasta });
  return huecos;
}

/** El turno que ya tiene esas horas y solo le falta el día: tocar el hueco abre ese, no uno nuevo. */
export function turnoParaHueco(turnos: readonly TurnoWire[], hueco: Rato): number | null {
  const i = turnos.findIndex((t) => {
    const r = ratoDe(t);
    return r !== null && r.desde === hueco.desde && r.hasta === hueco.hasta;
  });
  return i < 0 ? null : i;
}
