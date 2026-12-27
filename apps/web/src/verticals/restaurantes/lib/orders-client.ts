// Lógica de datos de Pedidos en operación + Historial (Fase 5) — mismo endpoint de
// listado para ambas vistas (ver comentario de cabecera de admin-orders.ts), un
// filtro distinto por página. Estados reales de `orders.status`
// (migrations/001_restaurantes_schema.sql) — nunca inventados.
import { etiquetasTraducidas, traductorActivo } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { fetchJson, sendJson } from "./admin-client.ts";

const trComun = traductorActivo(restaurantesComun);

export type OrderStatus = "pending" | "preparando" | "en_camino" | "entregado" | "cancelado" | "completado" | "problema" | "listo_para_recoger" | "no_recogido" | "programado" | "por_aprobar";

export type OrderCanal = "domicilio" | "recoger";

/** Etiqueta visible de cada estado, en el idioma activo de la consola (i18n): cada lectura traduce, asi que el mapa se usa igual que
 *  antes (`ORDER_STATUS_LABELS[s]`) y en espanol da exactamente el texto de siempre. */
export const ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = etiquetasTraducidas<OrderStatus>(
  ["pending", "preparando", "en_camino", "entregado", "completado", "cancelado", "problema", "listo_para_recoger", "no_recogido", "programado", "por_aprobar"],
  (s) => `restaurantes.estado.${s}` as const,
  restaurantesComun,
);

/** Próximos estados que SÍ aplican al canal del pedido: un pedido para recoger no sale "en_camino" y los estados
 * de recoger no aplican a domicilio. Canal desconocido (pedido histórico) ofrece todos; el servidor valida igual. */
export function nextStatusesForCanal(status: OrderStatus, canal: OrderCanal | null | undefined): readonly OrderStatus[] {
  return NEXT_STATUSES[status].filter((next) => {
    if (canal === "recoger") return next !== "en_camino";
    if (canal === "domicilio") return next !== "listo_para_recoger" && next !== "no_recogido";
    return true;
  });
}

/** Próximos estados válidos por estado actual — mismo grafo real que
 * `@atiende/domain-restaurantes::order-lifecycle.ts` (duplicado aquí a propósito:
 * apps/web no depende de ningún paquete domain-*, mismo aislamiento que
 * dashboard-client.ts — ver ese archivo). Debe mantenerse en sync manualmente si el
 * dominio cambia la máquina de estados; el servidor SIEMPRE re-valida la transición
 * real, esto solo evita ofrecer un botón que el servidor rechazaría. */
export const NEXT_STATUSES: Record<OrderStatus, readonly OrderStatus[]> = {
  // R-11: un programado espera fuera de cocina; "pending" lo adelanta a cocina, "cancelado" lo descarta.
  programado: ["pending", "cancelado"],
  // Autopiloto: un pedido grande retenido se aprueba o rechaza desde "Por aprobar" (su solicitud), nunca con un cambio de estado manual.
  por_aprobar: [],
  pending: ["preparando", "cancelado", "problema"],
  preparando: ["en_camino", "listo_para_recoger", "cancelado", "problema"],
  en_camino: ["entregado", "problema"],
  // Recoger (PM): el cliente lo recoge ("entregado") o no llega ("no_recogido", que vuelve a cocina).
  listo_para_recoger: ["entregado", "no_recogido", "cancelado", "problema"],
  no_recogido: ["preparando", "cancelado"],
  entregado: ["completado", "problema"],
  problema: ["preparando", "cancelado"],
  cancelado: [],
  completado: [],
};

/** Estado real de una transferencia: `pendiente` (el cliente no ha dicho que pagó), `por_verificar` (dice que ya), y lo que decidió el equipo. */
export type EstadoTransferencia = "pendiente" | "por_verificar" | "verificado" | "no_llego";

export interface OrderItem {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly quantity: number;
  readonly tortilla?: string;
}

