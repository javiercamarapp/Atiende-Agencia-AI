// Plantilla de correo de confirmación de pedido, construida sobre el marco de
// layout.ts. GAP QUE CIERRA (hallazgo de auditoría, severidad MEDIA):
// restaurantes es voz/WhatsApp-first — `enqueueMessagingOutbox` solo se
// invocaba con `channel: 'whatsapp'` en todo este dominio (ver
// ../order-notifications.ts) — cuando un cliente SÍ deja un correo real (hoy
// solo posible desde el canal `web`, ver migrations/011 y
// orders.ts::validateCreateOrderPayload), nunca recibía ninguna confirmación
// por ese medio, aunque `restaurantes.messaging_outbox` ya soportaba
// `channel='email'` desde el día uno (migrations/007).
//
// Todo dato dinámico (nombre del cliente, dirección, nombre de producto) pasa
// por escapeHtml antes de entrar al HTML — llega tal cual lo tecleó el cliente
// en el panel web, nunca es un dato de confianza.
import { componerCorreo, escapeHtml } from "./layout.ts";
import type { CorreoListo } from "./layout.ts";

export interface PedidoCorreoItem {
  readonly name: string;
  readonly price: number;
  readonly quantity: number;
}

export interface PedidoCorreo {
  readonly clienteNombre: string;
  /** Nombre de sucursal desnormalizado (`orders.branch`) — este dominio no
   * expone un "nombre de marca" separado de la sucursal en `Order` (ver
   * types.ts), mismo dato que ya usa el WhatsApp de confirmación
   * (order-notifications.ts::branchSuffix). */
  readonly branch: string | null;
  /** Logo https de la sucursal (`branch_detail.logo_url`). Sin logo, o si es SVG, el correo pone el nombre en grande. */
  readonly logoUrl?: string | null;
  readonly items: readonly PedidoCorreoItem[];
  readonly total: number;
  readonly customerAddress: string | null;
  readonly paymentMethod: "efectivo" | "tarjeta" | "transferencia" | null;
}

export type Correo = CorreoListo;

function formatMxn(amount: number): string {
  return `${new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(amount)} MXN`;
}

const PAYMENT_LABEL: Record<"efectivo" | "tarjeta" | "transferencia", string> = { efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia (por verificar)" };

/** El restaurante firma; sin sucursal en el pedido queda el encabezado de Atiende. */
const marcaDe = (c: { readonly branch: string | null; readonly logoUrl?: string | null }) => (c.branch ? { marca: { nombre: c.branch, logoUrl: c.logoUrl ?? null } } : {});

export function correoConfirmacionPedido(c: PedidoCorreo): Correo {
  const datos = [...(c.customerAddress ? [{ etiqueta: "Entrega", valor: c.customerAddress }] : []), ...(c.paymentMethod ? [{ etiqueta: "Pago", valor: PAYMENT_LABEL[c.paymentMethod] }] : [])];

  return componerCorreo(`Pedido confirmado${c.branch ? ` · ${c.branch}` : ""} · ${formatMxn(c.total)}`, {
    titulo: "Su pedido quedó confirmado",
    preheader: `Recibimos su pedido${c.branch ? ` en ${c.branch}` : ""}. Total: ${formatMxn(c.total)}.`,
    portada: "pedido",
    ...marcaDe(c),
    parrafosHtml: [`Hola, ${escapeHtml(c.clienteNombre)}. Recibimos su pedido${c.branch ? ` en <strong>${escapeHtml(c.branch)}</strong>` : ""}.`],
    ticket: { renglones: c.items.map((i) => ({ cantidad: i.quantity, nombre: i.name, importe: formatMxn(i.price * i.quantity) })), total: { etiqueta: "Total", valor: formatMxn(c.total) } },
    ...(datos.length > 0 ? { tabla: { filas: datos } } : {}),
    nota: "Para cambiarlo o cancelarlo, escriba por el mismo medio por el que lo pidió.",
    piePorQueLlego: "Recibe este correo porque dejó su dirección al hacer un pedido.",
  });
}

export interface RespaldoEstadoPedidoCorreo {
  readonly clienteNombre: string;
  readonly branch: string | null;
  readonly logoUrl?: string | null;
  /** Frase del aviso que WhatsApp no pudo entregar (la misma que salio por WhatsApp, sin saludo). Texto de la plataforma, nunca del cliente. */
  readonly mensaje: string;
  readonly total: number;
}

/** Respaldo por correo de un aviso de estado de pedido cuyo WhatsApp Meta reporto como NO entregado (131047, 131026, ...). Mismo marco que la
 * confirmacion; el nombre del cliente pasa por escapeHtml como en `correoConfirmacionPedido`. */
export function correoRespaldoEstadoPedido(c: RespaldoEstadoPedidoCorreo): Correo {
  const mensaje = c.mensaje.charAt(0).toUpperCase() + c.mensaje.slice(1);
  return componerCorreo(`Novedad sobre su pedido${c.branch ? ` · ${c.branch}` : ""}`, {
    titulo: "Novedad sobre su pedido",
    preheader: mensaje,
    portada: "pedido",
    ...marcaDe(c),
    parrafosHtml: [`Hola, ${escapeHtml(c.clienteNombre)}. ${escapeHtml(mensaje)}`],
    ticket: { renglones: [], total: { etiqueta: "Total", valor: formatMxn(c.total) } },
    nota: "Le escribimos por correo porque este aviso no se pudo entregar por WhatsApp.",
    piePorQueLlego: "Recibe este correo porque dejó su dirección al hacer un pedido.",
  });
}
