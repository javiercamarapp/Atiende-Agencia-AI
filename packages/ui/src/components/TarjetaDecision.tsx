import * as React from "react";
import { Button } from "./ui/button";

export interface AccionDecision {
  readonly texto: string;
  /** Nombre accesible completo; empieza con `texto` («Aprobar: Avisar retraso del pedido #1003»). */
  readonly aria?: string;
  readonly onClick: () => void;
  readonly deshabilitada?: boolean;
}

export interface TarjetaDecisionProps {
  /** Qué clase de decisión es («Aviso de retraso», «Campaña»). */
  readonly tipo: string;
  readonly titulo: string;
  /** El dato que la sostiene. */
  readonly evidencia?: React.ReactNode;
  /** Texto que se enviaría, tal cual llegó. */
  readonly mensaje?: string;
  readonly nota?: React.ReactNode;
  /** Foto real de lo que se decide (56 px). Nunca un render. */
  readonly foto?: React.ReactNode;
  readonly rechazar?: AccionDecision;
  readonly aprobar?: AccionDecision;
  readonly ocupado?: boolean;
}

/** Pregunta, prueba y acción en el mismo lugar. No confirma ni llama al servidor: eso sigue en la página. */
export function TarjetaDecision({ tipo, titulo, evidencia, mensaje, nota, foto, rechazar, aprobar, ocupado = false }: TarjetaDecisionProps) {
  const id = React.useId();
  return (
    <article className="card decision" aria-labelledby={id} aria-busy={ocupado || undefined} data-testid="tarjeta-decision">
      <div className={foto ? "flex items-center gap-3" : undefined}>
        {foto}
        <div className="min-w-0">
          <p className="decision-tipo">{tipo}</p>
          <h3 id={id}>{titulo}</h3>
        </div>
      </div>
      {evidencia ? <div className="decision-ev">{evidencia}</div> : null}
      {mensaje ? <p className="decision-msj">{mensaje}</p> : null}
      {nota ? <div className="decision-nota">{nota}</div> : null}
      {rechazar || aprobar ? (
        <div className="decision-a">
          {rechazar ? (
            <Button type="button" variant="outline" disabled={ocupado || rechazar.deshabilitada} aria-label={rechazar.aria} aria-describedby={rechazar.aria ? undefined : id} onClick={rechazar.onClick}>
              {rechazar.texto}
            </Button>
          ) : null}
          {aprobar ? (
            <Button type="button" className="max-[700px]:!flex-[1.5_1_0]" disabled={ocupado || aprobar.deshabilitada} aria-label={aprobar.aria} aria-describedby={aprobar.aria ? undefined : id} onClick={aprobar.onClick}>
              {aprobar.texto}
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
