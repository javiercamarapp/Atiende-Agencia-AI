// Cobro y entrega de un pedido: con cuánto paga el cliente, cómo llegar y las marcas de tiempo de la salida (columnas de las migraciones 090 y 108).
// Los listados no traen estas columnas: se leen aparte con SAVEPOINT (`listOrderCobroInfo`). Contra una base que todavía no las escribe, el monto y las
// indicaciones se recuperan de las líneas que el servidor deja en las notas del pedido (`orders.ts`), nunca se inventan.
import type { EstadoPagoTransferencia } from "./pago-transferencia.ts";
import type { CreateOrderInput, Order } from "./types.ts";

/** Datos de cobro, entrega y tiempos de un pedido. Todo `null` = no se sabe (pedido anterior o base sin migrar). */
export interface OrderCobroInfo {
  readonly orderId: string;
  /** Solo con pago por transferencia. */
  readonly pagoTransferenciaEstado: EstadoPagoTransferencia | null;
  readonly pagaCon: number | null;
  readonly indicacionesEntrega: string | null;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
}

/** Tope de `orders.indicaciones_entrega` (CHECK de la migración 090). */
export const INDICACIONES_ENTREGA_MAX = 240;

const redondear = (n: number): number => Math.round(n * 100) / 100;

// Formato exacto que escribe `createOrder`: una línea por dato. `sanitizeNotes` impide que el cliente imite estas líneas.
const LINEA_PAGA_CON = /^Paga con: \$([0-9]{1,6}(?:\.[0-9]{1,2})?)(?: \(cambio: \$[0-9.]+\))?\.?$/;
const PREFIJO_INDICACIONES = "Indicaciones de acceso: ";

/** «Paga con» e «Indicaciones de acceso» leídas de las notas del pedido (gana la última línea: la del servidor va al final). */
export function cobroDesdeNotas(notas: string | null | undefined): { readonly pagaCon: number | null; readonly indicaciones: string | null } {
  let pagaCon: number | null = null;
  let indicaciones: string | null = null;
  for (const bruta of (notas ?? "").split("\n")) {
    const linea = bruta.trim();
    const paga = LINEA_PAGA_CON.exec(linea);
    if (paga) pagaCon = Number(paga[1]);
    else if (linea.startsWith(PREFIJO_INDICACIONES)) indicaciones = linea.slice(PREFIJO_INDICACIONES.length).replace(/\.$/, "").trim() || null;
  }
  return { pagaCon, indicaciones };
}

/** Lo que se guarda en el pedido para quien lo entrega: indicaciones de acceso y referencias, en una línea. Solo a domicilio. */
export function indicacionesDeEntrega(input: Pick<CreateOrderInput, "canal" | "indicacionesAcceso" | "accessNotes">): string | null {
  if ((input.canal ?? "domicilio") !== "domicilio") return null;
  const partes: string[] = [];
  for (const p of [input.indicacionesAcceso, input.accessNotes]) {
    const t = (p ?? "").replace(/\s+/g, " ").trim();
    if (t && !partes.some((x) => x.toLowerCase() === t.toLowerCase())) partes.push(t);
  }
  return partes.join(". ").slice(0, INDICACIONES_ENTREGA_MAX).trim() || null;
}

/** Cobro listo para pintar: columna guardada o, si falta, la línea de las notas. El cambio solo existe en efectivo. */
export interface CobroDePedido {
  readonly pagoTransferenciaEstado: EstadoPagoTransferencia | null;
  readonly pagaCon: number | null;
  readonly cambio: number | null;
  /** Lo que hay que cobrar al entregar: 0 si la transferencia ya está verificada; `null` si falta confirmarlo con el restaurante. */
  readonly porCobrar: number | null;
  readonly indicacionesEntrega: string | null;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
}

export function cobroDePedido(order: Pick<Order, "paymentMethod" | "total" | "notes">, info: OrderCobroInfo | undefined): CobroDePedido {
  const notas = cobroDesdeNotas(order.notes);
  const pagaCon = order.paymentMethod === "efectivo" ? (info?.pagaCon ?? notas.pagaCon) : null;
  const estado = order.paymentMethod === "transferencia" ? (info?.pagoTransferenciaEstado ?? null) : null;
  return {
    pagoTransferenciaEstado: estado,
    pagaCon,
    cambio: pagaCon !== null && pagaCon >= order.total ? redondear(pagaCon - order.total) : null,
    porCobrar: order.paymentMethod === "transferencia" ? (estado === "verificado" ? 0 : null) : order.total,
    indicacionesEntrega: info?.indicacionesEntrega ?? notas.indicaciones,
    listoAt: info?.listoAt ?? null,
    salioAt: info?.salioAt ?? null,
  };
}
