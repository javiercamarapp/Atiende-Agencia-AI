// Una barra que es el total, partida en lo que pasó. La cifra y el nombre van debajo de cada tramo; si no caben ahí, en renglón con su muestra.
// Si las partes no suman el total no se dibuja nada (`null`): la página deja su lista.
import { useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, CircleAlert } from "lucide-react";

import { cn } from "../lib/utils";
import { useFormatos } from "../i18n/useFormatos";

export type TonoParte = "acento" | "medio" | "suave" | "contorno" | "aviso" | "peligro";
export interface ParteBarra {
  readonly id: string;
  readonly etiqueta: string;
  readonly valor: number;
  readonly tono: TonoParte;
}
export interface BarraPartesProps {
  readonly total: number;
  readonly partes: readonly ParteBarra[];
  /** Raya fina con su nombre arriba (una meta, un tope), en la misma escala del total. */
  readonly marca?: { readonly valor: number; readonly etiqueta: string };
  /** Lo que oye el lector en vez del dibujo. */
  readonly texto: string;
  /** Cómo se escribe cada valor (dinero, por ejemplo). Por omisión, número. */
  readonly formato?: (valor: number) => string;
  /** Crece desde la izquierda. La página lo decide con `useEntradaUnica`. */
  readonly animar?: boolean;
}

const FONDO: Readonly<Record<TonoParte, string>> = {
  acento: "bg-chart-1",
  medio: "bg-chart-2",
  suave: "bg-chart-4",
  contorno: "border border-input bg-card",
  aviso: "bg-warning",
  peligro: "bg-destructive",
};

/** Las partes son del total: ninguna negativa y juntas lo completan (medio centavo de holgura por los decimales). */
export function partesCuadran(total: number, partes: readonly Pick<ParteBarra, "valor">[]): boolean {
  if (!(total > 0) || !Number.isFinite(total) || partes.some((p) => !Number.isFinite(p.valor) || p.valor < 0)) return false;
  return Math.abs(partes.reduce((s, p) => s + p.valor, 0) - total) < 0.005;
}

export function BarraPartes({ total, partes, marca, texto, formato, animar = false }: BarraPartesProps) {
  const f = useFormatos();
  const [caben, setCaben] = useState(true);
  const visibles = partes.filter((p) => p.valor > 0);
  const huella = visibles.map((p) => `${p.valor}${p.etiqueta}`).join("|");
  const lista = useRef<HTMLUListElement>(null);
  // ¿Cada nombre cabe bajo su tramo? Se mide con el ancho real, al cambiar los datos (`huella`) y el tamaño.
  useLayoutEffect(() => {
    const nodo = lista.current;
    if (!nodo || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      const ancho = nodo.clientWidth;
      const nombres = [...nodo.querySelectorAll<HTMLElement>("[data-parte]")];
      setCaben(ancho === 0 || nombres.every((n) => n.offsetWidth + 8 <= (Number(n.dataset.parte) / total) * ancho));
    });
    ro.observe(nodo);
    return () => ro.disconnect();
  }, [total, huella]);

  if (!partesCuadran(total, partes)) return null;
  const escribir = formato ?? ((v: number) => f.numero(v));
  const columnas = visibles.map((p) => `minmax(0, ${p.valor}fr)`).join(" ");
  const x = marca && marca.valor >= 0 && marca.valor <= total ? (marca.valor / total) * 100 : null;

  return (
    <div role="group" aria-label={texto} data-testid="barra-partes" className="min-w-0">
      {x !== null ? (
        <div className="relative h-5">
          <span
            className="absolute bottom-1 max-w-full truncate whitespace-nowrap text-xs leading-none text-muted-foreground"
            style={x > 50 ? { right: `${100 - x}%` } : { left: `${x}%` }}
          >
            {marca!.etiqueta}
          </span>
        </div>
      ) : null}
      <div className="relative" aria-hidden="true">
        <div className={cn("grid h-3 origin-left gap-0.5 overflow-hidden rounded-full", animar && "motion-safe:animate-[ancho_450ms_cubic-bezier(.2,.8,.2,1)_both]")} style={{ gridTemplateColumns: columnas }}>
          {visibles.map((p) => (
            <span key={p.id} data-testid="parte-tramo" data-tono={p.tono} className={cn("first:rounded-l-full last:rounded-r-full", FONDO[p.tono])} />
          ))}
        </div>
        {x !== null ? <i data-testid="parte-marca" className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: `${x}%` }} /> : null}
      </div>
      <ul ref={lista} className={cn("m-0 mt-1.5 list-none p-0", caben ? "grid gap-x-0.5" : "flex flex-wrap gap-x-5 gap-y-1.5")} style={caben ? { gridTemplateColumns: columnas } : undefined}>
        {visibles.map((p) => {
          const Icono = p.tono === "peligro" ? CircleAlert : p.tono === "aviso" ? AlertTriangle : null;
          return (
            <li key={p.id} className="min-w-0">
              <span data-parte={p.valor} className="inline-flex flex-col whitespace-nowrap">
                <b className="text-sm font-semibold leading-tight tabular-nums text-foreground">{escribir(p.valor)}</b>
                <span className={cn("flex items-center gap-1 text-xs", p.tono === "peligro" ? "text-destructive" : p.tono === "aviso" ? "text-warning" : "text-muted-foreground")}>
                  {Icono ? <Icono aria-hidden="true" className="size-3.5 shrink-0" /> : <i aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", FONDO[p.tono])} />}
                  {p.etiqueta}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
