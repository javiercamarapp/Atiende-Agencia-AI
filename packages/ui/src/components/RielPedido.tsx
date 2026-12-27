import { X } from "lucide-react";
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { datos } from "../i18n/mensajes/datos.ts";

export interface HitoPedido {
  readonly id: string;
  readonly etiqueta: string;
  /** Hora ya formateada; `null` = no llegó. */
  readonly hora: string | null;
  readonly iso?: string;
  readonly estado: "hecho" | "falta" | "estimado" | "detenido";
  /** Tiempo desde la parada anterior («12 min»), ya formateado. */
  readonly desdeAnterior?: string;
}

/**
 * Paradas del pedido. Punto lleno = ya pasó; hueco = falta o es estimada (y se dice con palabra); con tache = ahí se detuvo.
 * `horizontal` se acomoda en vertical cuando su contenedor es angosto.
 */
export function RielPedido({ hitos, orientacion = "horizontal", aria }: { readonly hitos: readonly HitoPedido[]; readonly orientacion?: "horizontal" | "vertical"; readonly aria: string }) {
  const t = useT(datos);
  return (
    <div className="riel-caja">
      <ol className={cn("at-linea-tiempo riel", orientacion === "horizontal" && "riel-h")} aria-label={aria} data-testid="riel-pedido">
        {hitos.map((h) => (
          <li key={h.id} data-estado={h.estado} data-testid="riel-hito">
            {h.estado === "detenido" ? <X className="riel-x" aria-hidden="true" /> : null}
            <b>{h.etiqueta}</b>
            <span className="riel-hora">
              {h.estado === "estimado" ? `${t("datos.riel.estimada")} ` : null}
              {h.hora === null ? t("datos.riel.sinHora") : <time dateTime={h.iso}>{h.hora}</time>}
            </span>
            {h.desdeAnterior ? <small>{h.desdeAnterior}</small> : null}
            {h.estado === "detenido" ? <span className="sr">{t("datos.riel.detenido")}</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
