// Un porcentaje contra su meta, con la meta escrita sobre su marca. Solo el tramo que la rebasa cambia de tono. Sin dato no hay barra.
import { cn } from "../lib/utils";

export interface AvanceMetaProps {
  /** En la misma unidad que `meta` y `max`. `null` = sin dato. */
  readonly valor: number | null;
  readonly max: number;
  readonly meta?: { readonly valor: number; readonly texto: string } | null;
  /** El periodo anterior: raya punteada. */
  readonly antes?: { readonly valor: number; readonly texto: string } | null;
}

export function AvanceMeta({ valor, max, meta = null, antes = null }: AvanceMetaProps) {
  const pct = (v: number) => Math.min(100, Math.max(0, max > 0 ? (v / max) * 100 : 0));
  const tope = meta === null ? valor : valor === null ? null : Math.min(valor, meta.valor);
  const x = meta ? pct(meta.valor) : null;
  return (
    <div aria-hidden="true" data-testid="avance-meta" className={cn("min-w-0", meta && "pt-5")}>
      <div className="relative h-3 rounded-full bg-chart-6/60">
        {valor !== null && tope !== null && tope > 0 ? <i data-testid="avance-barra" className={cn("absolute inset-y-0 left-0 bg-chart-2", meta && valor > meta.valor ? "rounded-l-full" : "rounded-full")} style={{ width: `${pct(tope)}%` }} /> : null}
        {valor !== null && meta && valor > meta.valor ? <i data-testid="avance-exceso" className="absolute inset-y-0 min-w-1 rounded-r-full bg-destructive" style={{ left: `${x}%`, width: `${pct(valor) - x!}%` }} /> : null}
        {antes ? <i title={antes.texto} data-testid="avance-antes" className="absolute -inset-y-0.5 w-0 -translate-x-1/2 border-l-2 border-dashed border-muted-foreground" style={{ left: `${pct(antes.valor)}%` }} /> : null}
        {meta ? (
          <>
            <i data-testid="avance-marca" className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: `${x}%` }} />
            <span className="absolute bottom-full mb-1.5 whitespace-nowrap text-xs leading-none text-muted-foreground" style={x! > 60 ? { right: `${100 - x!}%` } : { left: `${x}%` }}>
              {meta.texto}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}
