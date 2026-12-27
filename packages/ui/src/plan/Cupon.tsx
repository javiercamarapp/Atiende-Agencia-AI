// Un cupón: a la izquierda el talón con lo que descuenta y su código, el borde perforado, y a la derecha lo que la página ponga.
// Apagado (vencido, desactivado) pierde el acento. En la columna de un diálogo va de pie; en el teléfono, acostado.
import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export interface CuponProps {
  /** «10 %», «$50.00», «2x1»: ya escrito. */
  readonly valor: string;
  /** Vacío = todavía no se escribe. */
  readonly codigo: string;
  readonly apagado?: boolean;
  /** De pie desde 768 px: para la columna de 220 px de `FormDialog`. */
  readonly dePie?: boolean;
  readonly children?: ReactNode;
}

const MUESCAS_DERECHA = "radial-gradient(circle 5px at 100% 50%, transparent 97%, #000) 0 0 / 100% 16px repeat-y";
const MUESCAS_ABAJO = "radial-gradient(circle 5px at 50% 100%, transparent 97%, #000) 0 0 / 16px 100% repeat-x";

export function Cupon({ valor, codigo, apagado = false, dePie = false, children }: CuponProps) {
  return (
    <div data-testid="cupon-dibujo" data-apagado={apagado || undefined} className={cn("flex min-w-0 overflow-hidden rounded-card border border-border bg-card shadow-sm", dePie && "md:flex-col")}>
      <div
        className={cn(
          "grid w-[120px] shrink-0 content-center justify-items-center gap-1.5 px-2 py-4 text-center [mask:var(--muescas)] [-webkit-mask:var(--muescas)]",
          apagado ? "bg-canvas" : "bg-primary-soft",
          dePie && "max-md:py-2 md:w-full md:[mask:var(--muescas-abajo)] md:[-webkit-mask:var(--muescas-abajo)]",
        )}
        style={{ ["--muescas" as string]: MUESCAS_DERECHA, ["--muescas-abajo" as string]: MUESCAS_ABAJO }}
      >
        <b className={cn("max-w-full break-words font-display font-semibold leading-none tracking-[-.6px]", valor.length > 6 ? "text-xl" : "text-[28px]", apagado ? "text-muted-foreground" : "text-primary-ink")}>{valor}</b>
        <code className={cn("max-w-full break-all font-sans text-xs font-semibold tracking-wide", apagado ? "text-muted-foreground" : "text-foreground")}>{codigo}</code>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