export interface OrderSummary {
  readonly id: string;
  /** Folio corto («Venta 1001») = `orders.order_number`. `null`/ausente en respuestas de versiones viejas del API y en pedidos de prueba. */
  readonly orderNumber?: number | null;
  /** Entrega real (`orders.delivered_at`); `null` mientras no se entrega. Ausente en respuestas de versiones viejas del API. */
  readonly deliveredAt?: string | null;
  readonly propertyId: string;
  readonly branch: string | null;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly customerPhone: string;
  readonly customerAddress: string | null;
  readonly total: number;
  readonly status: OrderStatus;
  readonly items: readonly OrderItem[];
  readonly source: "web" | "voice" | "whatsapp" | "admin";
  readonly notes: string | null;
  readonly paymentMethod: "efectivo" | "tarjeta" | "transferencia" | null;
  /** Los siguientes cinco: ausentes en respuestas de versiones viejas del API; `null` = no aplica o no se sabe. */
  readonly pagoTransferenciaEstado?: EstadoTransferencia | null;
  readonly pagaCon?: number | null;
  readonly indicacionesEntrega?: string | null;
  readonly listoAt?: string | null;
  readonly salioAt?: string | null;
  readonly createdAt: string;
  /** Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido
   * no tiene UI"): estos 3 campos ya los devolvía `serializeOrder` de admin-orders.ts
   * desde la Fase 8 (`assign-repartidor`), pero este tipo nunca los declaraba —
   * Pedidos.tsx no podía mostrar ni actuar sobre el dispatch de un repartidor. */
  readonly assignedRepartidorId: string | null;
  readonly estimatedDeliveryAt: string | null;
  readonly incidentNote: string | null;
  /** PM PR-3 (migración 031): canal, propina y hora prometida de recogida. `null` en pedidos anteriores o
   * contra una base sin migrar; ausentes en respuestas de versiones viejas del API. */
  readonly canal?: OrderCanal | null;
  readonly propina?: number | null;
  readonly horaRecogida?: string | null;
  /** R-11 (migración 034): hora para la que se programó el pedido (ISO UTC) y cuándo se promovió a cocina.
   * `null`/ausentes en pedidos normales, anteriores o contra una base sin migrar. */
  readonly programadoPara?: string | null;
  readonly promovidoAt?: string | null;
  /** Migración 115: envío por distancia cobrado en el pedido (YA incluido en `total`). `null`/ausente sin envío, en pedidos anteriores,
   * de sucursales sin tarifa o contra una base sin migrar. */
  readonly envio?: {
    readonly monto: number;
    readonly distanciaKm: number;
    readonly conLluvia: boolean;
    /** Migración 209: se canceló el pedido que pagaba el viaje de este. El equipo decide si cobra el envío; el total no cambia solo. */
    readonly porRevisar?: boolean;
  } | null;
}

export interface OrderListFilter {
  readonly branchId?: string;
  readonly status?: OrderStatus;
  readonly dateFrom?: string;
  readonly dateTo?: string;
  /** Historial: busqueda por nombre o telefono (2-60 caracteres; el telefono cuenta con 4+ digitos). */
  readonly q?: string;
  /** Historial: solo incidencias y cancelados. */
  readonly incidencias?: boolean;
  /** Solo transferencias que nadie del equipo ha revisado. */
  readonly transferenciaPorVerificar?: boolean;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface OrderListPage {
  readonly orders: readonly OrderSummary[];
  readonly nextCursor: string | null;
}

export async function fetchOrders(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, filter: OrderListFilter = {}): Promise<OrderListPage> {
  const params = new URLSearchParams();
  if (filter.branchId) params.set("branchId", filter.branchId);
  if (filter.status) params.set("status", filter.status);
  if (filter.dateFrom) params.set("dateFrom", filter.dateFrom);
  if (filter.dateTo) params.set("dateTo", filter.dateTo);
  if (filter.q) params.set("q", filter.q);
  if (filter.incidencias) params.set("incidencias", "1");
  if (filter.transferenciaPorVerificar) params.set("transferencia", "por_verificar");
  if (filter.limit) params.set("limit", String(filter.limit));
  if (filter.cursor) params.set("cursor", filter.cursor);
  const qs = params.toString();
  return fetchJson<OrderListPage>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders${qs ? `?${qs}` : ""}`, token);
}

/** Días hacia atrás en los que una transferencia sin revisar sigue siendo un pendiente (el mismo plazo que usa el agente). */
const DIAS_TRANSFERENCIA = 7;

/** Transferencias por verificar de los últimos 7 días, de la más reciente a la más vieja (máximo 50). */
export function fetchTransferenciasPorVerificar(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<OrderListPage> {
  return fetchOrders(fetchImpl, apiBaseUrl, token, propertyId, { transferenciaPorVerificar: true, dateFrom: new Date(Date.now() - DIAS_TRANSFERENCIA * 86_400_000).toISOString(), limit: 50 });
}

/** Una persona del equipo dice si la transferencia llegó (`verificado`) o no (`no_llego`). */
export function revisarTransferencia(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string, estado: "verificado" | "no_llego"): Promise<{ readonly estado: string; readonly anterior: string }> {
  return sendJson(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${encodeURIComponent(orderId)}/pago-transferencia/${estado === "verificado" ? "verificar" : "no-llego"}`, token, "POST", {});
}

