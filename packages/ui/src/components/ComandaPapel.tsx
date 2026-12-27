import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export interface RenglonComanda {
  readonly cantidad?: string;
  readonly texto: string;
  readonly nota?: string;
}

export interface ComandaPapelProps {
  readonly titulo: ReactNode;
  readonly sub?: ReactNode;
  /** El dato principal: cuánto lleva. Se lee a un metro. */
  readonly tiempo: string;
  /** Qué significa ese tiempo («A tiempo», «Atrasado»). El color nunca va solo. */
  readonly tiempoNota: ReactNode;
  readonly tono?: "normal" | "aviso" | "tarde";
  readonly renglones: readonly RenglonComanda[];
  readonly renglonesAria?: string;
  /** Pedido nuevo que nadie ha tocado. */
  readonly marcada?: boolean;
  readonly children?: ReactNode;
}

/** Comanda de papel: folio y tiempo en grande, renglones de cocina y, debajo del corte, lo demás. */
export function ComandaPapel({ titulo, sub, tiempo, tiempoNota, tono = "normal", renglones, renglonesAria, marcada = false, children }: ComandaPapelProps) {
  return (
    <div className={cn("comanda-papel", marcada && "marcada")} data-tono={tono}>
      <div className="comanda-h">
      <div className="comanda-c">
        <div className="min-w-0">
          <h3>{titulo}</h3>
          {sub ? <p className="comanda-s">{sub}</p> : null}
        </div>
        <p className="comanda-t">
          <b>{tiempo}</b>
          <span>{tiempoNota}</span>
        </p>
      </div>
      <ul className="comanda-r" aria-label={renglonesAria}>
        {renglones.map((r, i) => (
          <li key={i}>
            {r.cantidad ? <b>{r.cantidad}</b> : null}
            <span>
              {r.texto}
              {r.nota ? <small>{r.nota}</small> : null}
            </span>
          </li>
        ))}
      </ul>
      {children ? <div className="comanda-p">{children}</div> : null}
      </div>
    </div>
  );
}
