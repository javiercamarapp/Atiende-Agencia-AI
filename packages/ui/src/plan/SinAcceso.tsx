// «No tienes permiso» con una salida: el candado, por qué y un solo botón. El permiso lo decide el servidor; esto solo lo dice.
import type { ReactNode } from "react";
import { ImagenPase } from "../components/ImagenPase";

export interface SinAccesoProps {
  readonly titulo: string;
  readonly mensaje: string;
  /** Un botón o enlace: a dónde sí puede ir. */
  readonly accion?: ReactNode;
  /** 1 cuando ocupa la pantalla entera y no hay otro título encima. */
  readonly nivel?: 1 | 2;
}

export function SinAcceso({ titulo, mensaje, accion, nivel = 2 }: SinAccesoProps) {
  const clase = "m-0 text-[15px] font-semibold text-foreground";
  return (
    <section role="status" data-testid="sin-acceso" className="vacio-box">
      <ImagenPase nombre="seguridad" tamano={96} />
      {nivel === 1 ? (
        // Nivel 1 sin `<h1>`: el marco toma el `<h1>` como nombre de la pantalla, y este dice por qué no se abre.
        <div role="heading" aria-level={1} className={clase}>
          {titulo}
        </div>
      ) : (
        <h2 className={clase}>{titulo}</h2>
      )}
      <p className="m-0 max-w-md text-ui">{mensaje}</p>
      {accion ? <div className="mt-2">{accion}</div> : null}
    </section>
  );
}
