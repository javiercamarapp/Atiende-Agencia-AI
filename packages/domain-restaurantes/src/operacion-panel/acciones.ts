// Acciones del encargado y del repartidor sobre un pedido: salir, listo, entregar, deshacer. Cada una es UNA funcion SQL atomica (092); sin ella se usa el
// camino anterior. El aviso al cliente se encola en la misma transaccion y nunca tumba la accion. La ruta autoriza antes de llamar aqui.
import type { TenantDbSession } from "@atiende/core-tenancy";
import { descripcionSeguraDeError } from "../log-seguro.ts";
import type { AvisoCaptura, MotivoAvisoOmitido, PlantillaAvisoOperacion } from "../operacion/contratos.ts";
import { VENTANA_DESHACER_ENTREGA_SEG } from "../operacion/contratos.ts";
import { changeAssignedOrderStatus, changeOrderStatus, OrderStatusTransitionError } from "../order-lifecycle.ts";
import { armarAvisoDeEstado, notifyCustomerOnOrderStatusChangeCore, PLANTILLAS_ESTADO_PEDIDO } from "../order-notifications.ts";
import type { CustomerOrderNotificationResult } from "../order-notifications.ts";
import type { RestaurantesRepository } from "../repository.ts";
import type { Order } from "../types.ts";
import { OperacionNoDisponibleError, OperacionRechazadaError } from "./tipos.ts";
import type { OperacionPanelRepository, ResultadoDeshacer, ResultadoEntrega } from "./tipos.ts";

export interface DepsAcciones {
  readonly repo: RestaurantesRepository;
  readonly panel: OperacionPanelRepository;
  readonly db: TenantDbSession;
}

const MOTIVO: Readonly<Record<NonNullable<CustomerOrderNotificationResult["reason"]>, MotivoAvisoOmitido>> = {
  no_customer_phone: "sin_telefono",
  no_whatsapp_channel: "sin_canal_whatsapp",
  sin_consentimiento: "sin_consentimiento",
  baja: "baja_whatsapp",
  falta_plantilla: "plantilla_no_aprobada",
  desactivado: "aviso_desactivado",
  ya_avisado: "no_se_pudo",
  no_aplica: "aviso_desactivado",
  status_not_notified: "aviso_desactivado",
};

export type AvisoAplicado = AvisoCaptura & { readonly yaEnviado: boolean };

/** Encola el WhatsApp del estado actual del pedido y dice que paso. Nunca lanza. */
export async function avisarEstado(repo: RestaurantesRepository, order: Order): Promise<AvisoAplicado> {
  try {
    const r = await repo.runWithRowSavepoint(() => notifyCustomerOnOrderStatusChangeCore(repo, order));
    if (r.enqueued) return { estado: "encolado", plantilla: (PLANTILLAS_ESTADO_PEDIDO[order.status]?.name as PlantillaAvisoOperacion | undefined) ?? null, motivo: null, yaEnviado: false };
    return { estado: "omitido", plantilla: null, motivo: MOTIVO[r.reason ?? "status_not_notified"], yaEnviado: r.reason === "ya_avisado" };
  } catch (err) {
    console.error("operacion: no se pudo encolar el aviso al cliente:", descripcionSeguraDeError(err));
    return { estado: "omitido", plantilla: null, motivo: "no_se_pudo", yaEnviado: false };
  }
}

/** La maquina de estados rechazo el cambio: para estas pantallas siempre es «alguien lo movio antes». */
async function sinCarrera<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof OrderStatusTransitionError) throw new OperacionRechazadaError("estado_cambio");
    throw err;
  }
}

async function releer(repo: RestaurantesRepository, organizationId: string, orderId: string): Promise<Order> {
  const order = await repo.findOrderById(organizationId, orderId);
  if (!order) throw new OperacionRechazadaError("no_encontrado");
  return order;
}

