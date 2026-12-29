import * as React from "react";
import { ChevronDown } from "../iconos.ts";
import { cn } from "../lib/utils";

type IconType = React.ComponentType<{ className?: string; strokeWidth?: number | string }>;

export interface PlegadoProps {
  readonly titulo: string;
  readonly cuenta?: number;
  /** Valor actual del ajuste; `null` = sin dato. Con `valor` o `falta` se pinta como renglón de ajuste. */
  readonly valor?: string | null;
  /** Lo que falta capturar: sale en ámbar, con palabra. */
  readonly falta?: string;
  readonly icono?: IconType;
  /** Cómo empieza; si la página lo cambia después, el plegado lo sigue. */
  readonly abierto?: boolean;
  readonly alCambiar?: (abierto: boolean) => void;
  readonly children: React.ReactNode;
}

/** Lo secundario, a un toque y con su nombre. El contenido queda montado al cerrar: un formulario a medias no se pierde. */
export function Plegado({ titulo, cuenta, valor, falta, icono: Icono, abierto = false, alCambiar, children }: PlegadoProps) {
  const id = React.useId();
  const [estado, setEstado] = React.useState(abierto);
  const [previo, setPrevio] = React.useState(abierto);
  if (previo !== abierto) {
    setPrevio(abierto);
    setEstado(abierto);
  }
  const ajuste = valor !== undefined || falta !== undefined;
  const alternar = () => {
    setEstado(!estado);
    alCambiar?.(!estado);
  };
  return (
    <div className={cn("plegado", ajuste && "plegado-ajuste")} data-testid="plegado" data-abierto={estado || undefined}>
      <h3>
        <button type="button" aria-expanded={estado} aria-controls={id} onClick={alternar}>
          {Icono ? <Icono className="plegado-i" aria-hidden="true" /> : null}
          <span className="plegado-t">{titulo}</span>
          {cuenta !== undefined ? <span className="plegado-n">{cuenta}</span> : null}
          {falta !== undefined ? <span className="badge b-alerta">{falta}</span> : valor !== undefined ? <span className="plegado-v">{valor ?? "—"}</span> : null}
          <ChevronDown className="plegado-c" aria-hidden="true" />
        </button>
      </h3>
      <div id={id} hidden={!estado} className="plegado-b">
        {children}
      </div>
    </div>
  );
}
