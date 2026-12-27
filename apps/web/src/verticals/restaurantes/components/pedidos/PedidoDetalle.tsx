// Detalle de un pedido a PAGINA COMPLETA (replica PedidoDetalleSection del repo suelto): «Venta 1001», estado, cliente, canal, direccion, pago,
// tabla de productos, notas, incidencia, entrega y «Pedidos recientes». Autosuficiente (pide el pedido y los recientes por su cuenta) y se monta
// EN VEZ de la lista mientras haya un pedido abierto; «Volver» regresa a la lista. Lo propio del monorepo: el estado real, el repartidor
// asignado, la propina, la hora de recogida / programacion y el boton «Historial» (bitacora de transiciones). Reparto fase 1: mensaje para el grupo y
// repartidor externo (RepartoExterno) en pedidos que no son para recoger. Entrega a domicilio: mapa real de origen, destino y repartidor (MapaEntrega).
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Banknote, Bike, Clock, CreditCard, Globe, History, MapPin, MessageCircle, Mic, Navigation, Phone, ShoppingCart, StickyNote, Store, Truck, User, UserCheck, Wallet } from "lucide-react";
import { Button, Callout, DataTable, Plegado, RegionCargando, RielPedido, StatusBadge, cn, formatMoney, notify, statusTone, useT } from "@atiende/ui";
import type { Clave, Traductor } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { telefonoLegible } from "./formato.ts";
import { enlaceTelefono } from "../../lib/chofer-entregas.ts";
import { fechaHoraEsMx, fechaCortaHoraEsMx, horaEsMx } from "../../../../lib/formato-fecha.ts";
import { etiquetaVenta, fetchOrder, fetchOrders, fetchOrigenPedido, marcarEnvioRevisado, ORDER_STATUS_LABELS } from "../../lib/orders-client.ts";
import type { OrderItem, OrderSummary, OrigenPedidoWire } from "../../lib/orders-client.ts";
import type { RepartidorMember } from "../../lib/staff-client.ts";
import { RepartoExterno } from "./RepartoExterno.tsx";
import { EnlaceSeguimiento } from "./EnlaceSeguimiento.tsx";
import { MapaEntrega } from "./MapaEntrega.tsx";
import { RecuadroTransferencia, useRevisarTransferencia } from "./Transferencia.tsx";
import { ORDER_STATUS_TONES } from "../../lib/status-tones.ts";
import { hitosDePedido } from "./riel.ts";

const dinero = (n: number): string => `$${formatMoney(n)}`;

/** `tel:` para marcar al cliente; `null` si el número viene enmascarado o incompleto (entonces no hay botón). */
export function enlaceLlamar(telefono: string): string | null {
  const local = telefonoLegible(telefono).replace(/ /g, "");
  return enlaceTelefono(/^\d{10}$/.test(local) ? `+52${local}` : telefono);
}

/** Un pedido abierto puede llevar enlace para el cliente; la base decide lo mismo (seguimiento_crear). */
const CON_SEGUIMIENTO: ReadonlySet<OrderSummary["status"]> = new Set<OrderSummary["status"]>(["pending", "por_aprobar", "preparando", "listo_para_recoger", "en_camino", "problema"]);
const ETIQUETA_FUENTE: Record<OrderSummary["source"], Clave> = {
  voice: "restaurantes.fuente.voice",
  whatsapp: "restaurantes.fuente.whatsapp",
  web: "restaurantes.fuente.web",
  admin: "restaurantes.fuente.admin",
};
/** Formas de pago conocidas: se traducen; otra (dato libre) se muestra tal cual. */
const ETIQUETA_PAGO: Readonly<Record<string, Clave>> = { efectivo: "restaurantes.pago.efectivo", tarjeta: "restaurantes.pago.tarjeta", transferencia: "restaurantes.pago.transferencia" };

