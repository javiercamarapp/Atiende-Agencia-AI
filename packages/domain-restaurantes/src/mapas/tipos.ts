// Mapas, rastreo de repartidores y buscador global (migracion 112; contratos HTTP en docs/MAPAS-Y-RASTREO.md).
// La base es la autoridad de permisos (funciones definer con 42501 y RLS); esta capa solo tipa, valida entradas y degrada a «no disponible»
// contra una base sin la 112. Un dato ausente se devuelve como null: nunca un punto ni un 0 inventados.

export const FUENTES_DESTINO = ["cliente_ubicacion", "direccion_geocodificada", "zona_centroide"] as const;
export type FuenteDestino = (typeof FUENTES_DESTINO)[number];

export interface Destino {
  readonly lat: number;
  readonly lng: number;
  readonly fuente: FuenteDestino;
}

/** Lectura que puede no existir todavia en la base (sin la 112: `disponible: false`, valor null). */
export type LecturaMapas<T> = { readonly disponible: true; readonly valor: T } | { readonly disponible: false; readonly valor: null };

/** Rechazo de la base: 42501 (sin acceso) o 22023/23514 (entrada invalida). La ruta lo traduce a 403/400. */
export class MapasRechazadoError extends Error {
  constructor(
    readonly motivo: "sin_acceso" | "invalido" | "no_encontrado",
    message: string,
  ) {
    super(message);
    this.name = "MapasRechazadoError";
  }
}

/** Un ping del GPS del repartidor. `recordedAt` nulo = ahora (lo pone la base). */
export interface UbicacionNueva {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly orderId: string | null;
  readonly lat: number;
  readonly lng: number;
  readonly precisionM: number | null;
  readonly rumbo: number | null;
  readonly velocidadMps: number | null;
  readonly recordedAt: string | null;
}

/** `muy_frecuente`: otro ping del mismo repartidor hace menos de 10 s (no se guarda). `no_disponible`: base sin la 112. */
export type ResultadoUbicacion = "registrada" | "muy_frecuente" | "no_disponible";

/** Intervalo minimo entre pings del mismo repartidor que acepta la base (repartidor_ubicacion_registrar). */
export const INTERVALO_MIN_PING_S = 10;
/** Una ubicacion mas vieja que esto se marca `desactualizada` en la operacion en vivo. */
export const UBICACION_RECIENTE_S = 5 * 60;
/** Retencion de los pings (repartidor_ubicacion_purgar). */
export const RETENCION_UBICACION_DIAS = 7;
/** Maximo por tipo en el buscador global. */
export const BUSCAR_MAX_POR_TIPO = 8;

export interface UbicacionRepartidor {
  readonly lat: number;
  readonly lng: number;
  readonly precisionM: number | null;
  readonly rumbo: number | null;
  readonly velocidadMps: number | null;
  readonly orderId: string | null;
  readonly recordedAt: string;
  readonly antiguedadS: number;
}

export type EstadoUbicacion = "reciente" | "desactualizada" | "sin_ubicacion";

export interface RepartidorEnVivo {
  readonly userId: string;
  readonly nombre: string | null;
  readonly pedidosAbiertos: number;
  readonly estadoUbicacion: EstadoUbicacion;
  readonly ubicacion: UbicacionRepartidor | null;
  /** Solo en una cuenta marcada como demo: posicion calculada por el servidor (ver demostracion.ts). */
  readonly demostracion?: true;
}

export interface PedidoEnVivo {
  readonly id: string;
  readonly numero: number | null;
  readonly estado: string;
  readonly canal: string | null;
  readonly cliente: string;
  readonly createdAt: string;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
  readonly estimatedDeliveryAt: string | null;
  readonly destino: Destino | null;
  readonly repartidor: RepartidorEnVivo | null;
  /** Solo en una cuenta marcada como demo: posicion calculada por el servidor (ver demostracion.ts). */
  readonly demostracion?: true;
}

export interface OperacionEnVivo {
  readonly propertyId: string;
  readonly generadoAt: string;
  readonly sucursal: { readonly lat: number | null; readonly lng: number | null } | null;
  readonly pedidos: readonly PedidoEnVivo[];
  readonly repartidores: readonly RepartidorEnVivo[];
  /** Solo en una cuenta marcada como demo: posicion calculada por el servidor (ver demostracion.ts). */
  readonly demostracion?: true;
}

export interface RepartidorEnRuta {
  readonly userId: string;
  readonly nombre: string | null;
  readonly pedidosEnCamino: number;
  readonly ubicacion: { readonly lat: number; readonly lng: number; readonly precisionM: number | null; readonly propertyId: string; readonly recordedAt: string } | null;
  readonly antiguedadS: number | null;
}

