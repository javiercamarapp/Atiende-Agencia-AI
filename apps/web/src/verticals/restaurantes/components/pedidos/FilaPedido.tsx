// Renglón de la bandeja de Órdenes: quién, qué estado, cuánto y UNA acción principal a la vista (la que sigue en el flujo). Lo demás
// —incidencia, ticket, historial, cancelar— vive en «Más». Las transiciones ofrecidas son las de la máquina de estados real.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bike, ChefHat, History } from "lucide-react";
import { AlertTriangle, CheckCircle2, Clock, Ellipsis, Eye, Printer, Truck, X } from "@atiende/ui/iconos";
import { Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Selector, StatusBadge, cn, statusTone, useT } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { fechaCortaHoraEsMx, fechaHoraEsMx, horaEsMx } from "../../../../lib/formato-fecha.ts";
import { idCortoPedido, nextStatusesForCanal, ORDER_STATUS_LABELS } from "../../lib/orders-client.ts";
import type { OrderStatus, OrderSummary, RepartidorSugerido } from "../../lib/orders-client.ts";
import { ETIQUETA_ESTADO_COMANDA, etiquetaInsigniaPedido } from "../../lib/pos-comandas-client.ts";
import type { EstadoComandaWire } from "../../lib/pos-comandas-client.ts";
import type { RepartidorMember } from "../../lib/staff-client.ts";
import { ORDER_STATUS_TONES } from "../../lib/status-tones.ts";
import { ETIQUETA_SEMAFORO } from "../../lib/semaforo.ts";
import { FotoPedido } from "./FotoPedido.tsx";
import { esDeOtroDia, montoFila, resumenProductos, tiempoDePedido } from "./formato.ts";
import { BotonesTransferencia, InsigniaTransferencia, transferenciaPorRevisar } from "./Transferencia.tsx";
import type { DecisionTransferencia } from "./Transferencia.tsx";

/** Un pedido en camino esta «demorado» cuando ya paso su hora estimada de llegada (no es un estado guardado: se calcula). */
export function esDemorado(order: Pick<OrderSummary, "status" | "estimatedDeliveryAt">, ahoraMs: number): boolean {
  return order.status === "en_camino" && !!order.estimatedDeliveryAt && Date.parse(order.estimatedDeliveryAt) < ahoraMs;
}

export interface FilaPedidoProps {
  readonly order: OrderSummary;
  readonly vista: "recibidas" | "enviadas";
  readonly seleccionado: boolean;
  readonly ahoraMs: number;
  /** Fotos del catálogo por id de producto. */
  readonly fotos: Readonly<Record<string, string>>;
  readonly orgSlug: string;
  /** Sucursal en la que está la persona: el renglón solo nombra la suya cuando es otra. */
  readonly nombreSucursal?: string | undefined;
  readonly repartidores: readonly RepartidorMember[] | null;
  readonly sugerido?: RepartidorSugerido | undefined;
  readonly comandaEstado?: EstadoComandaWire | undefined;
  readonly impreso: boolean;
  /** Permisos del perfil operativo; ausente = puede. */
  readonly operador?: { readonly despachar: boolean; readonly cancelar: boolean } | undefined;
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
  /** «Listo» a domicilio: cocina terminó y falta que salga. */
  readonly onListo: (order: OrderSummary) => void;
  /** En la lista de transferencias por verificar, los botones de la fila son esa decisión. */
  readonly revisandoTransferencias: boolean;
  readonly onTransferencia: (order: OrderSummary, estado: DecisionTransferencia) => void;
  readonly onImprimir: (order: OrderSummary) => void;
  readonly onVistaPrevia: (order: OrderSummary) => void;
  readonly onHistorial: (order: OrderSummary) => void;
}

