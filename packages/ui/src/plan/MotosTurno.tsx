// Quién puede salir: una moto por repartidor, con las bolsas que lleva a la vista. El estado siempre va escrito.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bike } from "lucide-react";
import { ChevronRight, ShoppingBag } from "../iconos.ts";
import { cn } from "../lib/utils";

export interface MotoTurno {
  readonly id: string;
  readonly nombre: string;
  readonly pedidos: number;
  /** «Libre», «Lleva 2». */
  readonly texto: string;
}
export interface MotosTurnoProps {
  readonly motos: readonly MotoTurno[];
  readonly to: string;
  readonly etiqueta: string;
}

const MAX_BOLSAS = 3;

/** Libres y con menos pedidos primero; a igualdad, por nombre. */
export function ordenarMotos<T extends Pick<MotoTurno, "pedidos" | "nombre">>(motos: readonly T[]): T[] {
  return [...motos].sort((a, b) => a.pedidos - b.pedidos || a.nombre.localeCompare(b.nombre));
}

function Moto({ pedidos }: { readonly pedidos: number }) {
  const [rota, setRota] = useState(false);
  const n = Math.max(0, Math.min(MAX_BOLSAS, pedidos));
  if (rota)
    return (
      <span aria-hidden="true" data-testid="moto-iconos" className="flex h-[50px] w-20 shrink-0 items-center justify-center gap-0.5 rounded-md bg-muted text-foreground min-[861px]:h-[60px] min-[861px]:w-24">
        {n === 0 ? <Bike className="size-5" /> : Array.from({ length: n }, (_, i) => <ShoppingBag key={i} className="size-5" />)}
      </span>
    );
  return <img src={`/mapa/moto-lateral-${n}.webp`} width={96} height={60} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setRota(true)} data-testid="moto-imagen" className="h-[50px] w-20 shrink-0 select-none object-contain min-[861px]:h-[60px] min-[861px]:w-24" />;
}

export function MotosTurno({ motos, to, etiqueta }: MotosTurnoProps) {
  return (
    <ul aria-label={etiqueta} className="m-0 list-none p-0">
      {ordenarMotos(motos).map((m) => (
        <li key={m.id} className="border-b border-border last:border-0">
          <Link to={to} className="-mx-2 flex min-h-16 items-center gap-3 rounded-md px-2 py-1.5 text-foreground hover:bg-muted/60">
            <Moto pedidos={m.pedidos} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{m.nombre}</span>
              <span className={cn("flex items-center gap-1 text-xs", m.pedidos === 0 ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {m.texto}
                {/* A este tamaño las bolsas de la caja apenas se distinguen: se repiten junto al texto. */}
                {Array.from({ length: Math.min(MAX_BOLSAS, m.pedidos) }, (_, i) => (
                  <ShoppingBag key={i} aria-hidden="true" className="size-3.5 text-primary" />
                ))}
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
