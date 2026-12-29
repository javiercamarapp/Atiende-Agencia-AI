// Lo cobrado contra lo que dicen el cierre y el punto de venta, un día: barras de 10 px a la misma escala. Si coinciden, los bordes quedan alineados;
// si no, el tramo que falta o sobra va rayado y el veredicto lo escribe la página. Sin registro del otro lado no hay barra: hay un texto.
import { TriangleAlert } from "../iconos.ts";
import { cn } from "../lib/utils";

export interface FilaCuadre {
  readonly id: string;
  readonly etiqueta: string;
  /** `null` = no hay registro: se escribe `texto` y no se dibuja nada. */
  readonly valor: number | null;
  readonly texto: string;
  /** Junto a la cifra: «Cuadra», «$1,385.00 de más». */
  readonly veredicto?: string;
  /** Una diferencia que pide revisión (ámbar, con ícono). Sin esto es solo «distinto». */
  readonly alerta?: boolean;
}
export interface CuadreDiaProps {
  /** Lo cobrado: la vara con la que se mide lo demás. */
  readonly base: FilaCuadre & { readonly valor: number };
  readonly contra: readonly FilaCuadre[];
}

const RAYA = (color: string) => `repeating-linear-gradient(135deg, hsl(var(${color})) 0 2px, transparent 2px 5px)`;

export function CuadreDia({ base, contra }: CuadreDiaProps) {
  const max = Math.max(base.valor, ...contra.map((c) => c.valor ?? 0), 1);
  const pct = (v: number) => `${((Math.max(0, v) / max) * 100).toFixed(2)}%`;
  return (
    <div data-testid="cuadre-dia" className="grid min-w-0 gap-1.5">
      {[base, ...contra].map((f, i) => {
        const igual = Math.min(f.valor ?? 0, base.valor);
        const dif = f.valor === null ? 0 : Math.abs(f.valor - base.valor);
        return (
          <div key={f.id} data-testid="cuadre-fila" data-fila={f.id} className="grid min-w-0 grid-cols-[6.25rem_minmax(0,1fr)_5rem] items-center gap-x-3 text-xs sm:grid-cols-[6.25rem_minmax(0,1fr)_5.5rem_13rem]">
            <span className="text-muted-foreground">{f.etiqueta}</span>
            {f.valor === null ? (
              <span className="col-span-2 text-muted-foreground sm:col-span-3">{f.texto}</span>
            ) : (
              <>
                <span aria-hidden="true" className="relative block h-2.5">
                  <i data-testid="cuadre-barra" className={cn("absolute inset-y-0 left-0", dif > 0 ? "rounded-l-full" : "rounded-full", i === 0 ? "bg-chart-1" : "bg-chart-2")} style={{ width: pct(igual) }} />
                  {i > 0 && dif > 0 ? (
                    <i
                      data-testid="cuadre-diferencia"
                      className={cn("absolute inset-y-0 min-w-1 rounded-r-full border border-l-0", f.alerta ? "border-warning" : "border-chart-2")}
                      style={{ left: pct(igual), width: pct(dif), backgroundImage: RAYA(f.alerta ? "--warning" : "--chart-2") }}
                    />
                  ) : null}
                </span>
                <span className="text-right font-semibold tabular-nums text-foreground">{f.texto}</span>
                {f.veredicto ? (
                  <span className={cn("col-span-2 col-start-2 flex items-center gap-1 sm:col-span-1 sm:col-start-4", f.alerta ? "font-semibold text-warning" : "text-muted-foreground")}>
                    {f.alerta ? <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                    {f.veredicto}
                  </span>
                ) : null}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
