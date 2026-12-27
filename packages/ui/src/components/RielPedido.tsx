import type { CSSProperties } from "react";
import { ShoppingBag, X } from "lucide-react";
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
 * Paradas del pedido. Lo que falta no lleva hora ni la reclama; lo que pasó y no la guardó va con «—» (y «sin hora» para el lector). Punto lleno = ya pasó; hueco = falta o es estimada (y se dice con palabra); con tache = ahí se detuvo.
 * Con `bolsa`, la bolsa del pedido va en la última parada que de verdad pasó; al abrir (o al avanzar) llega ahí desde la anterior.
 * `horizontal` se acomoda en vertical cuando su contenedor es angosto.
 */
export function RielPedido({ hitos, orientacion = "horizontal", bolsa = false, aria }: { readonly hitos: readonly HitoPedido[]; readonly orientacion?: "horizontal" | "vertical"; readonly bolsa?: boolean; readonly aria: string }) {
  const t = useT(datos);
  // Detenido: el pedido ya no va a ningún lado, no hay bolsa que mover.
  const aqui = bolsa && !hitos.some((h) => h.estado === "detenido") ? hitos.reduce((u, h, i) => (h.estado === "hecho" ? i : u), -1) : -1;
  return (
    <div className="riel-caja">
      <ol className={cn("at-linea-tiempo riel", orientacion === "horizontal" && "riel-h", bolsa && "con-bolsa")} style={{ "--paradas": hitos.length } as CSSProperties} aria-label={aria} data-testid="riel-pedido">
        {hitos.map((h, i) => (
          <li key={h.id} data-estado={h.estado} data-testid="riel-hito">
            {i === aqui ? (
              <span key={h.id} className="riel-bolsa" data-testid="riel-bolsa" data-desde={i === 0 ? "inicio" : "anterior"} aria-hidden="true">
                <ShoppingBag />
              </span>
            ) : null}
            {h.estado === "detenido" ? <X className="riel-x" aria-hidden="true" /> : null}
            <b>{h.etiqueta}</b>
            {h.hora !== null ? (
              <span className="riel-hora">
                {h.estado === "estimado" ? `${t("datos.riel.estimada")} ` : null}
                <time dateTime={h.iso}>{h.hora}</time>
              </span>
            ) : h.estado === "hecho" ? (
              <span className="riel-hora">
                <span aria-hidden="true">—</span>
                <span className="sr">{t("datos.riel.sinHora")}</span>
              </span>
            ) : h.estado === "falta" ? (
              <span className="sr">{t("datos.riel.falta")}</span>
            ) : null}
            {h.desdeAnterior ? <small>{h.desdeAnterior}</small> : null}
            {h.estado === "detenido" ? <span className="sr">{t("datos.riel.detenido")}</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
