// Cierre del turno del agente de WhatsApp para los perfiles distintos de `taqueria_pm` (migracion 108). Corre en el SERVIDOR, despues del modelo y
// antes de formatear la respuesta:
//   1. Guardas de salida sobre el texto del modelo: sin numeros con forma de cuenta y sin «recibimos su pago» mientras el pago no este verificado.
//   2. Pedido registrado en ESTE turno con transferencia: el servidor agrega los datos para transferir (nunca pasaron por el modelo). Sin datos
//      capturados, escala con motivo `transferencia` para que el equipo los mande por el chat.
//   3. Pedido a domicilio registrado en ESTE turno: encola la solicitud de reparto `no_disponible` (el envio al grupo no existe aun) y avisa al gerente.
// PM no pasa por aqui: su turno queda exactamente como antes.
import { resolverZonaHorariaNegocio } from "@atiende/core-tenancy";
import { executeAgentToolSafely } from "../agent-tools/registry.ts";
import {
  AVISO_DATOS_NO_DISPONIBLES,
  AVISO_DATOS_POR_ENVIAR,
  AVISO_PAGO_PENDIENTE,
  afirmaPagoRecibido,
  bloqueDatosTransferencia,
  quitarAfirmacionDePago,
  quitarNumerosDeCuenta,
  resolverDatosTransferencia,
} from "../pago-transferencia.ts";
import { normalizePhone } from "../phone.ts";
import { MOTIVO_REPARTO_NO_DISPONIBLE, mensajeSolicitudReparto } from "../reparto/mensajes.ts";
import type { RestaurantesRepository } from "../repository.ts";
import type { Order, PerfilAgenteWhatsApp } from "../types.ts";

/** Pedido REAL que `crear_pedido` registro en este turno (ni simulado ni retenido), con los argumentos que mando el modelo. */
export interface PedidoRealDelTurno {
  readonly order: Order;
  readonly input: Readonly<Record<string, unknown>>;
}

/** Lo que el turno deja para el cierre. Lo llena `ejecutarTurno` en cuanto resuelve la configuracion. */
export interface EstadoCierreTurno {
  perfil: PerfilAgenteWhatsApp;
  /** Perfil distinto de PM con fila de configuracion propia (la misma regla que `aceptaTransferencia` del registro). */
  aceptaTransferencia: boolean;
  preview: boolean;
  entryPropertyId: string | null;
  customerName: string;
  readonly pedidos: PedidoRealDelTurno[];
}

export function estadoCierreInicial(): EstadoCierreTurno {
  return { perfil: "taqueria_pm", aceptaTransferencia: false, preview: false, entryPropertyId: null, customerName: "Cliente", pedidos: [] };
}

function esTransferencia(p: PedidoRealDelTurno): boolean {
  return p.order.paymentMethod === "transferencia" || p.input.payment_method === "transferencia";
}

function esDomicilio(p: PedidoRealDelTurno): boolean {
  if (p.order.canal) return p.order.canal === "domicilio";
  return typeof p.order.customerAddress === "string" && p.order.customerAddress.trim() !== "";
}

async function horaListo(repo: RestaurantesRepository, order: Order): Promise<string | null> {
  if (!order.programadoPara) return null;
  const instante = new Date(order.programadoPara);
  if (Number.isNaN(instante.getTime())) return null;
  try {
    const zona = resolverZonaHorariaNegocio((await repo.findBranchZonaHoraria(order.propertyId)).zonaHoraria);
    return new Intl.DateTimeFormat("es-MX", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instante);
  } catch {
    return null;
  }
}

