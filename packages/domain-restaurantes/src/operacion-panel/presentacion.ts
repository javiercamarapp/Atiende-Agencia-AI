// De una fila de pedido a lo que pinta cada pantalla del panel del operador. Puro: sin red ni base; el reloj entra como parametro.
import type { EstadoPagoTransferencia } from "../pago-transferencia.ts";
import { MINUTOS_A_TIEMPO, SEMAFORO_EN_CAMINO_ROJO_MIN, SEMAFORO_FRACCION_AMARILLO, VENTANA_DESHACER_ENTREGA_SEG } from "../operacion/contratos.ts";
import type { AccionDisponible, EntregaChofer, OperacionHoy, Semaforo, TarjetaPedido } from "../operacion/contratos.ts";
import type { CanalPedido, PersistedOrderItem } from "../types.ts";
import type { FilaOperacion, LecturaOperacion } from "./tipos.ts";

/** Un pedido sin aceptar pasa a amarillo a los 3 min y a rojo a los 5 (misma regla que la pantalla). */
const SIN_ACEPTAR_AMARILLO_MIN = 3;
export const SIN_ACEPTAR_ROJO_MIN = 5;

export function minutosEntre(desde: string, ahoraMs: number): number {
  const t = Date.parse(desde);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((ahoraMs - t) / 60_000));
}

export function semaforoDe(estado: string, canal: CanalPedido, minutos: number): Semaforo {
  if (estado === "en_camino") {
    if (minutos >= SEMAFORO_EN_CAMINO_ROJO_MIN) return "rojo";
    return minutos >= MINUTOS_A_TIEMPO.domicilio * SEMAFORO_FRACCION_AMARILLO ? "amarillo" : "verde";
  }
  const prometido = MINUTOS_A_TIEMPO[canal];
  if (minutos > prometido || (estado === "pending" && minutos > SIN_ACEPTAR_ROJO_MIN)) return "rojo";
  if (minutos >= prometido * SEMAFORO_FRACCION_AMARILLO || (estado === "pending" && minutos > SIN_ACEPTAR_AMARILLO_MIN)) return "amarillo";
  return "verde";
}

export function resumenItems(items: readonly PersistedOrderItem[]): string {
  const texto = items.map((i) => `${i.quantity} ${i.name}${i.tortilla ? ` (${i.tortilla === "maiz" ? "maíz" : i.tortilla})` : ""}`).join(", ");
  return texto.length > 240 ? `${texto.slice(0, 239)}…` : texto;
}

export const totalPiezas = (items: readonly PersistedOrderItem[]): number => items.reduce((s, i) => s + (Number.isInteger(i.quantity) ? i.quantity : Math.ceil(i.quantity)), 0);

/** Desde cuando corre el reloj del pedido: la salida si va en camino; si no, cuando entro. */
function inicioReloj(f: FilaOperacion): string {
  return f.estado === "en_camino" ? (f.salioAt ?? f.aceptadoEn ?? f.creadoEn) : f.creadoEn;
}

/** El cliente no recibe avisos: capturado por el personal sin su permiso, o el aviso «va en camino» se omitio. */
export function sinAviso(f: FilaOperacion): boolean {
  if (f.canalCaptura !== null && f.avisoWhatsapp !== true) return true;
  return f.avisoEnCamino !== null && f.avisoEnCamino.startsWith("omitido");
}

export interface PermisosTarjeta {
  readonly despachar: boolean;
  readonly cancelar: boolean;
}

/** Lo que ESTA persona puede hacer con el pedido ahora mismo (la pantalla solo pinta estos botones; el servidor vuelve a comprobarlo). */
export function accionesDe(f: FilaOperacion, p: PermisosTarjeta): AccionDisponible[] {
  const acciones: AccionDisponible[] = [];
  if (f.estado === "pending") acciones.push("aceptar");
  if (f.estado === "preparando" && (f.canal === "recoger" || f.listoAt === null)) acciones.push("listo");
  if (f.estado === "preparando" && f.canal === "domicilio" && p.despachar) acciones.push("salio");
  if (f.estado === "listo_para_recoger" && p.despachar) acciones.push("entregar");
  if (p.cancelar && ["pending", "preparando", "listo_para_recoger", "problema"].includes(f.estado)) acciones.push("cancelar");
  return acciones;
}

const ESTADOS_TARJETA = ["pending", "preparando", "listo_para_recoger", "en_camino", "entregado", "cancelado", "problema"] as const;
type EstadoTarjeta = (typeof ESTADOS_TARJETA)[number];