/** «Listo» a domicilio: guarda la hora en que cocina terminó. El pedido sigue «Preparando» hasta que sale con el repartidor. */
export function marcarListo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<{ readonly yaAplicado: boolean; readonly listoAt: string | null }> {
  return sendJson(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${encodeURIComponent(orderId)}/listo`, token, "POST", {});
}

/** Un pedido por id (`GET .../admin/orders/:orderId`): alimenta el detalle a pagina completa. 404 si no existe o es de otra sucursal fuera del alcance. */
export async function fetchOrder(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<OrderSummary> {
  const body = await fetchJson<{ order: OrderSummary }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${encodeURIComponent(orderId)}`, token);
  return body.order;
}

/** «Quien lo metio» (migracion 118 / 090): lo calcula el servidor; sin telefonos ni correos, solo el nombre de quien lo capturo. */
export type QuienCapturoPedido = "agente_whatsapp" | "agente_voz" | "staff" | "tienda_web" | "plataforma" | "importacion" | "desconocido";

export interface OrigenPedidoWire {
  readonly quien: QuienCapturoPedido;
  readonly fuente: "web" | "voice" | "whatsapp" | "admin" | "rappi" | "uber" | null;
  readonly canalCaptura: "llamada" | "mostrador" | "whatsapp_manual" | null;
  readonly capturadoPorNombre: string | null;
  readonly creadoEn: string;
}

export async function fetchOrigenPedido(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<OrigenPedidoWire> {
  const body = await fetchJson<{ origen?: OrigenPedidoWire }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${encodeURIComponent(orderId)}/origen`, token);
  const o = body?.origen;
  // Sin la forma esperada (servidor viejo): error honesto; el detalle muestra «No disponible», nunca un origen inventado.
  if (!o || typeof o.quien !== "string" || typeof o.creadoEn !== "string") throw new Error("origen no disponible");
  return o;
}

/** Id corto del pedido para mostrar («a1b2c3d4»): los primeros 8 caracteres del uuid. */
export function idCortoPedido(id: string): string {
  return id.slice(0, 8);
}

/** «#1001» (folio sin relleno, como en los avisos del original); sin folio, «#a1b2c3d4». */
export function etiquetaFolio(order: { readonly id: string; readonly orderNumber?: number | null }): string {
  return `#${order.orderNumber != null ? order.orderNumber : idCortoPedido(order.id)}`;
}

/** «Venta 1001» (folio de 4 digitos como minimo); sin folio, el id corto en mayusculas («#A1B2C3D4»). */
export function etiquetaVenta(order: { readonly id: string; readonly orderNumber?: number | null }): string {
  return order.orderNumber != null ? trComun("restaurantes.venta", { folio: String(order.orderNumber).padStart(4, "0") }) : `#${idCortoPedido(order.id).toUpperCase()}`;
}

export async function updateOrderStatus(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  orderId: string,
  status: OrderStatus,
  /** `false` = no avisar por WhatsApp al cliente (aviso opcional de "listo para recoger"). Omitido = comportamiento de siempre. */
  options: {
    readonly notifyCustomer?: boolean;
    /** Nota de la incidencia (solo con `status: "problema"`). */
    readonly incidentNote?: string;
    /** Obligatorio al cancelar: motivo de la lista cerrada (`MOTIVOS_CANCELACION`). */
    readonly motivo?: string;
  } = {},
): Promise<OrderSummary> {
  const payload = {
    status,
    ...(options.notifyCustomer === false ? { notifyCustomer: false } : {}),
    ...(options.incidentNote !== undefined ? { incidentNote: options.incidentNote } : {}),
    ...(options.motivo ? { motivo: options.motivo } : {}),
  };
  const body = await sendJson<{ order: OrderSummary }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${orderId}/status`, token, "PATCH", payload);
  return body.order;
}

// Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido no
// tiene UI"): cliente real de `PATCH .../admin/orders/:orderId/assign-repartidor`
// (Fase 8, admin-orders.ts) — el ÚNICO endpoint que despacha un pedido. Sin esta
// función, ninguna página de apps/web podía siquiera llamarlo.
export async function assignRepartidor(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  orderId: string,
  repartidorId: string,
  estimatedDeliveryAt?: string | null,
): Promise<OrderSummary> {
  const payload: { repartidorId: string; estimatedDeliveryAt?: string | null } = { repartidorId };
  if (estimatedDeliveryAt !== undefined) payload.estimatedDeliveryAt = estimatedDeliveryAt;
  const body = await sendJson<{ order: OrderSummary }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${orderId}/assign-repartidor`, token, "PATCH", payload);
  return body.order;
}

