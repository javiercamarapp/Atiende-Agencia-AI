// Doble en memoria del panel del operador para pruebas: comparte los pedidos de `InMemoryRestaurantesRepository` y refleja las reglas de las funciones de
// las migraciones 092 y 198 (una sola vez, compare-and-set, ventana de 60 s). Los permisos los comprueba la ruta, igual que en produccion antes de llegar aqui.
import { mismoTelefono } from "../phone.ts";
import type { InMemoryRestaurantesRepository } from "../in-memory-repository.ts";
import { esPedidoParaRecoger } from "../order-lifecycle.ts";
import { VENTANA_DESHACER_ENTREGA_SEG } from "../operacion/contratos.ts";
import type { Order, PersistedOrderItem } from "../types.ts";
import { OperacionRechazadaError } from "./tipos.ts";
import type {
  CapturaPrevia, CapturaRegistrada, FilaOperacion, FiltroOperacion, LecturaOperacion, OperacionPanelRepository, RegistroCaptura, ResultadoDeshacer, ResultadoDespacho, ResultadoEntrega,
  ResultadoListo,
} from "./tipos.ts";

type Extra = {
  aceptadoEn?: string | null; listoAt?: string | null; salioAt?: string | null; entregadoEn?: string | null; pagaCon?: number | null; cobradoMonto?: number | null;
  indicaciones?: string | null; colonia?: string | null; motivoCancelacion?: string | null; captura?: RegistroCaptura & { avisoWhatsapp: boolean };
};

export class InMemoryOperacionPanelRepository implements OperacionPanelRepository {
  /** `false` = base sin la 198 (captura). */
  capturaLista = true;
  /** `false` = base sin la 092 (acciones atomicas). */
  accionesListas = true;
  readonly disponibilidad = new Map<string, string>();
  /** Avisos aplazados: clave de dedupe -> payload. */
  readonly conEspera = new Map<string, { readonly payload: Readonly<Record<string, unknown>>; readonly enviarDespues: Date }>();
  /** Telefonos (E.164) que se dieron de baja: su «Sí» al personal no cuenta. */
  readonly bajas = new Set<string>();
  private readonly extras = new Map<string, Extra>();

  constructor(private readonly repo: InMemoryRestaurantesRepository, private readonly ahora: () => Date = () => new Date()) {}

  sembrar(orderId: string, extra: Extra): void {
    this.extras.set(orderId, { ...this.extras.get(orderId), ...extra });
  }

  private pedido(organizationId: string, orderId: string): Order {
    const o = this.repo.pedidosEnMemoria().find((x) => x.id === orderId && x.organizationId === organizationId);
    if (!o) throw new OperacionRechazadaError("no_encontrado");
    return o;
  }

  private mover(o: Order, cambio: Partial<Order>): void {
    const lista = this.repo.pedidosEnMemoria();
    lista[lista.indexOf(o)] = { ...o, ...cambio };
  }

  private fila(o: Order): FilaOperacion {
    const x = this.extras.get(o.id) ?? {};
    return {
      id: o.id, propertyId: o.propertyId, numero: o.orderNumber ?? this.repo.pedidosEnMemoria().indexOf(o) + 1, estado: o.status,
      canal: esPedidoParaRecoger(o, { canal: o.canal ?? null }) === true ? "recoger" : "domicilio",
      source: o.source, canalCaptura: x.captura?.canalCaptura ?? null, clienteNombre: o.customerName, direccion: o.customerAddress, colonia: x.colonia ?? null,
      indicaciones: x.captura?.indicaciones ?? x.indicaciones ?? null, items: o.items, total: o.total, creadoEn: o.promovidoAt ?? o.createdAt, aceptadoEn: x.aceptadoEn ?? null,
      listoAt: x.listoAt ?? null, salioAt: x.salioAt ?? null, entregadoEn: x.entregadoEn ?? o.deliveredAt ?? null, etaAt: o.estimatedDeliveryAt, repartidorId: o.assignedRepartidorId,
      formaPago: o.paymentMethod, pagaCon: x.captura?.pagaCon ?? x.pagaCon ?? null, cobradoMonto: x.cobradoMonto ?? null, avisoWhatsapp: x.captura?.avisoWhatsapp ?? null,
      avisoEnCamino: this.repo.getAvisoEnCaminoMarca(o.id), motivoCancelacion: x.motivoCancelacion ?? null,
    };
  }

