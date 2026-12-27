// Un interruptor general con lo que cuelga de él. Al enfocar o señalar uno se marca su rama: se ve qué se apaga antes de apagarlo.
// La pieza no llama al servidor ni pide confirmación: eso sigue en la página.
import { useState } from "react";
import { StatusBadge } from "../components/ui/status-badge";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";

export interface NodoInterruptor {
  readonly id: string;
  readonly nombre: string;
  readonly detenido: boolean;
  /** Motivo con que se detuvo. */
  readonly motivo?: string | null;
  /** Clave técnica, para quien la necesite. */
  readonly clave?: string;
}

export interface TextosArbol {
  readonly activo: string;
  readonly detenido: string;
  readonly porElGeneral: string;
  readonly detener: string;
  readonly reactivar: string;
}

export interface ArbolInterruptoresProps {
  readonly general: NodoInterruptor;
  readonly hijos: readonly NodoInterruptor[];
  readonly textos: TextosArbol;
  /** Lo que se lee bajo el general: «Detiene los 13 de abajo». */
  readonly alcance: string;
  readonly alCambiar: (id: string, detener: boolean) => void;
}

const SUAVE = "motion-safe:transition-[opacity,background-color] motion-safe:duration-[160ms]";

export function ArbolInterruptores({ general, hijos, textos, alcance, alCambiar }: ArbolInterruptoresProps) {
  const [senalado, setSenalado] = useState<string | null>(null);
  const indice = hijos.findIndex((h) => h.id === senalado);
  const todos = senalado === general.id;

  const senalar = (id: string) => ({
    onMouseEnter: () => setSenalado(id),
    onMouseLeave: () => setSenalado(null),
    onFocus: () => setSenalado(id),
    onBlur: () => setSenalado(null),
  });
  const boton = (n: NodoInterruptor) => {
    const verbo = n.detenido ? textos.reactivar : textos.detener;
    return (
      <Button variant={n.detenido ? "default" : "outline"} size="sm" className="shrink-0 max-md:min-h-11" aria-label={`${verbo}: ${n.nombre}`} onClick={() => alCambiar(n.id, !n.detenido)}>
        {verbo}
      </Button>
    );
  };
  const estado = (n: NodoInterruptor, heredado: boolean) =>
    n.detenido ? <StatusBadge tone="danger" className="shrink-0">{textos.detenido}</StatusBadge> : heredado ? null : <span className="shrink-0 text-xs text-muted-foreground">{textos.activo}</span>;

  return (
    <section className="card p-[18px]" data-testid="arbol-interruptores" aria-label={general.nombre}>
      <div className="flex items-center gap-3 pb-3" {...senalar(general.id)}>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-base font-semibold text-foreground" title={general.clave}>{general.nombre}</h3>
          <p className="m-0 text-xs text-muted-foreground">{general.detenido && general.motivo ? general.motivo : alcance}</p>
        </div>
        {estado(general, false)}
        {boton(general)}
      </div>
      <ul className="m-0 list-none p-0">
        {hijos.map((h, i) => {
          const marcado = todos || i === indice;
          const tronco = todos || (indice >= 0 && i <= indice);
          const linea = (en: boolean) => cn("absolute", SUAVE, en ? "bg-chart-1" : general.detenido ? "bg-chart-4" : "bg-chart-6");
          const heredado = general.detenido && !h.detenido;
          return (
            <li key={h.id} data-marcado={marcado || undefined} className="relative flex min-h-12 items-center gap-3 py-1.5 pl-8" {...senalar(h.id)}>
              <span aria-hidden="true" className={cn(linea(tronco), "left-2 top-0 h-1/2 w-0.5")} />
              {i < hijos.length - 1 ? <span aria-hidden="true" className={cn(linea(todos || (indice >= 0 && i < indice)), "bottom-0 left-2 h-1/2 w-0.5")} /> : null}
              <span aria-hidden="true" className={cn(linea(marcado), "left-2 top-1/2 h-0.5 w-4")} />
              <div className="min-w-0 flex-1">
                <p className="m-0 text-ui font-medium text-foreground" title={h.clave}>{h.nombre}</p>
                {h.detenido && h.motivo ? <p className="m-0 text-xs text-muted-foreground">{h.motivo}</p> : heredado ? <p className="m-0 text-xs text-muted-foreground">{textos.porElGeneral}</p> : null}
              </div>
              {estado(h, heredado)}
              {boton(h)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