export interface ResumenEnVivo {
  readonly alcance: "sucursal" | "cuenta";
  readonly sucursales: readonly string[];
  readonly generadoAt: string;
  readonly repartidoresEnRuta: readonly RepartidorEnRuta[];
  readonly pedidosEnCamino: number;
  readonly pedidosPendientes: number;
  readonly pedidosConProblema: number;
  readonly entregadosHoy: number;
  readonly ventaEntregadaHoyCentavos: number;
  readonly ventaEnCaminoCentavos: number;
  /** salio_at -> delivered_at de los entregados hoy que tienen ambas marcas; null si no hay muestra. */
  readonly tiempoPromedioEntregaMin: number | null;
  readonly tiempoPromedioEntregaMuestra: number;
  /** created_at -> delivered_at de los entregados hoy; null si no hay entregas. */
  readonly tiempoPromedioTotalMin: number | null;
  /** Solo en una cuenta marcada como demo: posicion calculada por el servidor (ver demostracion.ts). */
  readonly demostracion?: true;
}

export interface EventoLineaTiempo {
  readonly de: string | null;
  readonly a: string;
  readonly actor: "staff" | "agente" | "pos" | "sistema" | string;
  readonly actorNombre: string | null;
  readonly motivo: string | null;
  readonly at: string;
}

export interface LineaTiempoPedido {
  readonly orderId: string;
  readonly numero: number | null;
  readonly propertyId: string;
  readonly estado: string;
  readonly canal: string | null;
  readonly createdAt: string;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
  readonly deliveredAt: string | null;
  readonly estimatedDeliveryAt: string | null;
  readonly origen: { readonly lat: number; readonly lng: number } | null;
  readonly destino: Destino | null;
  readonly repartidor: { readonly userId: string; readonly nombre: string | null } | null;
  readonly eventos: readonly EventoLineaTiempo[];
  /** Solo en una cuenta marcada como demo: posicion calculada por el servidor (ver demostracion.ts). */
  readonly demostracion?: true;
}

export interface CeldaCalor {
  readonly lat: number;
  readonly lng: number;
  readonly entregas: number;
  /** Cuantas de esas entregas tienen destino aproximado (centro de la colonia). */
  readonly aproximadas: number;
}

export interface ConsultaCalor {
  readonly desde: string;
  readonly hasta: string;
  /** 2 (~1.1 km) o 3 (~110 m). */
  readonly decimales: 2 | 3;
  /** null = todas las sucursales visibles para quien consulta. */
  readonly propertyIds: readonly string[] | null;
}

export interface ResultadoBusqueda {
  readonly clientes: readonly { readonly id: string; readonly nombre: string | null; readonly telefono: string; readonly pedidos: number; readonly ultimoPedidoAt: string | null }[];
  readonly pedidos: readonly { readonly id: string; readonly numero: number | null; readonly cliente: string; readonly estado: string; readonly propertyId: string; readonly total: number; readonly createdAt: string }[];
  readonly productos: readonly { readonly id: string; readonly nombre: string; readonly categoria: string | null; readonly disponible: boolean }[];
}

/** 114: carga de cocina de una sucursal. `capacidadP90` null = historial insuficiente (no se dibuja el medidor). */
export interface CargaCocina {
  readonly abiertos: number;
  readonly capacidadP90: number | null;
  readonly muestras: number;
  readonly horaLocal: number;
  readonly generadoAt: string;
}

/** Una parada del repartidor en sesion. Sin destino no hay punto: se navega por la direccion escrita. */
export interface ParadaRepartidor {
  readonly orderId: string;
  readonly destino: Destino | null;
  readonly sucursal: { readonly lat: number; readonly lng: number } | null;
}

/** Pedido ficticio de una cuenta demo que se usa para que el mapa tenga movimiento. */
export interface PedidoDemostracion {
  readonly id: string;
  readonly numero: number | null;
  readonly cliente: string;
  readonly destino: Destino | null;
}

export type PasoSeguimiento = "recibido" | "preparando" | "en_camino";

/** Lo que devuelve la base (220). `interno` nunca sale del servidor. */
export interface SeguimientoCrudo {
  readonly interno: { readonly orderId: string; readonly esDemo: boolean };
  readonly restaurante: string;
  readonly sucursalNombre: string | null;
  readonly paso: PasoSeguimiento;
  readonly conProblema: boolean;
  readonly recibidoAt: string;
  readonly salioAt: string | null;
  readonly llegadaEstimadaAt: string | null;
  readonly venceAt: string;
  readonly sucursal: { readonly lat: number; readonly lng: number } | null;
  readonly destino: { readonly lat: number; readonly lng: number; readonly aproximado: boolean } | null;
  /** El repartidor atiende otra entrega (o no se sabe con certeza que venga para aca): no hay posicion que mostrar. */
  readonly otraEntrega: boolean;
  readonly repartidor: {
    readonly nombre: string | null;
    readonly ubicacion: { readonly lat: number; readonly lng: number; readonly rumbo: number | null; readonly recordedAt: string; readonly antiguedadS: number } | null;
  } | null;
}