  private lectura(ordenes: readonly Order[]): LecturaOperacion {
    return { filas: ordenes.map((o) => this.fila(o)).sort((a, b) => a.creadoEn.localeCompare(b.creadoEn)), completa: this.accionesListas };
  }

  async listar(f: FiltroOperacion): Promise<LecturaOperacion> {
    const l = this.lectura(this.repo.pedidosEnMemoria().filter((o) => o.organizationId === f.organizationId && o.propertyId === f.propertyId && (!f.estados || f.estados.includes(o.status))));
    return { ...l, filas: l.filas.filter((x) => Date.parse(x.creadoEn) >= f.desde.getTime() && (!f.hasta || Date.parse(x.creadoEn) < f.hasta.getTime())).slice(0, f.limite) };
  }

  async listarDelRepartidor(organizationId: string, repartidorId: string, entregadosDesde: Date): Promise<LecturaOperacion> {
    const l = this.lectura(this.repo.pedidosEnMemoria().filter((o) => o.organizationId === organizationId && o.assignedRepartidorId === repartidorId));
    return {
      ...l,
      filas: l.filas.filter((x) => x.estado === "preparando" || x.estado === "en_camino" || ((x.estado === "entregado" || x.estado === "completado") && x.entregadoEn !== null && Date.parse(x.entregadoEn) >= entregadosDesde.getTime())),
    };
  }

  async obtener(organizationId: string, orderId: string): Promise<FilaOperacion | null> {
    const o = this.repo.pedidosEnMemoria().find((x) => x.id === orderId && x.organizationId === organizationId);
    return o ? this.fila(o) : null;
  }

  async capturaDisponible(): Promise<boolean> {
    return this.capturaLista;
  }

  async buscarCaptura(organizationId: string, llave: string): Promise<CapturaPrevia | null> {
    const o = this.repo.pedidosEnMemoria().find((x) => x.organizationId === organizationId && x.idempotencyKey === llave);
    if (!o) return null;
    const c = this.extras.get(o.id)?.captura;
    return { orderId: o.id, huella: c?.huella ?? null, avisoWhatsapp: c?.avisoWhatsapp ?? null, canalCaptura: c?.canalCaptura ?? null, capturadoPor: c?.actorUserId ?? null };
  }

  async renglonesRecientes(organizationId: string, propertyId: string, telefono10: string, desde: Date): Promise<readonly (readonly PersistedOrderItem[])[]> {
    return this.repo.pedidosEnMemoria()
      .filter((o) => o.organizationId === organizationId && o.propertyId === propertyId && mismoTelefono(o.customerPhone, telefono10) && Date.parse(o.createdAt) >= desde.getTime() && o.status !== "cancelado" && o.status !== "no_recogido")
      .map((o) => o.items);
  }

  async registrarCaptura(i: RegistroCaptura): Promise<CapturaRegistrada> {
    this.pedido(i.organizationId, i.orderId);
    const previa = this.extras.get(i.orderId)?.captura;
    if (previa) return { avisoWhatsapp: previa.avisoWhatsapp, bloqueadoPorBaja: false, yaRegistrada: true };
    const bloqueadoPorBaja = this.bajas.has(i.telefono);
    const avisoWhatsapp = i.consentimiento && !bloqueadoPorBaja;
    this.sembrar(i.orderId, { captura: { ...i, avisoWhatsapp } });
    this.repo.seedOrderOrigen(i.orderId, { capturadoPor: i.actorUserId, canalCaptura: i.canalCaptura });
    return { avisoWhatsapp, bloqueadoPorBaja, yaRegistrada: false };
  }

