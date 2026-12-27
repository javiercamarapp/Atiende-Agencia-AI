// Cuánto lleva esperando alguien, alrededor del ícono de su canal: el arco se llena con los minutos y su color es el nivel que decidió el servidor.
// Es un dibujo: los minutos y el aviso van escritos al lado. Sin minutos o sin tope no hay arco, solo el ícono.
import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export type NivelEspera = 0 | 1 | 2;
export interface ArcoEsperaProps {
  readonly minutos: number | null;
  /** Minutos con los que el arco se completa (cuando se avisa a administración). */
  readonly tope: number | null;
  readonly nivel: NivelEspera;
  readonly icono: ReactNode;
}

const TRAZO: Readonly<Record<NivelEspera, string>> = { 0: "stroke-chart-1", 1: "stroke-warning", 2: "stroke-destructive" };
const RADIO = 18.5;
const VUELTA = 2 * Math.PI * RADIO;

/** De 0 a 1; `null` si no hay con qué medir. */
export function parteEspera(minutos: number | null, tope: number | null): number | null {
  if (minutos === null || tope === null || !Number.isFinite(minutos) || !(tope > 0) || minutos < 0) return null;
  return Math.min(1, minutos / tope);
}

export function ArcoEspera({ minutos, tope, nivel, icono }: ArcoEsperaProps) {
  const parte = parteEspera(minutos, tope);
  return (
    <span aria-hidden="true" data-testid="arco-espera" data-nivel={parte === null ? undefined : nivel} className="relative grid size-10 shrink-0 place-items-center">
      {parte !== null ? (
        <svg viewBox="0 0 40 40" className="absolute inset-0 size-10 -rotate-90" fill="none" strokeWidth={3}>
          <circle cx={20} cy={20} r={RADIO} className="stroke-chart-6" />
          <circle data-testid="arco-lleno" cx={20} cy={20} r={RADIO} strokeLinecap="round" className={TRAZO[nivel]} strokeDasharray={`${Math.max(parte * VUELTA, 0.01)} ${VUELTA}`} />
        </svg>
      ) : null}
      <span className={cn("grid place-items-center text-primary [&_svg]:size-[17px]", parte === null ? "size-10 rounded-full bg-primary-soft" : "size-8 rounded-full bg-primary-soft")}>{icono}</span>
    </span>
  );
}