/** El equipo ya decidió qué hacer con el envío de un pedido cuyo viaje pagaba otro que se canceló: quita la marca. */
export async function marcarEnvioRevisado(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string): Promise<void> {
  await sendJson<{ ok: true }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/orders/${orderId}/envio-revisado`, token, "POST", {});
}

/** Repartidor sugerido por el servidor (carga y tiempo sin recibir pedido). Solo lectura: asignar sigue siendo `assignRepartidor`. */
export interface RepartidorSugerido {
  readonly repartidorId: string;
  readonly nombre: string;
  /** Pedidos `en_camino` que ya lleva. */
  readonly enCamino: number;
}

/** `GET .../admin/repartidor-sugerido?orderIds=`: sugerencias por id de pedido (a domicilio, en `preparando`, sin repartidor). Los pedidos sin sugerencia no aparecen. */
export async function fetchRepartidorSugerido(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderIds: readonly string[]): Promise<Readonly<Record<string, RepartidorSugerido>>> {
  if (orderIds.length === 0) return {};
  const body = await fetchJson<{ sugerencias: Record<string, RepartidorSugerido> }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/repartidor-sugerido?orderIds=${orderIds.map(encodeURIComponent).join(",")}`, token);
  return body.sugerencias ?? {};
}

/** Respuesta de la pestaña Programados. `disponible:false` = la base aún no tiene la migración 034. */
export interface ScheduledOrdersPage {
  readonly disponible: boolean;
  readonly orders: readonly OrderSummary[];
  /** Ids promovidos a cocina por ESTA consulta (la promoción corre al consultar, sin cron). */
  readonly promovidos: readonly string[];
  readonly serverNow: string;
}

export async function fetchScheduledOrders(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, filter: { readonly branchId?: string; readonly limit?: number } = {}): Promise<ScheduledOrdersPage> {
  const params = new URLSearchParams();
  if (filter.branchId) params.set("branchId", filter.branchId);
  if (filter.limit) params.set("limit", String(filter.limit));
  const qs = params.toString();
  return fetchJson<ScheduledOrdersPage>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/scheduled-orders${qs ? `?${qs}` : ""}`, token);
}

/** Desde cuándo cuenta cada pedido de la sucursal: un programado, desde que entró a cocina (`null` si ese dato no llega); los demás, desde que se creó.
 * Sale de la misma lista de pedidos; uno que no venga en ella no está en el mapa (no se sabe). */
export async function fetchIniciosDePedidos(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<ReadonlyMap<string, string | null>> {
  const { orders } = await fetchOrders(fetchImpl, apiBaseUrl, token, propertyId, { branchId: propertyId, limit: 100 });
  return new Map(orders.map((o) => [o.id, o.programadoPara ? (o.promovidoAt ?? null) : o.createdAt]));
}
