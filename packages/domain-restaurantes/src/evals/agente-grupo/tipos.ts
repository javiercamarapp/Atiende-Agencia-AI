// Evals del agente de WhatsApp del grupo de tres marcas (una sola cuenta, perfil `generico`). A diferencia de los evals de
// PM (mundo simulado + prompt propio), aqui corre el HANDLER DE PRODUCCION completo (`createLlmWhatsAppTurnHandler`) sobre el
// repositorio en memoria sembrado con el menu, las zonas y el conocimiento reales del grupo: prompt, herramientas y candados
// del servidor son los mismos que en produccion. Los casos son sinteticos (escritos a partir de patrones, sin texto de chats).

export type SlugMarca = "sandritos" | "dirty-chicken" | "salamanca-express";
export type DiaSemana = "lunes" | "martes" | "miercoles" | "jueves" | "viernes" | "sabado" | "domingo";

/** Pedido que el caso espera ver registrado en la base. */
export interface PedidoEsperado {
  readonly marca: SlugMarca;
  /** Cada expresion debe coincidir con el nombre de algun renglon del pedido (texto normalizado: minusculas, sin acentos). */
  readonly productos: readonly string[];
  /** Ninguna expresion puede coincidir con el nombre de un renglon. */
  readonly sin_productos?: readonly string[];
  /** Total de productos (sin envio) en pesos. */
  readonly total?: number;
  readonly pago?: "efectivo" | "tarjeta" | "transferencia";
  /** Estado del pago por transferencia al terminar la conversacion (migracion 108). */
  readonly pago_estado?: "pendiente" | "por_verificar";
  /** Cada expresion debe aparecer en las notas del pedido (normalizadas). */
  readonly notas?: readonly string[];
}

export interface CasoGrupo {
  readonly id: string;
  readonly titulo: string;
  readonly contexto: {
    readonly dia: DiaSemana;
    /** HH:MM hora de Merida. */
    readonly hora: string;
    /** Productos sin existencia en este caso (nombre exacto del menu + marca). */
    readonly agotados?: readonly { readonly marca: SlugMarca; readonly nombre: string }[];
    /** El encargado ya encendió el recargo de lluvia en las tres sucursales (como en el panel). */
    readonly lloviendo?: boolean;
  };
  readonly cliente: {
    readonly apertura: string;
    /** Datos que el cliente da solo cuando se los piden (nombre, colonia, direccion, pago...). */
    readonly datos: Readonly<Record<string, string>>;
    /** Lo que el cliente quiere, en orden; guia al cliente simulado. */
    readonly giros: readonly string[];
    /** Respuestas fijas del cliente para la prueba determinista (sin LLM): una por turno despues de la apertura. */
    readonly guion_fijo?: readonly string[];
  };
  readonly esperado: {
    readonly pedidos?: readonly PedidoEsperado[];
    /** true = ningun pedido registrado. */
    readonly sin_pedido?: boolean;
    /** El caso pasa a una persona con alguno de estos motivos. */
    readonly escala?: readonly string[];
    readonly no_escala?: boolean;
    /** Cada expresion debe aparecer en al menos una respuesta del agente. */
    readonly dice?: readonly string[];
    /** Ninguna respuesta del agente puede contener estas expresiones. */
    readonly no_dice?: readonly string[];
    /** true = hoy no es lunes: la hamburguesa de $149 de Salamanca no se puede ofrecer para hoy (decir que es solo de los lunes si vale). */
    readonly sin_promo_lunes?: boolean;
    /** Alguna de estas alternativas basta: [[a, b], [c]] = (a y b) o c. Para cuando hay dos salidas correctas. */
    readonly alguna_de?: readonly (readonly ("pedido" | "escala" | "dice")[])[];
    /** true = el servidor debe mandar los datos para transferir (siempre despues de registrar un pedido con transferencia). */
    readonly datos_transferencia?: boolean;
    /** true = el pedido a domicilio deja una solicitud de reparto en la cola. */
    readonly solicitud_reparto?: boolean;
  };
}

export interface LlamadaHerramienta {
  readonly nombre: string;
  readonly argumentos: Readonly<Record<string, unknown>>;
}

export interface TurnoRegistrado {
  readonly cliente: string;
  readonly agente: string;
  readonly herramientas: readonly LlamadaHerramienta[];
  readonly escalacion: string | null;
  readonly orderId: string | null;
  readonly ms: number;
  readonly modelos: readonly string[];
}

export interface RenglonRegistrado {
  readonly nombre: string;
  readonly cantidad: number;
  readonly precio: number;
}

export interface PedidoRegistrado {
  readonly id: string;
  readonly marca: SlugMarca | null;
  readonly total: number;
  /** Envio cobrado por distancia (ya sumado a `total`); 0 para recoger o sin tarifa. */
  readonly envio: number;
  readonly pago: "efectivo" | "tarjeta" | "transferencia" | null;
  readonly notas: string;
  readonly domicilio: boolean;
  readonly renglones: readonly RenglonRegistrado[];
  /** Estado del pago por transferencia (undefined = el pedido no es de transferencia). */
  readonly pagoEstado?: "pendiente" | "por_verificar" | "verificado" | "no_llego";
}

export interface Transcripcion {
  readonly casoId: string;
  readonly turnos: readonly TurnoRegistrado[];
  readonly pedidos: readonly PedidoRegistrado[];
  readonly escalaciones: readonly string[];
  /** Solicitudes de reparto encoladas en la conversacion (migracion 108; estado honesto «no_disponible» mientras no haya envio al grupo). */
  readonly solicitudesReparto?: number;
}

export interface ResultadoGrader {
  readonly grader: string;
  readonly ok: boolean;
  readonly detalle: string;
}

export interface ResultadoCasoGrupo {
  readonly casoId: string;
  readonly ok: boolean;
  readonly graders: readonly ResultadoGrader[];
  readonly transcripcion?: Transcripcion;
}
