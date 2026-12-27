// Barra de 12 px junto al nombre, a la misma escala que las de sus vecinas, con una raya fina donde estaba antes. Sin dato no hay barra.
import { cn } from "../lib/utils";

export interface BarraConMarcaProps {
  readonly valor: number | null;
  readonly max: number;
  /** El periodo con el que se compara; `null` = no se puede comparar y no se dibuja. */
  readonly antes?: number | null;
  readonly resaltada?: boolean;
  /** Título de la raya («Antes: $56,700»). */
  readonly textoAntes?: string;
}

const pct = (v: number, max: number) => `${Math.min(100, Math.max(0, (v / max) * 100)).toFixed(2)}%`;

export function BarraConMarca({ valor, max, antes = null, resaltada = false, textoAntes }: BarraConMarcaProps) {
  if (valor === null || !(max > 0)) return null;
  return (
    <span aria-hidden="true" data-testid="barra-con-marca" className="relative block h-3 min-w-24">
      <i className={cn("absolute inset-y-0 left-0 rounded-full", resaltada ? "bg-chart-1" : "bg-chart-2")} style={{ width: pct(valor, max) }} />
      {antes !== null && antes > 0 ? <i data-testid="barra-antes" title={textoAntes} className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: pct(antes, max) }} /> : null}
    </span>
  );
}