const ETIQUETA_QUIEN: Record<OrigenPedidoWire["quien"], Clave> = {
  agente_whatsapp: "restaurantes.pedidos.origen.agente_whatsapp",
  agente_voz: "restaurantes.pedidos.origen.agente_voz",
  staff: "restaurantes.pedidos.origen.staff",
  tienda_web: "restaurantes.pedidos.origen.tienda_web",
  plataforma: "restaurantes.pedidos.origen.plataforma",
  importacion: "restaurantes.pedidos.origen.importacion",
  desconocido: "restaurantes.pedidos.origen.desconocido",
};
const ETIQUETA_CANAL_CAPTURA: Record<NonNullable<OrigenPedidoWire["canalCaptura"]>, Clave> = {
  llamada: "restaurantes.pedidos.origen.canal.llamada",
  mostrador: "restaurantes.pedidos.origen.canal.mostrador",
  whatsapp_manual: "restaurantes.pedidos.origen.canal.whatsapp_manual",
};

/** «Quien lo metio»: agente (WhatsApp o voz), la persona del equipo, la tienda, una plataforma o la importacion; con canal y hora. */
function textoOrigen(o: OrigenPedidoWire, t: Traductor): string {
  const quien = o.quien === "staff" && o.capturadoPorNombre ? t("restaurantes.pedidos.origen.staffNombre", { nombre: o.capturadoPorNombre }) : t(ETIQUETA_QUIEN[o.quien]);
  const partes = [quien];
  if (o.canalCaptura) partes.push(t(ETIQUETA_CANAL_CAPTURA[o.canalCaptura]));
  if (o.fuente === "rappi" || o.fuente === "uber") partes.push(t(o.fuente === "rappi" ? "restaurantes.pedidos.origen.fuente.rappi" : "restaurantes.pedidos.origen.fuente.uber"));
  return `${partes.join(" · ")} · ${horaEsMx(o.creadoEn)}`;
}

function IconoFuente({ source, className }: { readonly source: OrderSummary["source"]; readonly className: string }) {
  if (source === "voice") return <Mic className={className} strokeWidth={1.75} aria-hidden="true" />;
  if (source === "whatsapp") return <MessageCircle className={className} strokeWidth={1.75} aria-hidden="true" />;
  return <Globe className={className} strokeWidth={1.75} aria-hidden="true" />;
}

function Dato({ icono, etiqueta, children, className }: { readonly icono: React.ReactNode; readonly etiqueta: string; readonly children: React.ReactNode; readonly className?: string }) {
  return (
    <div className={cn("flex items-start gap-2", className)}>
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icono}</span>
      <div className="min-w-0">
        <p className="text-foreground [overflow-wrap:anywhere]">{children}</p>
        <p className="text-xs text-muted-foreground">{etiqueta}</p>
      </div>
    </div>
  );
}

export interface PedidoDetalleProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly orderId: string;
  readonly repartidores: readonly RepartidorMember[] | null;
  readonly onVolver: () => void;
  readonly onSelect: (orderId: string) => void;
  readonly onHistorial: (order: OrderSummary) => void;
  /** Se verificó o se rechazó la transferencia: la lista de atrás se vuelve a pedir. */
  readonly onTransferencia?: () => void;
  readonly onEnvioRevisado?: () => void;
}