export function FilaPedido(props: FilaPedidoProps) {
  const t = useT(restaurantesComun, restaurantesPedidos);
  const { order, vista, seleccionado, ahoraMs, repartidores, sugerido, comandaEstado, ocupado } = props;
  const [asignando, setAsignando] = useState(false);
  const [elegido, setElegido] = useState("");
  // Lo que el servidor le rechazaría a un cajero no se ofrece (misma regla que `accionDeCambio` en la API).
  const conDespacho = props.operador?.despachar !== false;
  const conCancelacion = props.operador?.cancelar !== false;
  const proximos = nextStatusesForCanal(order.status, order.canal).filter((s) => {
    if (s === "cancelado" || s === "no_recogido") return conCancelacion;
    return conDespacho || !(s === "en_camino" || s === "entregado" || s === "completado" || order.status === "entregado");
  });
  const puedeDespachar = conDespacho && order.canal !== "recoger" && (order.status === "pending" || order.status === "preparando");
  // Transiciones que NO son despacho, incidencia ni cancelacion (esas tienen su propio boton): «Marcar Preparando», «Marcar Listo para recoger»…
  const marcas = proximos.filter((s) => s !== "en_camino" && s !== "cancelado" && s !== "problema");
  const repartidor = order.assignedRepartidorId ? repartidores?.find((r) => r.id === order.assignedRepartidorId) : undefined;
  const demorado = esDemorado(order, ahoraMs);
  // De otro día: su fecha, en gris. «Hace 87 días» en rojo entre los de hoy escondía lo urgente.
  const { texto: haceCuanto, semaforo } = esDeOtroDia(order, ahoraMs) ? { texto: fechaCortaHoraEsMx(order.promovidoAt ?? order.createdAt), semaforo: null } : tiempoDePedido(order, ahoraMs);
  const productos = resumenProductos(order.items);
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

  const llega = order.estimatedDeliveryAt ? t(demorado ? "restaurantes.pedidos.fila.demorado" : "restaurantes.pedidos.fila.llega", { hora: horaEsMx(order.estimatedDeliveryAt) }) : null;
  const imprimir = t(props.impreso ? "restaurantes.pedidos.fila.reimprimirTicket" : "restaurantes.pedidos.fila.imprimirTicket");
  const [principal, ...otras] = marcas;
  // El estado visible no cambia: «Listo» solo guarda la hora en que cocina terminó un pedido a domicilio.
  const puedeListo = vista === "recibidas" && order.canal === "domicilio" && order.status === "preparando" && !order.listoAt;

  return (
    <div onClick={() => props.onAbrir(order)} data-testid={`pedido-${order.id}`} data-seleccionado={seleccionado ? "true" : "false"} className={cn("ped cursor-pointer", seleccionado && "bg-primary-soft/60")}>
      <span className="max-[860px]:self-start max-[860px]:pt-1">
        <FotoPedido items={order.items} canal={order.canal} fotos={props.fotos} />
      </span>
      <div className="min-w-0">
        <div className="ped-t">
          <button type="button" onClick={(e) => { detener(e); props.onAbrir(order); }} className="max-w-full truncate text-left hover:underline [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:py-3" aria-label={t("restaurantes.pedidos.fila.abrir", { cliente: order.customerName })}>
            {order.customerName}
          </button>
          <StatusBadge tone={statusTone(ORDER_STATUS_TONES, order.status)} data-testid={`estado-${order.id}`}>
            {ORDER_STATUS_LABELS[order.status]}
          </StatusBadge>
          <InsigniaTransferencia order={order} />
          {order.envio?.porRevisar && (
            <StatusBadge tone="warning" data-testid={`envio-por-revisar-${order.id}`}>
              {t("restaurantes.pedidos.fila.envioPorRevisar")}
            </StatusBadge>
          )}
          {comandaEstado ? (
            <Link to={`/restaurantes/${props.orgSlug}/comandas-pos`} onClick={detener} className="toque inline-flex min-h-6 items-center" title={t("restaurantes.pedidos.fila.comandaPos", { estado: ETIQUETA_ESTADO_COMANDA[comandaEstado] })} data-testid={`comanda-pos-${order.id}`}>
              <StatusBadge tone={comandaEstado === "fallida" ? "danger" : "neutral"} dot={comandaEstado === "fallida"}>{etiquetaInsigniaPedido(comandaEstado)}</StatusBadge>
            </Link>
          ) : null}
        </div>
        {productos ? <p className="truncate text-ui text-foreground" title={productos} data-testid={`productos-${order.id}`}>{productos}</p> : null}
        <div className="ped-s">
          <span>
            {/* El folio es lo que la gente dice en voz alta; el id corto solo sale cuando el pedido no tiene folio. */}
            {order.orderNumber != null ? `${t("restaurantes.pedidos.fila.venta")} ${String(order.orderNumber).padStart(4, "0")}` : t("restaurantes.pedidos.fila.pedido", { id: idCortoPedido(order.id) })}
          </span>
          {order.canal ? <span data-testid={`canal-${order.id}`}>{t(order.canal === "recoger" ? "restaurantes.canal.recoger" : "restaurantes.canal.domicilio")}</span> : null}
          {order.customerAddress ? <span className="max-w-full truncate">{order.customerAddress}</span> : null}
          {order.branch && order.branch !== props.nombreSucursal ? <span>{order.branch}</span> : null}
          {order.horaRecogida ? <span data-testid={`recoger-${order.id}`}>{t("restaurantes.pedidos.fila.recogeA", { hora: horaEsMx(order.horaRecogida) })}</span> : null}
          {order.listoAt && order.status === "preparando" ? (
            <span className="font-semibold text-success" data-testid={`listo-${order.id}`}>
              {t("restaurantes.pedidos.fila.listoDesde", { hora: horaEsMx(order.listoAt) })}
            </span>
          ) : null}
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
        <div className="ped-m max-[860px]:mr-0 max-[860px]:flex max-[860px]:w-full max-[860px]:items-baseline max-[860px]:justify-between">
          <b className="tabular-nums">{montoFila(order.total)}</b>
          <span title={fechaHoraEsMx(order.createdAt)} data-testid={`hace-${order.id}`} data-semaforo={semaforo ?? undefined} className={cn("inline-flex items-center gap-1 whitespace-nowrap tabular-nums", semaforo === "rojo" ? "font-semibold !text-destructive" : semaforo === "amarillo" && "font-semibold !text-warning")}>
            {semaforo === "rojo" ? <AlertTriangle className="size-3.5" aria-hidden="true" /> : semaforo === "amarillo" ? <Clock className="size-3.5" aria-hidden="true" /> : null}
            {haceCuanto}
            {semaforo === "rojo" || semaforo === "amarillo" ? <span className="sr-only"> · {ETIQUETA_SEMAFORO[semaforo]}</span> : null}
          </span>
        </div>
        {/* Ancho fijo en escritorio: con uno o dos botones, los montos de todas las filas quedan en la misma columna. */}
        <div className="flex flex-wrap items-center gap-1.5 min-[861px]:w-[326px] min-[861px]:justify-end">
        {asignando ? (
          <>
            <Selector
              id={`repartidor-${order.id}`}
              aria-label={t("restaurantes.pedidos.fila.elegirRepartidor")}
              size="sm"
              value={elegido}
              placeholder={t(repartidores && repartidores.length === 0 ? "restaurantes.pedidos.fila.sinRepartidores" : "restaurantes.repartidor")}
              disabled={ocupado || !repartidores || repartidores.length === 0}
              onValueChange={setElegido}
              wrapperClassName="w-[146px]"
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
            {props.revisandoTransferencias ? <BotonesTransferencia order={order} ocupado={ocupado} onRevisar={props.onTransferencia} /> : null}
            {!props.revisandoTransferencias && vista === "enviadas" && proximos.includes("entregado") ? (
              <Button type="button" size="sm" loading={ocupado} disabled={ocupado} onClick={() => props.onMarcar(order, "entregado")} iconLeft={<CheckCircle2 aria-hidden="true" />}>
                {t("restaurantes.pedidos.fila.marcarEntregado")}
              </Button>
            ) : null}
            {puedeListo && !props.revisandoTransferencias ? (
              <Button type="button" size="sm" variant="outline" loading={ocupado} disabled={ocupado} onClick={() => props.onListo(order)} iconLeft={<ChefHat aria-hidden="true" />} aria-label={t("restaurantes.pedidos.fila.listoAria", { cliente: order.customerName })}>
                {t("restaurantes.pedidos.fila.listo")}
              </Button>
            ) : null}
            {!props.revisandoTransferencias && vista === "recibidas" && puedeDespachar ? (
              <Button type="button" size="sm" variant={order.status === "preparando" ? "default" : "outline"} disabled={ocupado} onClick={alAsignar} iconLeft={<Bike aria-hidden="true" />}>
                {t("restaurantes.pedidos.fila.asignarRepartidor")}
              </Button>
            ) : null}
            {!props.revisandoTransferencias && vista === "recibidas" && principal ? (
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
                {!props.revisandoTransferencias && transferenciaPorRevisar(order) ? (
                  <>
                    <DropdownMenuItem disabled={ocupado} onSelect={() => props.onTransferencia(order, "verificado")}>
                      <CheckCircle2 aria-hidden="true" />
                      {t("restaurantes.pedidos.transferencia.estado.verificado")}
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={ocupado} onSelect={() => props.onTransferencia(order, "no_llego")}>
                      <X aria-hidden="true" />
                      {t("restaurantes.pedidos.transferencia.estado.no_llego")}
                    </DropdownMenuItem>
                  </>
                ) : null}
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
    </div>
  );
}