export function tarjetaDe(f: FilaOperacion, ahoraMs: number, permisos: PermisosTarjeta): TarjetaPedido {
  const minutos = minutosEntre(inicioReloj(f), ahoraMs);
  const forma = f.formaPago === "efectivo" || f.formaPago === "tarjeta" ? f.formaPago : null;
  return {
    id: f.id,
    numero: f.numero,
    estado: f.estado === "completado" ? "entregado" : (ESTADOS_TARJETA as readonly string[]).includes(f.estado) ? (f.estado as EstadoTarjeta) : "problema",
    canal: f.canal,
    origen: f.canalCaptura ?? f.source,
    clienteNombre: f.clienteNombre.slice(0, 120),
    resumenItems: resumenItems(f.items),
    total: f.total,
    creadoEn: f.creadoEn,
    aceptadoEn: f.aceptadoEn,
    listoAt: f.listoAt,
    salioAt: f.salioAt,
    minutos,
    semaforo: semaforoDe(f.estado, f.canal, minutos),
    repartidorId: f.repartidorId,
    sinAviso: sinAviso(f),
    pago: { forma, pagaCon: forma === "efectivo" ? f.pagaCon : null, totalACobrar: f.total, cobrado: f.cobradoMonto !== null, cobradoMonto: f.cobradoMonto },
    accionesDisponibles: accionesDe(f, permisos),
  };
}

export function entregaDe(f: FilaOperacion, ahoraMs: number, transferencia: EstadoPagoTransferencia | null = null): EntregaChofer {
  const minutos = minutosEntre(inicioReloj(f), ahoraMs);
  const entregado = f.estado === "entregado" || f.estado === "completado";
  const limite = entregado && f.entregadoEn ? Date.parse(f.entregadoEn) + VENTANA_DESHACER_ENTREGA_SEG * 1000 : null;
  const texto = (f.direccion ?? "").slice(0, 240);
  return {
    id: f.id,
    numero: f.numero,
    estado: entregado ? "entregado" : f.estado === "en_camino" ? "en_camino" : f.estado === "problema" ? "problema" : "por_salir",
    clienteNombre: f.clienteNombre.slice(0, 120),
    direccion: { texto, colonia: f.colonia && !texto.toLowerCase().includes(f.colonia.toLowerCase()) ? f.colonia : null },
    indicaciones: f.indicaciones,
    total: f.total,
    pago: { forma: f.formaPago, pagaCon: f.formaPago === "efectivo" ? f.pagaCon : null, ...(f.formaPago === "transferencia" ? { transferencia } : {}) },
    resumenItems: resumenItems(f.items),
    totalPiezas: totalPiezas(f.items),
    salioAt: f.salioAt,
    etaAt: f.etaAt,
    minutos,
    semaforo: semaforoDe(f.estado, f.canal, minutos),
    puedeDeshacerHasta: limite !== null && limite > ahoraMs ? new Date(limite).toISOString() : null,
  };
}

// ---- Turno de hoy ----

const NO_ES_PEDIDO_TODAVIA = new Set(["programado", "por_aprobar"]);
const NO_ES_VENTA = new Set(["cancelado", "no_recogido"]);
const ENTREGADOS = new Set(["entregado", "completado"]);

const redondear = (n: number): number => Math.round(n * 100) / 100;
const promedio = (v: readonly number[]): number | null => (v.length === 0 ? null : Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10);
function percentil90(v: readonly number[]): number | null {
  if (v.length === 0) return null;
  const orden = [...v].sort((a, b) => a - b);
  return Math.round(orden[Math.min(orden.length - 1, Math.ceil(orden.length * 0.9) - 1)]! * 10) / 10;
}
const minutosDe = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 60_000;

/** Canal con que se cuenta un pedido en el turno. Lo capturado a mano por WhatsApp suma a WhatsApp. */
export function canalDeTurno(f: Pick<FilaOperacion, "source" | "canalCaptura">): string {
  if (f.canalCaptura === "whatsapp_manual") return "whatsapp";
  if (f.canalCaptura !== null) return f.canalCaptura;
  return f.source === "voice" ? "voz" : f.source;
}

/** Efectivo que un repartidor debe rendir por un pedido entregado: lo que dijo haber cobrado o, si no lo registro, el total. Solo pedidos en efectivo. */
export function efectivoDe(f: Pick<FilaOperacion, "formaPago" | "cobradoMonto" | "total">): number {
  if (f.cobradoMonto !== null) return f.cobradoMonto;
  return f.formaPago === "efectivo" ? f.total : 0;
}

