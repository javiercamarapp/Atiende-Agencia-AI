// Renglón de la bandeja de Órdenes: quién, qué estado, cuánto y UNA acción principal a la vista (la que sigue en el flujo). Lo demás
// —incidencia, ticket, historial, cancelar— vive en «Más». Las transiciones ofrecidas son las de la máquina de estados real.
import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Bike, CheckCircle2, Ellipsis, Eye, History, Printer, ShoppingBag, Truck, X } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Selector, StatusBadge, cn, statusTone, useT } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { fechaCortaHoraEsMx, hora24EsMx } from "../../../../lib/formato-fecha.ts";
import { idCortoPedido, nextStatusesForCanal, ORDER_STATUS_LABELS } from "../../lib/orders-client.ts";
import type { OrderStatus, OrderSummary, RepartidorSugerido } from "../../lib/orders-client.ts";
import { ETIQUETA_ESTADO_COMANDA, TONO_ESTADO_COMANDA, etiquetaInsigniaPedido } from "../../lib/pos-comandas-client.ts";
import type { EstadoComandaWire } from "../../lib/pos-comandas-client.ts";
import type { RepartidorMember } from "../../lib/staff-client.ts";
import { ORDER_STATUS_TONES } from "../../lib/status-tones.ts";
import { montoFila } from "./formato.ts";

/** Un pedido en camino esta «demorado» cuando ya paso su hora estimada de llegada (no es un estado guardado: se calcula). */
export function esDemorado(order: Pick<OrderSummary, "status" | "estimatedDeliveryAt">, ahoraMs: number): boolean {
  return order.status === "en_camino" && !!order.estimatedDeliveryAt && Date.parse(order.estimatedDeliveryAt) < ahoraMs;
}

export interface FilaPedidoProps {
  readonly order: OrderSummary;
  readonly vista: "recibidas" | "enviadas";
  readonly seleccionado: boolean;
  readonly ahoraMs: number;
  readonly orgSlug: string;
  readonly repartidores: readonly RepartidorMember[] | null;
  readonly sugerido?: RepartidorSugerido | undefined;
  readonly comandaEstado?: EstadoComandaWire | undefined;
  readonly impreso: boolean;
  /** Hay una llamada en curso sobre este pedido (cambio de estado o asignacion). */
  readonly ocupado: boolean;
  readonly sinAviso: boolean;
  readonly onSinAviso: (sinAviso: boolean) => void;
  readonly onAbrir: (order: OrderSummary) => void;
  readonly onMarcar: (order: OrderSummary, status: OrderStatus) => void;
  readonly onIncidencia: (order: OrderSummary) => void;
  readonly onCancelar: (order: OrderSummary) => void;
  /** Elige repartidor: en `preparando` asigna Y pasa a en camino (Confirmar envio); en `pending` solo asigna. */
  readonly onDespachar: (order: OrderSummary, repartidorId: string) => Promise<boolean>;
  readonly onImprimir: (order: OrderSummary) => void;
  readonly onVistaPrevia: (order: OrderSummary) => void;
  readonly onHistorial: (order: OrderSummary) => void;
}

