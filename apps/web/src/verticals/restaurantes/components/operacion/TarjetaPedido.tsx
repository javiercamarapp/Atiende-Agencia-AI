// Tarjeta de un pedido de la cola movil del encargado (PLAN-PANEL-OPERADOR §5.4-A). Presentacional: no hace red; recibe la accion ya
// resuelta por el servidor (`accionesDisponibles`). Boton grande >= 56 dp (h-14), desactivado tras el primer toque.
import { Button, ComandaPapel, StatusBadge, formatMoney, useT } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesOperacion } from "@atiende/ui/i18n/restaurantes/operacion";
import type { TarjetaPedido as TarjetaPedidoDato } from "@atiende/domain-restaurantes/operacion";
import { MessageSquareOff } from "lucide-react";
import { AlertTriangle, Clock, Home, Store } from "@atiende/ui/iconos";
import { Link } from "react-router-dom";
import { horaEsMx } from "../../../../lib/formato-fecha.ts";
import { ETIQUETA_ACCION, accionPrincipal, etiquetaOrigen, renglonesDe } from "../../lib/operacion-presentacion.ts";
import { ETIQUETA_SEMAFORO, semaforoPedido, textoMinutos } from "../../lib/semaforo.ts";

const TONO = { verde: "normal", amarillo: "aviso", rojo: "tarde" } as const;

export interface TarjetaPedidoProps {
  readonly pedido: TarjetaPedidoDato;
  /** Minutos ya ajustados al reloj de este telefono. */
  readonly minutos: number;
  readonly ocupado: boolean;
  /** Pedido nuevo que aun no se ha tocado (suena la alerta): borde fijo, sin parpadeo. */
  readonly sinReconocer: boolean;
  readonly alAccion: (pedido: TarjetaPedidoDato, accion: "aceptar" | "listo" | "entregar") => void;
  readonly alReconocer: (pedido: TarjetaPedidoDato) => void;
  /** Ruta de Viajes para los domicilios listos (el despacho se hace alli, con chofer). */
  readonly rutaViajes: string;
}

export function TarjetaPedido({ pedido, minutos, ocupado, sinReconocer, alAccion, alReconocer, rutaViajes }: TarjetaPedidoProps) {
  const t = useT(restaurantesComun, restaurantesOperacion);
  const semaforo = semaforoPedido(pedido.estado, pedido.canal, minutos);
  const accion = accionPrincipal(pedido);
  const listoDomicilio = pedido.canal === "domicilio" && pedido.estado === "preparando" && pedido.listoAt !== null;
  const domicilio = pedido.canal === "domicilio";
  const Canal = domicilio ? Home : Store;
  const Reloj = semaforo === "rojo" ? AlertTriangle : Clock;
  const prefijo = pedido.estado === "pending" ? t("restaurantes.operacion.tarjeta.esperando") : pedido.estado === "en_camino" ? t("restaurantes.operacion.tarjeta.enCamino") : null;
  return (
    <div data-testid={`tarjeta-pedido-${pedido.numero}`} data-semaforo={semaforo} onClick={sinReconocer ? () => alReconocer(pedido) : undefined}>
      <ComandaPapel
        titulo={`#${pedido.numero}`}
        sub={`${pedido.clienteNombre} · ${horaEsMx(pedido.creadoEn)}`}
        tiempo={textoMinutos(minutos)}
        tiempoNota={
          <>
            <Reloj aria-hidden="true" />
            {[prefijo, ETIQUETA_SEMAFORO[semaforo]].filter(Boolean).join(" · ")}
          </>
        }
        tono={TONO[semaforo]}
        renglones={renglonesDe(pedido.resumenItems)}
        renglonesAria={t("restaurantes.operacion.tarjeta.productosAria", { numero: String(pedido.numero) })}
        marcada={sinReconocer}
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="neutral" dot={false} className="text-sm">
            <Canal className="size-4" aria-hidden="true" />
            {t(domicilio ? "restaurantes.canal.domicilio" : "restaurantes.canal.recoger")}
          </StatusBadge>
          <span className="text-sm text-muted-foreground">{etiquetaOrigen(pedido.origen)}</span>
          <span className="ml-auto text-base font-semibold tabular-nums text-foreground">${formatMoney(pedido.total)}</span>
          {pedido.sinAviso && (
            <StatusBadge tone="warning" dot={false} className="text-sm">
              <MessageSquareOff className="size-4" aria-hidden="true" />
              {t("restaurantes.operacion.tarjeta.sinAviso")}
            </StatusBadge>
          )}
        </div>
        {accion && accion !== "salio" && (
          <Button
            type="button"
            className="mt-3 h-14 w-full text-lg"
            disabled={ocupado}
            loading={ocupado}
            aria-label={t("restaurantes.operacion.tarjeta.accionAria", { accion: ETIQUETA_ACCION[accion] ?? accion, numero: String(pedido.numero) })}
            onClick={(e) => {
              e.stopPropagation();
              alAccion(pedido, accion);
            }}
          >
            {ETIQUETA_ACCION[accion]}
          </Button>
        )}
        {(accion === "salio" || listoDomicilio) && (
          <Button asChild className="mt-3 h-14 w-full text-lg" variant="outline">
            <Link to={rutaViajes} aria-label={t("restaurantes.operacion.tarjeta.despacharAria", { numero: String(pedido.numero) })}>
              {t("restaurantes.operacion.tarjeta.despachar")}
            </Link>
          </Button>
        )}
      </ComandaPapel>
    </div>
  );
}
