// Cuentas de calendario sobre textos «aaaa-mm-dd» y «aaaa-mm», siempre en UTC: así un día no se corre por el huso horario del equipo.
export interface RangoFechas {
  readonly desde: string;
  readonly hasta: string;
}

const dos = (n: number) => String(n).padStart(2, "0");
const aTexto = (d: Date) => `${String(d.getUTCFullYear()).padStart(4, "0")}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}`;

/** Mediodía UTC de ese día (o del día 1 de un mes); `null` si el texto no es una fecha que exista. */
export function aDia(texto: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(texto ?? "");
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3] ?? "01"}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || aTexto(d).slice(0, texto!.length) !== texto ? null : d;
}

/** Hoy en el equipo de la persona, «aaaa-mm-dd». */
export function hoyLocal(ahora = new Date()): string {
  return `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}`;
}

export function sumarDias(dia: string, n: number): string {
  const d = aDia(dia)!;
  d.setUTCDate(d.getUTCDate() + n);
  return aTexto(d);
}

/** Suma meses a un «aaaa-mm» o a un «aaaa-mm-dd»; el 31 cae en el último día del mes que llega. */
export function sumarMeses(texto: string, n: number): string {
  const d = aDia(texto)!;
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  if (texto.length === 7) return aTexto(d).slice(0, 7);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return aTexto(d);
}

/** Días desde el lunes (0 = lunes), como en los mapas por día y hora. */
export function diaSemana(dia: string): number {
  return (aDia(dia)!.getUTCDay() + 6) % 7;
}

/** Semanas de lunes a domingo del mes; `null` donde no hay día de ese mes. */
export function semanasDelMes(mes: string): readonly (readonly (string | null)[])[] {
  const dias: (string | null)[] = Array.from({ length: diaSemana(`${mes}-01`) }, () => null);
  for (let d = `${mes}-01`; d.startsWith(mes); d = sumarDias(d, 1)) dias.push(d);
  while (dias.length % 7) dias.push(null);
  return Array.from({ length: dias.length / 7 }, (_, i) => dias.slice(i * 7, i * 7 + 7));
}

/** Los textos «aaaa-mm-dd» y «aaaa-mm» se ordenan solos. */
export function acotar(v: string, min?: string | undefined, max?: string | undefined): string {
  if (min && v < min) return min;
  return max && v > max ? max : v;
}

export const fuera = (v: string, min?: string | undefined, max?: string | undefined): boolean => Boolean((min && v < min) || (max && v > max));
