// Un pedido como línea de tiempo: lo que lleva contra lo prometido. La raya fina es la hora prometida, en el mismo lugar para todos; pasada la raya, el
// riel llega al borde y el texto dice cuánto. La página decide el tono y escribe los textos; aquí no hay reglas de tiempo.
import type { ComponentType } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CircleAlert } from "../iconos.ts";
import { cn } from "../lib/utils";

export type TonoRiel = "normal" | "aviso" | "peligro";
export interface RielTiempoProps {
  readonly to: string;
  /** «#1003». */
  readonly folio: string;
  readonly nombre: string;
  /** «En camino». */
  readonly estado: string;
  readonly icono: ComponentType<{ className?: string }>;
  /** Transcurrido entre prometido (1 = justo a tiempo). `null` = no se sabe: sin riel, solo texto. */
  readonly fraccion: number | null;
  /** «34 de 65 min». */
  readonly tiempo: string | null;
  /** Quién lo lleva o cómo se entrega. */
  readonly detalle: string;
  /** Con tono: «Va tarde, 5 min de más». Sale con su ícono en lugar del detalle, que pasa junto al estado. */
  readonly aviso?: string | null;
  readonly tono?: TonoRiel;
  /** Todo el renglón en una frase, para el lector. */
  readonly aria: string;
  readonly animar?: boolean;
  /** Lugar en la lista: escalona la entrada. */
  readonly orden?: number;
}

/** Dónde queda la raya de lo prometido. */
const PROMETIDO = 80;
/** Punta del riel, en porcentaje. */
export const puntaDelRiel = (fraccion: number): number => (fraccion > 1 ? 100 : Math.max(0, fraccion) * PROMETIDO);

const LINEA: Readonly<Record<TonoRiel, string>> = { normal: "bg-chart-2", aviso: "bg-warning", peligro: "bg-destructive" };
const CIRCULO: Readonly<Record<TonoRiel, string>> = {
  normal: "border-chart-2 bg-card text-foreground",
  aviso: "border-warning bg-warning-tint text-warning",
  peligro: "border-destructive bg-destructive text-destructive-foreground",
};
const TEXTO: Readonly<Record<TonoRiel, string>> = { normal: "text-muted-foreground", aviso: "font-semibold text-warning", peligro: "font-semibold text-destructive" };

export function RielTiempo({ to, folio, nombre, estado, icono: Icono, fraccion, tiempo, detalle, aviso = null, tono = "normal", aria, animar = false, orden = 0 }: RielTiempoProps) {
  const IconoAviso = tono === "peligro" ? CircleAlert : AlertTriangle;
  const punta = fraccion === null ? null : puntaDelRiel(fraccion);
  const retraso = { animationDelay: `${Math.min(orden, 5) * 40}ms` };
  return (
    <Link
      to={to}
      aria-label={aria}
      data-testid="riel-tiempo"
      data-tono={tono}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-3.5 py-2 text-foreground hover:bg-muted/60 focus-visible:outline-offset-[-2px] min-[861px]:h-14 min-[861px]:grid-cols-[minmax(0,220px)_minmax(0,1fr)_minmax(0,200px)] min-[861px]:gap-x-5 min-[861px]:px-[18px] min-[861px]:py-0"
    >
      <span className="min-w-0 min-[861px]:col-start-1 min-[861px]:row-start-1">
        <span className="block truncate text-sm leading-5">
          <b className="font-bold tabular-nums">{folio}</b> {nombre}
        </span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">{aviso ? `${estado} · ${detalle}` : estado}</span>
      </span>
      <span className="min-w-0 text-right min-[861px]:col-start-3 min-[861px]:row-start-1">
        <span className="block truncate text-sm font-semibold leading-5 tabular-nums">{tiempo ?? " "}</span>
        <span className={cn("flex min-w-0 items-center justify-end gap-1 text-xs leading-4", TEXTO[aviso ? tono : "normal"])}>
          {aviso && tono !== "normal" ? <IconoAviso aria-hidden="true" className="size-3.5 shrink-0" /> : null}
          <span className="truncate">{aviso ?? detalle}</span>
        </span>
      </span>
      {punta === null ? (
        <span className="hidden min-[861px]:col-start-2 min-[861px]:row-start-1 min-[861px]:block" />
      ) : (
        <span aria-hidden="true" data-testid="riel" className="relative col-span-2 block h-7 min-[861px]:col-span-1 min-[861px]:col-start-2 min-[861px]:row-start-1">
          <span className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-muted">
            <span
              data-testid="riel-avance"
              className={cn("absolute inset-y-0 left-0 origin-left rounded-full", LINEA[tono], animar && "motion-safe:animate-[ancho_450ms_cubic-bezier(.2,.8,.2,1)_both]")}
              style={{ width: `${punta}%`, ...(animar ? retraso : {}) }}
            />
          </span>
          <i className="absolute inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground/60" style={{ left: `${PROMETIDO}%` }} />
          <span
            className={cn("absolute top-0 grid size-7 place-items-center rounded-full border-2", CIRCULO[tono], animar && "motion-safe:animate-[fadein_300ms_ease-out_both]")}
            style={{ left: `clamp(0px, calc(${punta}% - 14px), calc(100% - 28px))`, ...(animar ? { animationDelay: `${Math.min(orden, 5) * 40 + 200}ms` } : {}) }}
          >
            <Icono className="size-4" />
          </span>
        </span>
      )}
    </Link>
  );
}
