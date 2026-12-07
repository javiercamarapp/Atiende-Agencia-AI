// Constructor PURO del cuerpo de «OrderHub · Xpedidos» a partir de la comanda del outbox. Sin red, sin reloj propio, sin base.
//
// Decisiones (ver README del modulo, seccion OrderHub):
//   - `external_order_id` = `ATI-<id del pedido>`: estable; OrderHub lo usa para no duplicar (409 `duplicate`).
//   - Los montos de Atiende ya estan en PESOS (numeric(10,2)): no hay conversion de centavos, solo redondeo a 2 decimales.
//   - `unitPrice` es el precio de LISTA; `totalDiscount` = renglones a precio de lista - total del pedido (cortesias, 2x1 y codigos).
//   - La API no tiene campo de tipo de entrega: va al inicio de `comments`, con la hora de recogida, la referencia y las notas.
//   - Un producto sin id del POS NO produce cuerpo: nunca se inventa un id.
import type { ComandaInput } from "../types.ts";
import type { CuerpoXpedidos, LineaXpedidos, PayformIdsOrderHub } from "./tipos.ts";

export type MotivoCuerpoInvalido = "sin_datos_del_pedido" | "sin_renglones" | "producto_sin_mapear" | "forma_pago_sin_mapear";

export type ResultadoCuerpoXpedidos =
  | { readonly ok: true; readonly cuerpo: CuerpoXpedidos }
  | { readonly ok: false; readonly motivo: MotivoCuerpoInvalido; readonly productos?: readonly string[] };

export interface EntradaCuerpoXpedidos {
  readonly comanda: ComandaInput;
  readonly keyXpedidos: string;
  readonly payformIds: PayformIdsOrderHub;
  /** Id del item del POS para un producto (y su variante), o null si no esta mapeado. */
  readonly resolverPosId: (productId: string, variante: string | null) => number | null;
  readonly ahora: Date;
  /** Zona horaria de la sucursal para `dateSynch` y la hora de recogida. */
  readonly zonaHoraria?: string;
  /** Pesos. El modelo de pedidos de Atiende no cobra envio hoy: 0 por omision. */
  readonly costoEnvio?: number;
}

const ZONA_POR_OMISION = "America/Mexico_City";
const COMENTARIOS_MAX = 500;

export function idExternoOrderHub(orderId: string): string {
  return `ATI-${orderId}`;
}

function pesos(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function partesLocales(fecha: Date, zona: string): Record<string, string> {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(fecha)) out[p.type] = p.value;
  return out;
}

function fechaSincronizacion(fecha: Date, zona: string): number {
  const p = partesLocales(fecha, zona);
  return Number(`${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`);
}

function horaLegible(valor: string, zona: string): string {
  const texto = valor.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(texto)) {
    const d = new Date(texto);
    if (!Number.isNaN(d.getTime())) {
      const p = partesLocales(d, zona);
      return `${p.hour}:${p.minute}`;
    }
  }
  return texto.slice(0, 40);
}

/** 10 digitos nacionales cuando el numero es de Mexico (+52 / +521); si no, solo digitos. */
function telefonoPos(telefono: string): string {
  const d = telefono.replace(/\D+/g, "");
  if (d.length === 13 && d.startsWith("521")) return d.slice(3);
  if (d.length === 12 && d.startsWith("52")) return d.slice(2);
  return d.slice(0, 20);
}

function limpio(texto: string | undefined | null): string {
  return (texto ?? "").replace(/\s+/g, " ").trim();
}

function comentarios(c: ComandaInput, zona: string): string {
  const partes: string[] = [c.tipo === "domicilio" ? "A DOMICILIO" : "PARA RECOGER EN SUCURSAL"];
  if (c.horaCompromiso && limpio(c.horaCompromiso)) partes.push(`Hora: ${horaLegible(c.horaCompromiso, zona)}`);
  if (c.tipo === "domicilio" && limpio(c.direccion?.referencias)) partes.push(`Ref: ${limpio(c.direccion?.referencias)}`);
  if (limpio(c.notas)) partes.push(`Notas: ${limpio(c.notas)}`);
  return partes.join(" | ").slice(0, COMENTARIOS_MAX);
}