export async function despacharPedido(d: DepsAcciones, order: Order, repartidorId: string, etaMin: number): Promise<{ readonly resultado: "despachado" | "ya_aplicado" | "reasignado"; readonly salioAt: string | null; readonly aviso: AvisoAplicado | null }> {
  let r = await d.panel.despachar(order.organizationId, order.id, repartidorId, etaMin);
  if (!r) {
    const yaIba = order.status === "en_camino";
    if (yaIba && order.assignedRepartidorId === repartidorId) r = { resultado: "ya_aplicado", salioAt: null };
    else {
      await d.repo.assignRepartidorToOrder(order.organizationId, order.id, repartidorId, new Date(Date.now() + etaMin * 60_000).toISOString());
      if (!yaIba) await sinCarrera(() => changeOrderStatus(d.repo, order.organizationId, order, "en_camino", d.db, { avisarCliente: false }));
      r = { resultado: yaIba ? "reasignado" : "despachado", salioAt: null };
    }
  }
  return { ...r, aviso: r.resultado === "despachado" ? await avisarEstado(d.repo, await releer(d.repo, order.organizationId, order.id)) : null };
}

export async function marcarPedidoListo(d: DepsAcciones, order: Order, canal: "domicilio" | "recoger"): Promise<{ readonly yaAplicado: boolean; readonly listoAt: string | null; readonly aviso: AvisoAplicado | null }> {
  let r = await d.panel.marcarListo(order.organizationId, order.id);
  if (!r) {
    // Sin la 092 «listo» solo existe para recoger (es un estado); a domicilio no hay donde guardarlo.
    if (canal !== "recoger") throw new OperacionNoDisponibleError("092");
    if (order.status === "listo_para_recoger") r = { yaAplicado: true, listoAt: null };
    else {
      await sinCarrera(() => changeOrderStatus(d.repo, order.organizationId, order, "listo_para_recoger", d.db, { avisarCliente: false }));
      r = { yaAplicado: false, listoAt: null };
    }
  }
  const avisa = canal === "recoger" && !r.yaAplicado;
  return { ...r, aviso: avisa ? await avisarEstado(d.repo, await releer(d.repo, order.organizationId, order.id)) : null };
}

/** «Entregado» del repartidor. El aviso al cliente espera la ventana de «Deshacer»: si se deshace, nunca sale. */
export async function entregarPedido(d: DepsAcciones, order: Order, repartidorId: string, cobrado: number | null): Promise<ResultadoEntrega> {
  const r = await d.panel.marcarEntrega(order.organizationId, order.id, repartidorId, cobrado);
  if (!r) {
    const yaEstaba = order.status === "entregado";
    if (!yaEstaba) await sinCarrera(() => changeAssignedOrderStatus(d.repo, order.organizationId, repartidorId, order, "entregado", null, d.db));
    const entregadoAt = (yaEstaba ? order.deliveredAt : null) ?? new Date().toISOString();
    return { resultado: yaEstaba ? "ya_aplicado" : "entregado", entregadoAt, puedeDeshacerHasta: entregadoAt };
  }
  if (r.resultado === "entregado") {
    const entregado = await releer(d.repo, order.organizationId, order.id);
    try {
      await d.repo.runWithRowSavepoint(async () => {
        const aviso = await armarAvisoDeEstado(d.repo, entregado);
        if (!aviso.listo) return;
        const espera = new Date(Date.parse(r!.entregadoAt) + VENTANA_DESHACER_ENTREGA_SEG * 1000);
        if (!(await d.panel.encolarConEspera(order.organizationId, aviso.dedupeKey, aviso.payload, espera))) await notifyCustomerOnOrderStatusChangeCore(d.repo, entregado);
      });
    } catch (err) {
      console.error("operacion: no se pudo encolar el aviso de entrega:", descripcionSeguraDeError(err));
    }
  }
  return r;
}

export async function deshacerEntregaPedido(d: DepsAcciones, order: Order, repartidorId: string): Promise<ResultadoDeshacer> {
  const r = await d.panel.deshacerEntrega(order.organizationId, order.id, repartidorId);
  if (!r) throw new OperacionNoDisponibleError("092");
  return r;
}