/** Encola la solicitud de reparto del pedido y avisa al gerente. Nunca tumba el turno: el pedido ya existe. */
async function solicitarReparto(repo: RestaurantesRepository, organizationId: string, p: PedidoRealDelTurno): Promise<void> {
  if (!repo.encolarSolicitudReparto) return;
  const colonia = typeof p.input.colonia_entrega === "string" && p.input.colonia_entrega.trim() ? p.input.colonia_entrega.trim().slice(0, 200) : null;
  const folio = typeof p.order.orderNumber === "number" && p.order.orderNumber > 0 ? p.order.orderNumber : null;
  // Migracion 115: el envio por distancia ya va en `order.total`; el mensaje lo desglosa. Sin tarifa (o base sin la 115) no hay renglon.
  const envio = repo.listOrderEnvioInfo ? ((await repo.listOrderEnvioInfo(organizationId, [p.order.id]).catch(() => []))[0]?.monto ?? null) : null;
  const mensaje = mensajeSolicitudReparto({
    colonia,
    folio,
    horaListo: await horaListo(repo, p.order),
    formaPago: esTransferencia(p) ? "transferencia" : p.order.paymentMethod,
    transferenciaVerificada: false,
    total: p.order.total,
    efectivoCon: typeof p.input.efectivo_con === "number" ? p.input.efectivo_con : null,
    ...(envio !== null ? { envio } : {}),
  });
  try {
    const r = await repo.encolarSolicitudReparto({ organizationId, orderId: p.order.id, estado: "no_disponible", motivo: MOTIVO_REPARTO_NO_DISPONIBLE, mensaje, folio: folio === null ? null : String(folio), colonia });
    if (r === "encolada" && repo.notificarSolicitudRepartoManual) await repo.notificarSolicitudRepartoManual(organizationId, p.order.propertyId, p.order.id, folio);
  } catch {
    // La solicitud es un complemento: un fallo aqui no deshace ni oculta el pedido ya registrado.
  }
}

function isToolErrorResult(result: unknown): boolean {
  return typeof result === "object" && result !== null && "error" in result;
}

export interface ResultadoCierreTurno {
  readonly reply: string;
  readonly escalacion?: { readonly motivo: string };
}

/**
 * Cierre del turno (solo perfiles distintos de `taqueria_pm`). `reply` es el texto final del turno ANTES del formato de WhatsApp.
 * Los datos para transferir se agregan DESPUES de las guardas: nunca los toca la guarda de numeros de cuenta, y el modelo nunca los vio.
 */
export async function cerrarTurnoGenerico(
  repo: RestaurantesRepository,
  ctx: { readonly organizationId: string; readonly phone: string; readonly sourceEventId: string | null; readonly estado: EstadoCierreTurno },
  turno: ResultadoCierreTurno,
): Promise<ResultadoCierreTurno> {
  const { estado } = ctx;
  if (estado.perfil === "taqueria_pm") return turno;
  let reply = quitarNumerosDeCuenta(turno.reply);
  if (afirmaPagoRecibido(reply)) {
    const actual = repo.leerEstadoPagoTransferenciaReciente ? await repo.leerEstadoPagoTransferenciaReciente(ctx.organizationId, normalizePhone(ctx.phone)).catch(() => undefined) : undefined;
    if (actual !== "verificado") reply = quitarAfirmacionDePago(reply);
  }
  let escalacion = turno.escalacion;
  if (estado.preview) return { reply, ...(escalacion ? { escalacion } : {}) };

  const avisos: string[] = [];
  for (const p of estado.pedidos) {
    if (!esTransferencia(p) || !estado.aceptaTransferencia) continue;
    const datos = await resolverDatosTransferencia(repo, ctx.organizationId, p.order.propertyId).catch(() => ({ disponible: false, texto: null }));
    if (datos.texto) {
      avisos.push(`${AVISO_PAGO_PENDIENTE}\n\n${bloqueDatosTransferencia(datos.texto)}`);
      continue;
    }
    // Sin datos capturados (o base sin la 108): el pedido queda registrado con pago pendiente y una persona manda los datos por este chat.
    const folio = typeof p.order.orderNumber === "number" && p.order.orderNumber > 0 ? `#${p.order.orderNumber}` : "recien registrado";
    const aviso = await executeAgentToolSafely(
      repo,
      {
        organizationId: ctx.organizationId,
        channel: "whatsapp",
        phone: ctx.phone,
        lockedPropertyId: estado.entryPropertyId,
        entryPropertyId: estado.entryPropertyId,
        sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:transferencia:${p.order.id}`.slice(0, 200) : null,
      },
      "escalar_a_humano",
      { customer_name: estado.customerName, motivo: "transferencia", resumen: `Pedido ${folio} registrado con pago por transferencia y no hay datos para transferir capturados: mande al cliente los datos por este chat y verifique el pago en Pedidos.` },
    );
    if (isToolErrorResult(aviso.result)) {
      avisos.push(AVISO_DATOS_NO_DISPONIBLES);
    } else {
      avisos.push(AVISO_DATOS_POR_ENVIAR);
      escalacion = escalacion ?? { motivo: "transferencia" };
    }
  }
  for (const p of estado.pedidos) if (esDomicilio(p)) await solicitarReparto(repo, ctx.organizationId, p);

  const final = avisos.length > 0 ? [reply.trim(), ...new Set(avisos)].filter(Boolean).join("\n\n") : reply;
  return { reply: final, ...(escalacion ? { escalacion } : {}) };
}