export function construirCuerpoXpedidos(e: EntradaCuerpoXpedidos): ResultadoCuerpoXpedidos {
  const c = e.comanda;
  const pedido = c.pedido;
  if (!pedido || !pedido.orderId) return { ok: false, motivo: "sin_datos_del_pedido" };
  if (!Array.isArray(c.items) || c.items.length === 0) return { ok: false, motivo: "sin_renglones" };
  if (c.items.some((i) => !i.productId || typeof i.precioUnitario !== "number" || !Number.isInteger(i.cantidad) || i.cantidad <= 0)) {
    return { ok: false, motivo: "sin_datos_del_pedido" };
  }

  const sinMapear: string[] = [];
  const body: LineaXpedidos[] = [];
  for (const i of c.items) {
    const posId = e.resolverPosId(i.productId!, i.variante ?? null);
    if (posId === null || !Number.isInteger(posId) || posId <= 0) {
      if (!sinMapear.includes(i.productId!)) sinMapear.push(i.productId!);
      continue;
    }
    body.push({ id: posId, product: { id: posId, name: limpio(i.nombre) }, notes: limpio(i.nota), quantity: i.cantidad, unitPrice: pesos(i.precioUnitario!), additionals: [] });
  }
  if (sinMapear.length > 0) return { ok: false, motivo: "producto_sin_mapear", productos: sinMapear };

  const payformId = c.formaPago === "tarjeta" ? e.payformIds.tarjeta : e.payformIds.efectivo;
  if (payformId === null || !Number.isInteger(payformId) || payformId <= 0) return { ok: false, motivo: "forma_pago_sin_mapear" };

  const zona = e.zonaHoraria ?? ZONA_POR_OMISION;
  const renglones = pesos(body.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
  const total = typeof pedido.total === "number" && Number.isFinite(pedido.total) ? pesos(pedido.total) : renglones;
  const descuento = pesos(Math.max(0, renglones - total));
  const propina = pesos(typeof c.propina === "number" && c.propina > 0 ? c.propina : 0);
  const envio = pesos(typeof e.costoEnvio === "number" && e.costoEnvio > 0 ? e.costoEnvio : 0);
  const idExterno = idExternoOrderHub(pedido.orderId);
  const folio = typeof pedido.folio === "number" ? String(pedido.folio) : pedido.orderId.replace(/-/g, "").slice(0, 8).toUpperCase();
  const [nombre = "", ...apellidos] = limpio(c.cliente.nombre).split(" ");
  const domicilio = c.tipo === "domicilio";

  return {
    ok: true,
    cuerpo: {
      keyXpedidos: e.keyXpedidos,
      external_order_id: idExterno,
      orders: [
        {
          id: idExterno,
          shortId: folio,
          trackingNumber: idExterno,
          trackingShort: folio,
          comments: comentarios(c, zona),
          createdAt: pedido.creadoEn && !Number.isNaN(new Date(pedido.creadoEn).getTime()) ? new Date(pedido.creadoEn).toISOString() : e.ahora.toISOString(),
          totalDiscount: descuento,
          tip: propina,
          shippingCost: envio,
          payment: { id: payformId, type: c.formaPago === "tarjeta" ? "card" : "cash", amount: pesos(total + propina + envio) },
          customer: {
            firstName: nombre,
            lastName: apellidos.join(" "),
            email: limpio(pedido.email),
            phone: telefonoPos(c.cliente.telefono),
            addressStreet: domicilio ? limpio(c.direccion?.texto) : "",
            addressHome: domicilio ? limpio(c.direccion?.colonia) : "",
          },
          body,
        },
      ],
      ordersCount: 1,
      dateSynch: fechaSincronizacion(e.ahora, zona),
    },
  };
}