export function PedidoDetalle({ apiBaseUrl, token, propertyId, orderId, repartidores, onVolver, onSelect, onHistorial, onTransferencia, onEnvioRevisado }: PedidoDetalleProps) {
  const t = useT(restaurantesComun, restaurantesPedidos, restaurantesChofer);
  const [detalle, setDetalle] = useState<OrderSummary | null>(null);
  const [cargando, setCargando] = useState(true);
  const [errorDetalle, setErrorDetalle] = useState<string | null>(null);
  const [reintento, setReintento] = useState(0);
  const [recientes, setRecientes] = useState<readonly OrderSummary[]>([]);
  const [cargandoRecientes, setCargandoRecientes] = useState(true);
  // «Quien lo metio» (GET .../origen): `null` = consultando; "error" = no disponible (nunca tumba el detalle).
  const [origen, setOrigen] = useState<OrigenPedidoWire | "error" | null>(null);

  useEffect(() => {
    let cancelado = false;
    setCargando(true);
    setDetalle(null);
    setErrorDetalle(null);
    fetchOrder(fetch, apiBaseUrl, token, propertyId, orderId)
      .then((o) => !cancelado && setDetalle(o))
      .catch((err: unknown) => !cancelado && setErrorDetalle(err instanceof Error ? err.message : t("restaurantes.pedidos.detalle.errorConsulta")))
      .finally(() => !cancelado && setCargando(false));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, orderId, reintento]);

  useEffect(() => {
    let cancelado = false;
    setOrigen(null);
    fetchOrigenPedido(fetch, apiBaseUrl, token, propertyId, orderId)
      .then((o) => !cancelado && setOrigen(o))
      .catch(() => !cancelado && setOrigen("error"));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, orderId, reintento]);

  // «Pedidos recientes»: los ultimos de la sucursal, sin el actual. Un fallo aqui nunca tumba el detalle.
  useEffect(() => {
    let cancelado = false;
    setCargandoRecientes(true);
    fetchOrders(fetch, apiBaseUrl, token, propertyId, { limit: 9 })
      .then((p) => !cancelado && setRecientes(p.orders.filter((o) => o.id !== orderId).slice(0, 8)))
      .catch(() => !cancelado && setRecientes([]))
      .finally(() => !cancelado && setCargandoRecientes(false));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, orderId]);

  // Foco: al abrir el detalle pasa al contenedor (no queda en <body>) y, cuando carga, al encabezado del pedido.
  const raiz = useRef<HTMLDivElement>(null);
  const encabezado = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    raiz.current?.focus({ preventScroll: true });
  }, [orderId]);
  const detalleId = detalle?.id;
  useEffect(() => {
    if (detalleId) encabezado.current?.focus({ preventScroll: true });
  }, [detalleId]);

  const transferencia = useRevisarTransferencia({ apiBaseUrl, token, propertyId }, (order, estado) => {
    setDetalle((d) => (d && d.id === order.id ? { ...d, pagoTransferenciaEstado: estado } : d));
    onTransferencia?.();
  });

  const [guardandoEnvio, setGuardandoEnvio] = useState(false);
  async function envioRevisado(order: OrderSummary) {
    setGuardandoEnvio(true);
    try {
      await marcarEnvioRevisado(fetch, apiBaseUrl, token, propertyId, order.id);
      setDetalle((d) => (d && d.id === order.id && d.envio ? { ...d, envio: { ...d.envio, porRevisar: false } } : d));
      onEnvioRevisado?.();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.pedidos.detalle.envioRevisadoError"));
    } finally {
      setGuardandoEnvio(false);
    }
  }

  const llamar = detalle ? enlaceLlamar(detalle.customerPhone) : null;
  const repartidor = detalle?.assignedRepartidorId ? repartidores?.find((r) => r.id === detalle.assignedRepartidorId) : undefined;

  return (
    <div ref={raiz} tabIndex={-1} className="w-full min-w-0 space-y-4 outline-none" data-testid="pedido-detalle">
      <Button type="button" variant="ghost" size="sm" className="-ml-2 h-8 gap-1.5 text-sm text-muted-foreground hover:text-foreground" onClick={onVolver}>
        <ArrowLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        {t("restaurantes.volver")}
      </Button>

      {cargando ? (
        <RegionCargando etiqueta={t("restaurantes.pedidos.detalle.cargando")} className="flex justify-center py-16" />
      ) : errorDetalle || !detalle ? (
        <div role="alert" className="w-full rounded-2xl border border-destructive/30 bg-card p-5 text-center">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-destructive" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">{t("restaurantes.pedidos.detalle.noCargo")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{errorDetalle ?? t("restaurantes.pedidos.detalle.noEncontrado")}</p>
          <Button className="mt-4" variant="outline" onClick={() => setReintento((v) => v + 1)}>
            {t("restaurantes.reintentar")}
          </Button>
        </div>
      ) : (
        // Escritorio: el pedido a la izquierda; a la derecha, dónde va y quién lo lleva. Así lo principal cabe sin desplazarse.
        <div className="grid grid-cols-1 items-start gap-4 min-[1181px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <div className="space-y-4 card p-[18px]">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 ref={encabezado} tabIndex={-1} className="font-display text-2xl font-semibold text-foreground outline-none">{etiquetaVenta(detalle)}</h2>
                  <StatusBadge tone={statusTone(ORDER_STATUS_TONES, detalle.status)}>
                    {ORDER_STATUS_LABELS[detalle.status]}
                  </StatusBadge>
                  <span className="ml-auto flex items-center gap-1.5">
                    <Button type="button" variant="ghost" size="sm" onClick={() => onHistorial(detalle)}>
                      <History className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                      {t("restaurantes.historial")}
                    </Button>
                    {llamar ? (
                      <Button asChild variant="outline" size="sm">
                        <a href={llamar} aria-label={t("restaurantes.chofer.tarjeta.llamarAria", { numero: detalle.orderNumber ?? detalle.customerName })}>
                          <Phone aria-hidden="true" />
                          {t("restaurantes.chofer.llamar")}
                        </a>
                      </Button>
                    ) : null}
                  </span>
                </div>
                <p className="mt-1 text-pill text-muted-foreground">
                  {fechaHoraEsMx(detalle.createdAt)}
                  {detalle.branch ? ` · ${detalle.branch}` : ""}
                </p>
              </div>

              <RielPedido
                bolsa
                aria={t("restaurantes.riel.aria")}
                hitos={hitosDePedido(detalle, horaEsMx, (e) => ORDER_STATUS_LABELS[e as OrderSummary["status"]])}
              />

              <div className="grid grid-cols-2 gap-4 text-ui sm:grid-cols-3">
                <Dato icono={<User className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.cliente")}>
                  {detalle.customerName}
                </Dato>
                <Dato icono={<Phone className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.telefono")}>
                  {telefonoLegible(detalle.customerPhone)}
                </Dato>
                <Dato icono={<IconoFuente source={detalle.source} className="h-4 w-4" />} etiqueta={t("restaurantes.pedidos.detalle.canal")}>
                  {ETIQUETA_FUENTE[detalle.source] ? t(ETIQUETA_FUENTE[detalle.source]) : detalle.source}
                </Dato>
                <Dato icono={<UserCheck className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.origen.titulo")}>
                  <span data-testid="pedido-origen" role={origen === null ? "status" : undefined}>
                    {origen === null ? t("restaurantes.pedidos.origen.cargando") : origen === "error" ? t("restaurantes.pedidos.origen.noDisponible") : textoOrigen(origen, t)}
                  </span>
                </Dato>
                {detalle.customerAddress && (
                  <Dato icono={<MapPin className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.direccion")} className="col-span-2">
                    {detalle.customerAddress}
                  </Dato>
                )}
                <Dato
                  icono={detalle.paymentMethod === "tarjeta" ? <CreditCard className="h-4 w-4" aria-hidden="true" /> : detalle.paymentMethod === "efectivo" ? <Banknote className="h-4 w-4" aria-hidden="true" /> : <Wallet className="h-4 w-4" aria-hidden="true" />}
                  etiqueta={t("restaurantes.pedidos.detalle.formaPago")}
                >
                  <span className="capitalize">{detalle.paymentMethod ? (ETIQUETA_PAGO[detalle.paymentMethod] ? t(ETIQUETA_PAGO[detalle.paymentMethod] as Clave) : detalle.paymentMethod) : t("restaurantes.pedidos.detalle.pagoNoRegistrado")}</span>
                  {detalle.paymentMethod === "efectivo" && detalle.pagaCon != null ? (
                    <span className="block text-xs text-muted-foreground" data-testid="detalle-paga-con">
                      {detalle.pagaCon > detalle.total
                        ? `${t("restaurantes.pedidos.detalle.pagaCon", { monto: formatMoney(detalle.pagaCon) })}. ${t("restaurantes.pedidos.detalle.cambio", { monto: formatMoney(detalle.pagaCon - detalle.total) })}`
                        : t("restaurantes.pedidos.detalle.pagaExacto")}
                    </span>
                  ) : null}
                </Dato>
                {detalle.indicacionesEntrega && (
                  <Dato icono={<Navigation className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.indicaciones")} className="col-span-2">
                    {detalle.indicacionesEntrega}
                  </Dato>
                )}
                {detalle.canal && (
                  <Dato icono={<Truck className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.entrega")}>
                    {t(detalle.canal === "recoger" ? "restaurantes.canal.recogerEnSucursal" : "restaurantes.canal.domicilio")}
                  </Dato>
                )}
                {detalle.assignedRepartidorId && (
                  <Dato icono={<Bike className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.repartidor")}>
                    {repartidor?.fullName || repartidor?.email || t("restaurantes.repartidorAsignado")}
                  </Dato>
                )}
                {/* La hora prometida va hueca en el riel; ya recogido o detenido, aquí queda el dato. */}
                {detalle.horaRecogida && (detalle.deliveredAt || ["entregado", "completado", "cancelado", "problema", "no_recogido"].includes(detalle.status)) && (
                  <Dato icono={<Clock className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.recogeA")}>
                    {horaEsMx(detalle.horaRecogida)}
                  </Dato>
                )}
                {detalle.programadoPara && (
                  <Dato icono={<Clock className="h-4 w-4" aria-hidden="true" />} etiqueta={t("restaurantes.pedidos.detalle.programadoPara")}>
                    {fechaCortaHoraEsMx(detalle.programadoPara)}
                  </Dato>
                )}
              </div>

              <RecuadroTransferencia order={detalle} ocupado={transferencia.ocupado === detalle.id} onRevisar={(o, e) => void transferencia.revisar(o, e)} />

              <div className="overflow-hidden rounded-xl border border-border max-[700px]:[&_.tbl]:min-w-0">
                <DataTable<OrderItem>
                  etiqueta={t("restaurantes.pedidos.detalle.productos")}
                  filas={detalle.items}
                  obtenerId={(it) => it.id}
                  paginacion={false}
                  vista="tabla"
                  vacio={{ mensaje: t("restaurantes.pedidos.detalle.sinProductos") }}
                  columnas={[
                    { id: "producto", encabezado: t("restaurantes.pedidos.detalle.producto"), principal: true, celda: (it) => (
                      <span className="text-foreground">
                        {it.name}
                        {it.tortilla ? <span className="text-muted-foreground"> · {it.tortilla}</span> : null}
                      </span>
                    ) },
                    { id: "cantidad", encabezado: t("restaurantes.pedidos.detalle.cantidad"), alinear: "right", celda: (it) => <span className="tabular-nums text-foreground">{it.quantity}</span> },
                    { id: "unitario", encabezado: t("restaurantes.pedidos.detalle.unitario"), alinear: "right", className: "max-[700px]:hidden", celda: (it) => <span className="tabular-nums text-muted-foreground">{dinero(Number(it.price))}</span> },
                    { id: "subtotal", encabezado: t("restaurantes.pedidos.detalle.subtotal"), alinear: "right", celda: (it) => <span className="font-medium tabular-nums text-foreground">{dinero(Number(it.price) * it.quantity)}</span> },
                  ]}
                />
                <div className="divide-y divide-dashed divide-border border-t border-border bg-muted/40">
                  {detalle.envio ? (
                    <div className="flex items-center justify-between gap-3 px-[18px] py-2" data-testid="detalle-envio">
                      <span className=" text-xs text-muted-foreground">
                        {t(detalle.envio.conLluvia ? "restaurantes.pedidos.detalle.envioLluvia" : "restaurantes.pedidos.detalle.envio", { km: formatMoney(detalle.envio.distanciaKm) })}
                      </span>
                      <span className="tabular-nums text-muted-foreground">{dinero(detalle.envio.monto)}</span>
                    </div>
                  ) : null}
                  {detalle.propina != null && (
                    <div className="flex items-center justify-between gap-3 px-[18px] py-2">
                      <span className=" text-xs text-muted-foreground">{t("restaurantes.pedidos.detalle.propina")}</span>
                      <span className="tabular-nums text-muted-foreground">{dinero(detalle.propina)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 px-[18px] py-2.5">
                    <span className=" text-xs text-muted-foreground">{t("restaurantes.pedidos.detalle.total")}</span>
                    <span className="font-display text-base font-semibold tabular-nums text-foreground" data-testid="detalle-total">
                      {dinero(Number(detalle.total))}
                    </span>
                  </div>
                </div>
              </div>

              {detalle.envio?.porRevisar && (
                <Callout tone="warning" titulo={t("restaurantes.pedidos.detalle.envioPorRevisar")}>
                  <p className="m-0">{t("restaurantes.pedidos.detalle.envioPorRevisarAyuda")}</p>
                  <Button type="button" size="sm" variant="outline" className="mt-2" loading={guardandoEnvio} onClick={() => void envioRevisado(detalle)}>
                    {t("restaurantes.pedidos.detalle.envioRevisado")}
                  </Button>
                </Callout>
              )}

              {detalle.notes && (
                <div className="flex items-start gap-2 sub">
                  <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-ui text-foreground">{detalle.notes}</p>
                    <p className="text-xs text-muted-foreground">{t("restaurantes.pedidos.detalle.instrucciones")}</p>
                  </div>
                </div>
              )}

              {detalle.status === "problema" && detalle.incidentNote && (
                <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                  <AlertTriangle className="text-destructive mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-ui text-foreground">{detalle.incidentNote}</p>
                    <p className="text-xs text-destructive">{t("restaurantes.pedidos.detalle.incidencia")}</p>
                  </div>
                </div>
              )}

              {detalle.deliveredAt && <p className="text-pill text-muted-foreground">{t("restaurantes.pedidos.detalle.entregadoEl", { fecha: fechaHoraEsMx(detalle.deliveredAt) })}</p>}
            </div>

            {detalle.canal !== "recoger" && CON_SEGUIMIENTO.has(detalle.status) ? <EnlaceSeguimiento apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} orderId={detalle.id} /> : null}
          </div>

          <div className="min-w-0 space-y-4">
            {detalle.canal !== "recoger" ? (
              <MapaEntrega variante="detalle" apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} order={detalle} repartidorNombre={repartidor ? repartidor.fullName || repartidor.email : null} />
            ) : null}

            {detalle.canal !== "recoger" ? <RepartoExterno key={`${detalle.id}-${detalle.pagoTransferenciaEstado ?? "sin-transferencia"}`} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} orderId={detalle.id} /> : null}

            <Plegado titulo={t("restaurantes.pedidos.detalle.recientes")} abierto={detalle.canal === "recoger"} {...(cargandoRecientes ? {} : { cuenta: recientes.length })}>
              {cargandoRecientes ? (
                <RegionCargando etiqueta={t("restaurantes.pedidos.detalle.cargandoRecientes")} className="flex justify-center py-8" />
              ) : recientes.length === 0 ? (
                <p className="px-1 text-pill text-muted-foreground">{t("restaurantes.pedidos.detalle.sinRecientes")}</p>
              ) : (
                <div className="overflow-hidden card">
                  {recientes.map((r) => (
                    <button key={r.id} type="button" onClick={() => onSelect(r.id)} className="flex w-full items-center justify-between gap-3 border-b border-border p-3 text-left transition-colors last:border-0 hover:bg-muted/40 px-[18px]">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10">
                          {r.source === "voice" || r.source === "whatsapp" ? <IconoFuente source={r.source} className="h-4 w-4 text-primary" /> : <ShoppingCart className="h-4 w-4 text-primary" strokeWidth={1.75} aria-hidden="true" />}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-ui font-medium text-foreground">{r.customerName}</p>
                          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                            {etiquetaVenta(r)}
                            {r.branch && (
                              <>
                                <Store className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                {r.branch}
                              </>
                            )}
                            {` · ${fechaCortaHoraEsMx(r.createdAt)}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <p className="font-display text-ui font-semibold tabular-nums text-foreground">{dinero(Number(r.total))}</p>
                        <StatusBadge tone={statusTone(ORDER_STATUS_TONES, r.status)} dot={false} className="text-xs">
                          {ORDER_STATUS_LABELS[r.status]}
                        </StatusBadge>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Plegado>
          </div>
        </div>
      )}
      {transferencia.dialogo}
    </div>
  );
}
