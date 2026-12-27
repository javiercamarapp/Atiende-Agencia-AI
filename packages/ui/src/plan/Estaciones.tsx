// Dónde se juntó el trabajo: las estaciones por las que pasa un pedido, unidas por una línea, con una ficha por pedido real. Qué ficha va roja lo dice la página.
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { CircleAlert } from "lucide-react";
import { ImagenPase, type NombreImagenPase } from "../components/ImagenPase";
import { cn } from "../lib/utils";

export interface FichaEstacion {
  readonly id: string;
  readonly tarde: boolean;
}
export interface Estacion {
  readonly id: string;
  readonly etiqueta: string;
  readonly imagen: NombreImagenPase;
  readonly to: string;
  /** `null` = todavía no se sabe (cargando): nunca un cero. */
  readonly fichas: readonly FichaEstacion[] | null;
  /** «1 tarde»; solo si alguna lo está. */
  readonly textoTarde?: string | null;
  /** «Listos: 3 pedidos, 1 tarde». */
  readonly aria: string;
}
export interface EstacionesProps {
  readonly estaciones: readonly Estacion[];
  readonly etiqueta: string;
  readonly animar?: boolean;
}

const MAX_FICHAS = 8;

export function Estaciones({ estaciones, etiqueta, animar = false }: EstacionesProps) {
  // Lo que ya estaba al llegar no se anuncia; un pedido que entra después aparece una vez, en 200 ms.
  const vistas = useRef<Set<string> | null>(null);
  const hayDatos = estaciones.every((e) => e.fichas !== null);
  useEffect(() => {
    if (!hayDatos) return;
    vistas.current ??= new Set();
    for (const e of estaciones) for (const f of e.fichas ?? []) vistas.current.add(f.id);
  });
  return (
    <ol aria-label={etiqueta} data-testid="estaciones" className="m-0 grid list-none grid-cols-2 gap-3 p-0 min-[861px]:grid-cols-4 min-[861px]:gap-0 min-[861px]:rounded-card min-[861px]:border min-[861px]:border-border min-[861px]:bg-card min-[861px]:shadow-card">
      {estaciones.map((e, i) => {
        const n = e.fichas?.length ?? null;
        const tarde = e.fichas?.filter((f) => f.tarde).length ?? 0;
        // Las que van tarde siempre se ven: van primero y no se esconden tras «+4».
        const orden = [...(e.fichas ?? [])].sort((a, b) => Number(b.tarde) - Number(a.tarde));
        const resto = orden.length - MAX_FICHAS;
        return (
          <li key={e.id} data-testid={`estacion-${e.id}`} className="relative min-w-0 max-[860px]:rounded-card max-[860px]:border max-[860px]:border-border max-[860px]:bg-card max-[860px]:shadow-card">
            {i > 0 ? <i aria-hidden="true" className="absolute left-0 top-[68px] hidden h-0.5 w-[clamp(12px,14%,40px)] -translate-x-1/2 rounded-full bg-chart-2 min-[861px]:block" /> : null}
            <Link to={e.to} aria-label={e.aria} className="grid h-full min-h-28 content-center grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_1fr] items-center gap-x-3 rounded-card px-3 py-3 text-foreground hover:bg-muted/60 min-[861px]:h-[168px] min-[861px]:grid-rows-[auto_auto] min-[861px]:content-center min-[861px]:gap-x-4 min-[861px]:px-7">
              <ImagenPase nombre={e.imagen} tamano={96} className={cn("!size-12 min-[861px]:!size-[72px]", n === 0 && "opacity-45")} />
              <span className="min-w-0">
                {n === null ? (
                  <span aria-hidden="true" className="my-1 block h-7 w-9 rounded-md bg-muted motion-safe:animate-pulse" />
                ) : (
                  <b className={cn("block font-display text-[1.75rem] font-semibold leading-8 tabular-nums min-[861px]:text-[2rem] min-[861px]:leading-9", n === 0 && "text-muted-foreground")}>{n}</b>
                )}
                <span className="block truncate text-xs font-semibold leading-4 text-muted-foreground min-[861px]:text-sm">{e.etiqueta}</span>
              </span>
              <span className="col-span-2 mt-2 flex min-[861px]:mt-3 min-h-4 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 self-start">
                {orden.length > 0 ? (
                  <span aria-hidden="true" className="flex flex-wrap items-center gap-1">
                    {orden.slice(0, MAX_FICHAS).map((f, j) => {
                      const nueva = vistas.current !== null && !vistas.current.has(f.id);
                      return (
                        <i
                          key={f.id}
                          data-testid="ficha"
                          data-tarde={f.tarde || undefined}
                          className={cn("size-2.5 rounded-[3px]", f.tarde ? "bg-destructive" : "bg-chart-2", (nueva || animar) && "motion-safe:animate-[casilla_200ms_cubic-bezier(.2,.8,.2,1)_both]")}
                          style={animar && !nueva ? { animationDelay: `${Math.min((i * 2 + j) * 40, 480)}ms` } : undefined}
                        />
                      );
                    })}
                    {resto > 0 ? <span className="text-xs font-semibold leading-none text-muted-foreground">+{resto}</span> : null}
                  </span>
                ) : null}
                {tarde > 0 && e.textoTarde ? (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold leading-4 text-destructive">
                    <CircleAlert aria-hidden="true" className="size-3.5" />
                    {e.textoTarde}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
