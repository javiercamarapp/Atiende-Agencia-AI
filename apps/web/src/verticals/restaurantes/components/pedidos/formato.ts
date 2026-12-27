import { formatMoney, localeActivo, traductorActivo } from "@atiende/ui";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import type { Semaforo } from "@atiende/domain-restaurantes/operacion";
import type { OrderSummary } from "../../lib/orders-client.ts";
import { minutosDesde, semaforoPedido, textoMinutos } from "../../lib/semaforo.ts";

const t = traductorActivo(restaurantesPedidos);

/** Monto de una fila del tablero: pesos enteros sin decimales («$286», como el original) y con centavos solo cuando los hay («$345.50»). */
export function montoFila(total: number): string {
  return `$${formatMoney(total, Number.isInteger(total) ? 0 : 2)}`;
}

const MIN_DIA = 1440;
const PRODUCTOS_VISTOS = 3;

/** «Hace 12 min», «Hace 2 h 05 min» o «Hace 3 días». */
export function haceTexto(minutos: number): string {
  if (minutos < 1) return t("restaurantes.pedidos.fila.ahora");
  if (minutos < MIN_DIA) return t("restaurantes.pedidos.fila.hace", { tiempo: textoMinutos(minutos) });
  const n = Math.floor(minutos / MIN_DIA);
  return t("restaurantes.pedidos.fila.haceDias", { count: n, n });
}

/**
 * Lo que lleva un pedido y si va tarde. Un programado cuenta desde que entró a cocina (`promovidoAt`), no desde que se capturó: si no, saldría
 * atrasado sin estarlo. El color solo existe mientras depende de la cocina (recibido o preparando); en lo demás, `null`.
 */
export function tiempoDePedido(o: Pick<OrderSummary, "status" | "canal" | "createdAt" | "promovidoAt">, ahoraMs: number): { readonly texto: string; readonly semaforo: Semaforo | null } {
  const minutos = minutosDesde(o.promovidoAt ?? o.createdAt, ahoraMs);
  const semaforo = o.status === "pending" || o.status === "preparando" ? semaforoPedido(o.status, o.canal ?? "domicilio", minutos) : null;
  return { texto: haceTexto(minutos), semaforo };
}

/** Más de 24 h abierto: ya no es de hoy, va aparte y con su fecha. */
export function esDeOtroDia(o: Pick<OrderSummary, "createdAt" | "promovidoAt">, ahoraMs: number): boolean {
  return minutosDesde(o.promovidoAt ?? o.createdAt, ahoraMs) >= MIN_DIA;
}

/** «2× Tacos al pastor, 2× Horchata»; con muchos renglones, los primeros y cuántos faltan. */
export function resumenProductos(items: OrderSummary["items"]): string {
  const vistos = items.slice(0, PRODUCTOS_VISTOS).map((i) => `${i.quantity}× ${i.name}`);
  const resto = items.length - vistos.length;
  return [...vistos, ...(resto > 0 ? [t("restaurantes.pedidos.fila.masProductos", { count: resto, n: resto })] : [])].join(", ");
}

const ZONA = "America/Mexico_City";
/** Día del pedido en la zona del negocio, `AAAA-MM-DD`: agrupa el Historial. */
export function diaDePedido(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** «Miércoles, 30 de septiembre de 2026». */
export function tituloDia(dia: string): string {
  const s = new Intl.DateTimeFormat(localeActivo(), { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${dia}T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** «999 555 0101»: un número mexicano sin la lada del país. Otro formato se deja como llegó. */
export function telefonoLegible(telefono: string): string {
  const d = telefono.replace(/\D/g, "");
  const local = d.length === 10 ? d : d.length === 12 && d.startsWith("52") ? d.slice(2) : d.length === 13 && d.startsWith("521") ? d.slice(3) : null;
  return local ? `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` : telefono;
}