  async despachar(organizationId: string, orderId: string, repartidorId: string, etaMin: number): Promise<ResultadoDespacho | null> {
    if (!this.accionesListas) return null;
    const o = this.pedido(organizationId, orderId);
    const f = this.fila(o);
    if (f.canal !== "domicilio") throw new OperacionRechazadaError("no_despachable");
    if (o.status === "en_camino") {
      if (o.assignedRepartidorId === repartidorId) return { resultado: "ya_aplicado", salioAt: f.salioAt };
      this.mover(o, { assignedRepartidorId: repartidorId });
      return { resultado: "reasignado", salioAt: f.salioAt };
    }
    if (o.status !== "preparando") throw new OperacionRechazadaError("estado_cambio");
    const ahora = this.ahora();
    this.mover(o, { status: "en_camino", assignedRepartidorId: repartidorId, estimatedDeliveryAt: new Date(ahora.getTime() + etaMin * 60_000).toISOString() });
    this.sembrar(orderId, { salioAt: ahora.toISOString() });
    return { resultado: "despachado", salioAt: ahora.toISOString() };
  }

  async marcarListo(organizationId: string, orderId: string): Promise<ResultadoListo | null> {
    if (!this.accionesListas) return null;
    const o = this.pedido(organizationId, orderId);
    const f = this.fila(o);
    if (o.status === "listo_para_recoger" || (f.canal === "domicilio" && f.listoAt !== null)) return { yaAplicado: true, listoAt: f.listoAt };
    if (o.status !== "preparando") throw new OperacionRechazadaError("estado_cambio");
    const listoAt = this.ahora().toISOString();
    if (f.canal === "recoger") this.mover(o, { status: "listo_para_recoger" });
    this.sembrar(orderId, { listoAt });
    return { yaAplicado: false, listoAt };
  }

  async marcarEntrega(organizationId: string, orderId: string, repartidorId: string, cobrado: number | null): Promise<ResultadoEntrega | null> {
    if (!this.accionesListas) return null;
    const o = this.pedido(organizationId, orderId);
    if (o.assignedRepartidorId !== repartidorId) throw new OperacionRechazadaError("no_encontrado");
    const limite = (iso: string): string => new Date(Date.parse(iso) + VENTANA_DESHACER_ENTREGA_SEG * 1000).toISOString();
    if (o.status === "entregado") {
      const en = this.fila(o).entregadoEn ?? this.ahora().toISOString();
      return { resultado: "ya_aplicado", entregadoAt: en, puedeDeshacerHasta: limite(en) };
    }
    if (o.status !== "en_camino") throw new OperacionRechazadaError("estado_cambio");
    const en = this.ahora().toISOString();
    this.mover(o, { status: "entregado", deliveredAt: en });
    this.sembrar(orderId, { entregadoEn: en, cobradoMonto: cobrado });
    return { resultado: "entregado", entregadoAt: en, puedeDeshacerHasta: limite(en) };
  }

  async deshacerEntrega(organizationId: string, orderId: string, repartidorId: string): Promise<ResultadoDeshacer | null> {
    if (!this.accionesListas) return null;
    const o = this.pedido(organizationId, orderId);
    if (o.assignedRepartidorId !== repartidorId) throw new OperacionRechazadaError("no_encontrado");
    if (o.status === "en_camino") return { resultado: "ya_aplicado", avisoYaEnviado: false };
    if (o.status !== "entregado") throw new OperacionRechazadaError("estado_cambio");
    const en = this.fila(o).entregadoEn;
    if (en === null || this.ahora().getTime() - Date.parse(en) > VENTANA_DESHACER_ENTREGA_SEG * 1000) throw new OperacionRechazadaError("fuera_de_ventana");
    this.mover(o, { status: "en_camino", deliveredAt: null });
    this.sembrar(orderId, { entregadoEn: null, cobradoMonto: null });
    this.conEspera.delete(`order-status:${orderId}:entregado`);
    return { resultado: "deshecho", avisoYaEnviado: false };
  }

  async encolarConEspera(_organizationId: string, dedupeKey: string, payload: Readonly<Record<string, unknown>>, enviarDespues: Date): Promise<boolean> {
    this.conEspera.set(dedupeKey, { payload, enviarDespues });
    return true;
  }

  async disponibilidadRepartidores(): Promise<ReadonlyMap<string, string>> {
    return this.disponibilidad;
  }

  async cobrados(_organizationId: string, orderIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return new Map(orderIds.flatMap((id) => { const m = this.extras.get(id)?.cobradoMonto; return typeof m === "number" ? [[id, m] as const] : []; }));
  }
}
