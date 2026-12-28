// Tarjeta contenedora de una grafica (Likida `ChartCard`): titulo de 15 px que envuelve a dos
// lineas antes de recortar, subtitulo, accion opcional (p. ej. `GlobalFilter`) y un alto minimo por tamano.
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { Card } from "./ui/card";

const ALTURA_TAMANO = { S: 100, M: 130, L: 200, XL: 280 } as const;
export type ChartCardTamano = keyof typeof ALTURA_TAMANO;

export interface ChartCardProps {
  readonly titulo: string;
  readonly subtitulo?: string;
  readonly tamano?: ChartCardTamano;
  /** Variante "soft": fondo `--canvas` y sin sombra, para piezas secundarias que no compiten con la dominante. */
  readonly soft?: boolean;
  readonly accion?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}

export function ChartCard({ titulo, subtitulo, tamano = "M", soft = false, accion, children, className }: ChartCardProps) {
  return (
    <Card data-testid="chart-card" data-cuerpo="" className={cn("sube p-[18px]", soft && "soft", className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-40">
          <h3 className="sec-t line-clamp-2">{titulo}</h3>
          {subtitulo && <p className="mt-0.5 text-xs text-muted-foreground">{subtitulo}</p>}
        </div>
        {accion ? <div className="max-w-full shrink-0">{accion}</div> : null}
      </div>
      <div style={{ minHeight: ALTURA_TAMANO[tamano] }}>{children}</div>
    </Card>
  );
}
