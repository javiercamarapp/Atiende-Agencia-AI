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
import { escapeHtml, renderCorreo } from "./layout.ts";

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
  readonly items: readonly PedidoCorreoItem[];
  readonly total: number;
  readonly customerAddress: string | null;
  readonly paymentMethod: "efectivo" | "tarjeta" | "transferencia" | null;
}

export interface Correo {
  readonly asunto: string;
  readonly html: string;
  readonly texto: string;
}

function formatMxn(amount: number): string {
  return `$${amount.toFixed(2)} MXN`;
}

function itemLineaTexto(item: PedidoCorreoItem): string {
  return `${item.quantity}x ${item.name} (${formatMxn(item.price * item.quantity)})`;
}

const PAYMENT_LABEL: Record<"efectivo" | "tarjeta" | "transferencia", string> = { efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia (por verificar)" };

export function correoConfirmacionPedido(c: PedidoCorreo): Correo {
  const nombre = escapeHtml(c.clienteNombre);
  const itemsHtml = c.items.map((item) => `${escapeHtml(String(item.quantity))}&times; ${escapeHtml(item.name)} — ${escapeHtml(formatMxn(item.price * item.quantity))}`).join("<br>");
  const branchSuffix = c.branch ? ` en <strong>${escapeHtml(c.branch)}</strong>` : "";

  const filas = [{ etiqueta: "Total", valor: formatMxn(c.total) }];
  if (c.customerAddress) filas.push({ etiqueta: "Entrega", valor: c.customerAddress });
  if (c.paymentMethod) filas.push({ etiqueta: "Pago", valor: PAYMENT_LABEL[c.paymentMethod] });

  const html = renderCorreo({
    titulo: "Tu pedido quedó confirmado",
    preheader: `Tu pedido${c.branch ? ` en ${c.branch}` : ""} (${formatMxn(c.total)}) fue recibido`,
    etiqueta: { texto: "Pedido confirmado", color: "#1D4ED8" },
    parrafosHtml: [`Hola ${nombre}, recibimos tu pedido${branchSuffix}. Aquí el detalle:`, itemsHtml],
    tabla: { filas },
    nota: "Si necesitas cambiar o cancelar tu pedido, contáctanos por el mismo medio por el que lo hiciste.",
    piePorQueLlego: "Recibes este correo porque dejaste tu correo al hacer un pedido en atiende.",
  });

  const textoItems = c.items.map(itemLineaTexto).join("\n");
  return {
    asunto: `Pedido confirmado${c.branch ? ` · ${c.branch}` : ""} · ${formatMxn(c.total)}`,
    html,
    texto: `Hola ${c.clienteNombre}, recibimos tu pedido${c.branch ? ` en ${c.branch}` : ""}.\n${textoItems}\nTotal: ${formatMxn(c.total)}${c.customerAddress ? `\nEntrega: ${c.customerAddress}` : ""}`,
  };
}

export interface RespaldoEstadoPedidoCorreo {
  readonly clienteNombre: string;
  readonly branch: string | null;
  /** Frase del aviso que WhatsApp no pudo entregar (la misma que salio por WhatsApp, sin saludo). Texto de la plataforma, nunca del cliente. */
  readonly mensaje: string;
  readonly total: number;
}

/** Respaldo por correo de un aviso de estado de pedido cuyo WhatsApp Meta reporto como NO entregado (131047, 131026, ...). Mismo marco que la
 * confirmacion; el nombre del cliente pasa por escapeHtml como en `correoConfirmacionPedido`. */
export function correoRespaldoEstadoPedido(c: RespaldoEstadoPedidoCorreo): Correo {
  const html = renderCorreo({
    titulo: "Novedad sobre tu pedido",
    preheader: `${c.mensaje}`,
    etiqueta: { texto: "Estado del pedido", color: "#1D4ED8" },
    parrafosHtml: [`Hola ${escapeHtml(c.clienteNombre)}, ${escapeHtml(c.mensaje)}`],
    tabla: { filas: [{ etiqueta: "Total", valor: formatMxn(c.total) }] },
    nota: "Te escribimos por correo porque no pudimos entregarte este aviso por WhatsApp.",
    piePorQueLlego: "Recibes este correo porque dejaste tu correo al hacer un pedido en atiende.",
  });
  return {
    asunto: `Novedad sobre tu pedido${c.branch ? ` · ${c.branch}` : ""}`,
    html,
    texto: `Hola ${c.clienteNombre}, ${c.mensaje}\nTotal: ${formatMxn(c.total)}\nTe escribimos por correo porque no pudimos entregarte este aviso por WhatsApp.`,
  };
}
