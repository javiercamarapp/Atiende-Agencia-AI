// Desde y hasta cuando cuenta «hoy» en una sucursal, con su zona horaria y su horario. Mismo corte que Estadisticas (`dia_negocio`): si cierra a la 1:00,
// lo que entra a las 00:30 sigue siendo del dia anterior.
import { resolverZonaHorariaNegocio } from "@atiende/core-tenancy";
import { componentesLocales, corteDiaNegocioMinutos, diaDeNegocio, fechaSiguiente } from "../horarios.ts";
import type { HorarioSucursal } from "../horarios.ts";

/** Instante UTC de `fecha` (YYYY-MM-DD) a los `minutos` del reloj local de `zona`. Dos pasadas bastan para cruzar un cambio de horario. */
export function instanteLocal(fecha: string, minutos: number, zona: string): Date {
  const pared = Date.parse(`${fecha}T00:00:00Z`) + minutos * 60_000;
  const partes = new Intl.DateTimeFormat("en-US", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const desfase = (ms: number): number => {
    const p = Object.fromEntries(partes.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
    return Date.UTC(p["year"]!, p["month"]! - 1, p["day"]!, p["hour"]!, p["minute"]!, p["second"]!) - Math.floor(ms / 1000) * 1000;
  };
  const primera = pared - desfase(pared);
  return new Date(pared - desfase(primera));
}

const aMinutos = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export interface CorteOperacion {
  readonly desde: Date;
  readonly hasta: Date;
}

/** `dia`: todo el dia de negocio. `actual`: el turno abierto (o el ultimo que empezo hoy); sin horario configurado, igual que `dia`. */
export function corteDeTurno(turno: "actual" | "dia", ahora: Date, zonaHoraria: string | null | undefined, horario: HorarioSucursal | null): CorteOperacion {
  const zona = resolverZonaHorariaNegocio(zonaHoraria);
  const corte = corteDiaNegocioMinutos(horario);
  const fecha = diaDeNegocio(ahora, zona, horario);
  const dia: CorteOperacion = { desde: instanteLocal(fecha, corte, zona), hasta: instanteLocal(fechaSiguiente(fecha), corte, zona) };
  if (turno === "dia" || !horario) return dia;
  const diaSemana = componentesLocales(new Date(instanteLocal(fecha, 12 * 60, zona)), zona).dia;
  const empezados = horario
    .filter((t) => t.dias.includes(diaSemana))
    .map((t) => {
      const abre = aMinutos(t.abre);
      const cierra = aMinutos(t.cierra);
      return { desde: instanteLocal(fecha, abre, zona), hasta: instanteLocal(fecha, cierra <= abre ? cierra + 24 * 60 : cierra, zona) };
    })
    .filter((t) => t.desde.getTime() <= ahora.getTime())
    .sort((a, b) => b.desde.getTime() - a.desde.getTime());
  return empezados[0] ?? dia;
}