export function FilaPedido(props: FilaPedidoProps) {
  const t = useT(restaurantesComun, restaurantesPedidos);
  const { order, vista, seleccionado, ahoraMs, repartidores, sugerido, comandaEstado, ocupado } = props;
  const [asignando, setAsignando] = useState(false);
  const [elegido, setElegido] = useState("");
  const proximos = nextStatusesForCanal(order.status, order.canal);
  const puedeDespachar = order.canal !== "recoger" && (order.status === "pending" || order.status === "preparando");
  // Transiciones que NO son despacho, incidencia ni cancelacion (esas tienen su propio boton): «Marcar Preparando», «Marcar Listo para recoger»…
  const marcas = proximos.filter((s) => s !== "en_camino" && s !== "cancelado" && s !== "problema");
  const repartidor = order.assignedRepartidorId ? repartidores?.find((r) => r.id === order.assignedRepartidorId) : undefined;
  const demorado = esDemorado(order, ahoraMs);
  const etiquetaConfirmar = t(order.status === "preparando" ? "restaurantes.pedidos.fila.confirmarEnvio" : "restaurantes.pedidos.fila.asignar");

  const alAsignar = (): void => {
    setElegido(order.assignedRepartidorId ?? sugerido?.repartidorId ?? "");
    setAsignando(true);
  };
  const alConfirmar = async (): Promise<void> => {
    if (!elegido) return;
    if (await props.onDespachar(order, elegido)) setAsignando(false);
  };
  const detener = (e: { stopPropagation: () => void }): void => e.stopPropagation();

  const llega = order.estimatedDeliveryAt ? t(demorado ? "restaurantes.pedidos.fila.demorado" : "restaurantes.pedidos.fila.llega", { hora: hora24EsMx(order.estimatedDeliveryAt) }) : null;
  const Icono = order.canal === "recoger" ? ShoppingBag : Bike;
  const imprimir = t(props.impreso ? "restaurantes.pedidos.fila.reimprimirTicket" : "restaurantes.pedidos.fila.imprimirTicket");
  const [principal, ...otras] = marcas;

  return (
    <div onClick={() => props.onAbrir(order)} data-testid={`pedido-${order.id}`} data-seleccionado={seleccionado ? "true" : "false"} className={cn("ped cursor-pointer", seleccionado && "bg-primary-soft/60")}>
      <span className="ico" aria-hidden="true">
        <Icono />
      </span>
      <div className="min-w-0">
        <div className="ped-t">
          <button type="button" onClick={(e) => { detener(e); props.onAbrir(order); }} className="max-w-full truncate text-left hover:underline" aria-label={t("restaurantes.pedidos.fila.abrir", { cliente: order.customerName })}>
            {order.customerName}
          </button>
          <StatusBadge tone={statusTone(ORDER_STATUS_TONES, order.status)} data-testid={`estado-${order.id}`}>
            {ORDER_STATUS_LABELS[order.status]}
          </StatusBadge>
          {comandaEstado ? (
            <Link to={`/restaurantes/${props.orgSlug}/comandas-pos`} onClick={detener} title={t("restaurantes.pedidos.fila.comandaPos", { estado: ETIQUETA_ESTADO_COMANDA[comandaEstado] })} data-testid={`comanda-pos-${order.id}`}>
              <StatusBadge tone={TONO_ESTADO_COMANDA[comandaEstado]}>{etiquetaInsigniaPedido(comandaEstado)}</StatusBadge>
            </Link>
          ) : null}
        </div>
        <div className="ped-s">
          <span>
            {t("restaurantes.pedidos.fila.pedido", { id: idCortoPedido(order.id) })}
            {order.orderNumber != null ? ` · ${t("restaurantes.pedidos.fila.venta")} ${String(order.orderNumber).padStart(4, "0")}` : ""}
          </span>
          {order.canal ? <span data-testid={`canal-${order.id}`}>{t(order.canal === "recoger" ? "restaurantes.canal.recoger" : "restaurantes.canal.domicilio")}</span> : null}
          {order.customerAddress ? <span className="max-w-full truncate">{order.customerAddress}</span> : null}
          {order.branch ? <span>{order.branch}</span> : null}
          {order.horaRecogida ? <span data-testid={`recoger-${order.id}`}>{t("restaurantes.pedidos.fila.recogeA", { hora: hora24EsMx(order.horaRecogida) })}</span> : null}
          {vista === "enviadas" || repartidor ? <span>{repartidor?.fullName || repartidor?.email || t("restaurantes.repartidor")}</span> : null}
          {vista === "enviadas" && llega ? (
            <span className={demorado ? "font-semibold text-destructive" : undefined} data-testid={`eta-${order.id}`}>
              {llega}
            </span>
          ) : null}
        </div>
        {order.incidentNote ? (
          <p className="flex items-center gap-1 text-xs text-destructive">
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            {order.incidentNote}
          </p>
        ) : null}
      </div>
      <div className="ped-a" onClick={detener}>
        <div className="ped-m">
          <b className="num">{montoFila(order.total)}</b>
          <span>{fechaCortaHoraEsMx(order.createdAt)}</span>
        </div>
        {asignando ? (
          <>
            <Selector
              id={`repartidor-${order.id}`}
              aria-label={t("restaurantes.pedidos.fila.elegirRepartidor")}
              size="sm"
              value={elegido}
              placeholder={t(repartidores && repartidores.length === 0 ? "restaurantes.pedidos.fila.sinRepartidores" : "restaurantes.pedidos.fila.elegirRepartidor")}
              disabled={ocupado || !repartidores || repartidores.length === 0}
              onValueChange={setElegido}
              wrapperClassName="w-[190px]"
            >
              {repartidores?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.fullName || r.email}
                </option>
              ))}
            </Selector>
            <Button type="button" size="sm" loading={ocupado} disabled={ocupado || !elegido} onClick={() => void alConfirmar()} iconLeft={<Truck aria-hidden="true" />}>
              {etiquetaConfirmar}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={ocupado} onClick={() => setAsignando(false)}>
              {t("restaurantes.cancelar")}
            </Button>
            {sugerido && !order.assignedRepartidorId ? (
              <span className="muted sm" data-testid={`sugerido-${order.id}`}>
                {t("restaurantes.pedidos.fila.sugerido", { nombre: sugerido.nombre })}
              </span>
            ) : null}
          </>
        ) : (
          <>
            {vista === "enviadas" && proximos.includes("entregado") ? (
              <Button type="button" size="sm" loading={ocupado} disabled={ocupado} onClick={() => props.onMarcar(order, "entregado")} iconLeft={<CheckCircle2 aria-hidden="true" />}>
                {t("restaurantes.pedidos.fila.marcarEntregado")}
              </Button>
            ) : null}
            {vista === "recibidas" && puedeDespachar ? (
              <Button type="button" size="sm" variant={order.status === "preparando" ? "default" : "outline"} disabled={ocupado} onClick={alAsignar} iconLeft={<Bike aria-hidden="true" />}>
                {t("restaurantes.pedidos.fila.asignarRepartidor")}
              </Button>
            ) : null}
            {vista === "recibidas" && principal ? (
              <Button type="button" size="sm" variant={puedeDespachar && order.status === "preparando" ? "outline" : "default"} loading={ocupado} disabled={ocupado} onClick={() => props.onMarcar(order, principal)}>
                {t("restaurantes.pedidos.fila.marcar", { estado: ORDER_STATUS_LABELS[principal] })}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="icon-sm" variant="outline" aria-label={t("restaurantes.pedidos.fila.mas", { cliente: order.customerName })}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[250px]">
                {vista === "recibidas"
                  ? otras.map((s) => (
                      <DropdownMenuItem key={s} disabled={ocupado} onSelect={() => props.onMarcar(order, s)}>
                        <CheckCircle2 aria-hidden="true" />
                        {t("restaurantes.pedidos.fila.marcar", { estado: ORDER_STATUS_LABELS[s] })}
                      </DropdownMenuItem>
                    ))
                  : null}
                <DropdownMenuItem onSelect={() => props.onImprimir(order)}>
                  <Printer aria-hidden="true" />
                  {imprimir}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => props.onVistaPrevia(order)}>
                  <Eye aria-hidden="true" />
                  {t("restaurantes.pedidos.fila.vistaPreviaTicket")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => props.onHistorial(order)}>
                  <History aria-hidden="true" />
                  {t("restaurantes.pedidos.fila.historialPedido")}
                </DropdownMenuItem>
                {proximos.includes("listo_para_recoger") ? (
                  <DropdownMenuCheckboxItem checked={!props.sinAviso} onCheckedChange={(v) => props.onSinAviso(v !== true)}>
                    {t("restaurantes.pedidos.fila.avisarListo")}
                  </DropdownMenuCheckboxItem>
                ) : null}
                {proximos.includes("problema") || proximos.includes("cancelado") ? <DropdownMenuSeparator /> : null}
                {proximos.includes("problema") ? (
                  <DropdownMenuItem disabled={ocupado} onSelect={() => props.onIncidencia(order)}>
                    <AlertTriangle aria-hidden="true" />
                    {t("restaurantes.pedidos.fila.incidencia")}
                  </DropdownMenuItem>
                ) : null}
                {proximos.includes("cancelado") ? (
                  <DropdownMenuItem disabled={ocupado} className="text-destructive" onSelect={() => props.onCancelar(order)}>
                    <X aria-hidden="true" />
                    {t("restaurantes.pedidos.fila.cancelarPedido")}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
    </div>
  );
}