export function calcularTurno(
  lectura: LecturaOperacion,
  o: { readonly desde: Date; readonly hasta: Date; readonly ahoraMs: number; readonly nombres: ReadonlyMap<string, string> },
): OperacionHoy {
  const filas = lectura.filas.filter((f) => !NO_ES_PEDIDO_TODAVIA.has(f.estado));
  const cuenta = (claves: readonly string[]): Record<string, number> => {
    const c: Record<string, number> = {};
    for (const k of claves) c[k] = (c[k] ?? 0) + 1;
    return c;
  };
  const ventas = filas.filter((f) => !NO_ES_VENTA.has(f.estado));
  const totalVentas = redondear(ventas.reduce((s, f) => s + f.total, 0));
  const entregados = filas.filter((f) => ENTREGADOS.has(f.estado) && f.entregadoEn !== null);

  // «A tiempo»: domicilio, de que entro a que se entrego; recoger, de que entro a que estuvo listo (el cliente puede pasar mas tarde).
  let aTiempo = 0;
  let evaluados = 0;
  for (const f of filas) {
    const fin = f.canal === "recoger" ? (f.listoAt ?? (ENTREGADOS.has(f.estado) ? f.entregadoEn : null)) : ENTREGADOS.has(f.estado) ? f.entregadoEn : null;
    if (fin === null || f.estado === "cancelado") continue;
    evaluados += 1;
    if (minutosDe(f.creadoEn, fin) <= MINUTOS_A_TIEMPO[f.canal]) aTiempo += 1;
  }
  const preparacion = filas.filter((f) => f.listoAt !== null && f.estado !== "cancelado").map((f) => minutosDe(f.creadoEn, f.listoAt!)).filter((m) => m >= 0);
  const aDomicilio = entregados.filter((f) => f.canal === "domicilio");
  const reparto = aDomicilio.filter((f) => f.salioAt !== null).map((f) => minutosDe(f.salioAt!, f.entregadoEn!)).filter((m) => m >= 0);

  const choferes = new Map<string, { entregas: number; efectivo: number }>();
  for (const f of entregados) {
    if (f.repartidorId === null) continue;
    const c = choferes.get(f.repartidorId) ?? { entregas: 0, efectivo: 0 };
    choferes.set(f.repartidorId, { entregas: c.entregas + 1, efectivo: redondear(c.efectivo + efectivoDe(f)) });
  }
  const alerta = (f: FilaOperacion, desde: string) => ({ pedidoId: f.id, numero: f.numero, minutos: minutosEntre(desde, o.ahoraMs) });

  return {
    corte: { desde: o.desde.toISOString(), hasta: o.hasta.toISOString() },
    pedidos: { total: filas.length, porEstado: cuenta(filas.map((f) => f.estado)) },
    ventas: totalVentas,
    ticketPromedio: ventas.length === 0 ? 0 : redondear(totalVentas / ventas.length),
    puntuales: { pct: evaluados === 0 ? null : Math.round((aTiempo / evaluados) * 1000) / 10, evaluados, umbralMin: { ...MINUTOS_A_TIEMPO } },
    tiempos: {
      preparacionMinProm: promedio(preparacion),
      entregaMinProm: promedio(reparto),
      entregaMinP90: percentil90(reparto),
      sinDato: aDomicilio.length - reparto.length,
    },
    cancelados: {
      total: filas.filter((f) => f.estado === "cancelado").length,
      porMotivo: cuenta(filas.filter((f) => f.estado === "cancelado").map((f) => f.motivoCancelacion ?? "sin_motivo")),
    },
    porCanal: cuenta(filas.map(canalDeTurno)),
    alertas: {
      sinAceptar: filas.filter((f) => f.estado === "pending" && minutosEntre(f.creadoEn, o.ahoraMs) > SIN_ACEPTAR_ROJO_MIN).map((f) => alerta(f, f.creadoEn)).slice(0, 100),
      enCaminoMas90: filas
        .filter((f) => f.estado === "en_camino" && f.salioAt !== null && minutosEntre(f.salioAt, o.ahoraMs) >= SEMAFORO_EN_CAMINO_ROJO_MIN)
        .map((f) => alerta(f, f.salioAt!))
        .slice(0, 100),
    },
    efectivoPorChofer: {
      disponible: lectura.completa,
      choferes: lectura.completa
        ? [...choferes].map(([repartidorId, c]) => ({ repartidorId, nombre: (o.nombres.get(repartidorId) ?? "").slice(0, 120), entregas: c.entregas, efectivoPorEntregar: c.efectivo })).sort((a, b) => b.entregas - a.entregas).slice(0, 50)
        : [],
    },
    actualizadoEn: new Date(o.ahoraMs).toISOString(),
  };
}
