// Dos números a la misma escala: lo de ahora y contra qué se mide. Los textos llegan escritos por la página.
import { cn } from "../lib/utils";

export interface ParBarrasProps {
  /** De arriba abajo: lo de ahora y contra qué se mide. */
  readonly filas: readonly { readonly id: string; readonly etiqueta: string; readonly valor: number; readonly texto: string; readonly acento?: boolean }[];
}

/** La prueba de una comparación: cada número con su barra, a la misma escala. Un cero se escribe y no dibuja barra. */
export function ParBarras({ filas }: ParBarrasProps) {
  const max = Math.max(...filas.map((f) => f.valor), 0);
  return (
    <dl data-testid="par-barras" className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
      {filas.map((f) => (
        <div key={f.id} className="contents">
          <dt className={cn("text-xs", f.acento ? "font-semibold text-foreground" : "text-muted-foreground")}>{f.etiqueta}</dt>
          <dd className="m-0 flex min-w-0 items-center gap-2">
            {max > 0 && f.valor > 0 ? <i aria-hidden="true" data-testid="par-barra" className={cn("block h-2.5 shrink-0 rounded-full", f.acento ? "bg-chart-1" : "bg-chart-4")} style={{ width: `calc((100% - 5.5rem) * ${(f.valor / max).toFixed(4)})` }} /> : null}
            <span className={cn("whitespace-nowrap text-xs tabular-nums", f.acento ? "font-semibold text-foreground" : "text-muted-foreground")}>{f.texto}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
