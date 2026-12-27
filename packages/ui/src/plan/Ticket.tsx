// Un pedido ya guardado, como ticket: lo que se pidió y su total, leídos del servidor. No suma ni deduce nada: los importes llegan escritos.
import { useEffect, useRef } from "react";
import { cn } from "../lib/utils";

export interface RenglonTicket {
  readonly id: string;
  readonly cantidad: number;
  readonly nombre: string;
  readonly importe: string;
}
export interface TicketProps {
  readonly titulo: string;
  readonly renglones: readonly RenglonTicket[];
  readonly total: { readonly etiqueta: string; readonly valor: string };
  readonly nota?: string;
  /** Baja 24 px al llegar. La página lo pide solo la primera vez que aparece ese pedido. */
  readonly animar?: boolean;
  readonly className?: string;
}

export function Ticket({ titulo, renglones, total, nota, animar = false, className }: TicketProps) {
  const caja = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!animar || typeof window.matchMedia !== "function" || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    caja.current?.animate?.([{ transform: "translateY(-24px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 400, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [animar]);
  return (
    <section ref={caja} aria-label={titulo} data-testid="ticket" className={cn("w-full rounded-xl border border-border bg-card p-4 text-sm shadow-card", className)}>
      <h2 className="m-0 text-sm font-semibold text-foreground">{titulo}</h2>
      {renglones.length > 0 ? (
        <ul className="m-0 mt-2 list-none p-0">
          {renglones.map((r) => (
            <li key={r.id} className="flex items-baseline gap-2 py-1">
              <span className="w-6 shrink-0 font-semibold tabular-nums text-muted-foreground">{r.cantidad}</span>
              <span className="min-w-0 flex-1 break-words text-foreground">{r.nombre}</span>
              <span className="shrink-0 tabular-nums text-foreground">{r.importe}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="m-0 mt-2 flex items-baseline justify-between gap-3 border-t-2 border-dashed border-line2 pt-3">
        <span className="font-semibold text-foreground">{total.etiqueta}</span>
        <span className="text-2xl font-semibold tabular-nums text-foreground">{total.valor}</span>
      </p>
      {nota ? <p className="m-0 mt-2 text-xs text-muted-foreground">{nota}</p> : null}
    </section>
  );
}
