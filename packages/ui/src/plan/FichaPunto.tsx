// Ficha chica junto a un punto de un dibujo SVG medido 1:1. Se coloca en las coordenadas del dibujo; no tapa el punto ni recibe toques.
import type { ReactNode } from "react";

export function FichaPunto({ x, y, izq, ancho, alto, children }: { readonly x: number; readonly y: number; /** A la izquierda del punto en vez de a la derecha. */ readonly izq: boolean; readonly ancho: number; readonly alto: number; readonly children: ReactNode }) {
  return (
    <div
      data-testid="ficha-punto"
      className="pointer-events-none absolute z-[2] flex max-w-56 -translate-y-1/2 items-center gap-2 rounded-field border border-border bg-card py-1.5 pl-1.5 pr-3 shadow-elevated"
      style={{ top: `${(y / alto) * 100}%`, ...(izq ? { right: `calc(${((ancho - x) / ancho) * 100}% + 14px)` } : { left: `calc(${(x / ancho) * 100}% + 14px)` }) }}
    >
      {children}
    </div>
  );
}
