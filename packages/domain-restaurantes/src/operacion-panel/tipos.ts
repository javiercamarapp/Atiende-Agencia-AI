// Panel del operador (captura, cola, viajes, turno y entregas del repartidor): tipos y puerto de datos. Las formas que viajan por HTTP viven en
// `../operacion/contratos.ts`; aqui esta lo que el servidor lee y escribe para armarlas. Dos adaptadores: Postgres (migraciones 090, 091, 092, 107 y 198)
// y memoria (pruebas).
import type { CanalCaptura } from "../clientes-procedencia.ts";
import type { CanalPedido, PersistedOrderItem } from "../types.ts";

/** Un pedido con lo que necesitan las pantallas de operacion. Nunca lleva telefono: ninguna de ellas lo pinta. */
export interface FilaOperacion {
  readonly id: string;
  readonly propertyId: string;
  readonly numero: number;
  readonly estado: string;
  readonly canal: CanalPedido;
  readonly source: string;
  readonly canalCaptura: CanalCaptura | null;
  readonly clienteNombre: string;
  readonly direccion: string | null;
  readonly colonia: string | null;
  readonly indicaciones: string | null;
  readonly items: readonly PersistedOrderItem[];
  readonly total: number;
  /** Cuando entro a operacion: la promocion de un programado o la creacion. ISO. */
  readonly creadoEn: string;
  readonly aceptadoEn: string | null;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
  readonly entregadoEn: string | null;
  readonly etaAt: string | null;
  readonly repartidorId: string | null;
  readonly formaPago: "efectivo" | "tarjeta" | "transferencia" | null;
  readonly pagaCon: number | null;
  readonly cobradoMonto: number | null;
  /** Solo pedidos capturados por el personal: si el cliente acepto avisos. */
  readonly avisoWhatsapp: boolean | null;
  /** Que paso con el aviso «va en camino» (107): `texto`, `plantilla` u `omitido_*`. */
  readonly avisoEnCamino: string | null;
  readonly motivoCancelacion: string | null;
}

export interface LecturaOperacion {
  readonly filas: readonly FilaOperacion[];
  /** `false` = la base no tiene las columnas de tiempos, captura y cobro (090/107): esos campos vienen en null y no significan «cero». */
  readonly completa: boolean;
}

export interface FiltroOperacion {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly estados?: readonly string[];
  /** Entro a operacion desde este instante (inclusive) y, si viene, antes de `hasta`. */
  readonly desde: Date;
  readonly hasta?: Date;
  readonly limite: number;
}

export interface CapturaPrevia {
  readonly orderId: string;
  readonly huella: string | null;
  readonly avisoWhatsapp: boolean | null;
  readonly canalCaptura: CanalCaptura | null;
  readonly capturadoPor: string | null;
}

export interface RegistroCaptura {
  readonly organizationId: string;
  readonly orderId: string;
  readonly actorUserId: string;
  readonly canalCaptura: CanalCaptura;
  readonly huella: string;
  readonly indicaciones: string | null;
  readonly pagaCon: number | null;
  /** E.164: solo se usa para la huella del consentimiento. */
  readonly telefono: string;
  readonly consentimiento: boolean;
  readonly via: "verbal_llamada" | "mostrador" | "mensaje_cliente";
}

export interface CapturaRegistrada {
  readonly avisoWhatsapp: boolean;
  readonly bloqueadoPorBaja: boolean;
  /** El pedido ya estaba registrado (dos toques a la vez con la misma llave): este no cambio nada. */
  readonly yaRegistrada: boolean;
}

export interface ResultadoDespacho {
  readonly resultado: "despachado" | "ya_aplicado" | "reasignado";
  readonly salioAt: string | null;
}
export interface ResultadoListo {
  readonly yaAplicado: boolean;
  readonly listoAt: string | null;
}
export interface ResultadoEntrega {
  readonly resultado: "entregado" | "ya_aplicado";
  readonly entregadoAt: string;
  readonly puedeDeshacerHasta: string;
}
export interface ResultadoDeshacer {
  readonly resultado: "deshecho" | "ya_aplicado";
  readonly avisoYaEnviado: boolean;
}

export type CodigoRechazoOperacion = "sin_permiso" | "no_encontrado" | "estado_cambio" | "fuera_de_ventana" | "no_despachable" | "invalido";

/** La base rechazo la accion por una regla de negocio (SQLSTATE de la 092/198). El mensaje para la persona lo pone la ruta. */
export class OperacionRechazadaError extends Error {
  constructor(readonly codigo: CodigoRechazoOperacion) {
    super(`operacion rechazada: ${codigo}`);
    this.name = "OperacionRechazadaError";
  }
}

/** Falta una migracion en esta base: la ruta responde 503 `no_disponible`. */
export class OperacionNoDisponibleError extends Error {
  constructor(migracion: string) {
    super(`Todavía no está disponible: falta actualizar la base de datos (migración ${migracion}).`);
    this.name = "OperacionNoDisponibleError";
  }
}

export interface OperacionPanelRepository {
  listar(filtro: FiltroOperacion): Promise<LecturaOperacion>;
  /** Pedidos abiertos asignados a este repartidor (por salir y en camino) mas lo que entrego desde `entregadosDesde`. */
  listarDelRepartidor(organizationId: string, repartidorId: string, entregadosDesde: Date): Promise<LecturaOperacion>;
  /** Una sola fila (para releer despues de una accion). */
  obtener(organizationId: string, orderId: string): Promise<FilaOperacion | null>;

  /** ¿La base puede registrar quien capturo y el consentimiento (198)? Sin eso no se captura. */
  capturaDisponible(): Promise<boolean>;
  buscarCaptura(organizationId: string, llave: string): Promise<CapturaPrevia | null>;
  /** Renglones de los pedidos vigentes de este telefono (10 digitos) en la sucursal desde ese instante. */
  renglonesRecientes(organizationId: string, propertyId: string, telefono10: string, desde: Date): Promise<readonly (readonly PersistedOrderItem[])[]>;
  /** Solo sesion de sistema. */
  registrarCaptura(input: RegistroCaptura): Promise<CapturaRegistrada>;

  /** `null` = la base no tiene la funcion (092): el servicio usa el camino anterior. */
  despachar(organizationId: string, orderId: string, repartidorId: string, etaMin: number): Promise<ResultadoDespacho | null>;
  marcarListo(organizationId: string, orderId: string): Promise<ResultadoListo | null>;
  marcarEntrega(organizationId: string, orderId: string, repartidorId: string, cobrado: number | null): Promise<ResultadoEntrega | null>;
  deshacerEntrega(organizationId: string, orderId: string, repartidorId: string): Promise<ResultadoDeshacer | null>;

  /** Encola un WhatsApp que sale a partir de `enviarDespues` (091). `false` = la base no puede esperar: el llamador lo encola normal. */
  encolarConEspera(organizationId: string, dedupeKey: string, payload: Readonly<Record<string, unknown>>, enviarDespues: Date): Promise<boolean>;

  /** Disponibilidad que cada repartidor marco en su perfil (044); vacio si no hay dato. */
  disponibilidadRepartidores(organizationId: string): Promise<ReadonlyMap<string, string>>;
  /** Lo cobrado que registro el repartidor por pedido (solo los que lo tienen). */
  cobrados(organizationId: string, orderIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
}
