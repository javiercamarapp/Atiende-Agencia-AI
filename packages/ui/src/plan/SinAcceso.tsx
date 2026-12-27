// «No tienes permiso» con una salida: el candado, por qué y un solo botón. El permiso lo decide el servidor; esto solo lo dice.
import type { ReactNode } from "react";
import { ImagenPase } from "../components/ImagenPase";

export interface SinAccesoProps {
  readonly titulo: string;
  readonly mensaje: string;
  /** Un botón o enlace: a dónde sí puede ir. */
  readonly accion?: ReactNode;
}

export function SinAcceso({ titulo, mensaje, accion }: SinAccesoProps) {
  return (
    <section role="status" data-testid="sin-acceso" className="mx-auto flex max-w-md flex-col items-center gap-2 px-4 py-10 text-center">
      <ImagenPase nombre="seguridad" tamano={120} />
      <h2 className="m-0 mt-1 font-display text-lg font-semibold text-foreground">{titulo}</h2>
      <p className="m-0 text-sm text-muted-foreground">{mensaje}</p>
      {accion ? <div className="mt-3">{accion}</div> : null}
    </section>
  );
}
