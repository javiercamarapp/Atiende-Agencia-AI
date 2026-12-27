import { cn } from "../lib/utils";

/** Cifra de una celda con su barra de 4 px debajo, para comparar renglones. Sin dato: «—» y sin barra; un cero real se escribe, sin barra. */
export function CeldaConBarra({ valor, max, texto, resaltada = false }: { readonly valor: number | null; readonly max: number; readonly texto: string; readonly resaltada?: boolean }) {
  if (valor === null || !Number.isFinite(valor)) return <span data-testid="celda-con-barra">—</span>;
  const pct = max > 0 ? Math.min(100, Math.max(0, (valor / max) * 100)) : 0;
  return (
    <span className={cn("celda-barra", resaltada && "on")} data-testid="celda-con-barra">
      <span>{texto}</span>
      {pct > 0 ? (
        <span className="celda-barra-t" aria-hidden="true">
          <i style={{ width: `${pct.toFixed(1)}%` }} />
        </span>
      ) : null}
    </span>
  );
}
