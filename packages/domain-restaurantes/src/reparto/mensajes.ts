// Mensaje para el grupo de reparto de un pedido a domicilio (perfil generico). Funcion PURA: arma el texto con lo minimo que necesita un
// repartidor para decidir si lo toma — colonia, folio, hora de listo, como se cobra y el cambio —. NUNCA lleva nombre, telefono ni direccion
// del cliente: el repartidor que lo toma los recibe despues, por el canal del pedido.
//
// Hoy el envio automatico al grupo no existe (WhatsApp Cloud API no publica en grupos existentes y faltan contactos de reparto y la plantilla
// `servicio_nuevo` aprobada en Meta): la solicitud se encola `no_disponible` y el gerente la avisa a mano (notificacion in-app).

import type { FormaPago } from "../pago-transferencia.ts";

export type EstadoSolicitudReparto = "no_disponible" | "pendiente" | "enviada" | "tomada" | "cancelada";

/** Motivo honesto del estado `no_disponible` (se guarda en la fila y se muestra al equipo). */
export const MOTIVO_REPARTO_NO_DISPONIBLE =
  "no disponible aún: requiere contactos de reparto registrados y la plantilla servicio_nuevo aprobada en Meta; la API de WhatsApp no publica en grupos existentes";

/** Fila de la cola `restaurantes.solicitud_reparto` (sin PII del cliente). */
export interface SolicitudRepartoInput {
  readonly organizationId: string;
  readonly orderId: string;
  readonly estado: "no_disponible" | "pendiente";
  readonly motivo: string | null;
  readonly mensaje: string;
  readonly folio: string | null;
  readonly colonia: string | null;
}

export interface DatosMensajeReparto {
  readonly colonia: string | null;
  readonly folio: number | string | null;
  /** «HH:MM» local de la sucursal; null = sin dato (se dice «por confirmar», nunca se inventa). */
  readonly horaListo: string | null;
  readonly formaPago: FormaPago | null;
  /** Solo transferencia: el pago ya lo verifico una persona del equipo. */
  readonly transferenciaVerificada?: boolean;
  readonly total: number | null;
  /** Solo efectivo: billete con el que paga el cliente. */
  readonly efectivoCon?: number | null;
  /** Migracion 115: cargo de envio por distancia YA incluido en `total` (sin tarifa, ausente: el mensaje no cambia). */
  readonly envio?: number | null;
}

/** «$1,250» / «$1,250.5»: mismo texto que es-MX sin otra llamada a toLocale (guard de formato unico PL-19, apps/web/tests/formato-unico-guard.spec.ts). */
function pesos(n: number): string {
  const [entero = "0", decimales] = String(Math.round(n * 100) / 100).split(".");
  return `$${entero.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${decimales ? `.${decimales}` : ""}`;
}

function limpio(texto: string | null | undefined, max: number): string | null {
  if (typeof texto !== "string") return null;
  const t = texto.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

/** Como se cobra al entregar. */
export function lineaDeCobro(d: Pick<DatosMensajeReparto, "formaPago" | "transferenciaVerificada" | "total" | "efectivoCon">): string {
  const total = typeof d.total === "number" && Number.isFinite(d.total) ? d.total : null;
  switch (d.formaPago) {
    case "efectivo": {
      const cambio = total !== null && typeof d.efectivoCon === "number" && d.efectivoCon > total ? Math.round((d.efectivoCon - total) * 100) / 100 : null;
      return `Cobro: efectivo${total !== null ? ` ${pesos(total)}` : ""}${cambio !== null ? ` · llevar cambio de ${pesos(cambio)}` : ""}`;
    }
    case "tarjeta":
      return `Cobro: tarjeta${total !== null ? ` ${pesos(total)}` : ""} · llevar terminal`;
    case "transferencia":
      return d.transferenciaVerificada ? "Cobro: pagado por transferencia (no cobrar)" : "Cobro: transferencia por verificar (confirmar con la sucursal antes de salir)";
    default:
      return "Cobro: por confirmar con la sucursal";
  }
}

/** Texto para el grupo de reparto. Sin PII del cliente. */
export function mensajeSolicitudReparto(d: DatosMensajeReparto): string {
  const colonia = limpio(d.colonia, 80);
  const folio = d.folio === null || d.folio === undefined || d.folio === "" ? null : limpio(String(d.folio), 20);
  const hora = limpio(d.horaListo, 5);
  return [
    `Pedido a domicilio para ${colonia ?? "colonia por confirmar"}`,
    `Folio ${folio ?? "por asignar"} · listo ${hora ?? "por confirmar"}`,
    lineaDeCobro(d),
    ...(typeof d.envio === "number" && Number.isFinite(d.envio) && d.envio > 0 ? [`Envío: ${pesos(d.envio)} (incluido en el cobro)`] : []),
    `Para tomarlo, responda con el folio ${folio ?? ""}`.trim(),
  ].join("\n");
}