/** Respuesta publica de /seguir/:codigo: lista cerrada de campos. */
export interface SeguimientoPublico {
  readonly restaurante: string;
  readonly sucursalNombre: string | null;
  readonly paso: PasoSeguimiento;
  readonly conProblema: boolean;
  readonly recibidoAt: string;
  readonly salioAt: string | null;
  readonly llegadaEstimadaAt: string | null;
  readonly venceAt: string;
  readonly sucursal: { readonly lat: number; readonly lng: number } | null;
  readonly destino: { readonly lat: number; readonly lng: number; readonly aproximado: boolean } | null;
  readonly otraEntrega: boolean;
  readonly repartidor: {
    readonly nombre: string | null;
    readonly ubicacion: { readonly lat: number; readonly lng: number; readonly rumbo: number | null; readonly recordedAt: string; readonly antiguedadS: number } | null;
  } | null;
  readonly demostracion: boolean;
}

export type ResultadoCrearSeguimiento = { readonly resultado: "creado"; readonly vigentes: number; readonly venceAt: string } | { readonly resultado: "no_aplica" | "tope" };
export interface EstadoSeguimiento {
  readonly vigentes: number;
  readonly venceAt: string | null;
}

export interface MapasRepository {
  /** Fija el destino del pedido (una fuente menos precisa nunca pisa a una mas precisa). */
  fijarDestino(organizationId: string, orderId: string, destino: Destino): Promise<"fijado" | "sin_cambio" | "no_disponible">;
  /** Link de Maps guardado en el domicilio del cliente (exacto, o el predeterminado si `address` es null). */
  mapsUrlGuardado(organizationId: string, customerId: string, address: string | null): Promise<string | null>;
  registrarUbicacion(u: UbicacionNueva): Promise<ResultadoUbicacion>;
  operacionEnVivo(organizationId: string, propertyId: string): Promise<LecturaMapas<OperacionEnVivo>>;
  /** `propertyIds` null = todas las sucursales visibles para quien consulta (toda la cuenta). */
  resumenEnVivo(organizationId: string, propertyIds: readonly string[] | null): Promise<LecturaMapas<ResumenEnVivo>>;
  /** valor null = el pedido no existe en esa organizacion. */
  lineaTiempo(organizationId: string, orderId: string): Promise<LecturaMapas<LineaTiempoPedido | null>>;
  calorEntregas(organizationId: string, consulta: ConsultaCalor): Promise<LecturaMapas<readonly CeldaCalor[]>>;
  buscar(organizationId: string, q: string, limite: number): Promise<LecturaMapas<ResultadoBusqueda>>;
  /** 114: no_disponible contra una base sin la 114. */
  cargaCocina(organizationId: string, propertyId: string): Promise<LecturaMapas<CargaCocina>>;
  /** Solo sesion de sistema. null = base sin la 112. */
  purgarUbicaciones(limite: number): Promise<number | null>;
  /** Paradas abiertas (por salir y en camino) del repartidor en sesion, con su destino si se conoce. */
  paradasRepartidor(organizationId: string, repartidorId: string): Promise<LecturaMapas<readonly ParadaRepartidor[]>>;
  /** Pedidos ficticios de una cuenta demo. La consulta exige la marca: en una cuenta real devuelve vacio. */
  pedidosDeDemostracion(organizationId: string, propertyId: string, limite: number): Promise<readonly PedidoDemostracion[]>;
  /** 220: recibe la huella, nunca el codigo. */
  crearSeguimiento(organizationId: string, orderId: string, huella: string): Promise<LecturaMapas<ResultadoCrearSeguimiento>>;
  estadoSeguimiento(organizationId: string, orderId: string): Promise<LecturaMapas<EstadoSeguimiento>>;
  /** Cuantos enlaces quedaron desactivados. */
  revocarSeguimiento(organizationId: string, orderId: string): Promise<LecturaMapas<number>>;
  /** Solo sesion de sistema. valor null = inexistente, vencido, revocado o pedido cerrado (no se distingue). */
  seguimientoPublico(huella: string): Promise<LecturaMapas<SeguimientoCrudo | null>>;
}
