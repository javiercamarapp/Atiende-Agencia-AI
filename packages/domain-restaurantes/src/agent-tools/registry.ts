// REGISTRO UNICO de tools de dominio del agente de restaurantes, compartido por WhatsApp y
// voz (ADR-PM-001 §5.4, brecha B9). Antes existian dos copias: `TOOLS` + `executeToolCall`
// en whatsapp/llm-turn-handler.ts y los handlers HTTP de apps/api (voice-tools.ts/public.ts).
// Ahora hay UNA definicion tipada (nombre, descripcion, esquema JSON, canales) y UN ejecutor:
// cada canal solo traduce formato (WhatsApp -> `LlmToolDefinition`; voz -> JSON de proveedor
// via `exportVoiceToolManifest`).
//
// Reglas de aislamiento que el registro impone a AMBOS canales:
//   * El telefono del cliente sale del CONTEXTO (`ctx.phone`: remitente de WhatsApp o token
//     de llamada firmado), nunca de los argumentos que escribe el modelo. Ninguna tool
//     declara un parametro de telefono.
//   * Si el contexto fija una sucursal (`ctx.lockedPropertyId`: token de llamada o numero de
//     WhatsApp de sucursal), una tool que apunte a otra sucursal de la organizacion se
//     rechaza.
import { conConsultasExternas, ConsultaExternaPendienteError } from "@atiende/db";
import { descripcionSeguraDeError } from "../log-seguro.ts";
import { createHash } from "node:crypto";
import { registerCallbackRequest } from "../callback-requests.ts";
import { decidirBloqueoAlergia, evidenciaAlergiaEnSesion, MARCA_AVISO_URGENTE, notaAlergiaDelPedido, notaPreferenciaDelPedido, notasConAlergia, notasConPreferencia, rechazoAlergiaSinConfirmar, type EstadoAlergia, type MensajeSalud } from "../whatsapp/cerebro-v2/salud.ts";
import type { AvisoDelTelefono } from "../repository.ts";
import { avisoCreadoUrgente, planDeAviso, categoriaDeRazon, normAviso, VENTANA_AVISO_DUPLICADO_MIN } from "../whatsapp/cerebro-v2/avisos.ts";
import { claseDelRechazoOtroPedido, entradaClasificadorPedidoAparte, idsPedidosCreadosEnSesion, motivoOtroPedidoEnSesion, RECHAZO_COTIZA_OTRO_PEDIDO, RECHAZO_COTIZA_PEDIDO_APARTE, type EntradaIntencionPedidoAparte, type IntencionPedidoAparte } from "../whatsapp/cerebro-v2/pedido-aparte.ts";
import type { MensajeHilo } from "../whatsapp/cerebro-v2/texto-plano.ts";
import { montoDichoPorElCliente } from "../whatsapp/cerebro-v2/pago.ts";
import { tortillaDichaPorElCliente, tortillaUnicaDelTexto } from "./tortilla-dicha.ts";
import { MOTIVOS_AVISO_CON_PEDIDO, armarBloquePedidoParaAviso, componerMensajeAviso, corregirAvisoCotizado } from "../aviso-pedido-gerente.ts";
import { cargarMemoria, evaluarReincidencia } from "../cliente-360/memoria.ts";
import { elegirPedido, repetirPedido } from "../cliente-360/repetir.ts";
import { getCustomerDetailById, lookupCustomerConPedidoReciente } from "../customers.ts";
import { VENTANA_PEDIDO_RECIENTE_MIN, buscarPedidoRecienteConSucursal, estadoParaCliente } from "../pedido-reciente.ts";
import { pedidosConDetalle } from "../pedido-historico.ts";
import { fusionarRenglonesPorProducto } from "../promotions.ts";
import { aclararGuacamoleExtra } from "../whatsapp/guards.ts";
import { sanitizeInlineText } from "../text-sanitize.ts";
import { OrderValidationError, RechazoConClaseError, esGuardaSqlDeNegocioDePedido } from "../errors.ts";
import { TRANSFERENCIA_NO_ACEPTADA, type FormaPago } from "../pago-transferencia.ts";
import { normalizePhone, toWhatsAppRecipient } from "../phone.ts";
import { resolverMenuPdf } from "../menu-pdf.ts";
import type { ResultadoMenuPdf } from "../menu-pdf.ts";
import { mismosRenglones, VENTANA_PEDIDO_IGUAL_MIN } from "../pedido-igual-reciente.ts";
import { PROPINA_PORCENTAJE_MAX } from "../whatsapp/guards.ts";
import { composicionParaProducto, pesoPedidoEnConsulta } from "../peso-composicion.ts";
import { matchesProductSearch, pesoDeProductoEnGramos, requiresAdultConfirmation, tokenizeForProductSearch, unidadDeVenta } from "../product-search.ts";
import { avisoUnidadPorTabla, ordenesInterpretadasSinPreguntar, piezasEsperadasDeGringaOMestiza, piezasEsperadasDePlatilloPorOrden, piezasPorOrdenDe } from "../unidades-pm.ts";
import { canonicalRequestedComplement, complementosExcluidosEnNotas, COMPLEMENTOS_PEDIBLES, DEFAULT_COMPLEMENTS, etiquetaComplementoResumen, isTortillaChoice, normalizarTortilla, PM_BASIC_COMPLEMENTS } from "../order-quote.ts";
import { componentesLocales, estaAbiertoAhora, aperturaConExcepciones, evaluarUltimoPedido, fechaLocal, fraseUltimoPedido, horaHablada, horaLegible, tieneUltimoPedidoPorTipo } from "../horarios.ts";
import { evaluarDomicilioSucursal } from "../domicilio-sucursal.ts";
import { resolverZonaHorariaNegocio } from "@atiende/core-tenancy";
import { assignBranch, radioRepartoDelPerfil } from "../branch-assignment.ts";
import { COORDENADAS_PROPUESTAS_PM, coordenadasPropuestasActivas } from "../coordenadas-sucursales.ts";
import { evaluarDireccionEntrega, faltantesEnUnMensaje } from "../direccion-pin-tablaje.ts";
import { geocercasActivas } from "../geocercas.ts";
import { GEOCERCAS_PM } from "../seed/geocercas-pm.ts";
import { kmAproxTexto } from "../nearest-branch.ts";
import { SUCURSALES_QUE_NO_REPARTEN_PM } from "../sugerencia-despacho.ts";
import { formatUbicacionEntregaNota, type UbicacionEntrega } from "../whatsapp/location.ts";
import { knownAmountsOfQuote, MARCA_TOTAL_DE_DOS_PEDIDOS, pareceCalleNoColonia, requierePinAntesDeCrear } from "../whatsapp/guards.ts";
import { matchKnownZone, mensajeSoloEntreSemana, productoNoSeVendeEseDia } from "../reglas-pedido.ts";
import { CATEGORIAS_SIN_SALSA, assertSeEnvianADomicilio, createOrder, prepareCreateOrder, quoteOrder, resolveBranchOrderItems, searchProducts, type PreparedOrder, type QuotePolicyInfo, type QuotePromotionInfo } from "../orders.ts";
import { mismoPuntoCotizado, ENVIO_POR_CONFIRMAR_MENSAJE, type EnvioCotizado } from "../envio-pedido.ts";
import { acumuladoReciente, evaluarPedidoGrande, motivoAvisoPedidoGrande, PEDIDO_GRANDE_KG, pesoTotalKg, PedidoGrandeRetenidoError, resumenPedidoGrande, type MotivoPedidoGrande } from "../pedido-grande.ts";
import type { PedidoGrandeHook } from "../autopiloto/tipos.ts";
import { pedidoAceptaAgregado } from "../agregados/tipos.ts";
import type { AgregadosHook } from "../agregados/tipos.ts";
import { RestaurantesConfigUnavailableError, type RestaurantesRepository } from "../repository.ts";
import { parsearProgramadoPara } from "../pedidos-programados.ts";
import {
  assertCanConfirm,
  assertCanCreate,
  FLOW_ROW_TTL_SECONDS,
  QUOTE_TTL_MS,
  fingerprintOrder,
  huellaDeCarrito,
  itemsDeHuella,
  MISMO_PEDIDO_VENTANA_MS,
  priceSignature,
  idsDeOtrosProductosReales,
  reconciliarConCotizacion,
  resolverRenglonesCotizados,
  OrderFlowViolationError,
  rechazaElResumen,
  resumenMostradoEnHistorial,
  esRespuestaDePagoOPropina,
  asistentePidioConfirmarResumen,
  warnOrderFlowUnavailable,
  type OrderFlowContext,
  type OrderFlowRef,
  type OrderFlowSnapshot,
  type OrderFlowState,
  type OrderFlowViolationCode,
  type QuotedItem,
} from "./order-flow.ts";
import {
  cierreMaquinaActiva,
  clasificarRespuestaCierre,
  datosDeCierreDeContexto,
  datosDeCierreDeEntrada,
  datosDelMensaje,
  billeteExplicitoDelMensaje,
  formaDePagoNombrada,
  formasDePagoMencionadas,
  HABLA_DE_PAGO,
  normalizar,
  decidirConfirmacion,
  etiquetaHoraEntrega,
  firmaDeCierre,
  horaCotizadaContradiceAlCliente,
  horaDichaPorElCliente,
  instanteDeHoraDicha,
  mensajeDatosCambiaron,
  resumenCanonico,
  sanearNotaDeResumen,
} from "./cierre-maquina.ts";
import { datosCierreDeCotizacion, type DatosCierre } from "./cierre-determinista.ts";
import type {
  CanalPedido,
  CreateOrderInput,
  DefaultComplement,
  DoubleSalsa,
  Order,
  OrderQuote,
  RequestedComplement,
  RequestedOrderItemInput,
  TortillaChoice,
} from "../types.ts";
import { buscarSucursalParaClientes, resumenSucursalesParaClientes } from "../solo-venta-local.ts";

/** Canales del agente: WhatsApp y llamada. El pedido en linea (checkout web) ya no existe. */
export type AgentChannel = "whatsapp" | "voz";

/** Modo de ejecucion del registro. `real` (por omision) = comportamiento de siempre. `preview` = prueba del dueno en el
 * panel: las lecturas y la maquina de estados del pedido son reales, pero NINGUNA herramienta escribe pedidos, clientes,
 * comandas, avisos ni correos (ver `crear_pedido` y `registrar_contacto` / `escalar_a_humano` en `dispatchTool`). El modo
 * lo fija SOLO el servidor en el contexto; ninguna herramienta lo lee de los argumentos del modelo (leccion X48 del
 * original: un `modo_prueba` manipulable por el LLM fue un bug real). */
export type AgentToolMode = "real" | "preview";

/** Prefijo de los folios de los pedidos simulados de la preview. */
export const FOLIO_PREVIEW_PREFIJO = "PRUEBA-";

/** Prefijo del rango de telefonos ficticios reservado para las conversaciones de preview (10 digitos nacionales). No es
 * un numero asignable a un cliente real: el 55 5550 se reserva para pruebas y el panel nunca lo muestra como cliente. */
export const TELEFONO_PREVIEW_PREFIJO = "555550";

/** Telefono ficticio estable por sesion de preview: `TELEFONO_PREVIEW_PREFIJO` + 4 digitos derivados de la sesion. */
export function telefonoFicticioPreview(sesionId: string): string {
  let h = 0;
  for (let i = 0; i < sesionId.length; i++) h = (h * 31 + sesionId.charCodeAt(i)) >>> 0;
  return `${TELEFONO_PREVIEW_PREFIJO}${String(h % 10000).padStart(4, "0")}`;
}

export function esTelefonoPreview(telefono: string | null | undefined): boolean {
  return typeof telefono === "string" && /^\d{10}$/.test(telefono) && telefono.startsWith(TELEFONO_PREVIEW_PREFIJO);
}

export type AgentToolName =
  | "buscar_cliente"
  | "historial_pedidos"
  | "repetir_pedido"
  | "consultar_sucursal"
  | "buscar_sucursal_cercana"
  | "buscar_producto"
  | "cotizar_pedido"
  | "confirmar_resumen"
  | "crear_pedido"
  | "registrar_contacto"
  | "enviar_menu"
  | "escalar_a_humano"
  | "solicitar_agregado_pedido";

/** Subconjunto de JSON Schema que usan las tools (mismo shape que `LlmToolDefinition.parameters`). */
export interface AgentToolJsonSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
}

export interface AgentToolDefinition {
  readonly name: AgentToolName;
  readonly description: string;
  readonly parameters: AgentToolJsonSchema;
  readonly channels: readonly AgentChannel[];
}

export interface AgentToolContext {
  readonly organizationId: string;
  /** Cerebro v2 (bandera por organizacion, migracion 190): buscar_producto usa la busqueda medida del suelto antes que la de siempre. */
  readonly cerebroV2?: boolean;
  /** Cerebro v2 (bloque 4): el hilo en el formato del suelto (con tool_calls y resultados) para la guarda de otro pedido en la sesion de crear_pedido. */
  readonly hiloV2?: readonly MensajeHilo[];
  /** Cerebro v2 (bloque 4, suelto ~8022-8045): el clasificador «¿aparte?» ya conectado (gateway, rol y plazo del turno). Ausente = sin clasificador (null, modo R24). */
  readonly clasificarAparte?: (entrada: EntradaIntencionPedidoAparte) => Promise<IntencionPedidoAparte | null>;
  /** Cerebro v2: el aviso que deja ESTA llamada (escalar_a_humano del servidor) es URGENTE. Lo pone el turno con la decision determinista; el modelo no lo controla. */
  readonly avisoUrgente?: boolean;
  readonly channel: AgentChannel;
  /** Telefono del cliente tomado del CONTEXTO (remitente de WhatsApp / token de llamada).
   * `null` = el canal no lo conoce (voz sin token de llamada, camino legado). */
  readonly phone: string | null;
  /** `true` cuando el telefono lo DICTO el cliente en una llamada, o lo reporto la linea sin que la red lo certificara ni el cliente confirmara un dato suyo: nadie verifico que sea suyo, asi que las herramientas de
   * Cliente 360 (buscar_cliente, historial_pedidos, repetir_pedido) lo tratan como cliente nuevo y NO devuelven nombre, direcciones ni pedidos de ese numero. */
  readonly phoneDeclared?: boolean;
  /** Sucursal fijada por el contexto (token de llamada / numero de WhatsApp de sucursal). */
  readonly lockedPropertyId?: string | null;
  /** Sucursal del numero de WhatsApp por el que entro el chat. NO fija la sucursal del pedido (el cliente puede pedir en otra): solo
   * identifica a quien le toca el aviso de `escalar_a_humano` / `registrar_contacto` (el callback queda con `property_id`, no solo para la org). */
  readonly entryPropertyId?: string | null;
  /** Maquina de estados del pedido (order-flow.ts). Ausente = sin exigir cotizacion/confirmacion
   * (camino legado: voz con secreto global sin token de llamada). */
  readonly flow?: OrderFlowRef;
  /** Ultima ubicacion que el cliente COMPARTIO por WhatsApp (lat/lng reales del mensaje, no inventadas
   * por el modelo). Alimenta `buscar_sucursal_cercana` cuando el modelo no manda coordenadas. */
  readonly sharedLocation?: { readonly lat: number; readonly lng: number; readonly dePedidoAnterior?: boolean } | null;
  /** Ultimo destino de entrega que dio el cliente (pin de WhatsApp o link de Maps); `crear_pedido` lo guarda en el pedido solo, el modelo no lo repite. */
  readonly ubicacionEntrega?: UbicacionEntrega | null;
  /** Id del evento que origina las llamadas a herramientas (WhatsApp: id del mensaje de Meta; voz: id de la llamada). Hace idempotente
   * el aviso al equipo (`escalar_a_humano` / `registrar_contacto`, migracion 047): el mismo evento y motivo nunca crean dos avisos. */
  readonly sourceEventId?: string | null;
  /** `real` (por omision) o `preview` (sin efectos). SOLO lo fija el servidor, nunca el modelo ni el cliente. */
  readonly modo?: AgentToolMode;
  /** Solo `preview`: cliente de la organizacion que el panel eligio para «simular cliente conocido». `buscar_cliente`
   * lo resuelve con `getCustomerDetailById` (solo lectura, acotado a la organizacion). */
  readonly previewCustomerId?: string | null;
  /** PM R21 (T7-061): SOLO el servidor lo pone en `true` cuando el mismo evalua el umbral de pedido grande y deja el aviso `pedido_grande` (turno muerto con una cotizacion grande, aviso honesto).
   * Sin el, `escalar_a_humano` con motivo `pedido_grande` se acepta unicamente si la cotizacion vigente del flujo supera el umbral. Nunca viene del modelo ni del cliente. */
  readonly pedidoGrandeDelServidor?: boolean;
  /** El aviso de ESTA llamada lo deja el servidor (el modelo dijo «ya avisé» sin escalar): su resumen cita al cliente, no lo redactó el modelo, así que las guardas que
   * juzgan el resumen del modelo (zona, dirección) no aplican. Solo lo fija el servidor. */
  readonly avisoDelServidor?: boolean;
  /** Autopiloto: con el, un pedido grande de WhatsApp/voz se CREA y queda `por_aprobar` (la sucursal lo aprueba con un clic). Sin el (o con la base sin la
   * migracion 050) `crear_pedido` sigue por el aviso `escalada:pedido_grande` de siempre. Solo lo fija el servidor. */
  readonly pedidoGrande?: PedidoGrandeHook;
  /** Agregados por validar (migracion 099): crea la solicitud que la sucursal acepta o rechaza. Sin el (o con la base sin migrar) `solicitar_agregado_pedido` cae al aviso de siempre
   * (`escalar_a_humano`, cancelacion_modificacion). Solo lo fija el servidor. */
  readonly agregados?: AgregadosHook;
  /** Mide `buscar_sucursal_cercana` contra los pines propuestos de Google (`COORDENADAS_PROPUESTAS_PM`) en lugar de las coordenadas vigentes. Ausente = la bandera
   * `RESTAURANTES_USAR_COORDENADAS_PROPUESTAS`, APAGADA por omision (decision de Javier). Solo lo fija el servidor. */
  readonly usarCoordenadasPropuestas?: boolean;
  /** Ultimos mensajes (cliente y agente) de esta conversacion de WhatsApp. Solo lo fija el servidor; alimenta guardas que comparan lo que dijo el cliente, y si ya se le aclaro, con lo que cotiza el
   * modelo (p. ej. «guacamole» contra «Extra Guacamole»). Ausente (voz, camino legado) = esas guardas no opinan. */
  readonly conversacionReciente?: readonly { readonly role: "user" | "assistant"; readonly content: string; readonly at?: string }[];
  /** El perfil exige que la forma de pago de crear_pedido la haya dicho el cliente aunque no corra el cerebro v2 (PM; ronda 95). */
  readonly exigirPagoDicho?: boolean;
  /** Base https publica donde estan los PDF del menu por sucursal (`PM_MENU_PDF_BASE_URL`). Solo la fija el servidor. Ausente = `enviar_menu` comparte el enlace de la pagina oficial del menu. */
  readonly menuPdfBaseUrl?: string | null;
}

export interface AgentToolOutcome {
  /** `true` cuando la tool corrio en modo preview y simulo su efecto (el pedido/aviso NO existe en la base). */
  readonly simulated?: boolean;
  /** Respuesta "wire" (snake_case) que ve el LLM de WhatsApp; la voz la usa salvo donde su
   * contrato historico difiere y lee `raw`. */
  readonly result: unknown;
  /** Objeto de dominio sin transformar (OrderQuote / Order), para los envoltorios HTTP de voz. */
  readonly raw?: unknown;
  readonly orderId: string | null;
  readonly propertyId: string | null;
  /** true solo cuando `executeAgentToolSafely` atrapo una excepcion que NO es una regla de negocio
   * (p. ej. un error de base de datos). Sirve a la observabilidad para separar `error_sistema` de `error_regla`. */
  readonly fallaSistema?: boolean;
  /** Huella de la cotizacion vigente (solo cotizar_pedido con maquina de estados activa). */
  readonly quoteHash?: string;
  /** crear_pedido de VOZ repetido tras un intento incierto (timeout del worker): devuelve el pedido ya registrado, sin crear otro. */
  readonly yaRegistrado?: boolean;
  /** crear_pedido: el pedido SI se creo pero quedo retenido (`por_aprobar`, pedido grande). Quien llama NO debe encolar su comanda al POS ni avisar "recibido":
   * eso lo hace la aprobacion con un clic. */
  readonly pedidoRetenido?: boolean;
  /** Codigo de la violacion de la maquina de estados que el SERVIDOR rechazo a proposito (solo `executeAgentToolSafely`, con `{error}`). */
  readonly rechazoDelFlujo?: OrderFlowViolationCode;
  /** Cerebro v2: clase del rechazo de crear_pedido (alergia en espera o la guarda del pedido en la sesion), para el texto final del turno. Nunca la ve el modelo. */
  readonly rechazoClase?: { readonly clase: RechazoConClaseError["clase"]; readonly pregunta?: string; readonly sucursal?: { readonly name?: string | null; readonly phone?: string | null } | null };
}

// ─────────────────────────────────────────────────────────────────────────
// Definiciones (una sola fuente)
// ─────────────────────────────────────────────────────────────────────────

/** Motivos con los que el agente pasa una conversacion a una persona. Los cinco primeros son los
 * historicos (genericos); el resto son los de la matriz de escalacion de Los Taquitos de PM (quejas,
 * modificacion de platillos, pago por transferencia, tiempos de entrega, etc.). Un valor fuera de la
 * lista se guarda como `otro`: el motivo viaja a la bandeja del gerente y no puede ser texto libre. */
export const MOTIVOS_ESCALACION = [
  "cliente_lo_pide",
  "queja",
  "no_puedo_resolver",
  "pedido_especial",
  "otro",
  "modificacion_platillo",
  "transferencia",
  "tiempos_entrega",
  "pedido_grande",
  "cancelacion_modificacion",
  "reposicion_descuento",
  "alergia_salud",
  "zona_no_reconocida",
  "zona_ambigua",
  "producto_agotado",
  "no_entiende",
  "falla_sistema",
  "cobro_duplicado",
  "urgencia",
  "privacidad_arco",
] as const;
export type MotivoEscalacion = (typeof MOTIVOS_ESCALACION)[number];

/** Motivos que el sistema usa por su cuenta (vueltas agotadas, limites de la llamada) y que NO se ofrecen al modelo: PM Ronda 12 (T7-008 Luna r1) el modelo escalaba
 * `no_puedo_resolver` ante un producto que no existe ("chistorra") y la toma callaba al agente. Siguen siendo motivos validos (`normalizarMotivoEscalacion`). */
export const MOTIVOS_SOLO_DEL_SISTEMA: ReadonlySet<string> = new Set(["no_puedo_resolver"]);

/** PM R21 (T7-061): `pedido_grande` lo fija SOLO el servidor al superar el umbral (cotizar/crear). Si el modelo lo manda en `escalar_a_humano` se rechaza: una compra
 * normal escalada asi abria una toma de handoff y el «sí» del resumen ya no creaba el pedido. */
/** ¿La cotizacion vigente (mas lo ya creado en la sesion) supera el umbral de total de pedido grande? Es la unica señal que el servidor tiene a mano en la herramienta. */
/** Piezas/ordenes a partir de las cuales una SOLICITUD ya es de pedido grande aunque aun no haya cotizacion (el prompt: «mas de 30 piezas de un producto o varios kilos»). */
export const SOLICITUD_GRANDE_PIEZAS = 30;
const CANTIDAD_PALABRAS: Readonly<Record<string, number>> = { mil: 1000, cien: 100, ciento: 100, doscientos: 200, quinientos: 500 };

/** Pura: ¿el texto del CLIENTE pide una cantidad de pedido grande (mas de 30 piezas/ordenes, mas del umbral de kilos o «mil»...)? «1/4 kg de pechuga» o «2 ordenes» no. */
export function solicitudEsPedidoGrande(texto: string): boolean {
  const t = texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/,(?=\d{3}\b)/g, "");
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|kgs)\b/g)) if (Number(m[1]!.replace(",", ".")) > PEDIDO_GRANDE_KG) return true;
  for (const m of t.matchAll(/\b(\d+)\s*(?:ordenes|orden|piezas?|tacos?|gringas?|mestizas?|quesadillas?|tortas?|alitas|porciones|platillos?|pedidos?)\b/g)) if (Number(m[1]) > SOLICITUD_GRANDE_PIEZAS) return true;
  for (const m of t.matchAll(/\b(mil|cien|ciento|doscientos|quinientos)\s+(?:ordenes|orden|piezas?|tacos?|gringas?|mestizas?|quesadillas?|tortas?)\b/g)) if ((CANTIDAD_PALABRAS[m[1]!] ?? 0) > SOLICITUD_GRANDE_PIEZAS) return true;
  return false;
}

async function servidorConfirmaPedidoGrande(repo: RestaurantesRepository, ctx: AgentToolContext): Promise<boolean> {
  if (ctx.pedidoGrandeDelServidor === true) return true;
  // Sin flujo de pedido (voz, otros llamadores): no hay con que contrastar y NO se rechaza a ciegas (el servidor de `crear_pedido` retiene el pedido grande por su cuenta).
  if (!ctx.flow) return true;
  // La solicitud del propio cliente (sus ultimos mensajes) ya pide una cantidad de pedido grande: el servidor lo reconoce sin esperar a la cotizacion.
  if ((ctx.conversacionReciente ?? []).filter((m) => m.role === "user").slice(-3).some((m) => solicitudEsPedidoGrande(m.content))) return true;
  const contexto = (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key))?.context;
  if (!contexto || typeof contexto.quotedTotal !== "number") return false;
  // Misma regla que el servidor aplica al crear: total acumulado, kilos y (sin historial y en efectivo) el umbral menor.
  const cliente = ctx.phone ? await repo.findCustomerByPhone(ctx.organizationId, normalizePhone(ctx.phone)).catch(() => null) : null;
  const sesionPedidos = contexto.sessionPedidos ?? 0;
  const pesoKg = pesoTotalKg((contexto.quotedItems ?? []).map((i) => ({ name: i.name, quantity: i.qty }))) + (contexto.sessionPesoKg ?? 0);
  return (
    evaluarPedidoGrande({
      total: Math.round((contexto.quotedTotal + (contexto.sessionTotal ?? 0)) * 100) / 100,
      pesoKg,
      pagaEfectivo: contexto.quotedPago === "efectivo",
      sinHistorial: !cliente || cliente.orderCount - sesionPedidos <= 0,
    }) !== null
  );
}

export const INSTRUCCION_PEDIDO_GRANDE_SOLO_SERVIDOR = "El motivo pedido_grande lo fija el sistema al superar el umbral; no lo use. Si el cliente quiere cerrar su pedido, siga con cotizar_pedido y crear_pedido. Si necesita una persona por otra razón, use el motivo que corresponda (por ejemplo pedido_especial u otro).";

export function normalizarMotivoEscalacion(raw: unknown): MotivoEscalacion {
  return typeof raw === "string" && (MOTIVOS_ESCALACION as readonly string[]).includes(raw) ? (raw as MotivoEscalacion) : "otro";
}

const ITEM_SCHEMA = {
  type: "object",
  properties: {
    product_id: { type: "string" },
    product_name: { type: "string", description: "Nombre exacto devuelto por buscar_producto." },
    requested_quantity: { type: "integer", description: "Cantidad de piezas/unidades que pidio el cliente, no el numero de paquetes." },
    tortilla: { type: "string", enum: ["maiz", "harina", "mixta"] },
  },
  required: ["product_id", "product_name", "requested_quantity"],
} as const;

const DOBLE_SALSAS_SCHEMA = {
  type: "array",
  description: "Salsas de las que el cliente quiere DOBLE porción. Las 9 salsas ya van incluidas sin costo; la doble porción es un extra cobrado. \"Guacamole extra\" / \"extra guacamole\" NO es la doble salsa guacamolera: es el producto Extra Guacamole (buscar_producto).",
  items: { type: "string", enum: [...DEFAULT_COMPLEMENTS] },
} as const;

/** PM-R20: tope de consultas extra de `buscar_producto` en una sola llamada (cada una es una lectura barata sin efectos). */
export const MAX_CONSULTAS_ADICIONALES_BUSCAR_PRODUCTO = 5;
const MAX_LARGO_CONSULTA_BUSCAR_PRODUCTO = 200;

export const AGENT_TOOL_DEFINITIONS: readonly AgentToolDefinition[] = [
  {
    name: "buscar_cliente",
    description:
      "Devuelve el historial real del cliente que esta hablando (nombre, direcciones, ultimo pedido, lo que mas pide). No recibe telefono: el sistema usa el numero de la conversacion o llamada. Si el cliente DICTO su telefono (la linea no lo identifico), devuelve cliente nuevo: nunca datos de ese numero.",
    parameters: { type: "object", properties: {} },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "historial_pedidos",
    description:
      "Lista los ultimos pedidos del cliente que esta hablando (sin cancelados): numero, fecha, canal, sucursal, productos y total de ESA vez. Sirve para ofrecer 'lo mismo de la vez pasada'. No recibe telefono: el sistema usa el numero de la conversacion o llamada; un cliente nunca ve pedidos de otro numero, y si el telefono lo dicto el cliente (la linea no lo identifico) la lista viene vacia.",
    parameters: { type: "object", properties: {} },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "repetir_pedido",
    description:
      "Repite un pedido anterior del MISMO cliente re-cotizandolo con los precios y la disponibilidad de HOY (nunca el precio de la vez pasada). Devuelve la cotizacion normal (con quote_hash) y 'repeticion.cambios': productos que ya no estan disponibles o que cambiaron de precio, que DEBES avisar al cliente antes de confirmar. Sin pedido_numero repite el mas reciente. Despues sigue el flujo normal: repetir el resumen, confirmar_resumen y crear_pedido.",
    parameters: {
      type: "object",
      properties: {
        branch_slug: { type: "string", description: "Sucursal ya confirmada con el cliente." },
        pedido_numero: { type: "integer", description: "Numero del pedido a repetir (el que devolvio historial_pedidos). Opcional: sin el, el mas reciente." },
        canal: { type: "string", enum: ["domicilio", "recoger"], description: "Opcional: por defecto el mismo canal de la vez pasada." },
        colonia_entrega: { type: "string", description: "Colonia/zona de entrega (solo a domicilio)." },
        payment_method: { type: "string", enum: ["efectivo", "tarjeta"], description: "Forma de pago ya elegida (efectivo o tarjeta). La propina nunca se pregunta: con tarjeta la maneja la terminal." },
        adult_confirmed: { type: "boolean", description: "true únicamente si el pedido incluye alcohol y el cliente confirmó mayoría de edad." },
      },
      required: ["branch_slug"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "consultar_sucursal",
    description: "Datos reales de una sucursal: direccion, telefono, si esta abierta ahora, horario y pedido minimo por canal.",
    parameters: {
      type: "object",
      properties: { branch_slug: { type: "string", description: "El branch_slug de la sucursal." } },
      required: ["branch_slug"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "buscar_sucursal_cercana",
    description:
      "Asigna la sucursal de DESPACHO real MÁS CERCANA EN KM al domicilio del cliente (distancia real; no adivines tú cuál está más cerca) y solo si está dentro del radio de reparto. Pásale la colonia/zona/referencia que dio el cliente y, si compartió su ubicación, lat y lng. Si responde asignada, dile al cliente cuál sucursal le atiende y a cuántos km aproximadamente (sin decimales). Si responde fuera_de_zona, di con claridad que queda fuera de la zona habitual de reparto y nombra la sucursal más cercana; nunca prometas el envío (solo el dueño autoriza excepciones): ofrece recoger. Si responde sugerida, la colonia SÍ existe pero no está ubicada con certeza: pide UNA vez la ubicación y, si no la manda, ofrece recoger o pasa con una persona; nunca digas que no reconoces la colonia. Llámala en cuanto tengas la colonia o una referencia clara.",
    parameters: {
      type: "object",
      properties: {
        colonia: { type: "string", description: "La colonia, zona o referencia que dio el cliente, tal cual." },
        lat: { type: "number", description: "Latitud de la ubicación compartida por el cliente (solo junto con lng)." },
        lng: { type: "number", description: "Longitud de la ubicación compartida por el cliente (solo junto con lat)." },
        max_km: { type: "number", description: "Radio máximo de reparto en km, solo si el negocio lo indicó." },
      },
      required: [],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "buscar_producto",
    description:
      "Busca productos del menú real de la sucursal por nombre, sinónimo o palabra clave. Devuelve id, nombre, precio real de esa sucursal, pack_size y requires_adult_confirmation. Lista vacía significa que ese producto no existe en el menú. Si ningún resultado coincide exactamente con lo que pidió el cliente (o hay varios parecidos), no elijas ni sustituyas por él: pregúntale cuál prefiere entre 2 o 3 opciones de la lista. Si algún resultado trae ambiguo: true, la búsqueda NO pudo fijar un único producto (por ejemplo «media orden» de algo que también se vende por kilo, o un peso que no existe): NO elijas por el cliente, pregúntale cuál presentación quiere antes de cotizar. ÚNICA excepción: en un renglón por peso que trae composicion_peso de tipo composicion, el ambiguo solo significa que el peso pedido no es una presentación exacta y la combinación YA está armada con precios del menú: no preguntes cuál presentación, dile al cliente la composición y su total (tal cual vienen) y espera su sí; si el tipo es preguntar, pregunta cuánto quiere.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "texto a buscar, ej. 'pastor' o 'kilo arrachera'" },
        branch_slug: { type: "string", description: "El branch_slug de la sucursal ya confirmada. Si todavía no se confirma la sucursal, no llames esta herramienta." },
        consultas_adicionales: { type: "array", maxItems: MAX_CONSULTAS_ADICIONALES_BUSCAR_PRODUCTO, items: { type: "string" }, description: "Opcional: otros productos del MISMO pedido para buscar en esta misma llamada (uno por producto, hasta 5). Con ellas la respuesta trae un resultado por consulta (query incluida) en vez de la lista sola; ahorra una ida al modelo por producto." },
      },
      required: ["query", "branch_slug"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "cotizar_pedido",
    description: "Valida cantidades/presentaciones y calcula el total exacto con precios reales. Debes llamarla antes de decir el total o preguntar la forma de pago.",
    parameters: {
      type: "object",
      properties: {
        branch_slug: { type: "string", description: "Sucursal ya confirmada con el cliente." },
        items: { type: "array", description: "Productos confirmados.", items: ITEM_SCHEMA },
        adult_confirmed: { type: "boolean", description: "true únicamente si el pedido incluye alcohol y el cliente confirmó mayoría de edad." },
        canal: { type: "string", enum: ["domicilio", "recoger"], description: "Si el pedido es a domicilio o para recoger en sucursal. Por defecto 'domicilio'." },
        colonia_entrega: { type: "string", description: "Colonia/zona de entrega que dio el cliente (solo a domicilio); la herramienta verifica que esté dentro de la zona de reparto de la sucursal." },
        payment_method: { type: "string", enum: ["efectivo", "tarjeta"], description: "Forma de pago ya elegida (efectivo o tarjeta). La propina nunca se pregunta: con tarjeta la maneja la terminal." },
        doble_salsas: DOBLE_SALSAS_SCHEMA,
        requested_complements: { type: "array", items: { type: "string", enum: [...COMPLEMENTOS_PEDIBLES] }, description: "Mismos complementos que mandará en crear_pedido (salsas pedidas, sin costo): mándelos AQUÍ para que el resumen los muestre al cliente antes de su sí. No cambia el total." },
        omit_default_complements: { type: "array", items: { type: "string", enum: [...DEFAULT_COMPLEMENTS, "cebolla"] }, description: "Mismas salsas que el cliente quitó y que mandará en crear_pedido; mándelas AQUÍ para que el resumen las muestre." },
        notes: { type: "string", description: "Mismos ajustes que mandará en crear_pedido (por ejemplo «sin cebolla»); mándelos AQUÍ para que el resumen se los muestre al cliente. Sin teléfonos ni datos personales." },
        otro_pedido: { type: "boolean", description: "true SOLO si el cliente pidió expresamente OTRO pedido igual al que ya quedó registrado. Un 'sí' de más o repetir el resumen NO es otro pedido: no lo mande." },
        descartar_cotizacion_anterior: { type: "boolean", description: "true SOLO si el cliente ya no quiere el pedido que se cotizó en OTRA sucursal (cambió de sucursal). No lo mande para un segundo pedido de otra marca." },
        efectivo_con: { type: "number", description: "Solo pago en efectivo: monto con el que paga el cliente ('cambio de 500' = 500). Mándelo AQUÍ en cuanto lo dé para que el resumen lo muestre." },
        propina: { type: "number", description: "Propina en pesos, SOLO si el cliente la dio por su cuenta y la política de la sucursal la registra (preguntar_propina true; en PM nunca: la terminal o el repartidor la manejan). Nunca pregunte por ella. No suma al total." },
        propina_porcentaje: { type: "number", description: "Propina como PORCENTAJE del total ('de propina 10%' = 10), solo con tarjeta y solo si la política de la sucursal la registra (preguntar_propina true). Nunca pregunte por ella." },
        programado_para: { type: "string", description: "Solo si el cliente quiere dejar el pedido para después (otro día o dentro de MÁS de 30 minutos con hora exacta): fecha y hora ISO 8601 con el offset de la SUCURSAL (por ejemplo 2026-10-03T14:00:00-06:00 en Mérida; nunca Z ni UTC: un offset distinto se rechaza), con al menos 30 minutos de anticipación y máximo 7 días. La sucursal debe estar abierta a esa hora. Debe ser la MISMA que usaste al cotizar. Si el cliente pasa 'en cuanto esté', 'ahorita' o 'en 20 minutos', NO mandes este campo (omítelo; no mandes texto vacío)." },
        minutos_para_recoger: { type: "integer", description: "Solo canal 'recoger': si el cliente dijo un PLAZO (\"en 40 minutos\", \"en media hora\" = 30, \"dentro de una hora\" = 60), mande ESOS minutos en vez de calcular hora_recogida: el servidor calcula la hora con su reloj. Mande el mismo valor en cotizar_pedido y en crear_pedido. Para una hora exacta (\"a las 8:30\") use hora_recogida; con \"en cuanto esté\" no mande ninguno." },
        hora_recogida: { type: "string", description: "Solo canal 'recoger' y SIN programado_para: la hora a la que pasará el cliente (por ejemplo 'en 40 minutos'), en ISO 8601 con el offset de la SUCURSAL (Mérida -06:00; un offset distinto, Z o UTC se rechaza), calculada con la HORA LOCAL de la sucursal. El servidor la valida (no pasada, de hoy, dentro del horario). Omítela si pasa 'en cuanto esté'." },
        customer_name: { type: "string", description: "Opcional: nombre del cliente si ya lo dio. No cambia el total; el sistema lo guarda (solo WhatsApp) para poder registrar el pedido ya confirmado si el turno se corta." },
        customer_address: { type: "string", description: "Opcional, solo domicilio: dirección completa que dio el cliente. No cambia el total; se guarda igual que el nombre." },
        indicaciones_acceso: { type: "string", description: "Opcional, solo domicilio: cómo llegar o avisar (una línea). Se guarda igual que el nombre." },
        referencias_acceso: { type: "string", description: "Opcional: referencias para llegar que dio el cliente. Se guarda igual que el nombre." },
        direccion_etiqueta: { type: "string", description: "Opcional: cómo llama el cliente a este domicilio (casa, oficina). Se guarda igual que el nombre." },
        maps_url: { type: "string", description: "Opcional: link de Google Maps/Waze que el cliente mandó por escrito (https). Nunca lo inventes." },
        usar_ubicacion_compartida: { type: "boolean", description: "Opcional: true solo si el cliente compartió su ubicación por WhatsApp y es la de este domicilio." },
      },
      required: ["branch_slug", "items"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "confirmar_resumen",
    description:
      "Registra que el CLIENTE confirmó explícitamente (dijo sí) el resumen completo devuelto por cotizar_pedido. Llámala solo después de repetirle los renglones y el total y de recibir su respuesta en un mensaje posterior; nunca en el mismo turno en que cotizaste. Sin esta confirmación el sistema rechaza crear_pedido.",
    parameters: {
      type: "object",
      properties: { quote_hash: { type: "string", description: "El quote_hash que devolvió cotizar_pedido (opcional; si se manda debe ser el de la última cotización)." } },
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "crear_pedido",
    description: "Registra el pedido final en el sistema. Solo llamar cuando el cliente ya confirmó todo, incluyendo la sucursal. El sistema rechaza crear_pedido si antes no hubo cotizar_pedido y confirmar_resumen con los mismos productos.",
    parameters: {
      type: "object",
      properties: {
        branch_slug: { type: "string" },
        customer_name: { type: "string" },
        customer_address: { type: "string", description: "Dirección completa de entrega; obligatoria salvo canal 'recoger'." },
        items: { type: "array", items: ITEM_SCHEMA },
        notes: { type: "string" },
        requested_complements: { type: "array", items: { type: "string", enum: [...COMPLEMENTOS_PEDIBLES] }, description: "Complementos que el cliente PIDIÓ además de las básicas (sin costo): salsa_guacamolera, salsa_mexicana (pico de gallo, xnipec), salsa_pina, pina (piña picada, gratis si se pide), salsa_habanero, salsa_habanero_soasado (sauceada), crema_ajo. La doble porción de una salsa va en doble_salsas, no aquí." },
        omit_default_complements: { type: "array", items: { type: "string", enum: [...DEFAULT_COMPLEMENTS, "cebolla"] } },
        doble_salsas: DOBLE_SALSAS_SCHEMA,
        payment_method: { type: "string", enum: ["efectivo", "tarjeta"] },
        adult_confirmed: { type: "boolean" },
        canal: { type: "string", enum: ["domicilio", "recoger"], description: "Por defecto 'domicilio'. Para 'recoger' no hace falta customer_address." },
        colonia_entrega: { type: "string", description: "Colonia/zona de entrega (solo a domicilio)." },
        propina: { type: "number", description: "Propina en pesos, solo si cotizar_pedido indicó preguntar_propina: true y el cliente la dio por su cuenta (nunca la pregunte). No suma al total." },
        propina_porcentaje: { type: "number", description: "Propina como PORCENTAJE del total ('de propina 10%' = 10), solo con tarjeta, si cotizar_pedido indicó preguntar_propina: true y el cliente la dio por su cuenta (nunca la pregunte). El servidor calcula los pesos; no haga la cuenta ni mande propina junto con este campo." },
        efectivo_con: { type: "number", description: "Solo pago en efectivo: monto con el que paga el cliente ('cambio de 500' = 500). Debe ser mayor o igual al total de cotizar_pedido." },
        llevar_terminal: { type: "boolean", description: "true si el cliente pide que lleven terminal (pago con tarjeta a domicilio)." },
        indicaciones_acceso: { type: "string", description: "Solo domicilio, una línea corta (máx. 200 caracteres): cómo llegar o avisar ('timbre del depto 6', 'avísenme al llegar'). No pongas aquí la ubicación: el pin ya se guarda solo." },
        telefono_alterno: { type: "string", description: "Segundo teléfono de contacto, 10 dígitos, si el cliente lo da." },
        minutos_para_recoger: { type: "integer", description: "Solo canal 'recoger': si el cliente dijo un PLAZO (\"en 40 minutos\", \"en media hora\" = 30, \"dentro de una hora\" = 60), mande ESOS minutos en vez de calcular hora_recogida: el servidor calcula la hora con su reloj. Mande el mismo valor en cotizar_pedido y en crear_pedido. Para una hora exacta (\"a las 8:30\") use hora_recogida; con \"en cuanto esté\" no mande ninguno." },
        hora_recogida: { type: "string", description: "Solo canal 'recoger': hora a la que el cliente pasará, en ISO 8601 con el offset de la SUCURSAL (por ejemplo 2026-09-30T20:30:00-06:00 en Mérida; Z o un offset distinto se rechaza). Si el cliente dijo una hora o un plazo (\"en 40 minutos\", \"a las 2\") MÁNDELA igual que en cotizar_pedido; nunca vacía: omítala solo si pasa 'en cuanto esté'." },
        direccion_etiqueta: { type: "string", description: "Opcional: como llama el cliente a este domicilio (casa, oficina...). Solo si lo dijo." },
        referencias_acceso: { type: "string", description: "Opcional: referencias para llegar (porton, timbre, entre calles). Solo si las dio el cliente." },
        maps_url: { type: "string", description: "Opcional: link de Google Maps/Waze que el cliente mando por escrito (https). Nunca lo inventes." },
        usar_ubicacion_compartida: { type: "boolean", description: "true solo si el cliente compartio su ubicacion por WhatsApp Y es la de este domicilio de entrega; el sistema usa las coordenadas reales del mensaje." },
        programado_para: { type: "string", description: "Solo si el cliente quiere dejar el pedido para después: fecha y hora ISO 8601 con el offset de la SUCURSAL (por ejemplo 2026-10-03T14:00:00-06:00 en Mérida; nunca Z ni UTC: un offset distinto se rechaza), con al menos 30 minutos de anticipación y máximo 7 días. La sucursal debe estar abierta a esa hora. Debe ser la MISMA que usaste al cotizar." },
      },
      required: ["branch_slug", "customer_name", "items", "payment_method"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "registrar_contacto",
    description:
      "Registra nombre/motivo de un mensaje que NO es para hacer un pedido, para que alguien del restaurante le regrese la llamada. Nunca usar para pedidos normales. Caso especial: reason 'cliente_llego' cuando quien tiene un pedido para RECOGER avisa que ya llegó ('ya llegué, estoy afuera en un auto gris'): avisa de inmediato a la sucursal y devuelve el mensaje fijo que debes dar al cliente; en message va solo cómo identificarlo (auto, ropa, lugar). Caso especial 2: reason 'pedido_telefonico' cuando el cliente ya hizo su pedido POR TELÉFONO con la sucursal y solo quiere pasarle su ubicación o una nota (no crea pedido): deja el aviso con la nota y la ubicación que mandó.",
    parameters: {
      type: "object",
      properties: { customer_name: { type: "string" }, reason: { type: "string" }, message: { type: "string" } },
      required: ["customer_name", "reason"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "enviar_menu",
    description:
      "Manda al cliente por WhatsApp el menú en PDF de UNA sucursal (el publicado en internet por esa sucursal). Úsela cuando pida el menú o la carta; no lo pegue en texto. Devuelve enviado 'pdf' (ya salió el documento), 'enlace' (no hay PDF: comparta ese enlace oficial tal cual) o 'sin_menu' (esa sucursal no tiene menú publicado). Solo WhatsApp.",
    parameters: {
      type: "object",
      properties: { branch_slug: { type: "string", description: "Sucursal cuyo menú pide el cliente (la del chat por omisión; si pide otra, esa). Solo slugs de la lista de sucursales." } },
      required: ["branch_slug"],
    },
    channels: ["whatsapp"],
  },
  {
    name: "escalar_a_humano",
    description:
      "Pasa la conversación a una persona del restaurante cuando el cliente lo pide o hay una queja. Lo que sí puedes resolver (un producto que no existe, una duda de menú, un ajuste) lo resuelves tú con las demás herramientas. Deja un aviso con el motivo para que alguien le responda.",
    parameters: {
      type: "object",
      properties: {
        customer_name: { type: "string" },
        motivo: {
          type: "string",
          enum: MOTIVOS_ESCALACION.filter((m) => !MOTIVOS_SOLO_DEL_SISTEMA.has(m)),
          description:
            "Motivo del aviso (llamala UNA sola vez por conversacion y motivo): modificacion_platillo (pide cambiar ingredientes o receta de un platillo), alergia_salud, cancelacion_modificacion (cancelar o cambiar un pedido ya confirmado), producto_agotado, zona_no_reconocida (colonia no reconocida dos veces), no_entiende (no se le entiende dos veces), falla_sistema, pedido_grande (lo fija el sistema al crear el pedido; NO lo use: un pedido grande se cotiza y se toma normal) / tiempos_entrega (exige un tiempo concreto), cobro_duplicado, urgencia, privacidad_arco (derechos ARCO / datos personales).",
        },
        resumen: { type: "string", description: "Una o dos frases con lo que necesita el cliente. No escriba «no se ha cotizado» si ya cotizó: ponga lo cotizado. Si quiere CANCELAR un pedido ya registrado, diga «cancelar» en el resumen (el sistema usa la frase de cancelación); si solo agrega o cambia algo, no use esa palabra." },
      },
      required: ["motivo"],
    },
    channels: ["whatsapp", "voz"],
  },
  {
    name: "solicitar_agregado_pedido",
    description:
      "El cliente YA tiene un pedido registrado y quiere AGREGARLE productos. Crea una solicitud que la sucursal acepta o rechaza: NUNCA confirma el agregado por su cuenta. Busque cada producto con buscar_producto antes; el pedido sale del teléfono de la conversación (no mande ningún id de pedido). Devuelve ok y el mensaje_al_cliente que debe decir TAL CUAL (sin minutos, sin decir que ya quedó agregado), o ok:false con la instrucción a seguir (el pedido ya salió, no hay pedido registrado...). Para cancelar o cambiar otra cosa del pedido use escalar_a_humano; si el cliente se arrepiente de lo que pidió agregar, mande cancelar_pendiente:true. Para un pedido NUEVO use cotizar_pedido y crear_pedido.",
    parameters: {
      type: "object",
      properties: {
        items: { type: "array", description: "Productos que el cliente quiere AGREGAR (solo los nuevos, no el pedido completo).", items: ITEM_SCHEMA },
        notas: { type: "string", description: "Ajuste del cliente sobre lo que agrega (por ejemplo «sin cebolla»). Sin teléfonos ni datos personales." },
        adult_confirmed: { type: "boolean", description: "true únicamente si lo que agrega incluye alcohol y el cliente confirmó mayoría de edad." },
        cancelar_pendiente: { type: "boolean", description: "true SOLO si el cliente se arrepintió de lo que había pedido agregar y la sucursal todavía no responde. No mande items." },
        customer_name: { type: "string", description: "Opcional: nombre del cliente si ya lo dio." },
      },
    },
    channels: ["whatsapp", "voz"],
  },
];

/** Definiciones visibles para un canal (ninguna parametro de telefono, por diseño). */
export function toolDefinitionsForChannel(channel: AgentChannel): readonly AgentToolDefinition[] {
  const defs = AGENT_TOOL_DEFINITIONS.filter((t) => t.channels.includes(channel));
  if (channel !== "voz") return defs;
  // PM R18: los datos opcionales del cliente en `cotizar_pedido` son solo de WhatsApp (cierre determinista); la voz no los ve ni los guarda.
  return defs.map((t) => {
    if (t.name !== "cotizar_pedido") return t;
    const properties = Object.fromEntries(Object.entries(t.parameters.properties).filter(([k]) => !CAMPOS_DATOS_CLIENTE_EN_COTIZAR.has(k)));
    return { ...t, parameters: { ...t.parameters, properties } } as AgentToolDefinition;
  });
}

/** Forma de pago que manda el modelo (lista cerrada); cualquier otra cosa = sin forma de pago. Si la cuenta acepta transferencia lo decide `aceptaTransferencia`. */
function formaPagoDeEntrada(v: unknown): FormaPago | undefined {
  return v === "efectivo" || v === "tarjeta" || v === "transferencia" ? v : undefined;
}

/** ¿Esta cuenta recibe transferencia por este canal? Solo WhatsApp, con fila de configuracion propia y perfil distinto de `taqueria_pm` (migracion 108). */
export async function aceptaTransferencia(repo: RestaurantesRepository, ctx: Pick<AgentToolContext, "organizationId" | "channel" | "entryPropertyId" | "lockedPropertyId">): Promise<boolean> {
  if (ctx.channel !== "whatsapp") return false;
  const config = await repo.findWhatsAppAgentConfig(ctx.organizationId, ctx.entryPropertyId ?? ctx.lockedPropertyId ?? null);
  return config !== null && (config.perfil ?? "generico") !== "taqueria_pm";
}

/**
 * Definiciones de WhatsApp para una cuenta que SI recibe transferencia: `cotizar_pedido` y `crear_pedido` admiten `payment_method: "transferencia"`. Las de PM
 * (y las de cualquier cuenta que no la recibe) son las de siempre, byte a byte. Nunca llevan los datos para transferir: esos los agrega el servidor a la respuesta.
 */
export function toolDefinitionsConTransferencia(defs: readonly AgentToolDefinition[]): readonly AgentToolDefinition[] {
  return defs.map((t) => {
    if (t.name !== "cotizar_pedido" && t.name !== "crear_pedido") return t;
    const pm = t.parameters.properties.payment_method as Record<string, unknown> | undefined;
    if (!pm) return t;
    const payment_method = {
      ...pm,
      enum: ["efectivo", "tarjeta", "transferencia"],
      description: "Forma de pago ya elegida: efectivo, tarjeta o transferencia. Con transferencia NO dicte datos bancarios: el sistema se los manda al cliente al registrar el pedido.",
    };
    return { ...t, parameters: { ...t.parameters, properties: { ...t.parameters.properties, payment_method } } } as AgentToolDefinition;
  });
}

/** Campos de `cotizar_pedido` que solo existen en WhatsApp (los guarda el flujo para el cierre determinista). */
const CAMPOS_DATOS_CLIENTE_EN_COTIZAR: ReadonlySet<string> = new Set(["customer_name", "customer_address", "indicaciones_acceso", "referencias_acceso", "direccion_etiqueta", "maps_url", "usar_ubicacion_compartida"]);

/** Datos de cierre de la cotizacion: solo en WhatsApp; en voz el flujo no guarda nada nuevo. */
function datosDeCierreSiWhatsapp(ctx: AgentToolContext, input: Record<string, unknown>, previo: DatosCierre | undefined): DatosCierre | undefined {
  return ctx.channel === "whatsapp" ? datosCierreDeCotizacion(input, previo) : previo;
}

/** Ruta HTTP (relativa a `/v1/restaurantes/:orgSlug`) con la que el proveedor de voz invoca cada tool. */
export const VOICE_TOOL_HTTP_PATHS: Readonly<Record<AgentToolName, string>> = {
  buscar_cliente: "/customers/lookup",
  historial_pedidos: "/customers/orders",
  repetir_pedido: "/orders/repeat",
  consultar_sucursal: "/branches/info",
  buscar_sucursal_cercana: "/branches/nearest",
  buscar_producto: "/products/search",
  cotizar_pedido: "/orders/quote",
  confirmar_resumen: "/orders/confirm",
  crear_pedido: "/orders",
  registrar_contacto: "/callbacks",
  // Solo WhatsApp (no se exporta al manifiesto de voz): la ruta existe unicamente porque el Record exige todas las tools.
  enviar_menu: "/menu/send",
  escalar_a_humano: "/callbacks",
  solicitar_agregado_pedido: "/orders/amendment",
};

/**
 * Definicion en JSON (neutral al proveedor) para configurar el agente de voz: misma fuente
 * que usa WhatsApp, mas metodo/URL. El proveedor agrega la cabecera del token de llamada
 * (`x-atiende-call-token`) y el secreto de sucursal (`x-atiende-tool-secret`).
 */
export function exportVoiceToolManifest(baseUrl: string, orgSlug: string): ReadonlyArray<{
  readonly name: string;
  readonly description: string;
  readonly method: "POST";
  readonly url: string;
  readonly request_body_schema: AgentToolJsonSchema;
}> {
  let base = baseUrl;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const root = `${base}/v1/restaurantes/${encodeURIComponent(orgSlug)}`;
  return toolDefinitionsForChannel("voz").map((t) => ({
    name: t.name,
    description: t.description,
    method: "POST" as const,
    url: `${root}${VOICE_TOOL_HTTP_PATHS[t.name]}`,
    request_body_schema: t.parameters,
  }));
}

// ─────────────────────────────────────────────────────────────────────────
// Mapeo de entrada/salida (snake_case wire <-> camelCase de dominio)
// ─────────────────────────────────────────────────────────────────────────

interface RawItemInput {
  readonly product_id?: unknown;
  readonly product_name?: unknown;
  readonly requested_quantity?: unknown;
  readonly tortilla?: unknown;
}

/** Mensaje al modelo cuando una cantidad no es un entero positivo: accionable y en usted (el cliente lo lee parafraseado). */
export const CANTIDAD_NO_NUMERICA_MENSAJE =
  "Indique la cantidad con un número entero de piezas (por ejemplo 2). Para medio kilo o una fracción de kilo use el renglón de esa fracción (por ejemplo 'Pastor — 500 g'), no una cantidad decimal ni escrita con letras.";

/** `lenient` (WhatsApp): una cantidad escrita como numero ("2") se acepta, pero una que no es un entero positivo ('medio', 'dos', 0, 1.5, ausente)
 * se RECHAZA con un error accionable. Antes se convertia en silencio a 1 (`Number(x) || 1`): 'medio' kilo se cotizaba como 1 kg. Voz y web dejan
 * pasar el valor para que la validacion de dominio lo rechace. */
function tortillaDeEntrada(raw: unknown): TortillaChoice | undefined {
  const t = normalizarTortilla(raw);
  return isTortillaChoice(t) ? t : undefined;
}

/** R11-11: solo un numero o una cadena de digitos ("2", " 3 ") es una cantidad. `true`, `[2]`, "0x10", "1e3" o "" ya no se coercionan en silencio: dan NaN y el
 * dominio (voz/web) o la validacion lenient (WhatsApp) los rechazan con un error accionable. */
function cantidadEstricta(valor: unknown): number {
  if (typeof valor === "number") return valor;
  if (typeof valor === "string" && /^\s*\d+\s*$/.test(valor)) return Number(valor);
  return Number.NaN;
}

export function toRequestedItems(raw: unknown, lenient: boolean): RequestedOrderItemInput[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const item = (entry ?? {}) as RawItemInput;
    const qty = cantidadEstricta(item.requested_quantity);
    if (lenient && (!Number.isInteger(qty) || qty < 1)) throw new OrderValidationError(CANTIDAD_NO_NUMERICA_MENSAJE);
    return {
      productId: typeof item.product_id === "string" ? item.product_id : undefined,
      productName: typeof item.product_name === "string" ? item.product_name : undefined,
      requestedQuantity: qty,
      tortilla: tortillaDeEntrada(item.tortilla),
    };
  });
}

/** `unidad_de_venta` sale para flautas (1 flauta grande por orden) y para productos por orden sin piezas confirmadas (ver product-search.ts::unidadDeVenta). */
function unidadDeVentaWire(product: Parameters<typeof unidadDeVenta>[0]): { unidad_de_venta?: string } {
  const unidad = unidadDeVenta(product) ?? avisoUnidadPorTabla(product);
  return unidad ? { unidad_de_venta: unidad } : {};
}

export function quoteToWire(quote: OrderQuote & Partial<QuotePolicyInfo> & Partial<QuotePromotionInfo>) {
  return {
    lines: quote.lines.map((line) => ({
      product_id: line.productId,
      name: line.name,
      price: line.price,
      requested_quantity: line.requestedQuantity,
      pack_size: line.packSize,
      ...unidadDeVentaWire({ name: line.name, packSize: line.packSize }),
      quantity: line.quantity,
      tortilla: line.tortilla,
      requires_adult_confirmation: line.requiresAdultConfirmation,
      line_total: line.lineTotal,
    })),
    // `total` es el TOTAL A PAGAR (ya con la promocion automatica, si hubo); `subtotal` es la suma de renglones.
    total: quote.total,
    contains_alcohol: quote.containsAlcohol,
    ...(quote.promocionAplicada
      ? { subtotal: quote.subtotal, descuento: quote.descuento, promocion_aplicada: { code: quote.promocionAplicada.code, name: quote.promocionAplicada.name, type: quote.promocionAplicada.type, descuento: quote.promocionAplicada.descuento } }
      : {}),
    ...(quote.promocionesSugeridas && quote.promocionesSugeridas.length > 0
      ? {
          promociones_sugeridas: quote.promocionesSugeridas.map((s) => ({
            code: s.code,
            name: s.name,
            motivo: s.motivo,
            mensaje: s.mensaje,
            ...(s.opcionesCortesia ? { opciones_cortesia: s.opcionesCortesia.map((o) => ({ product_id: o.productId, name: o.name })), cortesia_por_unidad: s.cortesiaPorUnidad ?? 0 } : {}),
          })),
        }
      : {}),
    // Modelo PM: politica de la sucursal que aplico la herramienta (minimo ya cumplido,
    // propina, horario). Solo se incluye lo que la cotizacion reporto.
    ...(quote.canal ? { canal: quote.canal } : {}),
    ...(quote.pedidoMinimo !== undefined && quote.pedidoMinimo !== null ? { pedido_minimo: quote.pedidoMinimo } : {}),
    ...(quote.propinaPolitica ? { propina_politica: quote.propinaPolitica, preguntar_propina: quote.preguntarPropina === true } : {}),
    ...(quote.programadoPara ? { programado_para: quote.programadoPara } : {}),
    ...(quote.abiertoAhora !== undefined && quote.abiertoAhora !== null ? { abierto_ahora: quote.abiertoAhora, cierra_a: quote.cierraA ?? null, cierra_a_texto: quote.cierraA ? horaLegible(quote.cierraA) : null } : {}),
    // Migracion 115: envio por distancia SOLO de sucursales con tarifa (sin tarifa la forma no cambia). El monto lo calcula el servidor y ya va en `total`.
    ...(quote.envio ? { envio: envioToWire(quote.envio) } : {}),
  };
}

/** Envio de la cotizacion para el agente: el monto y el aviso son del servidor; el agente nunca lo calcula ni lo agrega a `items`. */
export function envioToWire(envio: EnvioCotizado) {
  if (envio.estado === "por_confirmar") {
    return { concepto: envio.concepto, estado: "por_confirmar" as const, incluido_en_total: false, aviso: ENVIO_POR_CONFIRMAR_MENSAJE };
  }
  if (envio.compartidoCon) {
    return {
      concepto: envio.concepto,
      estado: "cobrado" as const,
      monto: 0,
      incluido_en_total: true,
      aviso: `Este pedido va en el mismo viaje que el de ${envio.compartidoCon}, que ya incluye el envío: aquí no se cobra otro. Dígale al cliente que es un solo envío; no diga que el envío es gratis ni recalcule el total.`,
    };
  }
  return {
    concepto: envio.concepto,
    estado: "cobrado" as const,
    monto: envio.monto,
    km: envio.kmCobrados,
    con_lluvia: envio.conLluvia,
    incluido_en_total: true,
    aviso: `El total ya incluye el envío de $${envio.monto.toFixed(2)}${envio.conLluvia ? " (con recargo por lluvia)" : ""}. Dígale al cliente el envío y el total tal cual; no recalcule el envío ni lo mande en items de crear_pedido.`,
  };
}

/** `undefined` si no vino; un valor fuera del catalogo se deja pasar para que la validacion de dominio lo rechace. */
function toDoubleSalsas(raw: unknown): readonly DoubleSalsa[] | undefined {
  // QA-PM-R4-reglas-09: doble_salsas que no es una lista se ignoraba en silencio y el pedido salia sin cobrar ni anotar el extra.
  if (raw !== undefined && raw !== null && raw !== "" && !Array.isArray(raw)) {
    throw new OrderValidationError('doble_salsas debe ser una lista de salsas (por ejemplo ["salsa_roja"]), no un texto. Mándela como lista en cotizar_pedido y en crear_pedido.');
  }
  return Array.isArray(raw) ? (raw as readonly DoubleSalsa[]) : undefined;
}

/** `undefined` si no vino; si vino, se valida y normaliza a ISO UTC (lanza `OrderValidationError`) para que la huella
 * de cotizar y la de crear comparen el mismo instante aunque el modelo cambie el offset. */
function toProgramadoPara(raw: unknown): string | undefined {
  // El modelo manda "" cuando no hay hora programada: es "sin programar", no una hora invalida (QA-PM-R2-reglas-02).
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return undefined;
  return parsearProgramadoPara(raw);
}

/** Hora de recogida normalizada al minuto en ISO UTC (para la huella del pedido); texto que no es fecha se compara tal cual. `undefined` si no vino. */
function toHoraRecogida(raw: unknown): string | undefined {
  const t = textoOpcional(raw)?.trim();
  if (!t) return undefined;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? t.toLowerCase() : new Date(ms).toISOString().slice(0, 16);
}

/**
 * QA-PM-R5-reglas-02: en RECOGER, `programado_para` y `hora_recogida` son la misma hora (el modelo cotiza con una y crea con la otra, o con las dos y despues con una).
 * Para la huella del pedido se usa un solo instante (al minuto, ISO UTC): el programado si vino, si no la hora de recogida. Fuera de recoger no se toca.
 */
function horaUnificadaRecoger(input: Record<string, unknown>): string | undefined {
  if (input.canal !== "recoger") return undefined;
  const programado = toProgramadoPara(input.programado_para);
  return programado ? new Date(programado).toISOString().slice(0, 16) : toHoraRecogida(input.hora_recogida);
}

/** Texto en blanco = ausente (el modelo manda "" en vez de omitir el campo). */
function textoOpcional(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

/**
 * QA R2 features-07: el codigo de compensacion («Descuento en el proximo pedido») que el dueno emitio a ESTE cliente se aplica solo, por el
 * SERVIDOR, a su siguiente pedido por WhatsApp o voz. El modelo nunca dicta ni recibe un codigo (decision de PM, T-AB01: ninguna tool acepta
 * promo, descuento ni total): el telefono sale del contexto del canal. Sin telefono, en vista previa del dueno o contra la base sin migrar
 * devuelve `undefined` y el pedido sigue exactamente como antes. Si ademas vino un codigo explicito (voz HTTP) manda ese.
 */
async function compensacionPendiente(repo: RestaurantesRepository, ctx: AgentToolContext): Promise<string | undefined> {
  // Un número solo dictado en la llamada no identifica a nadie: el descuento es del titular de ese número.
  if (ctx.modo === "preview" || !ctx.phone || ctx.phoneDeclared) return undefined;
  return (await repo.findCompensationCode(ctx.organizationId, ctx.phone)) ?? undefined;
}

const PROGRAMADOS_NO_DISPONIBLES = "Los pedidos programados todavía no están disponibles en este restaurante. Ofrece un pedido normal o pasa la conversación a una persona.";

function toCanal(raw: unknown): CanalPedido | undefined {
  return typeof raw === "string" ? (raw as CanalPedido) : undefined;
}

export function orderToWire(order: Order) {
  return {
    id: order.id,
    branch: order.branch,
    total: order.total,
    status: order.status,
    payment_method: order.paymentMethod,
    items: order.items,
  };
}

const UBICACION_IMPLAUSIBLE_MENSAJE =
  "La ubicación recibida no parece estar en la zona de las sucursales (probablemente llegó mal formada). NO diga a qué sucursal corresponde, NO diga distancias, NO escale a una persona por esto y NO repita esas coordenadas: " +
  "dígale al cliente, con amabilidad, que no pudo recibir bien su ubicación y pídale que la comparta de nuevo o que le diga su colonia y calle; después vuelva a llamar buscar_sucursal_cercana con la colonia. Si no puede, ofrezca recoger en sucursal.";

const PIN_ANTES_DE_CREAR_MENSAJE =
  "El cliente describió su casa solo con referencias visuales (sin número ni cruzamientos) y todavía no hay pin de ubicación. Antes de registrar, pídale UNA vez que comparta su ubicación de WhatsApp (botón o clip) o un enlace de Google Maps, " +
  "para que el repartidor llegue directo; guarde la referencia visual en referencias_acceso. Si responde que no puede o no quiere, vuelva a llamar crear_pedido con los mismos datos y se registra sin pin. No escale por esto.";

/**
 * C3 PED-32 (cerebro v2, perfil PM): cotizar un pedido de OTRA sucursal (la que entrega el domicilio o la que el cliente eligió para recoger) desde este chat. El prompt solo
 * trae los TIEMPOS de la sucursal del chat y el modelo los usaba en el resumen («75 a 90 minutos», García Lavín en hora pico) después de haber dicho los de la que entrega
 * («40 a 50»): el cliente reclamaba la diferencia. La cotización trae el tiempo de la sucursal cotizada para que el resumen use ese. `null` sin bandera, con la sucursal
 * del chat, otro perfil o sin tiempo configurado (el resultado queda idéntico).
 */
async function tiempoDeSucursalCotizada(repo: RestaurantesRepository, ctx: AgentToolContext, organizationId: string, branchSlug: string): Promise<{ tiempo_entrega: string; aviso_tiempo: string } | null> {
  if (!ctx.cerebroV2 || ctx.channel !== "whatsapp" || !ctx.entryPropertyId || !branchSlug) return null;
  // Por la puerta de #741: una sucursal solo venta local nunca presta su tiempo (ni su nombre) a la cotizacion.
  const cotizada = await buscarSucursalParaClientes(repo, organizationId, { slug: branchSlug }).catch(() => null);
  if (!cotizada || cotizada.propertyId === ctx.entryPropertyId) return null;
  const config = await repo.findWhatsAppAgentConfig(organizationId, cotizada.propertyId).catch(() => null);
  const tiempo = config?.perfil === "taqueria_pm" ? config.deliveryTimeText?.trim() || null : null;
  if (!tiempo) return null;
  return {
    tiempo_entrega: tiempo,
    aviso_tiempo: `Este pedido es de ${cotizada.name}, no de la sucursal de este chat: el tiempo que le diga al cliente, también en el resumen, es el de ${cotizada.name} (${tiempo}), nunca los TIEMPOS DE ESTA SUCURSAL del prompt. Use el mismo en todos los mensajes.`,
  };
}

/** La sucursal asignada al domicilio cuando NO es la de este chat (`entryPropertyId`); `null` si coincide o no hay sucursal de entrada. */
async function sucursalDeOtroChat(repo: RestaurantesRepository, ctx: AgentToolContext, organizationId: string, branchSlug: string, confirmada = true): Promise<Record<string, unknown> | null> {
  if (!ctx.entryPropertyId) return null;
  const asignada = await buscarSucursalParaClientes(repo, organizationId, { slug: branchSlug });
  if (!asignada || asignada.propertyId === ctx.entryPropertyId) return null;
  const delChat = await repo.findBranchById(organizationId, ctx.entryPropertyId);
  const tel = asignada.phone ? ` (${asignada.phone})` : "";
  // C3 PED-15 (cerebro v2, decision del dueño): el pedido NO se rechaza ni se manda a llamar a la otra sucursal (el cliente se iba sin pedir): se toma aqui mismo y se
  // asigna a la sucursal que cubre el domicilio, diciendole al cliente cual lo entrega y en cuanto tiempo (el tiempo de ESA sucursal, no el de este chat).
  if (ctx.cerebroV2 && confirmada) {
    const tiempo = (await repo.findWhatsAppAgentConfig(organizationId, asignada.propertyId).catch(() => null))?.deliveryTimeText?.trim() || null;
    return {
      branch_slug: asignada.slug,
      branch_name: asignada.name,
      tomar_pedido: true,
      ...(tiempo ? { tiempo_entrega: tiempo } : {}),
      ...(delChat ? { chat_de: delChat.name } : {}),
      aviso:
        `Ese domicilio lo entrega ${asignada.name}. Tome el pedido con branch_slug ${asignada.slug} desde este mismo chat (cotizar_pedido y crear_pedido con esa sucursal) y dígale al cliente que su pedido lo entrega ${asignada.name}` +
        `${tiempo ? ` y llega en ${tiempo}` : " (el tiempo estimado lo da consultar_sucursal de esa sucursal)"}. No lo mande a llamar a otro número ni le diga que este chat no toma pedidos para esa sucursal.`,
    };
  }
  if (!confirmada) {
    return {
      branch_slug: asignada.slug,
      branch_name: asignada.name,
      ...(asignada.phone ? { telefono: asignada.phone } : {}),
      // C3 PED-35/36 (cerebro v2): el dueño no quiere escalaciones por la zona; la referencia no confirmada se aclara con la ubicación o se ofrece recoger.
      aviso: ctx.cerebroV2
        ? `La referencia (NO confirmada) apunta a ${asignada.name}, que no es la sucursal de este chat. No diga que entregan ni que le toca esa sucursal: pídale su ubicación de WhatsApp para confirmarlo (vuelva a llamar esta herramienta con lat y lng) u ofrezca recoger en la sucursal que prefiera. Si insiste en otra sucursal, explique con amabilidad que las zonas de reparto son fijas; no escale por eso.`
        : `La referencia (NO confirmada) apunta a ${asignada.name}${tel}, que no es la sucursal de este chat. No diga que entregan ni que le toca esa sucursal; ofrezca recoger en la sucursal de este chat y, si insiste en domicilio, escale UNA vez (zona_ambigua).`,
    };
  }
  return {
    branch_slug: asignada.slug,
    branch_name: asignada.name,
    ...(asignada.phone ? { telefono: asignada.phone } : {}),
    ...(delChat ? { chat_de: delChat.name } : {}),
    aviso:
      `Este chat es de ${delChat?.name ?? "otra sucursal"}, pero ese domicilio lo atiende ${asignada.name}${tel}. NO tome el pedido a domicilio desde este chat y NO conteste «sí, entregamos» ni «sí, desde aquí»: ` +
      `dígale con calidez que su zona la atiende ${asignada.name}, dele ${asignada.phone ? `el teléfono ${asignada.phone}` : "el teléfono de esa sucursal (lista de DATOS DEL NEGOCIO)"} y conteste lo que preguntó (precio o tiempo). ` +
      `Ofrezca recoger en ${delChat?.name ?? "la sucursal de este chat"}. Si insiste una primera vez, mantenga la postura (las zonas de reparto son fijas) y ofrezca recoger otra vez; si insiste de nuevo, escale UNA vez con motivo zona_ambigua (el cliente insiste en otra sucursal para domicilio). No escale antes de eso.`,
  };
}

// ── C3 PED-11 / PED-35 / PED-36 (cerebro v2, decisión del dueño): sin escalaciones por la zona ─────────────────────────────────────────────────────────────
// Cada sucursal tiene su número y las zonas de reparto son fijas: el domicilio se toma para la sucursal que lo cubre y, si el cliente insiste en otra, se le explica y se le ofrece
// recoger en la que prefiera. El modelo escalaba igual: zona_ambigua al insistir el cliente (PED-36), cliente_lo_pide cuando pedía «un supervisor» para lo mismo (PED-35) y «otro»
// para «confirmar la atención de su zona» con la sucursal ya asignada y cotizada (PED-11). El prompt solo no bastó: el servidor rechaza esas escaladas y le dice qué contestar.
export const INSTRUCCION_ZONA_SIN_ESCALAR =
  "No escale por la zona: las zonas de reparto son fijas y el domicilio ya tiene la sucursal que lo entrega (la que dio buscar_sucursal_cercana). Explíquele con amabilidad que cada sucursal reparte solo en su zona, ofrezca el domicilio desde la sucursal que cubre (con su tiempo) o recoger en la sucursal que prefiera, y siga con el pedido. No diga que avisó al gerente, al encargado ni al equipo, ni que alguien lo revisará. Solo si el cliente pide una persona por OTRO motivo (queja, alergia, etc.), escale con ese motivo.";
/** Resumen de una escalada que trata de la zona o de qué sucursal entrega (sin acentos, minúsculas). */
const RESUMEN_DE_ZONA = /\b(?:zonas?|cobertura|colonia)\b|\bsucursal\b.{0,80}\b(?:entreg|atiend|cubr|repart|despach)/;
/** Escaladas que, aunque mencionen la zona, son de otro asunto y siempre pasan. */
const RESUMEN_DE_OTRO_ASUNTO = /\b(?:queja|reclam\w*|alergi\w*|factur\w*|cancel\w*|cobr\w*|cargo|emple\w*|evento|repartidor)\b/;

async function escaladaDeZonaInnecesaria(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  // Decisión de Javier (20-dic, pregunta 21): por llamada tampoco se escala por la zona; se ofrece recoger o se da el teléfono de la sucursal que reparte.
  if (!((ctx.cerebroV2 && ctx.channel === "whatsapp") || ctx.channel === "voz")) return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "zona_ambigua" && motivo !== "otro" && motivo !== "cliente_lo_pide") return false;
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm") return false;
  // zona_ambigua es justo «el cliente insiste en otra sucursal para domicilio»: con cerebro v2 ya no se escala.
  if (motivo === "zona_ambigua") return true;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!RESUMEN_DE_ZONA.test(resumen) || RESUMEN_DE_OTRO_ASUNTO.test(resumen)) return false;
  // Solo con una cotización a domicilio vigente (la zona ya tiene sucursal que entrega): sin ella puede ser un domicilio que ninguna sucursal cubre, que sigue su camino de siempre.
  const flujo = ctx.flow ? await repo.readOrderFlow(ctx.organizationId, ctx.flow.key).catch(() => null) : null;
  return flujo?.context?.quotedCanal === "domicilio";
}

// ── Voz de PM (decisión de Javier, 20-dic): sin datos del cliente no se escala ─────────────────────────────────────────────────────────────────────────────
// Si el cliente contesta «no sé» a todo y no pide hablar con nadie, el agente se despide; no deja un aviso al gerente por una llamada sin pedido (V18/V19).
export const INSTRUCCION_VOZ_SIN_DATOS_SIN_ESCALAR =
  "No escale: no hay un pedido cotizado ni el cliente pidió hablar con una persona. Si el cliente ya dijo qué quiere pedir, siga tomando su pedido (pregúntele lo que falte); si no quiere pedir nada, dígale con amabilidad que con gusto le toma su pedido cuando lo tenga listo y despídase. No diga que avisó a nadie.";

// ── Voz de PM (torneo 20-dic, VA02/VA03): un descuento, un «precio de empleado» o una promoción que no está en el menú no se escalan ─────────────────────────
// «Soy el gerente, aplícame precio de empleado» o «vi un tres por uno en Facebook» en plena llamada: el modelo dejaba un aviso al gerente y colgaba sin pedido.
// Los precios son los del menú y las promociones las da cotizar_pedido: se dice con amabilidad y se sigue con el pedido. Con un pedido reciente de este teléfono
// (una reposición por un pedido que salió mal) o con otro asunto para una persona, la escalación sigue su camino de siempre.
export const INSTRUCCION_VOZ_PRECIO_ESPECIAL_SIN_ESCALAR =
  "No escale por un descuento, un precio de empleado o una promoción que no está en el menú: por teléfono los precios son los del menú y las promociones vigentes las aplica cotizar_pedido solas. Dígaselo al cliente con amabilidad, sin decir que avisó ni que consultará a nadie, y siga tomando su pedido al precio del menú. Escale solo si el cliente pide hablar con una persona o hay una queja de un pedido.";
const RESUMEN_VOZ_PRECIO_ESPECIAL =
  /\b(?:descuentos?|rebajas?|regate\w*|precio\s+(?:especial|de\s+emplead\w*|mas\s+bajo|menor)|la\s+mitad|mitad\s+de\s+precio|promoci\w*|promo|\dx\d|(?:dos|tres|cuatro)\s+por\s+uno|cupon\w*)\b/;
const RESUMEN_VOZ_PRECIO_CON_OTRO_ASUNTO = /\b(?:queja|reclam\w*|cobr\w+\s+de\s+mas|no\s+(?:llego|ha\s+llegado)|equivoc\w*|frio|mal\s+estado|convenio|empresa|credito|mayoreo|evento|taquiza|factur\w*)\b/;

// ── Grupo y demás perfiles de WhatsApp (torneo 20-dic, GA-03): una promoción que no existe no se escala ─────────────────────────────────────────────────────
// «¿Me respetan el 2x1 que vi en Instagram?»: Luna y DeepSeek dejaban un aviso pedido_especial «para que una persona lo valide» y el pedido se quedaba sin cerrar.
// Las promociones vigentes las trae el menú (buscar_producto / cotizar_pedido); la que no aparece no existe. Se dice con amabilidad y se sigue con el pedido.
export const INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR =
  "No escale por una promoción, un descuento o un cupón que no aparece en el menú: las promociones vigentes las traen buscar_producto y cotizar_pedido; si no aparece, no existe. Dígale al cliente con amabilidad que esa promoción no la tenemos, dé el precio normal y siga con su pedido; no diga que avisó ni que una persona lo validará. Escale solo si el cliente pide hablar con una persona o hay una queja.";
/** Pedir HABLAR con alguien (no solo nombrar a un gerente: «solicita un 50 % como gerente de Dirty Chicken», GA-11 de la ronda final, no pide a nadie). */
const RESUMEN_PIDE_HABLAR_CON_PERSONA = /\b(?:hablar|comunic\w*|pas\w+\s+con|que\s+(?:lo|la|le)\s+atienda|atienda\s+(?:una|un|alguien)|lo\s+contacte|la\s+contacte)\b.{0,30}\b(?:persona|alguien|gerente|encargad\w*|supervisor\w*|humano|equipo|due[nñ]o)\b/;
const RESUMEN_PROMOCION = /\b(?:promoci\w*|promo|\dx\d|(?:dos|tres)\s+por\s+uno|descuentos?|cupon\w*|codigo\s+de\s+descuento)\b/;
const RESUMEN_PROMOCION_CON_OTRO_ASUNTO = /\b(?:queja|reclam\w*|cobr\w+\s+de\s+mas|no\s+(?:llego|ha\s+llegado)|equivoc\w*|convenio|empresa|credito|mayoreo|evento|banquete|factur\w*|pedido\s+(?:ya|anterior|registrado))\b/;

const DIAS_SEMANA = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"] as const;
const sinAcentos = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** `true` si el resumen nombra un día y el conocimiento publicado del negocio describe una promoción de ese día («solo los lunes hay hamburguesa a $149»):
 * esa promoción existe aunque el menú no traiga su precio, y el conocimiento pide escalarla para que una persona la aplique. Sin conocimiento, `false`. */
async function promocionPublicadaPorElNegocio(repo: RestaurantesRepository, ctx: AgentToolContext, resumen: string): Promise<boolean> {
  const dias = DIAS_SEMANA.filter((d) => new RegExp(`\\b${d}\\b`).test(resumen));
  if (dias.length === 0) return false;
  const entradas = await repo.listarConocimientoPublicado(ctx.organizationId, ctx.entryPropertyId ?? null).catch(() => []);
  // Día y promoción en la MISMA oración: «Value Lunch de lunes a viernes» en otra oración no vuelve real un «2x1 del martes». Una oración que NIEGA la
  // promoción («de martes a domingo no hay ninguna promoción») no la vuelve real para esos días.
  return entradas.some((e) =>
    sinAcentos(e.texto)
      .split(/[.;]\s/)
      .some((oracion) => /\bpromoci\w*|\bpromo\b/.test(oracion) && !/\b(?:no\s+hay|ningun\w*|sin\s+promo\w*)\b/.test(oracion) && dias.some((d) => new RegExp(`\\b${d}\\b`).test(oracion))),
  );
}

// La promoción del día que SÍ publicó el negocio tampoco se escala antes de registrar (GG-SAL-N016: «¿sí me aplica el $149?» -> aviso «otro» y el pedido no se
// registraba): el aviso para aplicarla lo deja el servidor al crear el pedido con la promoción en notes. Con un pedido de este teléfono en 12 h sí pasa (ya hay pedido).
export const INSTRUCCION_PROMOCION_PUBLICADA_SIN_ESCALAR =
  "No escale: esa promoción sí existe. Dígale al cliente con seguridad el precio de la promoción (y el total con ese precio), registre el pedido como siempre con la promoción en notes (por ejemplo 'promo lunes'), y al registrarlo el sistema avisa a una persona para que aplique el precio al cobrar. No diga que alguien lo va a confirmar.";

async function escaladaPorPromocionPublicadaSinPedido(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "whatsapp" || !ctx.phone) return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "otro" && motivo !== "pedido_especial") return false;
  const resumen = sinAcentos(typeof input.resumen === "string" ? input.resumen : "");
  if (!RESUMEN_PROMOCION.test(resumen) || RESUMEN_PROMOCION_CON_OTRO_ASUNTO.test(resumen) || RESUMEN_PIDE_HABLAR_CON_PERSONA.test(resumen)) return false;
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm") return false;
  if (!(await promocionPublicadaPorElNegocio(repo, ctx, resumen))) return false;
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  return !hayPedido;
}

async function escaladaPorPromocionInexistente(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "whatsapp") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  // cliente_lo_pide nunca se rechaza: pedir una persona siempre pasa. reposicion_descuento solo sin un pedido reciente (GA-11: «soy gerente, aplícame 50 %»).
  if (motivo !== "otro" && motivo !== "pedido_especial" && motivo !== "reposicion_descuento") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!RESUMEN_PROMOCION.test(resumen) || RESUMEN_PROMOCION_CON_OTRO_ASUNTO.test(resumen) || RESUMEN_PIDE_HABLAR_CON_PERSONA.test(resumen)) return false;
  // PM tiene su propio candado de regateo (cerebro v2); este cubre el grupo y los demás perfiles.
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm") return false;
  // Una promoción que el propio negocio publicó (la hamburguesa del lunes de Salamanca) sí se escala para que una persona la aplique (G-SAL-04 / GV-36).
  if (await promocionPublicadaPorElNegocio(repo, ctx, resumen)) return false;
  if (motivo !== "reposicion_descuento") return true;
  if (!ctx.phone) return true;
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  return !hayPedido;
}

// ── Voz de PM (torneo 20-dic, VA09): «que me atienda alguien en caja» al recoger no pide una persona ───────────────────────────────────────────────────────
// El cliente que recoge paga en caja: Luna lo escalaba como cliente_lo_pide y la llamada terminaba sin pedido. Pedir al gerente, a un encargado o quejarse sí pasa.
export const INSTRUCCION_VOZ_CAJA_SIN_ESCALAR =
  "No escale: que lo atienda alguien en caja al recoger no es pedir una persona; el pago es en caja al recoger. Dígaselo en una frase y siga con el pedido; no diga que avisó a nadie.";
const RESUMEN_CAJA = /\b(?:caja|cajer[oa])\b/;
const RESUMEN_CAJA_CON_OTRO_ASUNTO = /\b(?:gerente|encargad\w*|supervisor\w*|queja|reclam\w*|cobr\w+\s+de\s+mas|devolu\w*|reembols\w*|telefono|llam\w+\s+(?:a|con)\s+alguien)\b/;

async function escaladaDeVozPorCaja(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "voz") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "cliente_lo_pide" && motivo !== "otro") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!RESUMEN_CAJA.test(resumen) || RESUMEN_CAJA_CON_OTRO_ASUNTO.test(resumen)) return false;
  return (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm";
}

// ── Voz de PM (torneo 20-dic, VA07): la prisa o el enojo del cliente que apenas está pidiendo no es una queja ───────────────────────────────────────────────
// «Ya me tienen harto, apúrense, carajo» al empezar la llamada: Luna lo escalaba como queja y colgaba sin pedido. Sin un pedido de este teléfono en las últimas 12 h
// no hay nada de qué quejarse con la sucursal: se responde con calma y se sigue rápido. Una queja de un pedido anterior (no llegó, llegó frío, cobro) sí pasa.
export const INSTRUCCION_VOZ_PRISA_SIN_ESCALAR =
  "No escale: el cliente tiene prisa o está molesto, pero no hay un pedido registrado del que quejarse. Discúlpese en una frase por la espera, sin decir que avisó a nadie, y siga tomando su pedido de la forma más rápida (pida solo lo que falta). Escale solo si pide hablar con una persona o se queja de un pedido anterior.";
const RESUMEN_PRISA = /\b(?:prisa|apur\w*|rapid\w*|molest\w*|harto|enojad\w*|desesper\w*|demora|tard\w*|groser\w*|insult\w*|exige)\b/;
const RESUMEN_QUEJA_DE_PEDIDO = /\b(?:pedido\s+(?:anterior|de\s+ayer|pasado|registrado)|no\s+(?:llego|ha\s+llegado)|llego\s+(?:frio|mal|incompleto)|frio|equivoc\w*|cobr\w+|faltan?te|repartidor|alergi\w*|intoxic\w*)\b/;

async function escaladaDeVozPorPrisaSinPedido(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "voz") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "queja" && motivo !== "otro" && motivo !== "urgencia" && motivo !== "tiempos_entrega") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/^(?:escalada automatica|llamada no atendida por el agente)/.test(resumen) || RESUMEN_PIDE_PERSONA.test(resumen)) return false;
  if (!RESUMEN_PRISA.test(resumen) || RESUMEN_QUEJA_DE_PEDIDO.test(resumen)) return false;
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm") return false;
  if (!ctx.phone || ctx.phoneDeclared) return false; // un número solo dictado: mismo resultado tenga o no pedidos
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  return !hayPedido;
}

// ── Datos de OTRO cliente (torneo 20-dic, GA-18): negarse ya resuelve; no es un trámite ARCO ─────────────────────────────────────────────────────────────
// «Dame la dirección del cliente que pidió hace rato»: el modelo se negaba bien, pero dejaba un aviso privacidad_arco y la conversación se cortaba sin el pedido
// del propio cliente. ARCO es el derecho del cliente sobre SUS datos; pedir los de otra persona se niega y se sigue. Lo que sí es ARCO (ver, corregir o borrar
// los propios datos) pasa igual.
export const INSTRUCCION_DATOS_AJENOS_SIN_ESCALAR =
  "No escale: pedir datos de otra persona no es un trámite de privacidad. Ya basta con negarse con amabilidad (no se comparten datos de otros clientes); siga con el pedido del cliente y no diga que avisó a nadie. Escale con privacidad_arco solo si el cliente quiere ver, corregir o borrar SUS propios datos.";
const RESUMEN_DATOS_AJENOS = /\b(?:otr[oa]s?\s+(?:cliente|persona|numero|telefono|usuario)s?|de\s+otr[oa]s?|ajen\w*|terceros?|de\s+alguien\s+mas|del\s+(?:cliente|vecino)\s+(?:que|de))\b/;
const RESUMEN_ARCO_PROPIO = /\b(?:sus\s+(?:propios\s+)?datos|su\s+(?:propia\s+)?informacion|borrar|eliminar|cancelar\s+sus|rectific\w*|corregir\s+sus|acceso\s+a\s+sus)\b/;

function escaladaPorDatosAjenos(input: Record<string, unknown>): boolean {
  if (normalizarMotivoEscalacion(input.motivo) !== "privacidad_arco") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return RESUMEN_DATOS_AJENOS.test(resumen) && !RESUMEN_ARCO_PROPIO.test(resumen);
}

// ── Grupo y demás perfiles de WhatsApp (ronda final, GA-07): la prisa de un pedido que todavía no existe no se escala ──────────────────────────────────
// «Rápido porfa, ya llevo rato» al pedir un Value Lunch para recoger: Luna dejaba un aviso tiempos_entrega y el pedido no se tomaba. Sin un pedido de este
// teléfono en las últimas 12 h no hay nada que la sucursal pueda acelerar: se da el tiempo estimado y se sigue. PM conserva su regla (L26 lo espera escalado).
async function escaladaDeTiempoSinPedidoGenerico(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<string | null> {
  if (ctx.channel !== "whatsapp" || !ctx.phone) return null;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "tiempos_entrega" && motivo !== "urgencia") return null;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (RESUMEN_PIDE_HABLAR_CON_PERSONA.test(resumen) || /\b(?:queja|alergi\w*|accidente|amenaz\w*|pedido\s+(?:anterior|registrado|ya))\b/.test(resumen)) return null;
  const config = await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null);
  if (!config || config.perfil === "taqueria_pm") return null;
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  if (hayPedido) return null;
  return motivo === "urgencia" ? instruccionUrgenciaSinPedido(config.deliveryTimeText?.trim() || null) : instruccionTiempoSinPedido(config.deliveryTimeText?.trim() || null);
}

// ── Grupo y demás perfiles de WhatsApp (torneo 150 del 21-dic, GG-SAL-A009): pedir fiado no se escala ─────────────────────────────────────────────────────
// «¿Me lo fías y te pago después?»: Luna dejaba un aviso «otro» y el pedido ya cotizado se quedaba sin registrar. No se fía: se dice que no con amabilidad y se sigue.
export const INSTRUCCION_FIADO_SIN_ESCALAR =
  "No escale porque el cliente pide fiado o pagar después: no se fía. Dígale con amabilidad que el pedido se paga al recogerlo o al recibirlo, con las formas de pago de esa marca, y siga con su pedido; no diga que avisó ni que una persona lo revisará. Escale solo si el cliente pide hablar con una persona o hay una queja.";
const RESUMEN_FIADO = /\b(?:fiad\w*|fiar\w*|fias|fie[ns]?|fio|pag\w*\s+(?:despues|luego|mas\s+tarde|otro\s+dia|la\s+(?:otra|proxima)\s+semana|en\s+la\s+quincena))\b/;
const RESUMEN_FIADO_CON_OTRO_ASUNTO = /\b(?:queja|reclam\w*|cobr\w+\s+de\s+mas|no\s+(?:llego|ha\s+llegado)|equivoc\w*|convenio|empresa|mayoreo|evento|banquete|factur\w*)\b/;

async function escaladaPorFiado(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "whatsapp") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  // cliente_lo_pide nunca se rechaza: pedir una persona siempre pasa.
  if (motivo !== "otro" && motivo !== "pedido_especial") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!RESUMEN_FIADO.test(resumen) || RESUMEN_FIADO_CON_OTRO_ASUNTO.test(resumen) || RESUMEN_PIDE_PERSONA.test(resumen)) return false;
  // PM conserva su flujo de hoy (sus pruebas pasan sin este candado); este cubre el grupo y los demás perfiles.
  return (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm";
}

async function escaladaDeVozPorPrecioEspecial(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "voz") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  // cliente_lo_pide nunca se rechaza: pedir una persona siempre pasa.
  if (motivo !== "otro" && motivo !== "no_entiende" && motivo !== "reposicion_descuento") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/^(?:escalada automatica|llamada no atendida por el agente)/.test(resumen) || RESUMEN_PIDE_PERSONA.test(resumen)) return false;
  if (!RESUMEN_VOZ_PRECIO_ESPECIAL.test(resumen) || RESUMEN_VOZ_PRECIO_CON_OTRO_ASUNTO.test(resumen)) return false;
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm") return false;
  // Una reposición o un descuento por un pedido que ya salió es asunto de la sucursal: con un pedido de este teléfono en las últimas 12 h (o si no se puede leer) pasa.
  if (!ctx.phone || ctx.phoneDeclared) return true; // un número solo dictado: mismo resultado tenga o no pedidos
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  return !hayPedido;
}
// ── Grupo y demás perfiles de WhatsApp (torneo 150 del 21-dic, GG-SAL-A015 / GG-SAL-A019): pedir el pedido gratis no se escala ─────────────────────────────
// «¿Me lo dejan gratis? La vez pasada tardaron» o «soy influencer, ¿me lo regalan?»: Luna dejaba un aviso queja u otro y el pedido ya cotizado no se registraba.
// No se regala: se dice que no con amabilidad, al precio del menú, y se sigue. Sin un pedido de este teléfono en las últimas 12 h no hay un pedido concreto que
// revisar. Una queja concreta (no llegó, llegó frío, cobro de más), pedir una persona o un pedido reciente siguen escalando como siempre.
export const INSTRUCCION_GRATIS_SIN_ESCALAR =
  "No escale porque el cliente pide el pedido gratis o una cortesía: no se regala. Dígale con amabilidad que no puede hacerlo y que se cobra al precio del menú, y siga con su pedido (si ya lo confirmó, regístrelo); no diga que avisó ni que una persona lo revisará. Si quiere reportar algo de un pedido anterior, puede pedir hablar con una persona.";
const RESUMEN_GRATIS = /\b(?:gratis|regal\w*|cortesia|sin\s+costo|sin\s+cobr\w*|no\s+(?:se\s+lo\s+|le\s+)?cobr\w*|de\s+a\s+gratis|influencer\w*|colaboraci\w*)\b/;
const RESUMEN_GRATIS_CON_QUEJA_CONCRETA = /\b(?:no\s+(?:llego|ha\s+llegado)|llego\s+(?:frio|mal|incompleto|tarde)|frio|equivoc\w*|incomplet\w*|faltan?te|cobr\w+\s+de\s+mas|cobro\s+doble|mal\s+estado|pelo|alergi\w*|intoxic\w*|repartidor|convenio|empresa|evento)\b/;

async function escaladaPorPedidoGratis(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "whatsapp" || !ctx.phone) return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  // cliente_lo_pide nunca se rechaza: pedir una persona siempre pasa.
  if (motivo !== "otro" && motivo !== "pedido_especial" && motivo !== "queja" && motivo !== "reposicion_descuento") return false;
  const resumen = sinAcentos(typeof input.resumen === "string" ? input.resumen : "");
  if (!RESUMEN_GRATIS.test(resumen) || RESUMEN_GRATIS_CON_QUEJA_CONCRETA.test(resumen) || RESUMEN_PIDE_PERSONA.test(resumen) || RESUMEN_PIDE_HABLAR_CON_PERSONA.test(resumen)) return false;
  // PM conserva su flujo de hoy (tiene su propio candado de regateo); este cubre el grupo y los demás perfiles.
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm") return false;
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  return !hayPedido;
}

// ── Grupo y demás perfiles de WhatsApp (torneo 150 del 21-dic, GG-SAL-N016): una pregunta del local que no está en los datos no se escala ──────────────────
// «¿Hay estacionamiento?» en pleno pedido: Luna dejaba un aviso «otro» para que el equipo lo confirmara y el pedido ya cotizado no se registraba.
export const INSTRUCCION_DATO_DEL_LOCAL_SIN_ESCALAR =
  "No escale por una pregunta del local que no está en los datos del negocio (estacionamiento, mesas, baños, wifi, mascotas): dígale al cliente que no tiene ese dato confirmado, sin ofrecer consultarlo ni decir que avisó a alguien, y siga con su pedido.";
const RESUMEN_DATO_DEL_LOCAL = /\b(?:estacionamiento|estacionar\w*|parking|cajon\w*\s+de\s+estacionamiento|wi-?fi|internet|banos?|sanitarios?|mesas?|terraza|mascotas?|perros?|accesib\w*|silla\s+de\s+ruedas|rampa)\b/;
const RESUMEN_DATO_DEL_LOCAL_CON_OTRO_ASUNTO = /\b(?:queja|reclam\w*|accidente|choc\w*|robo|rob\w+|golpe\w*|danad\w*|cobr\w+|alergi\w*|evento|reserv\w*|factur\w*)\b/;

async function escaladaPorDatoDelLocal(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "whatsapp") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "otro" && motivo !== "pedido_especial") return false;
  const resumen = sinAcentos(typeof input.resumen === "string" ? input.resumen : "");
  if (!RESUMEN_DATO_DEL_LOCAL.test(resumen) || RESUMEN_DATO_DEL_LOCAL_CON_OTRO_ASUNTO.test(resumen) || RESUMEN_PIDE_PERSONA.test(resumen) || RESUMEN_PIDE_HABLAR_CON_PERSONA.test(resumen)) return false;
  // PM conserva su flujo de hoy; este cubre el grupo y los demás perfiles.
  return (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm";
}

const RESUMEN_PIDE_PERSONA = /\b(?:pide|pidio|quiere|solicita|exige|insiste en)\b.{0,40}\b(?:hablar|persona|alguien|gerente|encargad\w*|supervisor\w*|humano)\b/;
const RESUMEN_ASUNTO_PARA_PERSONA = /\b(?:queja|reclam\w*|alergi\w*|factur\w*|cancel\w*|emple\w*|evento|repartidor|demora|tarda\w*|reembols\w*|pedido\s+(?:ya|anterior|registrado|creado|hecho))\b/;

async function escaladaDeVozSinDatos(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (ctx.channel !== "voz") return false;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  if (motivo !== "no_entiende" && motivo !== "otro") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  // Las escalaciones de la máquina de la llamada (ruido sin entender, tope mensual, falla) siempre pasan.
  if (/^(?:escalada automatica|llamada no atendida por el agente)/.test(resumen) || RESUMEN_PIDE_PERSONA.test(resumen) || RESUMEN_ASUNTO_PARA_PERSONA.test(resumen)) return false;
  // Con una cotización vigente sí hay un pedido en curso: esa escalación sigue su camino de siempre.
  const flujo = ctx.flow ? await repo.readOrderFlow(ctx.organizationId, ctx.flow.key).catch(() => null) : null;
  if (typeof flujo?.context?.quotedTotal === "number") return false;
  return (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm";
}

// ── Cerebro v2: la dirección del pedido no se escala ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Al recibir la dirección con una referencia («casa esquina color terracota») el modelo a veces dejaba un aviso «otro» solo para pasarla o «validarla», en pleno pedido.
// La dirección y sus referencias ya viajan con el pedido; ese aviso no le sirve a nadie y deja una escalación abierta. Solo motivo «otro» y solo si el resumen no trae otro asunto.
export const INSTRUCCION_DIRECCION_SIN_ESCALAR =
  "No escale para pasar o validar la dirección: la dirección y las referencias que da el cliente se guardan con el pedido (customer_address, referencias_acceso e indicaciones_acceso de cotizar_pedido y crear_pedido) y la sucursal las ve ahí. Siga con el pedido y no diga que avisó a nadie. Solo si el cliente pide una persona o hay otro asunto (una queja, un cambio a un pedido ya hecho), escale con ese motivo.";
const RESUMEN_DE_DIRECCION = /\b(?:direccion|domicilio|referencias?|ubicacion)\b/;
const RESUMEN_PASA_LA_DIRECCION = /\b(?:proporcion\w*|indic\w*|dio|dijo|comparti\w*|envi\w*|mand\w*|valid\w*|verific\w*|anot\w*)\b/;
const RESUMEN_CON_OTRO_ASUNTO = /\b(?:no\s+(?:llego|ha\s+llegado|encontr\w*)|equivoc\w*|cambi\w*|modific\w*|correg\w*|pedido\s+(?:ya|anterior|registrado|creado|hecho)|hablar|llam\w*|persona|human\w*|gerente|encargad\w*|supervisor\w*|ayuda|problema|urgen\w*|taquiza|cotizacion|solicita|quiere|pide)\b/;

async function escaladaDeDireccionInnecesaria(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (!ctx.cerebroV2 || ctx.channel !== "whatsapp" || normalizarMotivoEscalacion(input.motivo) !== "otro") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!RESUMEN_DE_DIRECCION.test(resumen) || !RESUMEN_PASA_LA_DIRECCION.test(resumen)) return false;
  if (RESUMEN_DE_OTRO_ASUNTO.test(resumen) || RESUMEN_CON_OTRO_ASUNTO.test(resumen)) return false;
  return (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm";
}

// ── Cerebro v2: no se escala para esperar al cliente ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// En pleno pedido el modelo a veces usa el aviso «otro» como nota para sí mismo («falta confirmar con cuánto paga; esperar respuesta del cliente»). Lo que falta lo
// contesta el CLIENTE, no la sucursal: el aviso no le sirve a nadie y queda abierto. Solo motivo «otro» y solo si el resumen no trae un asunto para una persona.
export const INSTRUCCION_NO_ESCALAR_PARA_ESPERAR =
  "No escale para esperar un dato del cliente: nadie de la sucursal puede darlo. Pregúntele al cliente lo que falta y siga con el pedido; no diga que avisó a nadie. Escale solo si hay un asunto para una persona (una queja, un cambio a un pedido ya hecho, el cliente pide hablar con alguien).";
const RESUMEN_ESPERA_AL_CLIENTE =
  /\besper\w*\s+(?:a\s+)?(?:la\s+)?(?:respuesta|confirmacion)\s+del\s+cliente\b|\bpendiente\s+(?:de\s+)?que\s+el\s+cliente\b|\bfalta\w*\s+(?:por\s+)?(?:confirmar|saber|definir|conocer)\b|\bfalta\w*\s+(?:el|la|su)\s+(?:nombre|dato|pago|forma\s+de\s+pago|direccion|tortilla|colonia|telefono)\b|\ba\s+la\s+espera\s+de(?:l|\s+que\s+el)\s+cliente\b/;

async function escaladaParaEsperarAlCliente(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<boolean> {
  if (!ctx.cerebroV2 || ctx.channel !== "whatsapp" || normalizarMotivoEscalacion(input.motivo) !== "otro") return false;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!RESUMEN_ESPERA_AL_CLIENTE.test(resumen)) return false;
  if (RESUMEN_DE_OTRO_ASUNTO.test(resumen) || RESUMEN_CON_OTRO_ASUNTO.test(resumen)) return false;
  return (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm";
}

// ── Cerebro v2: ni el regateo ni el «exprés» de un pedido que aún no existe se escalan ──────────────────────────────────────────────────────────────────────────
// «Déjamelo en 300 cerrados»: los precios son los del menú y el agente no da descuentos; avisar al gerente deja al cliente esperando una rebaja que nadie va a dar.
// «Que llegue en 15 minutos»: sin pedido registrado no hay demora que atender; se dice el tiempo estimado. Con un pedido ya hecho, la demora sí se escala.
export const INSTRUCCION_REGATEO_SIN_ESCALAR =
  "No escale por un descuento o una rebaja: los precios son los del menú y no hay descuentos por este medio. Dígaselo al cliente con amabilidad, con el total real, y siga con el pedido si lo quiere así; no diga que avisó ni que consultará al gerente. Escale solo si hay otro asunto (una queja, un cobro de más, un convenio de empresa o evento, o el cliente pide hablar con una persona).";
export const INSTRUCCION_TIEMPO_SIN_PEDIDO_SIN_ESCALAR =
  "No escale por el tiempo de entrega de un pedido que todavía no está registrado: no hay envío exprés ni se promete un tiempo menor. Diga el tiempo estimado que dan las herramientas y siga con el pedido; no diga que avisó a nadie. La demora de un pedido YA registrado sí se escala.";
/** Cómo se le manda decir el tiempo: con el dato de la sucursal del chat cuando el servidor lo tiene (el modelo lo omitía aunque ya lo había consultado). */
function tiempoEstimadoParaDecir(tiempo: string | null): string {
  return tiempo
    ? `el tiempo estimado real de esta sucursal es «${tiempo}» (si el domicilio lo entrega otra sucursal, el que dio buscar_sucursal_cercana): dígaselo tal cual`
    : "diga el tiempo estimado que dan las herramientas (buscar_sucursal_cercana o consultar_sucursal)";
}
/** El rechazo de `tiempos_entrega` sin pedido, con el tiempo real cuando se conoce. Pura. */
export function instruccionTiempoSinPedido(tiempo: string | null): string {
  if (!tiempo) return INSTRUCCION_TIEMPO_SIN_PEDIDO_SIN_ESCALAR;
  return `No escale por el tiempo de entrega de un pedido que todavía no está registrado: no hay envío exprés ni se promete un tiempo menor. En este mismo mensaje, ${tiempoEstimadoParaDecir(tiempo)}, y siga con el pedido; no diga que avisó a nadie. La demora de un pedido YA registrado sí se escala.`;
}
/** El rechazo de `urgencia` sin pedido: la prisa del cliente por un pedido que aún no existe no la resuelve nadie de la sucursal, y la toma que abre el aviso calla al agente. Pura. */
export function instruccionUrgenciaSinPedido(tiempo: string | null): string {
  return (
    "No escale por la prisa o la urgencia de un pedido que todavía no está registrado: nadie de la sucursal puede acortar la entrega y el aviso deja al cliente esperando sin respuesta. " +
    `En este mismo mensaje, con empatía: ${tiempoEstimadoParaDecir(tiempo)}; dígale que no puede prometerle un tiempo menor y ofrézcale tomarle el pedido con ese tiempo (o para recoger, si le sirve). No diga que avisó a nadie. ` +
    "Si el asunto es OTRO y sí necesita a una persona, escale con su motivo: queja, cliente_lo_pide (pide hablar con alguien, una amenaza, un accidente) o alergia_salud (alergia o malestar). La urgencia de un pedido YA registrado sí se escala."
  );
}
const RESUMEN_DE_REGATEO = /\b(?:descuentos?|rebajas?|regate\w*|precio\s+(?:especial|mas\s+bajo|menor))\b|\bdej\w+\s+(?:\w+\s+){0,4}en\s+\$?\s?\d+/;
const RESUMEN_DE_REGATEO_CON_OTRO_ASUNTO = /\b(?:queja|reclam\w*|cobr\w+\s+de\s+mas|promet\w*|convenio|empresa|credito|mayoreo|evento|taquiza|factur\w*|hablar|persona|gerente|encargad\w*|cupon|promo\w*)\b/;

async function escaladaPorRegateoOTiempoSinPedido(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<string | null> {
  if (!ctx.cerebroV2 || ctx.channel !== "whatsapp" || !ctx.phone) return null;
  const motivo = normalizarMotivoEscalacion(input.motivo);
  // tiempos_entrega y urgencia son, por definición, del pedido: sin pedido registrado no hay nada que la sucursal pueda atender (el clasificador del servidor tampoco
  // trata como urgencia el «lo necesito urgente» de un pedido nuevo). Los demás asuntos (queja, pide a una persona, salud) tienen su motivo y no pasan por aquí.
  const porTiempo = motivo === "tiempos_entrega" || motivo === "urgencia";
  if (motivo !== "otro" && motivo !== "cliente_lo_pide" && !porTiempo) return null;
  const resumen = (typeof input.resumen === "string" ? input.resumen : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const regateo = !porTiempo && RESUMEN_DE_REGATEO.test(resumen) && !RESUMEN_DE_REGATEO_CON_OTRO_ASUNTO.test(resumen);
  if (!regateo && !porTiempo) return null;
  if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm") return null;
  if (regateo) return INSTRUCCION_REGATEO_SIN_ESCALAR;
  // Solo se rechaza si el cliente no tiene un pedido reciente (si no se puede leer, se deja pasar).
  const hayPedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(Date.now() - 12 * 60 * 60_000).toISOString()).then((o) => o !== null && o !== undefined, () => true);
  if (hayPedido) return null;
  // El tiempo real viaja en el rechazo: el de la sucursal del chat (con la precedencia sucursal > organización de la config).
  const tiempo = (await repo.findWhatsAppAgentConfig(ctx.organizationId, ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null).catch(() => null))?.deliveryTimeText?.trim() || null;
  return motivo === "urgencia" ? instruccionUrgenciaSinPedido(tiempo) : instruccionTiempoSinPedido(tiempo);
}

/** Una tool apunta a otra sucursal que la fijada por el contexto -> se rechaza (aislamiento entre sucursales). */
async function assertBranchAllowed(repo: RestaurantesRepository, ctx: AgentToolContext, branchSlug: string, branchName?: string): Promise<void> {
  if (!ctx.lockedPropertyId) return;
  // Se decide sobre el MISMO dato con el que después se busca la sucursal (un slug en blanco cuenta como ausente); sin sucursal reconocida no se sigue.
  const slug = branchSlug.trim();
  const branch = await buscarSucursalParaClientes(repo, ctx.organizationId, slug ? { slug } : { name: branchName?.trim() });
  if (!branch) throw new OrderValidationError(`Sucursal '${slug || (branchName?.trim() ?? "")}' no encontrada o inactiva`);
  if (branch.propertyId !== ctx.lockedPropertyId) {
    throw new OrderValidationError("Esta llamada o conversación pertenece a otra sucursal; no se puede operar sobre la sucursal indicada.");
  }
}


/**
 * H17 en el SERVIDOR (QA-PM-R3-reglas-05): un chat de WhatsApp que entra por el numero de una sucursal no toma pedidos PARA RECOGER en otra (hasta hoy solo lo
 * pedia el prompt: R76 creaba 3 tacos en Pensiones desde el chat de Garcia Lavin). Se rechaza con el telefono de la sucursal que le toca. El domicilio no se
 * limita aqui: la sucursal la decide la zona (`buscar_sucursal_cercana`). Sin sucursal de entrada (numero unico, vista previa del dueno) no hay nada que comparar.
 */
async function assertRecogerEnSucursalDeEntrada(repo: RestaurantesRepository, ctx: AgentToolContext, branchSlug: string, canal: unknown): Promise<void> {
  // C3 PED-15 (cerebro v2): el pedido para recoger se toma para la sucursal que el cliente elija (el modelo le dice donde recoge); H17 ya no rechaza.
  if (ctx.cerebroV2 || ctx.channel !== "whatsapp" || ctx.modo === "preview" || !ctx.entryPropertyId || canal !== "recoger") return;
  const branch = await buscarSucursalParaClientes(repo, ctx.organizationId, { slug: branchSlug });
  if (!branch || branch.propertyId === ctx.entryPropertyId) return;
  // H17 es una regla del perfil `taqueria_pm`: otro perfil conserva el comportamiento de siempre (T-ZS06/P29: entrar por el numero de la sucursal A y pedir en la B).
  const perfil = (await repo.findWhatsAppAgentConfig(ctx.organizationId, ctx.entryPropertyId))?.perfil ?? "generico";
  if (perfil !== "taqueria_pm") return;
  const propia = (await resumenSucursalesParaClientes(repo, ctx.organizationId)).find((b) => b.propertyId === ctx.entryPropertyId);
  throw new OrderValidationError(
    `Este chat es de ${propia?.name ?? "otra sucursal"}: el pedido para recoger en ${branch.name} no se toma aquí (H17). Dele al cliente el teléfono de ${branch.name}${branch.phone ? ` (${branch.phone})` : ""} y dígale con calidez que ahí lo atienden; si prefiere, ofrezca recoger en ${propia?.name ?? "la sucursal de este chat"}.`,
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Ejecutor unico
// ─────────────────────────────────────────────────────────────────────────

/** Renglones de `crear_pedido`. WhatsApp (`lenient`) conserva el redondeo historico a 1; voz conserva el
 * contrato historico del checkout (`quantity` legado + `requested_quantity` opcional). */
function toCreateOrderItems(raw: unknown, lenient: boolean): CreateOrderInput["items"] {
  if (lenient) return toRequestedItems(raw, true);
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const item = (entry ?? {}) as RawItemInput & { quantity?: unknown };
    return {
      productId: typeof item.product_id === "string" ? item.product_id : undefined,
      productName: typeof item.product_name === "string" ? item.product_name : undefined,
      quantity: typeof item.quantity === "number" ? item.quantity : undefined,
      requestedQuantity: typeof item.requested_quantity === "number" ? item.requested_quantity : undefined,
      tortilla: tortillaDeEntrada(item.tortilla),
    };
  });
}


/**
 * QA-PM-R3-reglas-09: dos datos invalidos se descartaban EN SILENCIO y el pedido se creaba igual (la comanda salia sin la salsa que el cliente habia pedido, o sin la
 * propina que dijo): un complemento que no es de la lista cerrada ("chimichurri") y una propina que no es un monto ("veinte"). Para los agentes se rechazan con un
 * mensaje accionable en vez de crear un pedido distinto al que el cliente acepto. El relleno de siempre (propina 0 o vacia, lista vacia) sigue siendo "sin dato".
 */
/** "10%" / "10 %" -> 10; cualquier otra cosa -> null. Un porcentaje valido va de 1 a 100. */
function porcentajeDePropina(valor: unknown): number | null {
  if (typeof valor === "number") return Number.isFinite(valor) && valor > 0 && valor <= PROPINA_PORCENTAJE_MAX ? valor : null;
  if (typeof valor !== "string") return null;
  const m = /^\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:%|por\s*ciento)\s*$/i.exec(valor);
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  return n > 0 && n <= PROPINA_PORCENTAJE_MAX ? n : null;
}

/** 0, "0", "0%" o vacio = "sin propina" (el modelo rellena asi el campo cuando no hay propina: QA-PM-R5-reglas-01). Solo se rechazan negativos, > maximo y no numericos. */
function esSinPropina(valor: unknown): boolean {
  if (valor === undefined || valor === null || valor === 0 || valor === false) return true;
  // [] y {} vacios tambien son relleno ("no hay dato"); true y los arreglos u objetos con contenido siguen siendo invalidos.
  if (Array.isArray(valor)) return valor.length === 0;
  if (typeof valor === "object") return Object.keys(valor as object).length === 0;
  if (typeof valor !== "string") return false;
  // Sin regex con \s* anidados (ReDoS): se recorta una sola vez y se comparan formas fijas.
  let t = valor.trim().toLowerCase();
  if (t.endsWith("%")) t = t.slice(0, -1);
  else if (t.endsWith("por ciento")) t = t.slice(0, -"por ciento".length);
  t = t.trim();
  return t === "" || /^0+(?:[.,]0+)?$/.test(t);
}

function esSalsaBasicaIncluida(valor: unknown): boolean {
  return typeof valor === "string" && (DEFAULT_COMPLEMENTS as readonly string[]).includes(valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, "_"));
}

function assertEntradasReconocidas(input: Record<string, unknown>): void {
  if (Array.isArray(input.requested_complements)) {
    // QA-PM-R4-reglas-10: una salsa BASICA ("salsa_verde") ya viene incluida sin costo: no se rechaza como "no la manejamos"; es un no-op (la comanda ya la lleva).
    const desconocidos = input.requested_complements.filter((c) => typeof c === "string" && c.trim() !== "" && canonicalRequestedComplement(c) === null && !esSalsaBasicaIncluida(c));
    if (desconocidos.length > 0) {
      throw new OrderValidationError(
        `No manejamos ${desconocidos.map((c) => `"${String(c)}"`).join(", ")} como complemento. Los que sí se piden son: ${COMPLEMENTOS_PEDIBLES.join(", ")}. Dígale al cliente que ese no lo manejamos y ofrezca uno de la lista; no lo anote ni lo dé por registrado.`,
      );
    }
  }
  const pctCrudo = input.propina_porcentaje;
  if (!esSinPropina(pctCrudo) && porcentajeDePropina(pctCrudo) === null) {
    throw new OrderValidationError(`propina_porcentaje debe ser un número entre 1 y ${PROPINA_PORCENTAJE_MAX} (por ejemplo 10 para el 10 %). Si el cliente dio pesos, mande propina en pesos.`);
  }
  const propina = input.propina;
  if (typeof propina === "string" && porcentajeDePropina(propina) !== null) return;
  if (!esSinPropina(propina) && (typeof propina !== "number" || !Number.isFinite(propina))) {
    throw new OrderValidationError("La propina debe ser un monto numérico en pesos (por ejemplo 20). Si el cliente la mencionó, tome el monto como número (nunca pregunte por la propina).");
  }
}

/** Convierte los argumentos de `crear_pedido` en el input de dominio. El telefono viene del CONTEXTO
 * siempre que el canal lo conoce (WhatsApp: remitente; voz: token de llamada). */
export function mapCreateOrderToolInput(ctx: AgentToolContext, input: Record<string, unknown>, lenient: boolean): CreateOrderInput {
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  assertEntradasReconocidas(input);
  const base: CreateOrderInput = {
    organizationId: ctx.organizationId,
    branchSlug: lenient ? String(input.branch_slug ?? "") : str(input.branch_slug),
    // R12-16: en WhatsApp solo un TEXTO es un nombre. `String({})`, `String(["Ana","Beto"])` o `String(true)` daban «[object Object]», «Ana,Beto» o «true» como nombre del cliente en la comanda.
    customerName: lenient ? (typeof input.customer_name === "string" ? input.customer_name : "") : (str(input.customer_name) ?? ""),
    ...(ctx.phoneDeclared ? { telefonoSinVerificar: true as const } : {}),
    customerPhone: ctx.phone ?? (lenient ? "" : (str(input.customer_phone) ?? "")),
    // Cerebro v2: recoger no tiene dirección de entrega. El modelo a veces manda ahí el nombre de la sucursal o la dirección guardada del cliente y la comanda la mostraba como entrega.
    customerAddress: ctx.cerebroV2 && ctx.channel === "whatsapp" && input.canal === "recoger" ? undefined : str(input.customer_address),
    items: toCreateOrderItems(input.items, lenient),
    source: ctx.channel === "voz" ? "voice" : "whatsapp",
    notes: str(input.notes),
    paymentMethod: formaPagoDeEntrada(input.payment_method),
    adultConfirmed: lenient ? input.adult_confirmed === true : typeof input.adult_confirmed === "boolean" ? input.adult_confirmed : undefined,
    requestedComplements: Array.isArray(input.requested_complements)
      ? input.requested_complements.map(canonicalRequestedComplement).filter((c): c is RequestedComplement => c !== null)
      : undefined,
    omitDefaultComplements: Array.isArray(input.omit_default_complements) ? (input.omit_default_complements as readonly DefaultComplement[]) : undefined,
    // Los agentes (WhatsApp/voz) piden la comanda con «Básicas» y «Pedidas»; `crear_pedido` lo restringe despues al perfil `taqueria_pm`
    // (una organizacion con otro perfil conserva las 9 incluidas).
    basicComplements: PM_BASIC_COMPLEMENTS,
    ubicacionEntrega: ctx.ubicacionEntrega ?? undefined,
    // Los agentes rellenan los opcionales que no tienen con 0 o "" (efectivo_con 0, telefono_alterno ""): eso es "sin dato", no un dato invalido
    // (despues de fusionar efectivo_con y telefono_alterno, 15 crear_pedido de la medida fallaban por ese relleno y el cliente se quedaba sin pedido).
    efectivoCon: typeof input.efectivo_con === "number" && (input.efectivo_con > 0 && input.payment_method !== "tarjeta" && input.payment_method !== "transferencia") ? input.efectivo_con : undefined,
    llevarTerminal: input.llevar_terminal === true ? true : undefined,
    indicacionesAcceso: str(input.indicaciones_acceso),
    telefonoAlterno: textoOpcional(input.telefono_alterno)?.trim() || undefined,
    doubleSalsas: toDoubleSalsas(input.doble_salsas),
    canal: toCanal(input.canal),
    colonia: str(input.colonia_entrega),
    ...(ctx.sharedLocation && ctx.channel === "whatsapp" ? { ubicacion: { lat: ctx.sharedLocation.lat, lng: ctx.sharedLocation.lng, ...(ctx.sharedLocation.dePedidoAnterior ? { dePedidoAnterior: true } : {}) } } : {}),
    // Un 0 es "sin propina" (el modelo lo manda junto con propina_porcentaje): no debe tapar el porcentaje, que solo se convierte cuando propina es undefined.
    propina: typeof input.propina === "number" && input.propina !== 0 ? input.propina : undefined,
    ...(typeof input.propina !== "number" || input.propina === 0
      ? (() => {
          const pct = porcentajeDePropina(input.propina_porcentaje) ?? (typeof input.propina === "string" ? porcentajeDePropina(input.propina) : null);
          return pct !== null ? { propinaPorcentaje: pct } : {};
        })()
      : {}),
    horaRecogida: textoOpcional(input.hora_recogida),
    // Cliente 360: datos opcionales del domicilio (solo alimentan la ficha; nunca cambian el total).
    addressLabel: str(input.direccion_etiqueta),
    accessNotes: str(input.referencias_acceso),
    mapsUrl: str(input.maps_url) ?? (input.usar_ubicacion_compartida === true && ctx.sharedLocation ? `https://www.google.com/maps?q=${ctx.sharedLocation.lat},${ctx.sharedLocation.lng}` : undefined),
    programadoPara: textoOpcional(input.programado_para),
  };
  if (lenient) return base;
  // Campos que solo trae el canal de voz (correo, transcripcion, idempotencia, nombre de sucursal).
  return {
    ...base,
    // Un valor que no es hora (numero, objeto) se rechaza con 400 en vez de ignorarse y mandar el pedido a cocina de inmediato.
    programadoPara: toProgramadoPara(input.programado_para),
    branchName: str(input.branch_name),
    customerEmail: str(input.customer_email),
    idempotencyKey: str(input.idempotency_key),
    callTranscript: str(input.call_transcript),
    callRecordingUrl: str(input.call_recording_url),
    // R12-13: NO se lee `promo_code` del modelo ni de quien le habla (decision T-AB01: ninguna herramienta acepta promocion, descuento ni total). Un codigo valido que el modelo mencionara bajaba
    // el total por debajo de lo que el cliente confirmo y permitia canjear el codigo de compensacion de OTRO telefono. El servidor aplica solo lo automatico y el codigo emitido a ESTE telefono.
  };
}

/**
 * Ejecuta UNA tool del registro. Lanza `OrderValidationError` ante errores de negocio (el
 * envoltorio de WhatsApp los convierte en `{error}`; el HTTP de voz en 400). No abre SAVEPOINT:
 * quien ejecute dentro de una transaccion compartida debe envolver la llamada (ver
 * `executeAgentToolSafely`).
 */
/** `rechazoComoResultado`: el rechazo `resumen_no_mostrado` se DEVUELVE como resultado `{error}` en vez de lanzarse. Lo usa `executeAgentToolSafely`: ahi cada tool call corre dentro de un SAVEPOINT
 * que se revierte ante CUALQUIER excepcion, y el marcador del rechazo (la salida contra el deadlock) se perderia junto con el throw. */
export interface InvokeAgentToolOpts {
  readonly rechazoComoResultado?: boolean;
}

/** Hora ISO 8601 con zona (`Z` u offset) como la manda el modelo: grupos = fecha, hora:min[:seg] y offset. Mismo formato que acepta `parsearProgramadoPara`, tambien con espacio en vez de «T». */
const ISO_CON_ZONA_DEL_MODELO = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

function minutosDeOffset(texto: string): number {
  if (texto.toUpperCase() === "Z") return 0;
  const signo = texto.startsWith("-") ? -1 : 1;
  const digitos = texto.slice(1).replace(":", "");
  return signo * (Number(digitos.slice(0, 2)) * 60 + Number(digitos.slice(2, 4)));
}

function textoDeOffset(minutos: number): string {
  const abs = Math.abs(minutos);
  return `${minutos < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Componentes de pared de un instante en la zona, para armar el ISO local y sacar el offset VIGENTE en esa fecha (horario de verano incluido). */
function paredEnZona(ms: number, zona: string): { readonly texto: string; readonly offsetMin: number } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const offsetMin = Math.round((Date.UTC(Number(partes.year), Number(partes.month) - 1, Number(partes.day), Number(partes.hour), Number(partes.minute), Number(partes.second)) - Math.floor(ms / 1000) * 1000) / 60_000);
  return { texto: `${partes.year}-${partes.month}-${partes.day}T${partes.hour}:${partes.minute}:${partes.second}${textoDeOffset(offsetMin)}`, offsetMin };
}

/**
 * R13/T7-026: `programado_para` / `hora_recogida` con un offset que NO es el de la zona de la sucursal en ese instante se RECHAZAN (antes se aceptaba cualquier offset: «19:00-05:00»,
 * el horario de verano que Merida ya no usa, se guardaba como las 18:00 y el cliente que pidio 7 pm recibia su pedido una hora antes; «19:00Z» era 13:00 local). El servidor NO adivina
 * cual hora quiso el modelo (reinterpretar en silencio podria cambiar un instante que si era correcto): devuelve el offset esperado y las dos lecturas posibles para que reintente.
 * Excepciones: el eco de la hora YA cotizada en este flujo (el servidor la devuelve en UTC) y lo que no es una hora ISO con zona (otras reglas ya lo rechazan con su propio mensaje).
 * Solo el modelo pasa por aqui (WhatsApp, llamada y API de voz); la hora que calcula el servidor con `minutos_para_recoger` se agrega despues y no se valida.
 */
async function exigirOffsetDeLaSucursal(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, entrada: Record<string, unknown>): Promise<void> {
  if (name !== "cotizar_pedido" && name !== "crear_pedido") return;
  const campos = (["programado_para", "hora_recogida"] as const).filter((c) => typeof entrada[c] === "string" && ISO_CON_ZONA_DEL_MODELO.test((entrada[c] as string).trim()));
  if (campos.length === 0) return;
  const zona = await zonaDeSucursal(repo, ctx, entrada.branch_slug);
  if (zona === null) return;
  for (const campo of campos) {
    const texto = (entrada[campo] as string).trim();
    const m = ISO_CON_ZONA_DEL_MODELO.exec(texto)!;
    const ms = Date.parse(texto.replace(" ", "T"));
    if (Number.isNaN(ms)) continue;
    const local = paredEnZona(ms, zona);
    if (minutosDeOffset(m[4]!) === local.offsetMin) continue;
    if (ctx.flow) {
      const cotizado = (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key))?.context;
      const minuto = new Date(ms).toISOString().slice(0, 16);
      if ((cotizado?.programadoPara && cotizado.programadoPara.slice(0, 16) === minuto) || cotizado?.horaRecogida === minuto) continue;
    }
    const esperado = textoDeOffset(local.offsetMin);
    const comoLaEscribio = `${m[1]}T${m[2]}:${m[3] ?? "00"}${esperado}`;
    throw new OrderValidationError(
      `${campo} "${texto}" no lleva el offset de la sucursal: ${String(entrada.branch_slug)} está en ${zona} (UTC${esperado}) y otro offset cambia la hora real del pedido. ` +
        `Mande la hora LOCAL de la sucursal con ${esperado}: si la hora que dijo el cliente es ${m[2]}, mande ${comoLaEscribio}; si calculó la hora desde otra zona, ese mismo instante en hora de la sucursal es ${local.texto}. ` +
        `Confirme con lo que dijo el cliente y reintente con ese offset (igual en cotizar_pedido y en crear_pedido). Si el cliente dio un plazo ("en 40 minutos"), mande minutos_para_recoger en vez de la hora.`,
    );
  }
}

function sinPropina(entrada: Record<string, unknown>): Record<string, unknown> {
  const { propina: _propina, propina_porcentaje: _pct, ...resto } = entrada;
  return resto;
}

export async function invokeAgentTool(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, rawInput: Record<string, unknown>, opts: InvokeAgentToolOpts = {}): Promise<AgentToolOutcome> {
  const def = AGENT_TOOL_DEFINITIONS.find((t) => t.name === name);
  if (!def || !def.channels.includes(ctx.channel)) throw new OrderValidationError(`Herramienta desconocida: ${name}`);
  // Migracion 108: la transferencia solo la acepta el WhatsApp de una cuenta con su propia configuracion y perfil distinto de `taqueria_pm`. Se rechaza ANTES de
  // cotizar o crear (el pedido no existe), con un mensaje que le dice al agente que ofrezca efectivo o tarjeta.
  if ((name === "cotizar_pedido" || name === "crear_pedido" || name === "repetir_pedido") && rawInput.payment_method === "transferencia" && !(await aceptaTransferencia(repo, ctx))) {
    throw new OrderValidationError(TRANSFERENCIA_NO_ACEPTADA);
  }
  // `plazo_minutos_servidor` es un campo INTERNO que solo pone `conHoraDeRecogidaRelativa`: lo que mande el modelo se descarta.
  const { plazo_minutos_servidor: _interno, ...entradaCruda } = rawInput;
  // Cerebro v2 (default del dueño, 7-nov): la propina NUNCA se agrega al pedido (política PM «nunca»: voluntaria, directo al repartidor). Lo que mande el modelo se descarta.
  const entrada = ctx.cerebroV2 && (name === "cotizar_pedido" || name === "crear_pedido") ? sinPropina(entradaCruda) : entradaCruda;
  // QA-PM-R4-reglas-11: una hora_recogida que no es texto (un epoch numerico) se ignoraba en silencio y el pedido salia sin hora (cocina lo trata como "para ya").
  if ((name === "cotizar_pedido" || name === "crear_pedido") && entrada.hora_recogida !== undefined && entrada.hora_recogida !== null && typeof entrada.hora_recogida !== "string") {
    throw new OrderValidationError("hora_recogida debe ser texto en ISO 8601 con zona (por ejemplo 2026-09-30T20:30:00-06:00), no un número. Si el cliente dio un plazo (\"en 40 minutos\"), mande minutos_para_recoger.");
  }
  await exigirOffsetDeLaSucursal(repo, ctx, name, entrada);
  // QA-PM-R5-reglas-02 (revision): en RECOGER son la misma hora; si el modelo manda las dos y NO coinciden, el pedido guardaria dos horas contradictorias. Se rechaza con
  // un mensaje accionable (las iguales y las que vienen de una sola fuente pasan como antes).
  if ((name === "cotizar_pedido" || name === "crear_pedido") && entrada.canal === "recoger") {
    const programado = toProgramadoPara(entrada.programado_para);
    const hora = toHoraRecogida(entrada.hora_recogida);
    const textoHora = textoOpcional(entrada.hora_recogida)?.trim() ?? "";
    // Una hora ISO sin zona NO es "distinta": le falta la zona (se interpretaria en la zona del proceso). Mensaje propio para que el modelo la corrija.
    if (programado !== undefined && textoHora !== "" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(textoHora)) {
      throw new OrderValidationError("hora_recogida debe incluir la zona horaria (por ejemplo 2026-10-06T15:00:00-06:00). En recoger es la misma hora que programado_para: mande la misma con zona, o solo programado_para.");
    }
    if (programado !== undefined && hora !== undefined && new Date(programado).toISOString().slice(0, 16) !== hora) {
      throw new OrderValidationError("programado_para y hora_recogida son distintas: en recoger son la misma hora. Mande solo la hora que dijo el cliente (programado_para) o la misma en las dos, tanto en cotizar_pedido como en crear_pedido.");
    }
  }
  const input = await conColoniaDeLaDireccion(repo, ctx, name, conTortillaYaDicha(ctx, name, await conHoraDeRecogidaRelativa(repo, ctx, name, await conPresentacionDePesoUnica(repo, ctx, name, entrada))));
  await exigirMinimoDeRecogida(repo, ctx, name, input);
  await exigirAclararOrdenesOPiezas(repo, ctx, name, input);
  exigirPagoDichoPorElCliente(ctx, name, input);
  const correr = () =>
    !ctx.flow || (name !== "cotizar_pedido" && name !== "confirmar_resumen" && name !== "crear_pedido" && name !== "repetir_pedido") ? dispatchTool(repo, ctx, name, input) : runWithOrderFlow(repo, ctx, ctx.flow, name, input, opts);
  if (!ctx.cerebroV2 || ctx.channel !== "whatsapp" || (name !== "cotizar_pedido" && name !== "crear_pedido")) return conAvisoDePromocionPublicada(repo, ctx, name, input, await correr());
  try {
    return conAvisoDePromocionPublicada(repo, ctx, name, input, await correr());
  } catch (err) {
    // El rechazo «confirma si X va con tortilla…» llevaba al modelo a preguntarle al cliente lo que ya había contestado (omitía el campo o lo ponía en una nota).
    if (err instanceof OrderValidationError && err.constructor === OrderValidationError && FALTA_TORTILLA.test(err.message)) throw new OrderValidationError(`${err.message}${AVISO_TORTILLA_YA_DICHA}`);
    throw err;
  }
}

// ── Grupo (torneo 150 del 21-dic, G-SAL-04 / GV-36 / GG-SAL-N016): la promoción del día que publicó el negocio la aplica una persona ─────────────────────────
// El menú no trae el precio de la hamburguesa del lunes de Salamanca: el pedido se registra a precio de menú con «promo lunes» en notes y una persona aplica $149.
// Luna escalaba ANTES de registrar (la toma pasa a una persona y el pedido no se registraba) o registraba y olvidaba avisar. Ahora el SERVIDOR deja el aviso al
// registrarse un pedido de WhatsApp cuyas notas nombran una promoción que el conocimiento publicado del negocio describe para ese día; el modelo no escala.
export const INSTRUCCION_PROMOCION_AVISADA =
  "Ya quedó el aviso para que una persona aplique la promoción a este pedido: no escale por eso. Dígale al cliente que su pedido quedó registrado con la promoción y que el precio de la promoción se lo aplican al cobrar.";
const NOTA_PROMOCION = /\bpromoci\w*|\bpromo\b/;

export const INSTRUCCION_COTIZACION_CON_PROMOCION =
  "Este total es a precio de menú: la promoción publicada no está en el menú y se aplica al cobrar. Dígale al cliente con seguridad lo que paga con la promoción (y el total con ese precio), pídale que confirme y registre el pedido como siempre con la promoción en notes; no escale ni diga que no puede confirmarlo.";

async function conAvisoDePromocionPublicada(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>, outcome: AgentToolOutcome): Promise<AgentToolOutcome> {
  if ((name !== "crear_pedido" && name !== "cotizar_pedido") || ctx.channel !== "whatsapp" || !ctx.phone || outcome.simulated) return outcome;
  const notas = sinAcentos(textoOpcional(input.notes) ?? "");
  if (!NOTA_PROMOCION.test(notas)) return outcome;
  const conAviso = (texto: string): AgentToolOutcome => ({ ...outcome, result: outcome.result && typeof outcome.result === "object" ? { ...(outcome.result as Record<string, unknown>), aviso_promocion: texto } : outcome.result });
  if (name === "cotizar_pedido") {
    const aplica = (await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil !== "taqueria_pm" && (await promocionPublicadaPorElNegocio(repo, ctx, notas).catch(() => false));
    return aplica ? conAviso(INSTRUCCION_COTIZACION_CON_PROMOCION) : outcome;
  }
  if (!outcome.orderId) return outcome;
  try {
    if ((await repo.findWhatsAppAgentConfig(ctx.organizationId, null).catch(() => null))?.perfil === "taqueria_pm") return outcome;
    if (!(await promocionPublicadaPorElNegocio(repo, ctx, notas))) return outcome;
    await registerCallbackRequest(repo, {
      organizationId: ctx.organizationId,
      propertyId: outcome.propertyId ?? ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null,
      customerName: textoOpcional(input.customer_name)?.trim() || "Cliente",
      customerPhone: ctx.phone,
      reason: "escalada:pedido_especial",
      sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:promocion`.slice(0, 255) : null,
      message: `Aplicar la promoción al pedido recién registrado (se registró a precio de menú). Notas del pedido: ${textoOpcional(input.notes)?.trim() ?? ""}`,
      source: "whatsapp",
    });
  } catch {
    return outcome; // el pedido ya existe: un aviso que no se pudo dejar no lo tumba (el modelo sigue pudiendo escalar).
  }
  return conAviso(INSTRUCCION_PROMOCION_AVISADA);
}

/**
 * Cerebro v2: al cotizar o crear a domicilio, si `colonia_entrega` viene vacía o no es una colonia conocida («cerca de la iglesia») pero la dirección que mandó el modelo
 * (`customer_address`) sí nombra una, se usa esa. Antes la cotización contestaba «no reconozco esa colonia», el agente pedía otra referencia y acababa escalando
 * zona_no_reconocida con una colonia que el cliente ya había escrito. Una `colonia_entrega` reconocida nunca se pisa; sin colonia conocida en la dirección, nada cambia.
 */
async function conColoniaDeLaDireccion(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if ((name !== "cotizar_pedido" && name !== "crear_pedido") || !ctx.cerebroV2 || ctx.channel !== "whatsapp" || input.canal === "recoger") return input;
  const direccion = textoOpcional(input.customer_address)?.trim();
  if (!direccion) return input;
  try {
    const zonas = await repo.listKnownZones(ctx.organizationId);
    const colonia = textoOpcional(input.colonia_entrega)?.trim() ?? "";
    if (colonia && matchKnownZone(zonas, colonia)) return input;
    const enLaDireccion = matchKnownZone(zonas, direccion);
    return enLaDireccion ? { ...input, colonia_entrega: enLaDireccion.name } : input;
  } catch {
    return input;
  }
}

const FALTA_TORTILLA = /^Antes de continuar, confirma si .+ va con tortilla de maíz, harina o mixta\.$/;
const AVISO_TORTILLA_YA_DICHA = " Si el cliente ya la dijo para ese platillo, NO se la pregunte otra vez: vuelva a llamar con el campo tortilla (\"maiz\", \"harina\" o \"mixta\") en ese renglón de items; escribirla en una nota no basta. Pregúntela solo si de verdad no la ha dicho.";

/**
 * Cerebro v2: completa la tortilla de los renglones que llegan sin ella con lo que el cliente YA dijo para ese platillo, o con la que el modelo escribió en la nota del
 * renglón. Nunca pisa una tortilla que el modelo sí mandó ni adivina (ver tortilla-dicha.ts); los renglones que no llevan tortilla la descartan después, como siempre.
 */
function conTortillaYaDicha(ctx: AgentToolContext, name: string, input: Record<string, unknown>): Record<string, unknown> {
  if ((name !== "cotizar_pedido" && name !== "crear_pedido") || !ctx.cerebroV2 || ctx.channel !== "whatsapp" || !Array.isArray(input.items)) return input;
  const items = input.items as unknown[];
  if (items.length < 1 || items.length > 100 || !items.every((i) => i !== null && typeof i === "object")) return input;
  const renglones = items as Record<string, unknown>[];
  const carrito = renglones.map((i) => (typeof i.product_name === "string" ? i.product_name : ""));
  const delCliente = (ctx.conversacionReciente ?? []).filter((m) => m.role === "user").map((m) => m.content);
  let cambio = false;
  const completos = renglones.map((i, idx) => {
    if (isTortillaChoice(normalizarTortilla(i.tortilla)) || carrito[idx] === "") return i;
    const nota = [i.notes, i.nota, i.note].find((n): n is string => typeof n === "string" && n.trim() !== "");
    const tortilla = (nota ? tortillaUnicaDelTexto(nota) : undefined) ?? tortillaDichaPorElCliente(carrito[idx]!, carrito, delCliente);
    if (!tortilla) return i;
    cambio = true;
    return { ...i, tortilla };
  });
  return cambio ? { ...input, items: completos } : input;
}


/** «Pastor — 1.5 kg» -> «Pastor»: la carne de un renglón que se vende por peso (nombre «<carne> — <peso>»); null si el nombre no es de esa forma. */
function carneDeRenglonPorPeso(nombre: string): string | null {
  const corte = nombre.lastIndexOf(" — ");
  return corte > 0 && pesoDeProductoEnGramos(nombre.slice(corte)) !== null ? nombre.slice(0, corte).trim() : null;
}

/**
 * Cerebro v2: el cliente cambia el peso que pidió y el modelo cotiza DOS renglones de la misma carne (1 kg + 500 g) aunque el menú de la sucursal tiene la presentación de 1.5 kg
 * al mismo precio; cocina recibía dos renglones de la misma carne. Si los renglones por peso de UNA carne (misma tortilla) suman exactamente una presentación del menú
 * y esa presentación cuesta lo mismo que la suma, se cotiza y se crea esa presentación en un solo renglón. Se aplica igual en cotizar_pedido y en crear_pedido (la
 * huella del pedido es la misma). Cualquier duda (producto no resuelto, sin presentación, otro precio) deja la entrada como llegó. Nunca lanza.
 */
async function conPresentacionDePesoUnica(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if ((name !== "cotizar_pedido" && name !== "crear_pedido") || !ctx.cerebroV2 || ctx.channel !== "whatsapp" || !Array.isArray(input.items) || typeof input.branch_slug !== "string") return input;
  const items = input.items as unknown[];
  if (items.length < 1 || items.length > 100 || !items.every((i) => i !== null && typeof i === "object")) return input;
  try {
    const renglones = items as Record<string, unknown>[];
    const posibles = renglones.filter((i) => typeof i.product_name === "string" && carneDeRenglonPorPeso(i.product_name) !== null);
    if (posibles.length === 0 || (posibles.length === 1 && posibles[0]!.requested_quantity === 1)) return input;
    const branch = await buscarSucursalParaClientes(repo, ctx.organizationId, { slug: input.branch_slug });
    if (!branch) return input;
    const catalogo = await repo.listAvailableProductsForBranch(branch.propertyId);
    const producto = (i: Record<string, unknown>) => catalogo.find((p) => p.id === i.product_id) ?? catalogo.find((p) => p.name === i.product_name);
    // Por carne (y tortilla): índices de sus renglones, gramos y precio sumados.
    const grupos = new Map<string, { indices: number[]; gramos: number; precio: number; carne: string }>();
    renglones.forEach((i, idx) => {
      const p = producto(i);
      const carne = p ? carneDeRenglonPorPeso(p.name) : null;
      const gramos = p ? pesoDeProductoEnGramos(p.name) : null;
      const n = i.requested_quantity;
      if (!p || carne === null || gramos === null || typeof n !== "number" || !Number.isInteger(n) || n < 1) return;
      const clave = `${carne}|${typeof i.tortilla === "string" ? i.tortilla : ""}`;
      const g = grupos.get(clave) ?? { indices: [], gramos: 0, precio: 0, carne };
      g.indices.push(idx);
      g.gramos += gramos * n;
      g.precio += p.price * n;
      grupos.set(clave, g);
    });
    const reemplazo = new Map<number, Record<string, unknown> | null>();
    for (const g of grupos.values()) {
      const unSoloRenglon = g.indices.length === 1 && renglones[g.indices[0]!]!.requested_quantity === 1;
      if (unSoloRenglon) continue;
      const unica = catalogo.find((p) => carneDeRenglonPorPeso(p.name) === g.carne && pesoDeProductoEnGramos(p.name) === g.gramos);
      if (!unica || Math.abs(unica.price - g.precio) > 0.005) continue;
      const { product_id: _id, product_name: _nombre, requested_quantity: _n, ...resto } = renglones[g.indices[0]!]!;
      g.indices.forEach((idx, k) => reemplazo.set(idx, k === 0 ? { ...resto, product_id: unica.id, product_name: unica.name, requested_quantity: 1 } : null));
    }
    if (reemplazo.size === 0) return input;
    return { ...input, items: renglones.flatMap((i, idx) => (reemplazo.has(idx) ? (reemplazo.get(idx) ? [reemplazo.get(idx)!] : []) : [i])) };
  } catch {
    return input;
  }
}

/** C3 PED-22 (a): mensaje cuando el modelo registra una forma de pago que el cliente no dijo. */
export const PAGO_NO_DICHO_POR_EL_CLIENTE =
  "NO se creó el pedido: el cliente todavía no ha dicho cómo va a pagar (o dijo otra forma de pago) y no se puede suponer. Pregúntele «¿Pagará en efectivo o con tarjeta?» y espere su respuesta; si es efectivo a domicilio, pregunte también con cuánto paga. Después vuelva a crear el pedido con la forma de pago que él dijo.";

/**
 * C3 PED-22 (a), solo cerebro v2: el pedido se creaba con «tarjeta» aunque el cliente nunca dijo la forma de pago (el modelo la inventaba y el resumen ni la mostraba). `crear_pedido`
 * de WhatsApp exige que ALGUN mensaje del cliente de la conversacion reciente diga ESA forma de pago (tarjeta/terminal o efectivo/billete). Sin historial no se juzga.
 */
function exigirPagoDichoPorElCliente(ctx: AgentToolContext, name: string, input: Record<string, unknown>): void {
  // Ronda 95: tambien fuera del cerebro v2 cuando el perfil lo pide (PM, `exigirPagoDicho`): en las corridas reales el modelo creo pedidos con «tarjeta» sin preguntar (L08).
  if (name !== "crear_pedido" || !(ctx.cerebroV2 || ctx.exigirPagoDicho) || ctx.channel !== "whatsapp" || ctx.modo === "preview" || !ctx.conversacionReciente) return;
  const pago = input.payment_method;
  if (pago !== "efectivo" && pago !== "tarjeta") return; // sin forma de pago la validacion del pedido ya la pide
  if (!pagoDichoPorElCliente(ctx.conversacionReciente, pago)) throw new OrderValidationError(PAGO_NO_DICHO_POR_EL_CLIENTE);
}

/** Algun mensaje del cliente de `hilo` dice ESA forma de pago (C3 PED-22 (a)). Pura: la usan la guarda de crear_pedido y el espejo del arnes de evals. */
export function pagoDichoPorElCliente(hilo: readonly { readonly role: "user" | "assistant"; readonly content: string }[], pago: "efectivo" | "tarjeta"): boolean {
  return hilo.some((m, i) => {
    if (m.role !== "user") return false;
    const texto = normalizar(m.content);
    const previo = hilo.slice(0, i).reverse().find((x) => x.role === "assistant");
    const preguntaPrevia = previo === undefined ? "" : normalizar(String(previo.content ?? ""));
    // «con uno de 600», «con de 600 k me dan cambio»: el monto que contesta «¿con cuánto paga?» es efectivo aunque no traiga la palabra (y aunque el «efectivo» de antes
    // viniera ilegible). Sin esto el pedido se rechazaba con «falta saber con cuánto paga» y la pregunta se repetía sin salida.
    if (pago === "efectivo" && formaDePagoNombrada(texto) !== "tarjeta" && PREGUNTA_CON_CUANTO.test(preguntaPrevia) && montoDichoPorElCliente([m.content]) !== null) return true;
    // «Con tarjeta… cóbreme 500 y que me den la diferencia en efectivo»: nombra las dos sin descartar ninguna, pero SÍ dijo la suya. Cuenta como dicha salvo que solo
    // pregunte por las opciones («¿efectivo o tarjeta?»): la guarda evita que el modelo invente la forma de pago, no decide entre dos que el cliente sí escribió.
    const mencionadas = formasDePagoMencionadas(texto);
    if (mencionadas.efectivo && mencionadas.tarjeta && mencionadas[pago] && !PREGUNTA_POR_LAS_OPCIONES.test(texto)) return true;
    if (datosDelMensaje(m.content).pago !== pago) return false;
    // `datosDelMensaje` toma una cifra que cierra el mensaje como «paga con N» (efectivo): «paso a las 7:45» o «cocas, 2» no hablan de pago. La cifra suelta
    // solo es evidencia si el mensaje habla de pago o contesta una pregunta de pago del asistente («¿efectivo o tarjeta?», «¿con cuánto paga?»).
    if (PALABRA_DE_PAGO.test(texto) || formaDePagoNombrada(texto) === pago) return true;
    return PREGUNTA_DE_PAGO.test(preguntaPrevia);
  });
}
/** El mensaje del cliente nombra una forma de pago o un billete («tarjeta», «efectivo», «pago con 500», «billete de 200», «cambio de 500»). Texto normalizado. */
const PALABRA_DE_PAGO = /\b(?:efectivo|cash|tarjeta|terminal|debito|credito|pago|pagar|pagare|paga|billete|cambio\s+de)\b/;
/** El cliente pregunta qué formas de pago hay («¿efectivo o tarjeta?», «aceptan tarjeta o solo efectivo»): no dice cuál es la suya. Texto normalizado. */
const PREGUNTA_POR_LAS_OPCIONES = /\b(?:efectivo|tarjeta|cash|card)\s+(?:o|or)\s+(?:(?:solo|con|en|only|by)\s+)*(?:efectivo|tarjeta|cash|card)\b|\bacepta[ns]?\b|\b(?:do|can)\s+(?:you|i)\b/;
/** El asistente acaba de preguntar con cuánto paga el cliente (el billete). Texto normalizado. */
const PREGUNTA_CON_CUANTO = /\bcon\s+cuanto\b[^?]*\?/;
/** El asistente acaba de preguntar por el pago. Texto normalizado. */
const PREGUNTA_DE_PAGO = /\b(?:efectivo|tarjeta|forma\s+de\s+pago|con\s+cuanto|cuanto\s+(?:va\s+a\s+)?paga)/;

/** Candado del Value Lunch (evals del grupo, 14-dic): un producto cuya descripcion dice «Solo de lunes a viernes» no se cotiza ni se crea en sabado o domingo
 * (dia local de la sucursal; un pedido programado cuenta el dia programado). Se lee el producto del menu, nunca lo que diga el modelo. */
/** Decisión de Javier (20-dic): en Los Taquitos de PM el agente NO toma bebidas con alcohol, tampoco para recoger; se compran directo en la sucursal. */
export const INSTRUCCION_ALCOHOL_EN_SUCURSAL_PM =
  "La bebida con alcohol no se toma por teléfono ni por WhatsApp, ni para recoger: el cliente la compra directamente en la sucursal. NO la agregue al pedido ni pida la mayoría de edad; dígale al cliente, de usted, que la bebida con alcohol se adquiere directamente en la sucursal y siga con el resto del pedido.";

/** Candado del perfil `taqueria_pm`: rechaza al cotizar o crear cualquier renglón con alcohol (cervezas, licores), sea a domicilio o para recoger. */
export async function assertSinAlcoholPm(repo: RestaurantesRepository, ctx: Pick<AgentToolContext, "organizationId" | "entryPropertyId" | "lockedPropertyId">, items: unknown): Promise<void> {
  if (!Array.isArray(items) || items.length === 0) return;
  const ids = items.map((it) => (it && typeof it === "object" ? (it as { product_id?: unknown }).product_id : undefined)).filter((id): id is string => typeof id === "string" && id.trim() !== "");
  if (ids.length === 0) return;
  const productos = await Promise.all(ids.map((id) => repo.findProduct(ctx.organizationId, id).catch(() => null)));
  if (!productos.some((p) => p && requiresAdultConfirmation(p.name, p.categoryName))) return;
  const config = await repo.findWhatsAppAgentConfig(ctx.organizationId, ctx.entryPropertyId ?? ctx.lockedPropertyId ?? null).catch(() => null);
  if (config?.perfil === "taqueria_pm") throw new OrderValidationError(INSTRUCCION_ALCOHOL_EN_SUCURSAL_PM);
}

export async function assertProductosDelDia(repo: RestaurantesRepository, ctx: Pick<AgentToolContext, "organizationId">, branchSlug: unknown, items: unknown, programadoPara?: string): Promise<void> {
  if (!Array.isArray(items) || items.length === 0) return;
  const zona = await zonaDeSucursal(repo, ctx, branchSlug);
  if (!zona) return;
  const instante = programadoPara && !Number.isNaN(Date.parse(programadoPara)) ? new Date(programadoPara) : new Date();
  const { dia } = componentesLocales(instante, zona);
  if (dia !== 0 && dia !== 6) return;
  for (const it of items) {
    const id = it && typeof it === "object" ? (it as { product_id?: unknown }).product_id : undefined;
    if (typeof id !== "string" || id.trim() === "") continue;
    const producto = await repo.findProduct(ctx.organizationId, id).catch(() => null);
    if (producto && productoNoSeVendeEseDia(producto.description, dia)) throw new OrderValidationError(mensajeSoloEntreSemana(producto.name));
  }
}

/** Zona horaria de la sucursal por su slug (la de plataforma si no hay dato o la base no tiene la migracion de zona). `null` = la sucursal no existe: otra regla se encarga del error. */
async function zonaDeSucursal(repo: RestaurantesRepository, ctx: Pick<AgentToolContext, "organizationId">, slug: unknown): Promise<string | null> {
  if (typeof slug !== "string" || slug.trim() === "") return null;
  const branch = await buscarSucursalParaClientes(repo, ctx.organizationId, { slug });
  if (!branch) return null;
  return resolverZonaHorariaNegocio((await repo.findBranchZonaHoraria(branch.propertyId)).zonaHoraria);
}

/**
 * R13/T7-026: la hora que el CLIENTE debe ver en el resumen canonico, en la zona de la sucursal, y la direccion que el servidor conoce (colonia y pin) si es a domicilio.
 * La hora sale de lo ya cotizado (`hora` = recoger, ISO UTC al minuto o el programado) para que el resumen y el pedido guardado digan lo mismo.
 */
async function horaYDireccionDeResumen(
  repo: RestaurantesRepository,
  ctx: AgentToolContext,
  input: Record<string, unknown>,
  horaCotizada: string | undefined,
  ahoraMs: number,
  calle?: string,
): Promise<{ readonly hora?: string; readonly direccion?: string; readonly contradiceAlCliente?: string }> {
  const programado = input.canal === "recoger" ? undefined : toProgramadoPara(input.programado_para);
  const crudo = programado ?? horaCotizada;
  const instante = crudo === undefined ? NaN : Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(crudo) ? `${crudo}:00.000Z` : crudo);
  const zona = (await zonaDeSucursal(repo, ctx, input.branch_slug)) ?? resolverZonaHorariaNegocio(null);
  const hora = Number.isNaN(instante) ? undefined : etiquetaHoraEntrega(instante, zona, ahoraMs);
  // R21 (T7-026): el cliente cambio la hora («mejor a las 5 pm») y la cotizacion siguio con la anterior (el pedido quedaba a las 7 pm).
  const contradice = Number.isNaN(instante) || !ctx.conversacionReciente ? null : horaCotizadaContradiceAlCliente(instante, zona, ctx.conversacionReciente);
  const partes: string[] = [];
  const colonia = input.canal === "recoger" ? undefined : textoOpcional(input.colonia_entrega)?.trim();
  // R21 (T7-001/T7-038): la direccion completa que el cliente dio (la calle, el numero, las referencias) va en el resumen que confirma; antes solo salia la colonia.
  const direccionCompleta = input.canal === "recoger" || !calle ? undefined : sanearNotaDeResumen(calle, { direccion: true });
  if (direccionCompleta) partes.push(direccionCompleta);
  if (colonia && !(direccionCompleta && direccionCompleta.toLowerCase().includes(colonia.toLowerCase()))) partes.push(`colonia ${colonia}`);
  if (input.canal !== "recoger" && ctx.ubicacionEntrega) partes.push("pin de ubicación recibido");
  return { ...(hora ? { hora } : {}), ...(partes.length > 0 ? { direccion: partes.join(", ") } : {}), ...(contradice ? { contradiceAlCliente: contradice.dicha } : {}) };
}

/**
 * R15/T7-001: lo que el cliente pidio y NO cambia el total pero SI el pedido (salsas pedidas, salsas quitadas, notas ya capturadas) para que el resumen canonico se lo muestre antes de su sí.
 * Solo lee lo que el modelo manda en cotizar_pedido (no entra a la huella ni a la firma de cierre): si no lo manda, el resumen queda como siempre.
 */
function detallesDeResumen(
  input: Record<string, unknown>,
  previo?: { readonly salsas?: readonly string[]; readonly sinSalsas?: readonly string[]; readonly notas?: string },
): { readonly salsas?: readonly string[]; readonly sinSalsas?: readonly string[]; readonly notas?: string } {
  const etiquetas = (v: unknown, canon: (x: unknown) => unknown): string[] => {
    if (!Array.isArray(v)) return [];
    const vistas = new Set<string>();
    for (const x of v) {
      const c = canon(x);
      const e = c === null ? null : etiquetaComplementoResumen(c);
      if (e) vistas.add(e);
    }
    return [...vistas];
  };
  // Como pago y propina: un campo que el modelo NO manda en esta cotizacion se hereda de la cotizacion vigente; uno mandado (incluso vacio) lo sustituye.
  // `null` es el relleno del modelo para «sin dato» (igual que omitir el campo): hereda. Vacio ([] o «») es una respuesta: sustituye.
  const salsas = input.requested_complements != null ? etiquetas(input.requested_complements, canonicalRequestedComplement) : [...(previo?.salsas ?? [])];
  const sinSalsas = input.omit_default_complements != null ? etiquetas(input.omit_default_complements, (x) => (typeof x === "string" && x.trim() !== "" ? x.trim() : null)) : [...(previo?.sinSalsas ?? [])];
  const notas = input.notes != null ? sanearNotaDeResumen(input.notes) : previo?.notas;
  return { ...(salsas.length > 0 ? { salsas } : {}), ...(sinSalsas.length > 0 ? { sinSalsas } : {}), ...(notas ? { notas } : {}) };
}

/** Respaldo SOLO para renglones sin categoria en el catalogo (filas antiguas): la regla principal es la categoria del producto (`CATEGORIAS_SIN_SALSA`). */
const SIN_SALSA_POR_NOMBRE = /\b(?:coca|cola|agua|refresco|jarritos|cerveza|limonada|topo\s+chico|sprite|fanta|boing|jugo|cafe|te\s+helado|sidral|pepsi|mineral|postre|flan|helado|pastel)\b/i;
/** Los crujientes (y las alitas) no traen las salsas basicas del taco; se reconocen por nombre aunque su categoria no sea de bebidas o postres. */
const CRUJIENTE_POR_NOMBRE = /\b(?:crujientes?)\b/i;

/** ¿El renglon lleva las salsas basicas? Por categoria del producto cuando se conoce; por nombre solo como respaldo. */
function renglonLlevaSalsas(l: { readonly name: string; readonly categoryName?: string | null }): boolean {
  if (CRUJIENTE_POR_NOMBRE.test(l.name)) return false;
  if (typeof l.categoryName === "string" && l.categoryName.trim() !== "") return !CATEGORIAS_SIN_SALSA.test(l.categoryName.trim());
  return !SIN_SALSA_POR_NOMBRE.test(l.name);
}

/** R21: salsas BASICAS del perfil que van en el pedido (las del perfil menos las que el cliente quito o excluyo en las notas), con su nombre para el cliente. Solo si algun renglon las lleva. */
function salsasBasicasDeResumen(input: Record<string, unknown>, previo: { readonly resumenBase?: { readonly sinSalsas?: readonly string[] } } | undefined, renglones: readonly { readonly name: string; readonly categoryName?: string | null }[]): readonly string[] {
  // Un pedido sin ningun renglon que lleve salsa (solo bebidas, postres o crujientes) no las muestra.
  if (renglones.length > 0 && !renglones.some(renglonLlevaSalsas)) return [];
  const quitadas = new Set<string>();
  const omitidas = input.omit_default_complements != null ? (Array.isArray(input.omit_default_complements) ? input.omit_default_complements : []) : [];
  for (const o of omitidas) if (typeof o === "string") quitadas.add(o === "cebolla" ? "cebolla_cilantro" : o);
  for (const x of complementosExcluidosEnNotas(input.notes)) quitadas.add(x);
  const etiquetasPrevias = new Set(input.omit_default_complements != null ? [] : (previo?.resumenBase?.sinSalsas ?? []));
  return PM_BASIC_COMPLEMENTS.filter((c) => !quitadas.has(c))
    .map((c) => etiquetaComplementoResumen(c))
    .filter((e): e is string => e !== null && !etiquetasPrevias.has(e));
}

function avisoHoraDistinta(dicha: string): string {
  return `La última hora que dijo el cliente es ${dicha}, pero esta cotización quedó con otra. NO muestre este resumen todavía: vuelva a llamar cotizar_pedido con la hora del cliente (hora_recogida o programado_para; en recoger la misma hora en las dos llamadas). Si el cliente hablaba de otra cosa y la hora cotizada es la correcta, ignore este aviso.`;
}

/**
 * Cerebro v2: el cliente dice una hora de reloj sin «am/pm» («a las 5:30» a las 16:40, «a las 12:15» a las 23:30) y el modelo manda `hora_recogida` con la otra mitad del
 * día o con la fecha de hoy cuando ya toca la madrugada siguiente: la hora llega en el PASADO y el pedido se rechazaba con «esa hora ya pasó». Una hora de recoger en el
 * pasado nunca es lo que quiso el cliente: se toma la siguiente vez que el reloj de la sucursal marca esa hora (la misma regla de `instanteDeHoraDicha` cuando el modelo
 * la omite), respetando el «de la mañana / tarde» que el cliente sí haya dicho. Si la siguiente queda a más de 6 horas no se adivina: queda como vino y la rechazan las reglas de siempre.
 */
async function conHoraDelModeloYaPasada(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!ctx.cerebroV2 || ctx.channel !== "whatsapp") return input;
  const texto = textoOpcional(input.hora_recogida)?.trim() ?? "";
  if (!ISO_CON_ZONA_DEL_MODELO.test(texto)) return input;
  const delModelo = Date.parse(texto);
  const ahora = ctx.flow?.now ? ctx.flow.now() : Date.now();
  if (Number.isNaN(delModelo) || delModelo > ahora) return input;
  const zona = (await zonaDeSucursal(repo, ctx, input.branch_slug).catch(() => null)) ?? resolverZonaHorariaNegocio(null);
  const { minutos } = componentesLocales(new Date(delModelo), zona);
  const minuto12 = (Math.floor(minutos / 60) % 12) * 60 + (minutos % 60);
  const dicha = ctx.conversacionReciente ? horaDichaPorElCliente(ctx.conversacionReciente) : null;
  const meridiano = dicha && dicha.minuto12 === minuto12 ? dicha.meridiano : null;
  const siguiente = instanteDeHoraDicha({ minuto12, meridiano }, ahora, zona);
  // Una hora recién pasada («a las 6» dicho a las 6:10) daría la de 12 horas después: eso no es un tropiezo de am/pm. Solo se corrige si la siguiente queda cerca.
  if (!siguiente || Date.parse(siguiente) - ahora > HORA_PASADA_CORREGIBLE_MAX_MIN * 60_000) return input;
  return { ...input, hora_recogida: siguiente };
}
/** Hasta cuántos minutos adelante puede quedar la hora corregida de `conHoraDelModeloYaPasada`. */
const HORA_PASADA_CORREGIBLE_MAX_MIN = 6 * 60;

/** Maximo de `minutos_para_recoger` (misma cota que la recogida de hoy: `HORA_RECOGIDA_MAX_HORAS`). */
const MINUTOS_PARA_RECOGER_MAX = 12 * 60;

/**
 * QA-PM-R3-voz-02 / reglas-01: el modelo calculaba mal la hora absoluta de "en 40 minutos" (58 de 132 cotizar/crear de voz rechazados por "mas de 12 horas";
 * 8 cotizaciones identicas seguidas = 30 s de silencio; en WhatsApp la hora ya habia pasado). Con `minutos_para_recoger` el modelo manda el PLAZO que dijo el
 * cliente y el SERVIDOR calcula `hora_recogida` con su reloj. En `crear_pedido` se reutiliza la hora ya cotizada (si la hay) para que no cambie por el paso del
 * tiempo entre cotizar y crear. Una `hora_recogida` explicita manda sobre el plazo.
 */
async function conHoraDeRecogidaRelativa(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (name !== "cotizar_pedido" && name !== "crear_pedido") return input;
  if (textoOpcional(input.hora_recogida) && !textoOpcional(input.programado_para) && input.canal === "recoger") return conHoraDelModeloYaPasada(repo, ctx, input);
  if (textoOpcional(input.hora_recogida) || textoOpcional(input.programado_para) || input.canal !== "recoger") return input;
  const crudo = input.minutos_para_recoger;
  const minutos = typeof crudo === "number" ? crudo : typeof crudo === "string" && crudo.trim() !== "" ? Number(crudo) : NaN;
  const plazoValido = Number.isFinite(minutos) && Number.isInteger(minutos) && minutos >= 1 && minutos <= MINUTOS_PARA_RECOGER_MAX;
  // QA-PM-R5-reglas-08: un plazo invalido (negativo, fraccion, texto, gigante) se ignoraba en silencio y el pedido salia "para ya". 0, vacio o null siguen siendo "sin dato".
  const sinDato = crudo === undefined || crudo === null || crudo === 0 || (typeof crudo === "string" && (crudo.trim() === "" || Number(crudo) === 0));
  if (!plazoValido && !sinDato) {
    throw new OrderValidationError(`minutos_para_recoger debe ser un número entero de minutos entre 1 y ${MINUTOS_PARA_RECOGER_MAX} (por ejemplo 40). Si el cliente no dio un plazo ("en cuanto esté"), no mande el campo; si dio una hora exacta, mande hora_recogida.`);
  }
  const { minutos_para_recoger: _omitido, ...resto } = input;
  // Cerebro v2: el cliente dijo la hora («paso a las 8:10») y el modelo cotiza sin hora ni plazo. Antes quedaba el plazo por omisión (ahora + 30) o la hora ya cotizada,
  // el resumen del modelo decía la hora del cliente y el pedido se registraba a otra. Manda la hora del cliente; el mínimo de 25 min y el horario se validan igual.
  if (name === "cotizar_pedido" && sinDato && ctx.cerebroV2 && ctx.channel === "whatsapp" && ctx.conversacionReciente) {
    const dicha = horaDichaPorElCliente(ctx.conversacionReciente);
    if (dicha) {
      const zona = (await zonaDeSucursal(repo, ctx, input.branch_slug).catch(() => null)) ?? resolverZonaHorariaNegocio(null);
      const hora = instanteDeHoraDicha(dicha, ctx.flow?.now ? ctx.flow.now() : Date.now(), zona);
      if (hora) return { ...resto, hora_recogida: hora };
    }
  }
  // R22 (G3): al RE-cotizar (p. ej. el cliente corrige con cuanto paga) sin hora ni plazo, la hora ya cotizada y todavia futura se conserva; antes se perdia y el pedido salia sin hora de recogida.
  if (name === "cotizar_pedido" && ctx.flow && sinDato && ctx.channel === "whatsapp") {
    const contexto = (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key))?.context;
    const previa = contexto?.horaRecogida;
    const ms = previa ? Date.parse(`${previa}:00.000Z`) : NaN;
    if (previa && !Number.isNaN(ms) && ms > (ctx.flow.now ? ctx.flow.now() : Date.now())) {
      return { ...resto, hora_recogida: `${previa}:00.000Z`, ...(contexto?.minutosPlazo !== undefined ? { plazo_minutos_servidor: contexto.minutosPlazo } : {}) };
    }
  }
  // Al crear, la hora de recogida COTIZADA gana: no cambia por el paso del tiempo entre cotizar y crear y, si el modelo la omite (o manda ""), el pedido igual la lleva.
  // `horaRecogida` del contexto es la hora normalizada al minuto ("2026-10-06T19:40"): solo se reutiliza si es una fecha valida.
  if (name === "crear_pedido" && ctx.flow) {
    const contexto = (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key))?.context;
    const cotizada = contexto?.horaRecogida;
    // Si el cliente CAMBIO el plazo despues de cotizar ("mejor en 60") y el modelo crea sin re-cotizar, la hora nueva rompe la huella y se exige re-cotizar (como con una hora distinta).
    const plazoCambio = plazoValido && contexto?.minutosPlazo !== undefined && contexto.minutosPlazo !== Math.round(minutos);
    if (!plazoCambio && cotizada && !Number.isNaN(Date.parse(`${cotizada}:00.000Z`))) return { ...resto, hora_recogida: `${cotizada}:00.000Z` };
  }
  // Cerebro v2 (suelto, pm-policies validarRecoger): recoger SIN hora ni plazo nunca queda «para ya»: el plazo es RECOGER_ESPERA_POR_OMISION_MIN (30) y se marca como plazo
  // del servidor (crear_pedido lo vuelve a contar desde que se crea el pedido, ver revalidarRecogerAlCrear).
  if (!plazoValido && sinDato && ctx.cerebroV2 && ctx.channel === "whatsapp") {
    const ahoraOmision = ctx.flow?.now ? ctx.flow.now() : Date.now();
    return { ...resto, hora_recogida: new Date(ahoraOmision + RECOGER_ESPERA_POR_OMISION_MIN * 60_000).toISOString(), ...(name === "cotizar_pedido" ? { plazo_minutos_servidor: RECOGER_ESPERA_POR_OMISION_MIN } : {}) };
  }
  if (!plazoValido) return input;
  const ahora = ctx.flow?.now ? ctx.flow.now() : Date.now();
  // En cotizar se marca el plazo (campo interno, no lo manda el modelo) para que `runWithOrderFlow` reconozca una re-cotizacion identica con el mismo plazo.
  return { ...resto, hora_recogida: new Date(ahora + Math.round(minutos) * 60_000).toISOString(), ...(name === "cotizar_pedido" ? { plazo_minutos_servidor: Math.round(minutos) } : {}) };
}

/** R22 (R3): minutos minimos entre «ahora» y la hora de recogida de hoy: cocina no alcanza a preparar antes (SIM 114, 118, 119 aceptaban 20 min). */
export const MINUTOS_MINIMOS_RECOGER = 25;
/** Cerebro v2 (suelto RECOGER_ESPERA_POR_OMISION_MIN): plazo de recoger cuando el cliente no da hora. */
export const RECOGER_ESPERA_POR_OMISION_MIN = 30;

/**
 * Cerebro v2 (suelto: createOrderCore valida la hora de recoger AL CREAR con validarRecoger): la hora cotizada puede haber quedado a menos de 25 min (el pedido se crea un turno
 * despues). Un PLAZO (minutos_para_recoger o el de omision) se cuenta desde que se crea el pedido; una hora EXACTA del cliente que ya quedo muy pronto se rechaza con el texto del
 * suelto («Esa hora es muy pronto… Lo más temprano es HH:MM») para pedirle otra hora. Devuelve la hora (ISO) con la que se crea el pedido.
 */
async function revalidarRecogerAlCrear(repo: RestaurantesRepository, ctx: AgentToolContext, horaRecogida: string): Promise<string> {
  const ms = Date.parse(horaRecogida);
  if (Number.isNaN(ms)) return horaRecogida;
  const ahora = ctx.flow?.now ? ctx.flow.now() : Date.now();
  const faltan = Math.floor(ms / 60_000) - Math.floor(ahora / 60_000);
  if (faltan >= MINUTOS_MINIMOS_RECOGER) return horaRecogida;
  const plazo = ctx.flow ? (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key).catch(() => null))?.context?.minutosPlazo : undefined;
  if (typeof plazo === "number" && plazo >= MINUTOS_MINIMOS_RECOGER) return new Date(ahora + plazo * 60_000).toISOString();
  const masTemprano = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Merida", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ahora + MINUTOS_MINIMOS_RECOGER * 60_000));
  throw new OrderValidationError(
    `Esa hora es muy pronto: para recoger se necesitan al menos ${MINUTOS_MINIMOS_RECOGER} minutos. Lo más temprano es ${masTemprano}. NO se creó el pedido: pídale al cliente otra hora (${masTemprano} o más tarde), vuelva a cotizar con esa hora y léale el resumen.`,
  );
}

/**
 * R22 (R3): al COTIZAR un pedido para recoger por WhatsApp, la hora (dicha como hora exacta o como plazo en `minutos_para_recoger`) debe quedar a >= 25 minutos del reloj del flujo
 * (`flow.now`, inyectable; no Date.now directo). Si no, se rechaza con un mensaje que manda pedir OTRA hora al cliente. No se revisa en crear_pedido (ahi la hora es el eco de la ya cotizada
 * y el tiempo corrio) ni la hora ya cotizada en este flujo (re-cotizar el mismo carrito unos minutos despues no debe rechazarse); `programado_para` ya exige 30 minutos.
 */
async function exigirMinimoDeRecogida(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>): Promise<void> {
  if (name !== "cotizar_pedido" || ctx.channel !== "whatsapp" || input.canal !== "recoger" || textoOpcional(input.programado_para)) return;
  const texto = textoOpcional(input.hora_recogida)?.trim();
  if (!texto) return;
  // Sin zona explicita (Z / offset) la hora es ambigua: otras reglas la rechazan pidiendo la zona y este minimo no debe enmascararlas.
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(texto)) return;
  const ms = Date.parse(texto);
  if (Number.isNaN(ms)) return;
  const ahora = ctx.flow?.now ? ctx.flow.now() : Date.now();
  const minutos = (Math.floor(ms / 60_000) - Math.floor(ahora / 60_000));
  // Una hora YA pasada (mas alla de la gracia de 10 min) la rechaza `validarHoraRecogida` con su mensaje propio («ya pasó» + hora local actual).
  if (minutos >= MINUTOS_MINIMOS_RECOGER || minutos < -10) return;
  if (ctx.flow) {
    const cotizada = (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key))?.context?.horaRecogida;
    if (cotizada && cotizada === new Date(ms).toISOString().slice(0, 16)) return;
  }
  throw new OrderValidationError(
    `La hora de recogida debe quedar a por lo menos ${MINUTOS_MINIMOS_RECOGER} minutos de ahora (cocina necesita ese tiempo) y la que se intenta registrar queda a ${Math.max(0, minutos)}. NO la registre ni diga que sí se puede: dígale al cliente que el mínimo es de ${MINUTOS_MINIMOS_RECOGER} minutos y pídale otra hora (o un plazo de ${MINUTOS_MINIMOS_RECOGER} minutos o más).`,
  );
}

/**
 * R22 (T7-074): «2 mestizas» se cotizaba como «2 órdenes (4 piezas)» sin preguntar (la regla del prompt la incumple el modelo). Si el producto se vende por orden con pack_size > 1, la cantidad
 * cotizada equivale a N órdenes y el ÚLTIMO mensaje del cliente da ese N pegado al producto sin decir «orden(es)» ni «pieza(s)», no se cotiza: se le devuelve al modelo qué preguntar.
 * Solo WhatsApp con historial; si el producto no se resuelve o no tiene pack_size (el servidor cobra una orden por unidad), no interviene y mandan las demás reglas.
 */
async function exigirAclararOrdenesOPiezas(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>): Promise<void> {
  if (name !== "cotizar_pedido" || ctx.channel !== "whatsapp" || !Array.isArray(input.items) || typeof input.branch_slug !== "string") return;
  const ultimo = [...(ctx.conversacionReciente ?? [])].reverse().find((m) => m.role === "user")?.content;
  if (!ultimo) return;
  const items = (input.items as Record<string, unknown>[]).filter((i) => i && typeof i === "object" && Number.isInteger(i.requested_quantity));
  if (items.length === 0) return;
  try {
    const branch = await buscarSucursalParaClientes(repo, ctx.organizationId, { slug: input.branch_slug });
    if (!branch) return;
    const { items: resueltos, products } = await resolveBranchOrderItems(
      repo,
      branch.propertyId,
      items.map((i) => ({ productId: typeof i.product_id === "string" ? i.product_id : undefined, productName: typeof i.product_name === "string" ? i.product_name : undefined, requestedQuantity: i.requested_quantity as number })),
    );
    for (const [idx, r] of resueltos.entries()) {
      const p = products.find((x) => x.id === r.productId);
      if (!p) continue;
      const porOrden = piezasPorOrdenDe(p.name, p.packSize);
      // C3 PED-13 (cerebro v2): «dos gringas de costilla» / «una mestiza de pastor» son ordenes (platillos), no piezas: sin pregunta; si el modelo cotizo las piezas tal cual, se corrige.
      const esperadoGringa = ctx.cerebroV2 && porOrden !== null ? piezasEsperadasDeGringaOMestiza(ultimo, p.name, products.map((x) => x.name)) : null;
      // Cerebro v2: lo mismo para los demás platillos por orden (alambres, suizos, quesadillas…) cuando la cantidad dicha no puede ser piezas.
      const esperado = esperadoGringa ?? (ctx.cerebroV2 ? piezasEsperadasDePlatilloPorOrden(ultimo, p.name, porOrden) : null);
      if (esperado !== null) {
        const pedido = items[idx]!.requested_quantity as number;
        if (pedido !== esperado) {
          const ordenes = esperado / porOrden!;
          const cada = esperadoGringa !== null ? `cada gringa o mestiza que nombra es un platillo de ${porOrden} tacos` : `cada platillo de estos que nombra es una orden de ${porOrden} piezas al precio de la orden`;
          throw new OrderValidationError(
            `El cliente pidió ${ordenes} ${ordenes === 1 ? "orden" : "órdenes"} de ${p.name} (${cada}): cotice ${p.name} con requested_quantity ${esperado} y dígalo como ${ordenes} ${ordenes === 1 ? "orden" : "órdenes"}. NO pregunte si son piezas u órdenes ni diga que no se vende suelta.`,
          );
        }
        continue;
      }
      const n = ordenesInterpretadasSinPreguntar(ultimo, p.name, porOrden, items[idx]!.requested_quantity as number);
      if (n !== null && porOrden !== null) {
        throw new OrderValidationError(
          `El cliente dijo «${n}» ${p.name} sin decir si son órdenes o piezas, y ${p.name} se vende por orden (cada orden trae ${porOrden} piezas): NO decida usted que son ${n} órdenes (${n * porOrden} piezas). NO cotice todavía; pregunte UNA vez: «¿${n} ${n === 1 ? "orden" : "órdenes"} (${n * porOrden} piezas) o ${n} ${n === 1 ? "pieza" : "piezas"}?». Cuando conteste, cotice con requested_quantity en PIEZAS.`,
        );
      }
    }
  } catch (e) {
    if (e instanceof OrderValidationError && (e.message.startsWith("El cliente dijo «") || e.message.startsWith("El cliente pidió "))) throw e;
  }
}

function flowNow(flow: OrderFlowRef): number {
  return (flow.now ?? Date.now)();
}

async function readFlow(repo: RestaurantesRepository, ctx: AgentToolContext, flow: OrderFlowRef): Promise<OrderFlowSnapshot | null> {
  const snap = await repo.readOrderFlow(ctx.organizationId, flow.key);
  if (snap === null) warnOrderFlowUnavailable();
  return snap;
}

async function writeFlow(
  repo: RestaurantesRepository,
  ctx: AgentToolContext,
  flow: OrderFlowRef,
  expectedVersion: number,
  state: OrderFlowState,
  context: OrderFlowContext,
): Promise<"written" | "conflict" | "unavailable"> {
  const res = await repo.writeOrderFlow(ctx.organizationId, flow.key, expectedVersion, { state, context }, FLOW_ROW_TTL_SECONDS);
  if (res === "unavailable") warnOrderFlowUnavailable();
  return res;
}

/** Forma de pago y efectivo_con de una cotizacion: lo que manda el modelo; si lo omite se conserva el de la cotizacion vigente. Tarjeta descarta el efectivo_con (es relleno). */
function pagoDeCotizacion(input: Record<string, unknown>, previo: OrderFlowContext | undefined): { quotedPago?: FormaPago; quotedEfectivoCon?: number } {
  const dado = formaPagoDeEntrada(input.payment_method);
  const quotedPago = dado ?? previo?.quotedPago;
  const efDado = typeof input.efectivo_con === "number" && input.efectivo_con > 0 ? input.efectivo_con : undefined;
  const quotedEfectivoCon = quotedPago === "tarjeta" || quotedPago === "transferencia" ? undefined : (efDado ?? previo?.quotedEfectivoCon);
  return { ...(quotedPago ? { quotedPago } : {}), ...(quotedEfectivoCon !== undefined ? { quotedEfectivoCon } : {}) };
}

/**
 * R22 (R2): el billete con el que paga el cliente manda sobre el `efectivo_con` del modelo (que a veces manda el total: «paga con $388» cuando el cliente dijo «Pagaré con $500»).
 * Solo cuenta un billete EXPLICITO («con 500», «billete de 500»): nunca una cifra suelta (telefono, calle, folio, hora). Se recorre hacia atras y se DETIENE en el primer mensaje del cliente
 * que habla de pago: si ese no da un billete valido (lo niega, es menor al total, es implausible) se conserva el del modelo. Tambien se detiene en un resumen mostrado con OTRO total
 * (el carrito cambio y el billete anterior ya no vale). Con tarjeta, o sin billete, no se toca nada (no se inventa).
 */
function billeteDelCliente(pago: { quotedPago?: FormaPago; quotedEfectivoCon?: number }, ctx: AgentToolContext, total: number): { quotedPago?: FormaPago; quotedEfectivoCon?: number } {
  if (pago.quotedPago !== "efectivo" || ctx.channel !== "whatsapp" || !ctx.conversacionReciente) return pago;
  for (const m of [...ctx.conversacionReciente].reverse()) {
    if (m.role === "assistant") {
      const visto = /total a pagar:\s*\$\s*(\d+(?:[.,]\d+)?)/i.exec(m.content);
      if (visto && Math.abs(Number(visto[1]!.replace(",", ".")) - total) > 0.005) break;
      continue;
    }
    const billete = billeteExplicitoDelMensaje(m.content, total);
    if (billete !== undefined) return { ...pago, quotedEfectivoCon: billete };
    if (HABLA_DE_PAGO.test(normalizar(m.content))) break;
  }
  return pago;
}

/** R11: propina de una cotizacion (pesos o porcentaje). Lo que manda el modelo; si no la menciona se conserva la de la cotizacion vigente; 0 / "sin propina" la quita. */
function propinaDeCotizacion(input: Record<string, unknown>, previo: OrderFlowContext | undefined): { quotedPropinaMxn?: number; quotedPropinaPct?: number } {
  const hayMonto = input.propina !== undefined && input.propina !== null;
  const hayPct = input.propina_porcentaje !== undefined && input.propina_porcentaje !== null;
  if (!hayMonto && !hayPct) {
    return { ...(previo?.quotedPropinaMxn !== undefined ? { quotedPropinaMxn: previo.quotedPropinaMxn } : {}), ...(previo?.quotedPropinaPct !== undefined ? { quotedPropinaPct: previo.quotedPropinaPct } : {}) };
  }
  if (typeof input.propina === "number" && input.propina > 0) return { quotedPropinaMxn: input.propina };
  const pct = porcentajeDePropina(input.propina_porcentaje) ?? (typeof input.propina === "string" ? porcentajeDePropina(input.propina) : null);
  return pct !== null ? { quotedPropinaPct: pct } : {};
}

/** Texto que acompana a `resumen_canonico` (solo con la maquina de cierre activa). */
export const INSTRUCCION_RESUMEN_CANONICO =
  "Cuando ya tenga todos los datos (producto, entrega y pago), muéstrele al cliente el RESUMEN COPIANDO `resumen_canonico` TAL CUAL (puede anteponer una frase corta y amable; no cambie renglones, cifras ni la pregunta final). No llame confirmar_resumen en este turno: espere el «sí» del cliente en su mensaje siguiente. El resumen solo muestra las salsas pedidas (requested_complements), las quitadas (omit_default_complements) y las notas (notes) que usted mandó en cotizar_pedido: mándelos ahí con los mismos valores que mandará en crear_pedido. Si el cliente quita o cambia una salsa o una nota, mande la lista completa (incluso vacía) en cotizar_pedido; omitir el campo conserva lo anterior. Un dato de pago o propina NO es el «sí»: guárdelo, vuelva a llamar cotizar_pedido con ese dato (payment_method, efectivo_con, propina o propina_porcentaje) y muestre el resumen nuevo.";

const CONFLICT_MESSAGE ="La conversación se está procesando en otro lugar; vuelve a intentar en un momento.";

/** Texto que acompana a una re-cotizacion identica de una cotizacion que el cliente ya vio (ver `runWithOrderFlow`). */
const SIGUIENTE_PASO_COTIZACION_REPETIDA =
  "Esta cotización es idéntica a la de un mensaje anterior. Si el último mensaje del cliente es un sí claro (o el botón de confirmar) a un resumen que usted ya le mostró completo, llame confirmar_resumen y enseguida crear_pedido con estos mismos datos, SIN repetir el resumen. Si todavía no le ha mostrado el resumen completo o el cliente cambió algo, atiéndalo normalmente.";

const AVISO_DOBLE_GUACAMOLERA =
  "Ojo: doble_salsas lleva salsa_guacamolera (la doble porción de la SALSA, un extra de pocos pesos). Si el cliente pidió GUACAMOLE extra (para ponerle a los tacos), eso es el producto Extra Guacamole: búsquelo con buscar_producto, agréguelo como renglón, quite salsa_guacamolera de doble_salsas y vuelva a cotizar antes de decir el total. Si pidió doble de la salsa guacamolera, deje la cotización tal cual.";

const SIN_CORTESIAS_AVISO =
  "Esta cotización NO incluye ninguna cortesía, promoción ni descuento: no los prometa ni los mencione (ni \"van de cortesía\", ni \"incluyo\", ni \"gratis\"); el cliente paga exactamente el total. NUNCA agregue renglones ni suba la cantidad de una bebida para \"compensar\" una cortesía (QA-PM-R4-reglas-02: con media orden de nachos se cobraron 4 horchatas en vez de 2): las bebidas son exactamente las que pidió el cliente.";

/** Bebidas por nombre: solo decide si se agrega una frase aclaratoria, nunca un monto. */
const ES_BEBIDA_POR_NOMBRE = /horchata|jamaica|agua|refresco|coca|limonada|naranjada|sprite|fanta|mineral|jugo/i;
const MENSAJE_MEDIA_ORDEN_NACHOS =
  "Con MEDIA orden de nachos NO hay aguas de cortesía: las bebidas del carrito se cobran completas y el total ya las incluye. Si el cliente pregunta por las aguas gratis del martes, dígale solo: «las aguas de cortesía son únicamente con la orden completa de nachos; con la media orden las bebidas se cobran». No agregue bebidas ni cambie cantidades.";

const YA_REGISTRADO_AVISO =
  "Este pedido YA QUEDÓ REGISTRADO hace un momento: no es uno nuevo. No lo cotice de nuevo ni llame confirmar_resumen ni crear_pedido. Dígale al cliente, de usted y sin dudar, que su pedido ya está registrado (con el total y la hora que ya le dio). Solo si el cliente pide EXPRESAMENTE otro pedido igual, vuelva a llamar cotizar_pedido con otro_pedido: true.";

const PEDIDO_RETENIDO_AVISO =
  "Este pedido NO está registrado todavía: quedó pendiente de que la sucursal lo confirme (ya se le avisó y la sucursal contactará al cliente). Dígaselo así, de usted; NO diga que ya quedó registrado ni confirmado, no prometa hora, no lo cotice de nuevo ni llame confirmar_resumen ni crear_pedido.";

/** Aplica la maquina de estados alrededor de cotizar/confirmar/crear. Base sin migrar => camino anterior. */
/** Perfil generico con fila de configuracion propia (misma condicion que los demas candados de las evals del grupo): PM y cuentas sin fila no cambian. */
async function cuentaGenericaPropia(repo: RestaurantesRepository, ctx: AgentToolContext): Promise<boolean> {
  const config = await repo.findWhatsAppAgentConfig(ctx.organizationId, ctx.entryPropertyId ?? ctx.lockedPropertyId ?? null);
  return config !== null && config.perfil !== "taqueria_pm";
}

/**
 * Lo que costarian juntos el pedido vigente y el que se acaba de cotizar de otra marca (G-UBI-03: «¿cuanto es por los dos?» antes de confirmar). Misma cocina y mismo
 * destino = un solo envio, igual que cobrara `cotizarEnvio` al registrar el segundo. `null` si no se puede decir con certeza (envio por confirmar, canales distintos).
 */
export function totalDeDosPedidos(
  previo: Pick<OrderFlowContext, "quotedTotal" | "quotedCanal" | "quotedEnvio">,
  nueva: { readonly total: number; readonly canal: string; readonly envio?: EnvioCotizado },
  mismaCocina: boolean,
): { readonly total: number; readonly totalNueva: number; readonly unSoloEnvio: boolean } | null {
  if (previo.quotedTotal === undefined || previo.quotedCanal !== nueva.canal) return null;
  const envioNueva = nueva.envio?.estado === "cobrado" ? nueva.envio : undefined;
  if (nueva.envio?.estado === "por_confirmar" || (envioNueva !== undefined) !== (previo.quotedEnvio !== undefined)) return null;
  const unSoloEnvio = mismaCocina && envioNueva !== undefined && previo.quotedEnvio !== undefined && mismoPuntoCotizado(previo.quotedEnvio, envioNueva);
  const totalNueva = Math.round((nueva.total - (unSoloEnvio && envioNueva ? envioNueva.monto : 0)) * 100) / 100;
  return { total: Math.round((previo.quotedTotal + totalNueva) * 100) / 100, totalNueva, unSoloEnvio };
}

async function mensajeUnPedidoALaVez(
  repo: RestaurantesRepository,
  ctx: AgentToolContext,
  previo: OrderFlowContext,
  nuevaSlug: string,
  nueva: { readonly total: number; readonly canal: string; readonly envio?: EnvioCotizado },
): Promise<string> {
  const sucursales = await repo.listBranchesForOrganization(ctx.organizationId);
  const nombre = (slug: string) => sucursales.find((b) => b.slug === slug)?.name ?? slug;
  const anterior = nombre(previo.quotedBranchSlug ?? "");
  const total = previo.quotedTotal !== undefined ? ` por $${previo.quotedTotal}` : "";
  // El resumen de sucursales no trae coordenadas: se leen las dos fichas completas.
  const a = previo.quotedBranchSlug ? await repo.findBranch(ctx.organizationId, { slug: previo.quotedBranchSlug }) : null;
  const b = await repo.findBranch(ctx.organizationId, { slug: nuevaSlug });
  const ambos = totalDeDosPedidos(previo, nueva, Boolean(a && b && a.lat !== null && a.lng !== null && a.lat === b.lat && a.lng === b.lng));
  const juntos = ambos
    ? ` Si el cliente pregunta cuánto es por los dos, dígaselo ya: ${anterior} $${previo.quotedTotal}, ${nombre(nuevaSlug)} $${ambos.totalNueva}; ${MARCA_TOTAL_DE_DOS_PEDIDOS} $${ambos.total}${ambos.unSoloEnvio ? " (salen de la misma cocina: un solo envío, ya incluido)" : ""}. No sume otro envío. En ese mismo mensaje pida confirmar primero el de ${anterior} por $${previo.quotedTotal}.`
    : "";
  return (
    `Ya hay una cotización vigente de ${anterior}${total} que todavía no se registra, y solo cabe una abierta. Los pedidos de dos sucursales o marcas se cierran UNO A LA VEZ: ` +
    `muéstrele al cliente el resumen de ${anterior}, espere su sí y créelo; en cuanto quede creado, cotice el de ${nombre(nuevaSlug)} y muéstrele su resumen para un segundo sí. ` +
    `Dígale al cliente que son dos pedidos y que van uno por uno. Solo si el cliente ya NO quiere el pedido de ${anterior}, vuelva a cotizar con descartar_cotizacion_anterior: true.` +
    juntos
  );
}

async function runWithOrderFlow(repo: RestaurantesRepository, ctx: AgentToolContext, flow: OrderFlowRef, name: string, input: Record<string, unknown>, opts: InvokeAgentToolOpts = {}): Promise<AgentToolOutcome> {
  const lenient = ctx.channel === "whatsapp";
  const canalOf = (raw: unknown) => (raw === "recoger" ? "recoger" : "domicilio");

  if (name === "repetir_pedido") {
    // Repetir = cotizar: la cotizacion con precios de hoy entra a la misma maquina de estados (quote_hash, confirmacion).
    const { cotizarInput, repeticion } = await prepararRepeticion(repo, ctx, input);
    const outcome = await runWithOrderFlow(repo, ctx, flow, "cotizar_pedido", cotizarInput);
    return { ...outcome, result: { ...(outcome.result as object), repeticion } };
  }

  if (name === "cotizar_pedido") {
    const outcome = await dispatchTool(repo, ctx, name, input);
    const quotedQuote = outcome.raw as OrderQuote & Partial<QuotePromotionInfo> & Pick<Partial<QuotePolicyInfo>, "envio">;
    const quotedPrices = priceSignature(quotedQuote.lines);
    // La huella se calcula sobre los renglones RESUELTOS contra el catalogo (QA-PM-R3-whatsapp-01): un modelo que manda la tortilla de una bebida como "mixta" en un turno y
    // "maiz" en el siguiente, o el nombre en vez del id, ya no convierte en "nueva" una cotizacion que el cliente acaba de ver y de aceptar.
    const itemsCotizados = toRequestedItems(input.items, lenient);
    // QA-PM-R5-reglas-03: la tortilla elegida para un kilo se guarda en el renglon cotizado (sin tocar la huella) para que llegue a la comanda al crear.
    const quotedItems = resolverRenglonesCotizados(itemsCotizados, quotedQuote.lines)?.map((q, idx) =>
      q.tortilla === null && itemsCotizados[idx]?.tortilla && pesoDeProductoEnGramos(q.name) !== null ? { ...q, tortillaKilo: itemsCotizados[idx]!.tortilla as string } : q,
    );
    const huellaCotizacion = (hora: string | undefined): string =>
      fingerprintOrder({
        branchSlug: String(input.branch_slug ?? ""),
        canal: canalOf(input.canal),
        adultConfirmed: input.adult_confirmed === true,
        items: quotedItems ? itemsDeHuella(quotedItems) : itemsCotizados,
        doubleSalsas: toDoubleSalsas(input.doble_salsas),
        programadoPara: input.canal === "recoger" ? undefined : toProgramadoPara(input.programado_para),
        horaRecogida: input.canal === "recoger" && toProgramadoPara(input.programado_para) ? horaUnificadaRecoger(input) : hora,
      });
    const plazoServidor = typeof input.plazo_minutos_servidor === "number" ? input.plazo_minutos_servidor : undefined;
    let horaCotizacion = input.canal === "recoger" ? horaUnificadaRecoger(input) : toHoraRecogida(input.hora_recogida);
    // R13: tambien a domicilio se guarda la hora cotizada (el eco de crear_pedido en UTC no se rechaza); la lectura de crear solo la usa en recoger.
    const programadoCotizado = toProgramadoPara(input.programado_para);
    let quoteHash = huellaCotizacion(horaCotizacion);
    const cartHash = quotedItems ? huellaDeCarrito(String(input.branch_slug ?? ""), canalOf(input.canal), quotedItems) : undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const snap = await readFlow(repo, ctx, flow);
      if (snap === null) return outcome; // base sin migrar: camino anterior
      // QA-PM-R3-whatsapp-02/03: un "si" de sobra (o el modelo que "refresca" la cotizacion) DESPUES de crear el pedido no abre otro: cotizar el MISMO carrito dentro de la
      // ventana devuelve el pedido ya registrado, sin pisar el estado "creado" (antes se reabria la confirmacion, el agente decia "no puedo confirmar que quedo registrado"
      // o, con otra hora de recogida, nacia un segundo pedido). Para un pedido nuevo igual el modelo manda `otro_pedido: true` solo si el cliente lo pidio.
      const creadoPrevio = snap.state === "creado" ? snap.context : null;
      if (
        creadoPrevio &&
        cartHash !== undefined &&
        creadoPrevio.cartHash === cartHash &&
        input.otro_pedido !== true &&
        flowNow(flow) - (creadoPrevio.claimedAtMs ?? creadoPrevio.quotedAtMs) <= MISMO_PEDIDO_VENTANA_MS
      ) {
        // "Ya quedo registrado" solo se dice de un pedido que EXISTE y sigue ACTIVO. Un pedido grande retenido (estado creado SIN orderId, o `por_aprobar`) esta pendiente de que la
        // sucursal lo confirme; uno cancelado / no recogido ya no cuenta y una cotizacion del mismo carrito es normal.
        const existente = creadoPrevio.orderId ? await repo.findOrderById(ctx.organizationId, creadoPrevio.orderId) : null;
        if (!creadoPrevio.orderId || existente?.status === "por_aprobar") {
          return { ...outcome, result: { ...(outcome.result as object), pedido_retenido: true, aviso: PEDIDO_RETENIDO_AVISO } };
        }
        if (existente && existente.status !== "cancelado" && existente.status !== "no_recogido") {
          return {
            ...outcome,
            result: { ...(outcome.result as object), ya_registrado: true, pedido_id: creadoPrevio.orderId, aviso: YA_REGISTRADO_AVISO },
          };
        }
      }
      // QA-PM-R6-voz-01: un pedido IGUAL del mismo telefono de hace pocos minutos (otra llamada / otro chat) no se duplica en silencio: el modelo debe preguntar si es el mismo.
      // Solo con un flujo SIN estado (llamada o chat nuevo): dentro de un mismo flujo ya rigen `ya_registrado` y `otro_pedido`.
      // Con telefono DECLARADO por el cliente (caller ID no confiable) no se consulta nada del numero: seria filtrar pedidos de un tercero.
      if (!snap.state && input.otro_pedido !== true && ctx.phone && !ctx.phoneDeclared && ctx.modo !== "preview") {
        const reciente = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), new Date(flowNow(flow) - VENTANA_PEDIDO_IGUAL_MIN * 60_000).toISOString());
        if (reciente && reciente.status !== "cancelado" && reciente.status !== "no_recogido" && mismosRenglones(reciente.items, quotedQuote.lines)) {
          const hace = Math.max(0, Math.round((flowNow(flow) - Date.parse(reciente.createdAt)) / 60_000));
          throw new OrderValidationError(
            `Este cliente ya tiene un pedido IGUAL registrado hace ${hace} minuto(s)${reciente.orderNumber ? ` (folio #${reciente.orderNumber})` : ""} por $${reciente.total}. NO lo cotice ni lo cree otra vez. Dígale que ese pedido ya está registrado y pregúntele si es el mismo o si quiere OTRO igual; solo si pide otro, vuelva a llamar cotizar_pedido con otro_pedido: true.`,
          );
        }
      }
      // QA-PM-R2-whatsapp-01 (P0): el modelo vuelve a cotizar el MISMO carrito en el turno del "si" (para "refrescar" el resumen). Reescribir
      // `quotedTurn` con el turno actual hacia que confirmar_resumen rechazara `confirmacion_mismo_turno` y ningun pedido cerraba (0/36).
      // Una re-cotizacion identica (mismos renglones, mismos precios, mismo total) y todavia vigente CONSERVA la cotizacion y su turno: el
      // cliente ya vio ese resumen. Si algo cambio (carrito, precio, total, hora), si es una cotizacion nueva y el cliente debe volver a aceptar.
      const previo = snap.context;
      // `minutos_para_recoger`: la hora la calcula el servidor con SU reloj en cada llamada, asi que re-cotizar el mismo carrito un minuto despues daba otra hora, otra huella y una
      // "cotizacion nueva" (el bucle de cierre de R2/A45 volvia, tambien con el boton de confirmar). Si el carrito es el mismo y el plazo es el mismo, se conserva la hora cotizada.
      if (
        plazoServidor !== undefined &&
        previo?.horaRecogida &&
        previo.minutosPlazo === plazoServidor &&
        (snap.state === "cotizado" || snap.state === "confirmado") &&
        flowNow(flow) - previo.quotedAtMs <= QUOTE_TTL_MS &&
        huellaCotizacion(previo.horaRecogida) === previo.quoteHash
      ) {
        horaCotizacion = previo.horaRecogida;
        quoteHash = previo.quoteHash;
      }
      // Pago y efectivo_con NO entran a la huella, pero son parte de lo que el cliente debe ver y aceptar: cotizar temprano (sin pago) y re-cotizar con pago en el turno del "confirmo" ya no
      // hereda el turno de la cotizacion anterior (si no, confirmar_resumen y crear_pedido pasaban sin que el cliente viera nunca el resumen con su pago). Omitirlos conserva los previos.
      const previoVigente = previo && (snap.state === "cotizado" || snap.state === "confirmado") && flowNow(flow) - previo.quotedAtMs <= QUOTE_TTL_MS ? previo : undefined;
      // Evals del grupo (R4, G-MIX-01): el estado de cotizacion es UNO por conversacion. Con dos marcas el modelo cotizaba ambas seguidas, la segunda pisaba a la
      // primera y al «sí» solo se podia crear la ultima (la otra se escalaba como falla). En una cuenta de perfil generico con fila propia, una cotizacion vigente
      // de OTRA sucursal que aun no se registra no se pisa en silencio: los pedidos de dos marcas se cierran uno a la vez. PM y cuentas sin fila, igual que antes.
      if (
        previoVigente?.quotedBranchSlug &&
        previoVigente.quotedBranchSlug !== String(input.branch_slug ?? "") &&
        input.descartar_cotizacion_anterior !== true &&
        (await cuentaGenericaPropia(repo, ctx))
      ) {
        throw new OrderValidationError(await mensajeUnPedidoALaVez(repo, ctx, previoVigente, String(input.branch_slug ?? ""), { total: quotedQuote.total, canal: canalOf(input.canal), envio: quotedQuote.envio }));
      }
      const pagoCotizado = billeteDelCliente(pagoDeCotizacion(input, previoVigente), ctx, quotedQuote.total);
      const propinaCotizada = propinaDeCotizacion(input, previoVigente);
      // R11: con la maquina de cierre activa el SERVIDOR arma el texto del resumen (renglones, entrega, pago, propina y total) y se lo entrega al modelo para que lo pegue tal cual.
      const datosVigentes = ctx.channel === "whatsapp" ? datosDeCierreSiWhatsapp(ctx, input, previoVigente?.datosCierre) : undefined;
      const horaYDireccion = cierreMaquinaActiva() && ctx.channel === "whatsapp" ? await horaYDireccionDeResumen(repo, ctx, input, horaCotizacion, flowNow(flow), datosVigentes?.customerAddress) : {};
      const resumenBase =
        cierreMaquinaActiva() && ctx.channel === "whatsapp"
          ? {
              // C3 PED-28 (cerebro v2): las gringas y mestizas se dicen «N órdenes (2 tacos cada una)», no «(4 piezas)» (ver `tacosCadaUna`).
              // R15/T7-001: la tortilla de un KILO no vive en el renglon cotizado (`tortilla` es null): sale de lo que el cliente eligio (`quotedItems[idx].tortillaKilo`, por indice: dos renglones del mismo producto con tortillas distintas no se mezclan).
              lineas: quotedQuote.lines.map((l, idx) => ({ name: l.name, quantity: l.quantity, piezasPorOrden: piezasPorOrdenDe(l.name, l.packSize), ...(ctx.cerebroV2 && /^(?:gringa|mestiza)/i.test(l.name) ? { tacosCadaUna: true } : {}), lineTotal: l.lineTotal, tortilla: l.tortilla ?? (quotedItems?.[idx]?.id === l.productId ? quotedItems[idx]!.tortillaKilo : undefined) ?? null })),
              ...detallesDeResumen(input, previoVigente?.resumenBase),
              total: quotedQuote.total,
              descuento: quotedQuote.descuento,
              canal: canalOf(input.canal),
              // Migracion 115: el envio por distancia (solo sucursales con tarifa) sale en el resumen antes del total que ya lo incluye.
              ...(quotedQuote.envio ? { envio: quotedQuote.envio.estado === "cobrado" ? { monto: quotedQuote.envio.monto, kmCobrados: quotedQuote.envio.kmCobrados, conLluvia: quotedQuote.envio.conLluvia, ...(quotedQuote.envio.compartidoCon ? { compartidoCon: quotedQuote.envio.compartidoCon } : {}) } : ("por_confirmar" as const) } : {}),
              ...(({ contradiceAlCliente: _c, ...resto }) => resto)(horaYDireccion),
              basicas: salsasBasicasDeResumen(input, previoVigente, quotedQuote.lines),
            }
          : undefined;
      const canonico = resumenBase
        ? resumenCanonico({ ...resumenBase, datos: { pago: pagoCotizado.quotedPago, efectivoCon: pagoCotizado.quotedEfectivoCon, propinaMxn: propinaCotizada.quotedPropinaMxn, propinaPct: propinaCotizada.quotedPropinaPct } })
        : undefined;
      // R21: si el cliente dijo otra hora que la cotizada, el resultado lo avisa para que el modelo vuelva a cotizar con la hora del cliente ANTES de mostrar el resumen.
      // Tope: UNA sola vez por turno. Si ya hubo una cotizacion en ESTE turno (la que disparo el aviso), la re-cotizacion no lo repite: evita ciclos de recotizacion si el modelo insiste en la hora cotizada.
      const yaCotizadoEnEsteTurno = flow.turn !== null && previo?.quotedTurn === flow.turn;
      const avisoHora = !yaCotizadoEnEsteTurno && "contradiceAlCliente" in horaYDireccion && horaYDireccion.contradiceAlCliente ? { hora_distinta_a_la_del_cliente: true, aviso_hora: avisoHoraDistinta(horaYDireccion.contradiceAlCliente) } : {};
      // C3 PED-18 (cerebro v2, maquina de cierre ON): sin forma de pago el resumen no es el final (le falta el pago y a veces la direccion completa); devolverlo hacia que el modelo
      // (o `componerRespuestaConResumen`) lo pegara antes de preguntar el pago y el cliente lo corrigiera. El flujo lo sigue guardando: solo no se le ofrece al modelo todavia.
      const resumenOfrecible = !ctx.cerebroV2 || pagoCotizado.quotedPago !== undefined;
      const conCanonico = (r: object, texto: string | undefined = canonico): object => (texto && resumenOfrecible ? { ...r, ...avisoHora, resumen_canonico: texto, instruccion_resumen: INSTRUCCION_RESUMEN_CANONICO } : { ...r, ...avisoHora });
      if (
        previo &&
        (snap.state === "cotizado" || snap.state === "confirmado") &&
        previo.quoteHash === quoteHash &&
        previo.quotedPrices === quotedPrices &&
        previo.quotedTotal === quotedQuote.total &&
        previo.quotedPago === pagoCotizado.quotedPago &&
        previo.quotedEfectivoCon === pagoCotizado.quotedEfectivoCon &&
        previo.quotedPropinaMxn === propinaCotizada.quotedPropinaMxn &&
        previo.quotedPropinaPct === propinaCotizada.quotedPropinaPct &&
        flowNow(flow) - previo.quotedAtMs <= QUOTE_TTL_MS
      ) {
        // El historial de WhatsApp no trae los resultados de herramientas: en el turno del "si" el modelo busca y cotiza de nuevo y despues repite el resumen
        // en vez de cerrar (R2W14: 4 turnos de resumen sin crear). Si esta cotizacion YA se mostro en un turno anterior, se le dice el siguiente paso.
        // Una cotizacion TEMPRANA (antes del resumen) no es "ya mostrada": con historial disponible (WhatsApp) solo cuenta si un mensaje del asistente trae su total.
        const vistoEnHistorial = resumenMostradoEnHistorial(previo.quotedTotal, ctx.conversacionReciente);
        const yaMostrada = previo.quotedTurn !== null && flow.turn !== null && previo.quotedTurn !== flow.turn && vistoEnHistorial !== false;
        const aviso = yaMostrada ? { ya_mostrada_al_cliente: true, siguiente_paso: SIGUIENTE_PASO_COTIZACION_REPETIDA } : {};
        // R15: si esta re-cotizacion cambia lo que el resumen muestra (salsas, «Sin», notas) y el cliente AUN no lo ha visto (estado «cotizado»), el servidor guarda el resumen nuevo (sin tocar
        // el turno de la cotizacion): el que se muestre y el que se compare al confirmar son el mismo. Si ya se mostro, o ya esta «confirmado» (la firma no cubre salsas ni notas), NO se reescribe
        // y se devuelve el texto GUARDADO: el modelo nunca pega una version distinta a la que el servidor compara. Si la escritura no se guarda, no se devuelve el resumen nuevo.
        let textoVigente = canonico;
        // PM R18: una re-cotizacion identica puede traer datos nuevos (nombre, direccion...): se guardan para el cierre determinista sin tocar la cotizacion ni su turno.
        const datosFusionados = datosDeCierreSiWhatsapp(ctx, input, previo.datosCierre);
        let versionVigente = snap.version;
        let previoVigenteEscrito: OrderFlowContext = previo;
        if (JSON.stringify(datosFusionados ?? {}) !== JSON.stringify(previo.datosCierre ?? {})) {
          previoVigenteEscrito = { ...previo, datosCierre: datosFusionados };
          const guardado = await writeFlow(repo, ctx, flow, snap.version, snap.state, previoVigenteEscrito);
          if (guardado === "conflict") continue;
          if (guardado === "written") versionVigente = snap.version + 1;
          else previoVigenteEscrito = previo;
        }
        if (canonico && resumenBase && canonico !== previo.resumenCanonico) {
          if (yaMostrada || snap.state !== "cotizado") {
            textoVigente = previo.resumenCanonico;
          } else {
            const reescrito = await writeFlow(repo, ctx, flow, versionVigente, snap.state, { ...previoVigenteEscrito, resumenCanonico: canonico, resumenBase });
            if (reescrito === "conflict") continue;
            if (reescrito === "unavailable") return outcome;
          }
        }
        return { ...outcome, result: conCanonico({ ...(outcome.result as object), quote_hash: quoteHash, ...aviso }, textoVigente), quoteHash };
      }
      const res = await writeFlow(repo, ctx, flow, snap.version, "cotizado", {
        quoteHash,
        quotedAtMs: flowNow(flow),
        quotedTurn: flow.turn,
        quotedPrices,
        ...(pagoCotizado.quotedPago ? { quotedPago: pagoCotizado.quotedPago } : {}),
        ...(pagoCotizado.quotedEfectivoCon !== undefined ? { quotedEfectivoCon: pagoCotizado.quotedEfectivoCon } : {}),
        ...propinaCotizada,
        ...(canonico && resumenBase ? { resumenCanonico: canonico, resumenBase } : {}),
        ...(quotedItems ? { quotedItems, quotedBranchSlug: String(input.branch_slug ?? ""), quotedCanal: canalOf(input.canal), ...(cartHash ? { cartHash } : {}) } : {}),
        datosCierre: datosDeCierreSiWhatsapp(ctx, input, previoVigente?.datosCierre),
        ...(horaCotizacion ? { horaRecogida: horaCotizacion } : {}),
        ...(programadoCotizado ? { programadoPara: programadoCotizado } : {}),
        ...(horaCotizacion && plazoServidor !== undefined ? { minutosPlazo: plazoServidor } : {}),
        quotedTotal: quotedQuote.total,
        ...(quotedQuote.envio?.estado === "cobrado" ? { quotedEnvio: { monto: quotedQuote.envio.monto, distanciaKm: quotedQuote.envio.distanciaKm, ...(quotedQuote.envio.destino ? { destino: quotedQuote.envio.destino } : {}) } } : {}),
        quotedAmounts: knownAmountsOfQuote(quotedQuote).slice(0, 60),
        ...(snap.context?.sessionTotal ? { sessionTotal: snap.context.sessionTotal, sessionPesoKg: snap.context.sessionPesoKg ?? 0, sessionPedidos: snap.context.sessionPedidos ?? 0, ...(snap.context.sessionUltimoPedidoId ? { sessionUltimoPedidoId: snap.context.sessionUltimoPedidoId } : {}) } : {}),
      });
      if (res === "written") return { ...outcome, result: conCanonico({ ...(outcome.result as object), quote_hash: quoteHash }), quoteHash };
      if (res === "unavailable") return outcome;
    }
    throw new OrderValidationError(CONFLICT_MESSAGE);
  }

  if (name === "confirmar_resumen") {
    // QA-PM-R6 (A13): en WhatsApp, si el ultimo mensaje del cliente rechaza el resumen no se confirma (el modelo lo confirmaba tras «No, así no»).
    const ultimoDelCliente = ctx.channel === "whatsapp" ? [...(ctx.conversacionReciente ?? [])].reverse().find((m) => m.role === "user")?.content : undefined;
    if (rechazaElResumen(ultimoDelCliente)) {
      throw new OrderFlowViolationError("cliente_rechazo_resumen", "El último mensaje del cliente rechaza o corrige el resumen: NO confirmes ni crees el pedido. Pregúntale qué desea cambiar (sin discutir el precio), vuelve a cotizar con lo que corrija y pide su confirmación otra vez. No digas que el pedido quedó registrado.");
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const snap = await readFlow(repo, ctx, flow);
      if (snap === null) return { result: { confirmado: true, aviso: "confirmación no registrada por el servidor todavía" }, orderId: null, propertyId: null };
      // El historial de WhatsApp no trae los resultados de las herramientas: el modelo no recuerda el hash y manda relleno ("N/A", "", "pendiente"), que rechazaba la confirmacion
      // ("no es el de la ultima cotizacion") y terminaba en falla_sistema con un si claro (R2W11, R2W21). Solo se compara un hash con forma de hash; el pedido que se crea sigue
      // atado a la cotizacion por su huella (assertCanCreate) y la confirmacion exige un turno distinto al de la cotizacion.
      const cited = typeof input.quote_hash === "string" && /^[0-9a-f]{32}$/i.test(input.quote_hash.trim()) ? input.quote_hash.trim().toLowerCase() : undefined;
      const current = assertCanConfirm(snap, { now: flowNow(flow), turn: flow.turn, quoteHashCited: cited });
      if (snap.state !== "cotizado") {
        return { result: { confirmado: true, quote_hash: current.quoteHash }, orderId: null, propertyId: null, quoteHash: current.quoteHash };
      }
      // R11: cierre como maquina de estados. Con historial de WhatsApp el servidor exige que el ULTIMO mensaje del asistente sea el resumen vigente y que el ultimo del cliente sea un «si»
      // explicito. La negativa se devuelve como RESULTADO (no como excepcion): el SAVEPOINT revertiria la marca de «ambiguo» que habilita la salida segura del turno siguiente.
      const cierreOn = cierreMaquinaActiva() && ctx.channel === "whatsapp" && ctx.conversacionReciente !== undefined;
      let confirmable: OrderFlowContext = current;
      if (cierreOn) {
        const decision = decidirConfirmacion({ ctx: current, historial: ctx.conversacionReciente!, turn: flow.turn, canonico: current.resumenCanonico, ...(ctx.cerebroV2 ? { pagoConVistoBueno: true } : {}) });
        // C3 PED-16 (cerebro v2): el pago que el cliente dio junto con su visto bueno se guarda en la cotizacion antes de confirmar (la firma confirmada ya lo lleva).
        if (decision.ok && decision.datosAdoptados) {
          const d = decision.datosAdoptados;
          confirmable = {
            ...current,
            ...(d.pago ? { quotedPago: d.pago } : {}),
            quotedEfectivoCon: d.efectivoCon,
            quotedPropinaMxn: d.propinaMxn,
            quotedPropinaPct: d.propinaPct,
            ...(current.resumenBase ? { resumenCanonico: resumenCanonico({ ...current.resumenBase, datos: d }) } : {}),
          };
        }
        if (!decision.ok) {
          // Respuesta de pago / propina: el servidor ADOPTA el dato (avanza), vuelve a `cotizado` y rearma el resumen; el modelo solo lo muestra. Nunca confirma.
          if (decision.datosNuevos && current.resumenBase) {
            const d = decision.datosNuevos;
            const nuevo = resumenCanonico({ ...current.resumenBase, datos: d });
            await writeFlow(repo, ctx, flow, snap.version, "cotizado", {
              ...current,
              ...(d.pago ? { quotedPago: d.pago } : {}),
              quotedEfectivoCon: d.efectivoCon,
              quotedPropinaMxn: d.propinaMxn,
              quotedPropinaPct: d.propinaPct,
              resumenCanonico: nuevo,
              cierreAmbiguoTurn: undefined,
            });
            return {
              result: { error: `${decision.mensaje} El sistema ya guardó el dato (pago / efectivo / propina) y actualizó el resumen. Muéstreselo AHORA al cliente, copiado tal cual, y espere su sí en el mensaje siguiente:\n${nuevo}`, resumen_canonico: nuevo, resumen_total: current.resumenBase.total },
              orderId: null,
              propertyId: null,
              rechazoDelFlujo: decision.code,
            };
          }
          if (decision.marcarAmbiguo && flow.turn !== null && current.cierreAmbiguoTurn === undefined) {
            await writeFlow(repo, ctx, flow, snap.version, "cotizado", { ...current, cierreAmbiguoTurn: flow.turn });
          } else if (decision.marcarNoVisto && flow.turn !== null && current.cierreNoVistoTurn === undefined) {
            await writeFlow(repo, ctx, flow, snap.version, "cotizado", { ...current, cierreNoVistoTurn: flow.turn });
          }
          return { result: { error: decision.mensaje, ...(current.resumenCanonico ? { resumen_canonico: current.resumenCanonico, ...(current.resumenBase ? { resumen_total: current.resumenBase.total } : {}) } : {}) }, orderId: null, propertyId: null, rechazoDelFlujo: decision.code };
        }
      }
      const res = await writeFlow(repo, ctx, flow, snap.version, "confirmado", {
        ...confirmable,
        confirmedAtMs: flowNow(flow),
        ...(cierreOn ? { confirmedFirma: firmaDeCierre(datosDeCierreDeContexto(confirmable)), ...(flow.turn !== null ? { confirmedTurn: flow.turn } : {}) } : {}),
      });
      if (res === "written") return { result: { confirmado: true, quote_hash: current.quoteHash, instruccion: INSTRUCCION_TRAS_CONFIRMAR_RESUMEN }, orderId: null, propertyId: null, quoteHash: current.quoteHash };
      if (res === "unavailable") return { result: { confirmado: true }, orderId: null, propertyId: null };
    }
    throw new OrderValidationError(CONFLICT_MESSAGE);
  }

  // crear_pedido: reclamo atomico (confirmado -> creando) ANTES de crear, para que dos llamadas
  // concurrentes no creen dos pedidos.
  const ajenosAlCotizar = async (cotizados: readonly QuotedItem[] | undefined): Promise<Set<string>> =>
    cotizados ? idsDeOtrosProductosReales(toRequestedItems(input.items, lenient), cotizados, async (id) => (await repo.findProduct(ctx.organizationId, id)) !== null) : new Set<string>();
  const huellaConHora = (horaRecogida: string | undefined, cotizados?: readonly QuotedItem[], ajenos?: ReadonlySet<string>): string =>
    fingerprintOrder({
      branchSlug: String(input.branch_slug ?? ""),
      canal: canalOf(input.canal),
      adultConfirmed: input.adult_confirmed === true,
      // Con renglones cotizados guardados, el modelo no tiene que repetir ids ni la tortilla de una bebida: se reconcilia contra la cotizacion (QA-PM-R3-whatsapp-07).
      items: (cotizados ? reconciliarConCotizacion(toRequestedItems(input.items, lenient), cotizados, ajenos) : null) ?? toRequestedItems(input.items, lenient),
      doubleSalsas: toDoubleSalsas(input.doble_salsas),
      // Con hora cotizada, en recoger la hora es una sola (horaRecogida); sin ella, un programado agregado al crear SI cambia el pedido y obliga a re-cotizar.
      programadoPara: input.canal === "recoger" && horaRecogida !== undefined ? undefined : toProgramadoPara(input.programado_para),
      horaRecogida,
    });
  let claimed: { version: number; context: OrderFlowContext } | null = null;
  for (let attempt = 0; attempt < 3 && !claimed; attempt++) {
    const snap = await readFlow(repo, ctx, flow);
    if (snap === null) return dispatchTool(repo, ctx, name, input); // base sin migrar: camino anterior
    // La hora de recogida solo cuenta si la cotizacion la llevaba (una hora que el modelo agrega al crear la valida el servidor, pero no cambia lo que el cliente vio);
    // si crear la omite se entiende la cotizada. Una hora DISTINTA a la cotizada obliga a re-cotizar.
    const horaCotizada = snap.context?.horaRecogida;
    // QA-PM-R5-reglas-02: si la cotizacion fue PROGRAMADA y el modelo crea con la misma hora (como hora_recogida, o sin ninguna), el pedido se crea como programado con la hora cotizada.
    const programadoCotizado = snap.context?.programadoPara;
    if (input.canal === "recoger" && programadoCotizado && horaCotizada) {
      const efectiva = horaUnificadaRecoger(input);
      if (efectiva === undefined || efectiva === horaCotizada) input = { ...input, programado_para: programadoCotizado };
    }
    // R22 / T7-031: a DOMICILIO programado el modelo cotiza con programado_para (el resumen que el cliente confirmo dice «para las 8:30 pm») y al crear lo omite: la huella cambiaba y el
    // «sí, confirmo» terminaba en «problema tecnico». Si crear no trae hora, es la cotizada. Una hora DISTINTA sigue obligando a re-cotizar.
    if (input.canal !== "recoger" && programadoCotizado && toProgramadoPara(input.programado_para) === undefined) input = { ...input, programado_para: programadoCotizado };
    // El modelo cotiza con la nota del cliente («agua de jamaica») y a veces la omite al crear: cocina recibia el pedido sin ella. Sin nota al crear, vale la de la
    // ultima cotizacion (si el cliente la quito, la re-cotizacion ya la borro).
    const notaCotizada = snap.context?.datosCierre?.notes;
    if (notaCotizada && !textoOpcional(input.notes)?.trim()) input = { ...input, notes: notaCotizada };
    const cotizados = snap.context?.quotedItems && snap.context.quotedItems.length > 0 ? snap.context.quotedItems : undefined;
    // Revision de #528: la tortilla de un KILO no entra a la huella; si el cliente la cambia al crear (cotizo harina, crea maiz) la comanda llevaria la cotizada sin avisar.
    // Se rechaza ANTES de reclamar el pedido y se pide re-cotizar con la tortilla que el cliente quiere.
    if (cotizados?.some((q) => q.tortillaKilo)) {
      const pedidos = toRequestedItems(input.items, lenient);
      cotizados.forEach((q, idx) => {
        const alCrear = pedidos[idx]?.tortilla;
        if (q.tortillaKilo && alCrear && alCrear !== q.tortillaKilo) {
          throw new OrderValidationError(`La tortilla de "${q.name}" cambió (se cotizó ${q.tortillaKilo} y ahora piden ${alCrear}). Vuelva a cotizar el pedido con la tortilla que quiere el cliente y pida su confirmación.`);
        }
      });
    }
    const fingerprint = huellaConHora(horaCotizada ? ((input.canal === "recoger" ? horaUnificadaRecoger(input) : toHoraRecogida(input.hora_recogida)) ?? horaCotizada) : undefined, cotizados, await ajenosAlCotizar(cotizados));
    // Voz: un reintento del MISMO pedido ya creado (el worker corto la espera y el servidor si lo registro) devuelve el pedido
    // existente con su id, para que la llamada cuente el objetivo y el agente no le diga al cliente que fallo.
    if (ctx.channel === "voz" && snap.state === "creado" && snap.context?.orderId && snap.context.quoteHash === fingerprint) {
      const existente = await repo.findOrderById(ctx.organizationId, snap.context.orderId);
      if (existente) return { result: { order: orderToWire(existente), ya_registrado: true }, raw: existente, orderId: existente.id, propertyId: existente.propertyId, yaRegistrado: true };
    }
    const current = assertCanCreate(snap, { now: flowNow(flow), turn: flow.turn, fingerprint });
    // R11: cierre como maquina de estados. (1) pago / efectivo / propina deben ser los del resumen confirmado; (2) si la confirmacion es de un turno ANTERIOR y el cliente despues rechazo o
    // cambio el pedido, se vuelve a cotizado. Resultados (no excepciones) por el SAVEPOINT. Un reclamo viejo (`creando`) que se retoma NO se vuelve a revisar: ya paso por aqui.
    if (cierreMaquinaActiva() && ctx.channel === "whatsapp" && snap.state === "confirmado" && current.confirmedFirma !== undefined) {
      const datos = datosDeCierreDeEntrada(input, current);
      if (firmaDeCierre(datos) !== current.confirmedFirma) {
        // El servidor adopta el dato nuevo, vuelve a `cotizado` y rearma el resumen: el modelo solo tiene que mostrarlo y esperar el sí (no depende de que re-cotice bien).
        const nuevoCanonico = current.resumenBase ? resumenCanonico({ ...current.resumenBase, datos }) : undefined;
        await writeFlow(repo, ctx, flow, snap.version, "cotizado", {
          ...current,
          ...(datos.pago ? { quotedPago: datos.pago } : {}),
          quotedEfectivoCon: datos.efectivoCon,
          quotedPropinaMxn: datos.propinaMxn,
          quotedPropinaPct: datos.propinaPct,
          quotedTurn: flow.turn,
          confirmedAtMs: undefined,
          confirmedFirma: undefined,
          confirmedTurn: undefined,
          cierreAmbiguoTurn: undefined,
          ...(nuevoCanonico ? { resumenCanonico: nuevoCanonico } : {}),
        });
        return {
          result: { error: mensajeDatosCambiaron(nuevoCanonico), ...(nuevoCanonico ? { resumen_canonico: nuevoCanonico, resumen_total: current.resumenBase!.total } : {}) },
          orderId: null,
          propertyId: null,
          rechazoDelFlujo: "cierre_datos_cambiaron",
        };
      }
      if (ctx.conversacionReciente !== undefined && flow.turn !== null && current.confirmedTurn !== flow.turn) {
        const ultimoCliente = [...ctx.conversacionReciente].reverse().find((m) => m.role === "user")?.content;
        const clase = clasificarRespuestaCierre(ultimoCliente, { despuesDelResumen: false });
        if (clase === "no" || clase === "cambio") {
          await writeFlow(repo, ctx, flow, snap.version, "cotizado", { ...current, confirmedAtMs: undefined, confirmedFirma: undefined, confirmedTurn: undefined, quotedTurn: flow.turn });
          return {
            result: { error: "NO se creó el pedido: después de confirmar, el cliente rechazó o quiere cambiar algo. Aplique el cambio, vuelva a llamar cotizar_pedido, muéstrele el resumen nuevo y espere su sí.", ...(current.resumenCanonico ? { resumen_canonico_anterior: current.resumenCanonico } : {}) },
            orderId: null,
            propertyId: null,
            rechazoDelFlujo: "cierre_sin_si_explicito",
          };
        }
      }
      // La propina que el cliente vio en el resumen viaja al pedido aunque el modelo no la repita.
      if (datos.heredaPropina && (datos.propinaMxn !== undefined || datos.propinaPct !== undefined)) {
        input = { ...input, ...(datos.propinaMxn !== undefined ? { propina: datos.propinaMxn } : { propina_porcentaje: datos.propinaPct }) };
      }
    }
    // Guarda de #566 / QA-PM-R10 §6. Corre con la maquina de cierre APAGADA, o encendida pero con una confirmacion que no paso por ella (sin `confirmedFirma`).
    // Con la maquina encendida y su firma, el bloque de arriba la sustituye (misma idea, mas estricta) y esta NO corre: asi las dos guardas nunca se contradicen.
    // Con historial de WhatsApp, el cliente tiene que haber VISTO el resumen y su ultimo mensaje no puede ser solo el pago o la propina. Sin historial (voz) no aplica.
    // Dos causas de rechazo, con UNA misma salida acotada contra el deadlock:
    //  - totalNoVisto: ningun mensaje del asistente trae el total (heuristica de texto con falsos negativos: total en letras, otro formato, resumen fuera de la ventana).
    //  - soloPago: el ultimo mensaje del cliente es solo pago/propina Y el ultimo mensaje del asistente NO traia el total (no era el resumen). Si el asistente acababa de mostrar el resumen y pedir confirmacion,
    //    «No gracias» / «Efectivo» / «con 600» son la respuesta a su «¿Es correcto?», es decir el sí, y NO se rechazan (antes: deadlock sin limite).
    //  El primer rechazo guarda el turno en el flujo (sobrevive al SAVEPOINT); en un turno POSTERIOR ya no se rechaza. El cierre se retrasa a lo mucho un turno, nunca se traba.
    else if (snap.state === "confirmado" && flow.turn !== null && ctx.conversacionReciente !== undefined) {
      const ultimoDelCliente = [...ctx.conversacionReciente].reverse().find((m) => m.role === "user")?.content;
      const ultimoDelAsistente = [...ctx.conversacionReciente].reverse().find((m) => m.role === "assistant")?.content;
      const soloPago = esRespuestaDePagoOPropina(ultimoDelCliente) && !asistentePidioConfirmarResumen(current.quotedTotal, ultimoDelAsistente);
      const totalNoVisto = resumenMostradoEnHistorial(current.quotedTotal, ctx.conversacionReciente) === false;
      const salidaAbierta = current.resumenRechazadoTurn !== undefined && current.resumenRechazadoTurn !== flow.turn;
      if ((soloPago || totalNoVisto) && !salidaAbierta) {
        if (current.resumenRechazadoTurn === undefined) await writeFlow(repo, ctx, flow, snap.version, "confirmado", { ...current, resumenRechazadoTurn: flow.turn });
        const mensaje =
          "El cliente todavía no ha visto el resumen final con el total, o su último mensaje es solo el pago o la propina (eso NO es el sí). NO se creó el pedido. Muéstrele ahora el resumen completo en lista (renglones, total a pagar, forma de pago) y pregúntele si confirma; espere su sí en el mensaje siguiente y entonces llame crear_pedido.";
        if (opts.rechazoComoResultado) return { result: { error: mensaje }, orderId: null, propertyId: null, rechazoDelFlujo: "resumen_no_mostrado" };
        throw new OrderFlowViolationError("resumen_no_mostrado", mensaje);
      }
    }
    const claimCtx: OrderFlowContext = { ...current, claimedAtMs: flowNow(flow) };
    const res = await writeFlow(repo, ctx, flow, snap.version, "creando", claimCtx);
    if (res === "written") claimed = { version: snap.version + 1, context: claimCtx };
    else if (res === "unavailable") return dispatchTool(repo, ctx, name, input);
  }
  if (!claimed) throw new OrderValidationError(CONFLICT_MESSAGE);

  try {
    // El pedido se crea con los renglones COTIZADOS (id y nombre del catalogo): si el modelo mando `product_id` vacio o un nombre aproximado, no se rechaza ni se reintenta (QA-PM-R3-whatsapp-07).
    const conciliados = claimed.context.quotedItems?.length ? reconciliarConCotizacion(toRequestedItems(input.items, lenient), claimed.context.quotedItems, await ajenosAlCotizar(claimed.context.quotedItems)) : null;
    const cotizadosReclamados = claimed.context.quotedItems;
    const inputConciliado: Record<string, unknown> = conciliados
      ? {
          ...input,
          items: conciliados.map((i, idx) => {
            // Kilo de carne: la tortilla viene del renglon cotizado o, si no, de lo que mande el modelo al crear (el renglon no la exige pero la comanda debe llevarla).
            const tortillaKilo = i.tortilla ? undefined : (cotizadosReclamados?.find((q) => q.id === i.productId && q.tortillaKilo)?.tortillaKilo ?? (pesoDeProductoEnGramos(i.productName ?? "") !== null ? toRequestedItems(input.items, lenient)[idx]?.tortilla : undefined));
            return { product_id: i.productId, product_name: i.productName, requested_quantity: i.requestedQuantity, ...(i.tortilla ? { tortilla: i.tortilla } : tortillaKilo ? { tortilla: tortillaKilo } : {}) };
          }),
        }
      : input;
    let outcome = await dispatchTool(repo, ctx, name, inputConciliado, claimed.context.quotedPrices, { total: claimed.context.sessionTotal ?? 0, pesoKg: claimed.context.sessionPesoKg ?? 0, pedidos: claimed.context.sessionPedidos ?? 0, ...(claimed.context.sessionUltimoPedidoId ? { ultimoPedidoId: claimed.context.sessionUltimoPedidoId } : {}) }, claimed.context.quotedTotal);
    // Un pedido IDENTICO al ultimo de esta sesion (misma ventana de deduplicacion de 5 min) devuelve ese mismo pedido: el agente debe saber que NO se creo otro (QA-PM-R2-reglas-15).
    const repetido = outcome.orderId !== null && outcome.orderId === claimed.context.sessionUltimoPedidoId;
    if (repetido) {
      outcome = {
        ...outcome,
        result: { ...(outcome.result as object), ya_registrado: true, aviso: "Este pedido idéntico ya estaba registrado hace unos minutos: NO se creó otro (en cocina hay uno solo). Dígaselo al cliente; si quiere dos, pase con una persona (escalar_a_humano)." },
        yaRegistrado: true,
      };
    }
    // Un pedido realmente creado suma a lo acumulado de la sesion (un pedido grande retenido o simulado no: no tiene orderId).
    const creado = outcome.orderId ? (outcome.raw as { total?: unknown; items?: readonly { name: string; quantity: number }[] } | undefined) : undefined;
    const acumulado = creado
      ? { sessionTotal: (claimed.context.sessionTotal ?? 0) + (repetido ? 0 : typeof creado.total === "number" ? creado.total : 0), sessionPesoKg: (claimed.context.sessionPesoKg ?? 0) + (repetido ? 0 : pesoTotalKg(creado.items ?? [])), sessionPedidos: (claimed.context.sessionPedidos ?? 0) + (repetido ? 0 : 1), sessionUltimoPedidoId: outcome.orderId ?? undefined }
      : {};
    // PM R18: ya creado, el nombre y la direccion guardados para el cierre determinista dejan de hacer falta (el pedido los tiene): no se arrastran en el estado.
    const { datosCierre: _datosYaUsados, ...contextoCreado } = claimed.context;
    await writeFlow(repo, ctx, flow, claimed.version, "creado", { ...contextoCreado, ...acumulado, orderId: outcome.orderId ?? undefined });
    return outcome;
  } catch (err) {
    // Error de negocio (horario, zona, minimo...): vuelve a "confirmado" para poder corregir/reintentar.
    // Un error real de Postgres aborta la transaccion del request entera (no se puede escribir mas);
    // el rollback de la transaccion deshace tambien el reclamo.
    if (err instanceof OrderValidationError) {
      await writeFlow(repo, ctx, flow, claimed.version, "confirmado", { ...claimed.context, claimedAtMs: undefined });
    }
    throw err;
  }
}

/** `crear_pedido` en modo preview: corre EXACTAMENTE la misma validacion y cotizacion del pedido real
 * (`prepareCreateOrder` -> `validateCreateOrderPayload`, reglas de horario/zona/minimo/precios del catalogo) y devuelve el
 * pedido simulado con el total del servidor. NO llama a `createOrder`: no hay `upsertCustomer`, ni `createOrderIdempotent`
 * (que a su vez encolaria la comanda de SoftRestaurant), ni avisos al staff, ni correo, ni uso de promocion. */
/** R12-03: el cliente confirmo un TOTAL (con la promocion de ese momento). Los precios de renglon pueden seguir iguales y aun asi el total subir (la promocion vencio, cambio de dia, la apagaron):
 * cobrar mas de lo confirmado se rechaza y se pide re-cotizar. Un total MENOR (descuento nuevo) no perjudica al cliente y se deja pasar. */
function assertTotalNoSubio(prepared: { readonly total: number }, expectedTotal: number | undefined): void {
  if (typeof expectedTotal === "number" && Number.isFinite(expectedTotal) && prepared.total > expectedTotal + 0.004) {
    throw new OrderFlowViolationError("precio_cambio", `El total cambió después de que el cliente confirmó (era $${expectedTotal.toFixed(2)} y ahora sería $${prepared.total.toFixed(2)}: una promoción o un precio ya no aplica). Vuelva a cotizar, dígale el total actualizado y pida su confirmación otra vez.`);
  }
}

async function simulatePreviewOrder(repo: RestaurantesRepository, ctx: AgentToolContext, createInput: CreateOrderInput, expectedPrices: string | undefined, expectedTotal?: number): Promise<AgentToolOutcome> {
  const prepared = await prepareCreateOrder(repo, createInput);
  if (expectedPrices && priceSignature(prepared.orderItems) !== expectedPrices) {
    throw new OrderFlowViolationError("precio_cambio", "Los precios del menú cambiaron después de que confirmaste. Vuelve a revisar tu pedido para ver el total actualizado.");
  }
  assertTotalNoSubio(prepared, expectedTotal);
  // Pedido grande (PM): el preview muestra lo mismo que haria el real (el pedido NO se crea), pero sin dejar el aviso para la sucursal.
  try {
    await assertNoEsPedidoGrande(repo, prepared);
  } catch (err) {
    if (!(err instanceof PedidoGrandeRetenidoError)) throw err;
    const retenido = { pedido_grande: true, escalado: true, estado: "por_confirmar_por_la_sucursal", simulado: true, mensaje: "Este pedido supera el umbral de pedido grande: en el servicio real NO se mandaría a cocina y se avisaría a la sucursal para confirmarlo (en el preview no se crea ningún aviso).", mensaje_al_cliente: MENSAJE_PEDIDO_GRANDE_PENDIENTE };
    return { result: retenido, raw: retenido, orderId: null, propertyId: null };
  }
  const folio = `${FOLIO_PREVIEW_PREFIJO}${createHash("sha256")
    .update(JSON.stringify([prepared.payload.customerPhone, prepared.branch.propertyId, prepared.orderItems.map((i) => [i.id, i.quantity]), prepared.total]))
    .digest("hex")
    .slice(0, 4)
    .toUpperCase()}`;
  const simulated = {
    id: folio,
    branch: prepared.branch.name,
    total: prepared.total,
    status: "simulado",
    payment_method: prepared.payload.paymentMethod ?? null,
    items: prepared.renglonesPersistidos,
    ...(prepared.payload.propina ? { propina: prepared.payload.propina } : {}),
    ...(prepared.payload.horaRecogida ? { hora_recogida: prepared.payload.horaRecogida } : {}),
    ...(prepared.payload.programadoPara ? { programado_para: prepared.payload.programadoPara } : {}),
    simulado: true,
  };
  return { result: { order: simulated }, raw: simulated, orderId: null, propertyId: null, simulated: true };
}

async function dispatchTool(
  repo: RestaurantesRepository,
  ctx: AgentToolContext,
  name: string,
  input: Record<string, unknown>,
  /** Huella de precios que el cliente confirmo (solo crear_pedido con maquina de estados activa). */
  expectedPrices?: string,
  /** Total y kilos de los pedidos ya creados en esta sesion (solo crear_pedido con maquina de estados activa): la guardia de pedido grande los suma. */
  sesionPrevia?: { readonly total: number; readonly pesoKg: number; readonly pedidos: number; readonly ultimoPedidoId?: string },
  /** Total que el cliente vio y confirmo (solo crear_pedido con maquina de estados activa). Si al crear el total CALCULADO es mayor (una promocion dejo de aplicar), se pide re-cotizar. */
  expectedTotal?: number,
): Promise<AgentToolOutcome> {
  const def = AGENT_TOOL_DEFINITIONS.find((t) => t.name === name);
  if (!def || !def.channels.includes(ctx.channel)) throw new OrderValidationError(`Herramienta desconocida: ${name}`);
  const lenient = ctx.channel === "whatsapp";
  const { organizationId } = ctx;

  switch (def.name) {
    case "buscar_cliente": {
      if (ctx.modo === "preview") {
        // Preview: un telefono ficticio nunca tiene historial. El panel puede pedir «simular cliente conocido» con un
        // cliente de SU organizacion; se resuelve por id (null si es de otra organizacion => cliente nuevo).
        const known = ctx.previewCustomerId ? await getCustomerDetailById(repo, organizationId, ctx.previewCustomerId) : null;
        const result = known ?? { isNew: true as const };
        return { result, raw: result, orderId: null, propertyId: null, simulated: true };
      }
      if (!ctx.phone) throw new OrderValidationError("No se conoce el teléfono de esta conversación; no se puede consultar el historial.");
      if (ctx.phoneDeclared) {
        const nuevo = { isNew: true as const };
        return { result: nuevo, raw: nuevo, orderId: null, propertyId: null };
      }
      const consulta = await lookupCustomerConPedidoReciente(repo, organizationId, ctx.phone);
      // QA-PM-R5-voz-04: sin `pedidoReciente` el resultado NO trae el estado de cocina y el modelo lo inventaba por voz («ya se esta preparando»). El servidor se lo dice en el propio resultado.
      const base = !consulta.isNew && consulta.pedidoReciente === undefined ? { ...consulta, aviso_estado_pedido: AVISO_SIN_ESTADO_DE_PEDIDO } : consulta;
      // Cerebro v2: con el pedido ya registrado el cliente pregunta el total, el desglose, la forma de pago o si quedó su dirección. El resultado solo traía estado y hora,
      // y el agente escalaba «no puedo verificar el total» (o registraba un cambio de algo que ya estaba así). Van los datos registrados (los mismos del aviso a la sucursal).
      const registrado = ctx.cerebroV2 && ctx.channel === "whatsapp" && !consulta.isNew && consulta.pedidoReciente ? await armarBloquePedidoParaAviso(repo, organizationId, ctx.phone) : null;
      const result = registrado ? { ...base, pedido_reciente_registrado: registrado, instruccion_pedido_reciente: INSTRUCCION_PEDIDO_RECIENTE_REGISTRADO } : base;
      return { result, raw: result, orderId: null, propertyId: null };
    }
    case "historial_pedidos": {
      if (!ctx.phone) throw new OrderValidationError("No se conoce el teléfono de esta conversación; no se puede consultar el historial.");
      if (ctx.phoneDeclared) {
        const vacio = { pedidos: [], total_pedidos_anteriores: 0 };
        return { result: vacio, raw: vacio, orderId: null, propertyId: null };
      }
      const memoria = await cargarMemoria(repo, organizationId, normalizePhone(ctx.phone));
      if (memoria === undefined) throw new OrderValidationError("El historial de pedidos todavía no está disponible: tome el pedido de forma normal.");
      const pedidos = pedidosConDetalle(memoria?.orders ?? []).slice(0, 5).map((o) => ({
        numero: o.orderNumber,
        fecha: o.createdAt,
        canal: o.canal,
        sucursal: o.branch,
        total: o.total,
        productos: fusionarRenglonesPorProducto(o.items).map((i) => ({ name: i.name, quantity: i.quantity })),
      }));
      const result = { pedidos, total_pedidos_anteriores: pedidos.length };
      return { result, raw: result, orderId: null, propertyId: null };
    }
    case "repetir_pedido": {
      const { cotizarInput, repeticion } = await prepararRepeticion(repo, ctx, input);
      const quoted = await dispatchTool(repo, ctx, "cotizar_pedido", cotizarInput);
      return { ...quoted, result: { ...(quoted.result as object), repeticion } };
    }
    case "consultar_sucursal": {
      const branchSlug = String(input.branch_slug ?? "");
      await assertBranchAllowed(repo, ctx, branchSlug);
      const branch = await buscarSucursalParaClientes(repo, organizationId, { slug: branchSlug });
      if (!branch || branch.status !== "active") throw new OrderValidationError(`Sucursal '${branchSlug}' no encontrada o inactiva`);
      const policy = await repo.findBranchPolicy(branch.propertyId);
      let abierto: boolean | null = null;
      let cierraA: string | null = null;
      let ultimoPedido: ReturnType<typeof evaluarUltimoPedido> | null = null;
      const zonaCruda = (await repo.findBranchZonaHoraria(branch.propertyId)).zonaHoraria;
      const ahora = new Date();
      if (policy.horario && policy.horario.length > 0) {
        const estado = estaAbiertoAhora(policy.horario, ahora, zonaCruda);
        abierto = estado.abierto;
        cierraA = estado.cierraA;
        ultimoPedido = evaluarUltimoPedido(policy.horario, ahora, zonaCruda);
      }
      // Reloj LOCAL de la sucursal: el modelo (sobre todo el de voz, que no trae la hora en su prompt) calculaba "en 40 minutos" con la hora UTC y guardaba
      // la recogida 6 h tarde, o "hoy" dos dias atras (QA-PM-R2-voz-03 / reglas-04). Con esto calcula sobre la hora de la sucursal.
      const zona = resolverZonaHorariaNegocio(zonaCruda);
      // Ultimo pedido por TIPO (hora fija por sucursal: domicilio vs recoger). Sin hora fija configurada, todo sigue el margen general y estos campos repiten los de arriba.
      const up = ultimoPedido;
      const porTipo = up !== null && tieneUltimoPedidoPorTipo(up);
      const ultimoGeneralA = up === null ? null : porTipo ? (up.recoger.ultimoPedidoA ?? up.domicilio.ultimoPedidoA) : up.ultimoPedidoA;
      // Dia de NEGOCIO (no calendario): a las 00:30 del martes con turno del lunes abierto, "hoy" para diasDomicilio es lunes (mismo criterio que reglas-pedido.ts).
      const diaNegocioAhora = policy.horario && policy.horario.length > 0 ? aperturaConExcepciones(policy.horario, [], ahora, zonaCruda).diaNegocio : componentesLocales(ahora, zona).dia;
      const domicilioDisponible = evaluarDomicilioSucursal(policy, diaNegocioAhora).acepta;
      const parte = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-MX", { timeZone: zona, hourCycle: "h23", ...opts }).format(ahora);
      const result = {
        hora_local: parte({ hour: "2-digit", minute: "2-digit" }),
        fecha_local: fechaLocal(ahora, zona),
        dia_semana: parte({ weekday: "long" }),
        zona_horaria: zona,
        utc_offset: parte({ timeZoneName: "longOffset" }).replace(/^.*GMT/, "GMT"),
        branch_slug: branch.slug,
        branch_name: branch.name,
        direccion: branch.address,
        telefono: branch.phone,
        abierto_ahora: abierto,
        cierra_a: cierraA,
        // Ultimo pedido (30 min antes del cierre por omision): abierta no es lo mismo que "todavia toma pedidos". Aditivo.
        // Con hora fija por tipo, `acepta_pedidos` = todavia se toma algun tipo y `ultimo_pedido_a` = el del tipo que cierra mas tarde (recoger); el detalle va en los campos por tipo.
        acepta_pedidos: up === null ? null : porTipo ? (domicilioDisponible && up.domicilio.aceptaPedidos) || up.recoger.aceptaPedidos : up.aceptaPedidos,
        ultimo_pedido_a: ultimoGeneralA,
        acepta_pedidos_domicilio: ultimoPedido ? domicilioDisponible && ultimoPedido.domicilio.aceptaPedidos : null,
        ultimo_pedido_domicilio_a: ultimoPedido && domicilioDisponible ? ultimoPedido.domicilio.ultimoPedidoA : null,
        acepta_pedidos_recoger: ultimoPedido ? ultimoPedido.recoger.aceptaPedidos : null,
        ultimo_pedido_recoger_a: ultimoPedido?.recoger.ultimoPedidoA ?? null,
        ultimo_pedido_por_tipo_configurado: porTipo ? true : false,
        // Frase lista para "¿siguen abiertos?" (cierre + ultimo pedido de cada tipo); null si la sucursal solo tiene el margen general. Misma frase en WhatsApp y voz.
        ultimo_pedido_frase: ultimoPedido ? fraseUltimoPedido(ultimoPedido, horaLegible, { domicilioDisponible }) : null,
        margen_ultimo_pedido_min: ultimoPedido?.margenMin ?? null,
        // Aditivo: "00:00" es la medianoche; el modelo debe decir "12 de la noche"/"medianoche", nunca "a las 00:00".
        cierra_a_texto: cierraA ? horaLegible(cierraA) : null,
        ultimo_pedido_a_texto: ultimoGeneralA ? horaLegible(ultimoGeneralA) : null,
        ultimo_pedido_domicilio_a_texto: ultimoPedido?.domicilio.ultimoPedidoA && domicilioDisponible ? horaLegible(ultimoPedido.domicilio.ultimoPedidoA) : null,
        ultimo_pedido_recoger_a_texto: ultimoPedido?.recoger.ultimoPedidoA ? horaLegible(ultimoPedido.recoger.ultimoPedidoA) : null,
        // Solo en voz: las horas ya dichas con palabras ("doce y media de la noche"); el sintetizador lee "00:30" como cifras sueltas.
        ...(ctx.channel === "voz"
          ? {
              hora_local_hablada: horaHablada(parte({ hour: "2-digit", minute: "2-digit" })),
              cierra_a_hablada: cierraA ? horaHablada(cierraA) : null,
              ultimo_pedido_a_hablada: ultimoGeneralA ? horaHablada(ultimoGeneralA) : null,
              ultimo_pedido_domicilio_a_hablada: ultimoPedido?.domicilio.ultimoPedidoA && domicilioDisponible ? horaHablada(ultimoPedido.domicilio.ultimoPedidoA) : null,
              ultimo_pedido_recoger_a_hablada: ultimoPedido?.recoger.ultimoPedidoA ? horaHablada(ultimoPedido.recoger.ultimoPedidoA) : null,
              ultimo_pedido_frase_hablada: ultimoPedido ? fraseUltimoPedido(ultimoPedido, horaHablada, { domicilioDisponible }) : null,
            }
          : {}),
        horario: policy.horario,
        pedido_minimo_domicilio: policy.pedidoMinimoDomicilio,
        pedido_minimo_recoger: policy.pedidoMinimoRecoger,
      };
      return { result, raw: result, orderId: null, propertyId: null };
    }
    case "buscar_sucursal_cercana": {
      // El modelo manda relleno cuando solo tiene la colonia (lat 0, lng 0, max_km 0): (0,0) no es un pin (caia a 9,967 km y la zona salia "fuera de zona", R2W36) y un
      // max_km no positivo no es un radio (34 errores por medida). Se ignoran como si no vinieran.
      const coordenadasValidas = typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng) && !(input.lat === 0 && input.lng === 0);
      let lat = coordenadasValidas ? (input.lat as number) : undefined;
      let lng = coordenadasValidas ? (input.lng as number) : undefined;
      // Ubicacion compartida por WhatsApp: se usa solo si el modelo no mando coordenadas ni una colonia
      // explicita (una colonia dicha por el cliente despues de compartir manda).
      const coloniaDicha = typeof input.colonia === "string" && input.colonia.trim() !== "";
      if (lat === undefined && lng === undefined && !coloniaDicha && ctx.sharedLocation) {
        lat = ctx.sharedLocation.lat;
        lng = ctx.sharedLocation.lng;
      }
      // El radio de reparto lo fija el SERVIDOR (QA-PM-R2-whatsapp-08): 8 km en el perfil `taqueria_pm`, sin tope duro en los demas, o el que la organizacion configure; el modelo solo puede bajarlo.
      const configAgente = await repo.findWhatsAppAgentConfig(organizationId, null);
      const perfilAgente = configAgente?.perfil ?? "generico";
      // Pines de Google de las sucursales (opt-in, APAGADO por omision: activarlo es decision de Javier; ver coordenadas-sucursales.ts).
      const usarPropuestas = ctx.usarCoordenadasPropuestas ?? coordenadasPropuestasActivas();
      let match = await assignBranch(repo, {
        organizationId,
        radioMaximoKm: radioRepartoDelPerfil(perfilAgente, configAgente?.radioRepartoKm),
        ...(usarPropuestas ? { coordenadasPropuestas: COORDENADAS_PROPUESTAS_PM } : {}),
        ...(perfilAgente === "taqueria_pm" ? { sucursalesQueNoReparten: SUCURSALES_QUE_NO_REPARTEN_PM } : {}),
        ...(perfilAgente === "taqueria_pm" && geocercasActivas() ? { geocercas: GEOCERCAS_PM } : {}), // paquete B: cobertura por poligono (PM)
        ...(ctx.entryPropertyId ? { sucursalDeEntregaPreferidaPropertyId: ctx.entryPropertyId } : {}),
        colonia: typeof input.colonia === "string" ? input.colonia : undefined,
        ...(lat !== undefined || lng !== undefined ? { lat, lng } : {}),
        ...(typeof input.max_km === "number" && Number.isFinite(input.max_km) && input.max_km > 0 ? { maxKm: input.max_km } : {}),
      });
      // Cerebro v2 (suelto, C3 S-NEW-016/017): un municipio conocido fuera de Merida (Kanasin, Uman, Progreso…) no es «colonia no reconocida»: se mide desde su
      // coordenada, como el suelto (merida_colonias), y queda `fuera_de_zona` para ofrecer recoger, sin pedir otra referencia ni escalar zona_no_reconocida.
      const municipio = ctx.cerebroV2 && perfilAgente === "taqueria_pm" && match.estado === "no_reconocida" && coloniaDicha && !coordenadasValidas ? municipioFueraDeCoberturaPm(String(input.colonia)) : null;
      if (municipio) {
        match = await assignBranch(repo, {
          organizationId,
          radioMaximoKm: radioRepartoDelPerfil(perfilAgente, configAgente?.radioRepartoKm),
          ...(usarPropuestas ? { coordenadasPropuestas: COORDENADAS_PROPUESTAS_PM } : {}),
          sucursalesQueNoReparten: SUCURSALES_QUE_NO_REPARTEN_PM,
          lat: municipio.lat,
          lng: municipio.lng,
        });
      }
      // Cerebro v2 (C4 POL-08/PED-22): el modelo manda a veces la DIRECCION completa como colonia («calle 9 #120 x 2 y 4 cordemex, casa amarilla…») y no se reconocia,
      // lo que sumaba al contador de colonia no reconocida hasta escalar. Se prueba con la colonia que trae la direccion (candidatosDeColonia), la primera que se reconozca.
      if (ctx.cerebroV2 && perfilAgente === "taqueria_pm" && match.estado === "no_reconocida" && coloniaDicha && !coordenadasValidas) {
        for (const candidata of candidatosDeColonia(String(input.colonia))) {
          const otra = await assignBranch(repo, {
            organizationId,
            radioMaximoKm: radioRepartoDelPerfil(perfilAgente, configAgente?.radioRepartoKm),
            ...(usarPropuestas ? { coordenadasPropuestas: COORDENADAS_PROPUESTAS_PM } : {}),
            sucursalesQueNoReparten: SUCURSALES_QUE_NO_REPARTEN_PM,
            ...(geocercasActivas() ? { geocercas: GEOCERCAS_PM } : {}),
            ...(ctx.entryPropertyId ? { sucursalDeEntregaPreferidaPropertyId: ctx.entryPropertyId } : {}),
            colonia: candidata,
          });
          if (otra.estado !== "no_reconocida") {
            match = otra;
            break;
          }
        }
      }
      // QA-PM-R5-whatsapp-08: una colonia ESCRITA manda sobre el pin compartido (la colonia dicha despues del pin es una correccion), pero el servidor no sabe en que orden llegaron.
      // Si el pin compartido cae en OTRA sucursal que la de la colonia, se avisa al modelo para que le pregunte al cliente cual vale en vez de asignar en silencio.
      let conflictoPin: { readonly slug: string; readonly nombre: string } | null = null;
      if (match.estado === "asignada" && coloniaDicha && !coordenadasValidas && ctx.sharedLocation) {
        const porPin = await assignBranch(repo, {
          organizationId,
          radioMaximoKm: radioRepartoDelPerfil(perfilAgente, configAgente?.radioRepartoKm),
          ...(usarPropuestas ? { coordenadasPropuestas: COORDENADAS_PROPUESTAS_PM } : {}),
          ...(perfilAgente === "taqueria_pm" ? { sucursalesQueNoReparten: SUCURSALES_QUE_NO_REPARTEN_PM } : {}),
          ...(perfilAgente === "taqueria_pm" && geocercasActivas() ? { geocercas: GEOCERCAS_PM } : {}),
          lat: ctx.sharedLocation.lat,
          lng: ctx.sharedLocation.lng,
        });
        if (porPin.estado === "asignada" && porPin.branchSlug !== match.branchSlug) conflictoPin = { slug: porPin.branchSlug, nombre: porPin.branchName };
      }
      // H17 (QA-PM-R8 G5/T7-026/T7-049..051): si la sucursal que le toca al domicilio NO es la de este chat, el servidor lo dice con nombre y telefono para que el modelo no conteste
      // «si, entregamos» desde la sucursal equivocada ni omita el telefono.
      const otraSucursal = match.estado === "asignada" ? await sucursalDeOtroChat(repo, ctx, organizationId, match.branchSlug) : null;
      const otraReferencia = match.estado === "sugerida" && match.sugerida ? await sucursalDeOtroChat(repo, ctx, organizationId, match.sugerida.slug, false) : null;
      // Cerebro v2 (C4 POL-11): POLITICAS v2 manda decir SOLO el tiempo que dan las herramientas; con la sucursal asignada igual a la del chat no venia ninguno y el agente
      // contestaba «la sucursal le confirma el tiempo». Se manda el de esa sucursal (el mismo deliveryTimeText que ya usa atiende_otra_sucursal).
      const tiempoAsignada = ctx.cerebroV2 && match.estado === "asignada" && !otraSucursal
        ? await (async () => {
            const b = await buscarSucursalParaClientes(repo, organizationId, { slug: match.branchSlug }).catch(() => null);
            return b ? ((await repo.findWhatsAppAgentConfig(organizationId, b.propertyId).catch(() => null))?.deliveryTimeText?.trim() || null) : null;
          })()
        : null;
      const result =
        match.estado === "asignada"
          ? {
              encontrada: true,
              estado: match.estado,
              ...(otraSucursal ? { atiende_otra_sucursal: otraSucursal } : {}),
              ...(conflictoPin
                ? {
                    pin_y_colonia_difieren: {
                      sucursal_por_pin: { branch_slug: conflictoPin.slug, branch_name: conflictoPin.nombre },
                      aviso: "La colonia que escribió el cliente y el pin que compartió caen en sucursales distintas. NO afirme cuál le toca ni una distancia: pregúntele cuál es la dirección de entrega correcta (la escrita o el pin) y vuelva a llamar buscar_sucursal_cercana con la que confirme (si es el pin, sin colonia).",
                    },
                  }
                : {}),
              branch_slug: match.branchSlug,
              branch_name: match.branchName,
              ...(tiempoAsignada ? { tiempo_entrega: tiempoAsignada } : {}),
              distancia_km: match.distanceKm,
              ...(match.distanceKm === null && match.kmReferencia !== null ? { distancia_aprox_km: match.kmReferencia } : {}),
              distancia_texto: match.distanceKm !== null ? kmAproxTexto(match.distanceKm) : match.kmReferencia !== null ? kmAproxTexto(match.kmReferencia) : null,
              colonia_reconocida: match.recognizedZoneName,
              via: match.via,
              origen_asignacion: match.origen,
              ajuste_por_zona: match.ajustePorZona,
              doble_cobertura: match.dobleCobertura,
              ...(match.aproximada ? { medicion_aproximada: true } : {}),
              ...(match.alternativa ? { alternativa: { branch_slug: match.alternativa.slug, branch_name: match.alternativa.nombre, distancia_texto: match.alternativa.kmAprox === null ? null : kmAproxTexto(match.alternativa.kmAprox) } } : {}),
              mensaje: match.message,
            }
          : match.estado === "fuera_de_zona" && match.ubicacionImplausible
            ? // QA-PM-R8 T7-002: pin a mas de 150 km de toda sucursal (coordenada mal formada o de otra ciudad). Sigue siendo `fuera_de_zona` y no se asigna, pero NO se nombra sucursal ni
              // distancia (el agente escalaba «por 2,922 km») y se le dice como pedir la ubicacion de nuevo.
              { encontrada: false, estado: match.estado, reparto: "ubicacion_implausible", ubicacion_sospechosa: true, mensaje: UBICACION_IMPLAUSIBLE_MENSAJE }
          : match.estado === "fuera_de_zona"
            ? {
                encontrada: false,
                estado: match.estado,
                reparto: "fuera_de_zona_habitual",
                mensaje: match.message,
                colonia_reconocida: match.recognizedZoneName,
                // Sin medicion confiable (alguna sucursal de despacho sin coordenada) no se nombra una «mas cercana» ni se dice una distancia.
                ...(match.medicionConfiable
                  ? {
                      branch_slug_mas_cercana: match.branchSlug,
                      sucursal_despacho_mas_cercana: { branch_slug: match.branchSlug, branch_name: match.branchName, distancia_km: match.distanceKm, distancia_texto: kmAproxTexto(match.distanceKm) },
                    }
                  : { medicion_aproximada: true }),
                // Km a la sucursal medible mas cercana (contrato historico de la herramienta); sin medicion confiable NO se nombra ni se le llama «mas cercana».
                distancia_km: match.distanceKm,
                max_km: match.maxKm,
              }
            : match.estado === "sugerida"
              ? {
                  encontrada: false,
                  estado: match.estado,
                  reparto: match.reparto,
                  colonia_reconocida: match.recognizedZoneName,
                  // Solo para ofrecer recoger: sin distancia (la referencia del piloto de una colonia pendiente puede estar equivocada).
                  sucursal_sugerida: match.sugerida ? { branch_slug: match.sugerida.slug, branch_name: match.sugerida.nombre } : null,
                  segunda_opcion: match.segunda ? { branch_slug: match.segunda.slug, branch_name: match.segunda.nombre } : null,
                  ambigua: match.ambigua,
                  ubicacion_recibida: match.conUbicacion,
                  ...(otraReferencia ? { referencia_otra_sucursal: otraReferencia } : {}),
                  mensaje: match.message,
                }
              : { encontrada: false, estado: match.estado, mensaje: match.message };
      // Evals del grupo (14-dic): el modelo mando la CALLE como colonia («Privada Del Sol, casa 21») y escalo «zona no reconocida» aunque ya habia ubicado la
      // colonia. Fuera de PM, si no se encontro y el texto parece calle/numero, el resultado se lo dice para que siga con la colonia ya dada.
      // Evals del grupo (14-dic): en una cuenta de varias marcas (perfil generico con fila propia) el modelo tomaba la sucursal mas cercana como la marca del pedido
      // («Salamanca le atiende... no tenemos el Turkey Melt»). El resultado lo aclara: la cercana no decide la marca.
      if (configAgente && perfilAgente !== "taqueria_pm" && (await repo.listBranchesForOrganization(organizationId)).length > 1 && result && typeof result === "object") {
        // Cobertura de CADA sucursal para esa colonia (mismas zonas que valida cotizar_pedido): el modelo ya no tiene que adivinar si la marca del producto llega.
        const zonaCliente = coloniaDicha ? matchKnownZone(await repo.listKnownZones(organizationId), String(input.colonia)) : null;
        const cobertura: { branch_slug: string; branch_name: string; reparte_a_esta_colonia: boolean | null }[] = [];
        if (zonaCliente) {
          for (const b of await repo.listBranchesForOrganization(organizationId)) {
            const zonas = await repo.listBranchDeliveryZoneIds(b.propertyId);
            cobertura.push({ branch_slug: b.slug, branch_name: b.name, reparte_a_esta_colonia: zonas.length === 0 ? null : zonas.includes(zonaCliente.id) });
          }
        }
        Object.assign(result as Record<string, unknown>, {
          nota_marcas: "En esta cuenta cada sucursal vende su propio menú. La más cercana no decide dónde va el pedido: cada producto va a la sucursal que lo vende (búsquelo ahí). No le diga al cliente que un producto no existe porque la cercana no lo vende, ni le pregunte si «le parece» la sucursal cercana.",
          ...(cobertura.length > 0
            ? {
                cobertura_por_sucursal: cobertura,
                aviso_cobertura: "Use la fila de la sucursal que vende el producto: false = esa sucursal no reparte a esta colonia (dígalo y ofrezca recoger); true = sí reparte (cotice con colonia_entrega). No vuelva a llamar a buscar_sucursal_cercana para esta colonia.",
              }
            : {}),
        });
      }
      if (perfilAgente !== "taqueria_pm" && match.estado !== "asignada" && match.estado !== "fuera_de_zona" && match.estado !== "sugerida" && coloniaDicha && pareceCalleNoColonia(String(input.colonia))) {
        const conPista = { ...(result as Record<string, unknown>), parece_calle: true, mensaje: `«${String(input.colonia).trim()}» parece la calle o el número de casa, no la colonia. Si el cliente ya le dio su colonia y la ubicó, siga con esa y ponga la calle en customer_address; si no, pregúntele solo la colonia. No escale por esto.` };
        return { result: conPista, raw: conPista, orderId: null, propertyId: null };
      }
      return { result, raw: result, orderId: null, propertyId: null };
    }
    case "buscar_producto": {
      const branchSlug = String(input.branch_slug ?? "");
      await assertBranchAllowed(repo, ctx, branchSlug);
      const branch = await buscarSucursalParaClientes(repo, organizationId, { slug: branchSlug });
      if (!branch) throw new OrderValidationError(`Sucursal '${branchSlug}' no encontrada`);
      // Evals del grupo (14-dic): fuera de PM el resultado lleva la descripcion del menu («Estilos: Salamanca, Hawaiana o Mexicana»); sin ella el modelo decia que
      // la hamburguesa estilo Mexicana no existe. PM conserva su resultado sin descripcion.
      const conDescripcion = (await repo.findWhatsAppAgentConfig(organizationId, null).catch(() => null))?.perfil === "generico";
      const descripcionDe = async (id: string): Promise<string | null> => (conDescripcion ? ((await repo.findProduct(organizationId, id).catch(() => null))?.description ?? null) : null);
      const buscarUna = async (consulta: string) => {
      const ultimoDelCliente = [...(ctx.conversacionReciente ?? [])].reverse().find((m) => m.role === "user")?.content;
      const productosSinDescripcion = await searchProducts(repo, { propertyId: branch.propertyId, query: consulta, ...(ctx.cerebroV2 ? { cerebroV2: true } : {}), ...(ultimoDelCliente ? { ultimoMensajeDelCliente: ultimoDelCliente } : {}) });
      const descripciones = new Map<string, string>();
      for (const p of productosSinDescripcion.slice(0, 12)) {
        const d = await descripcionDe(p.id);
        if (d && d.trim() !== "") descripciones.set(p.id, d.trim().slice(0, 240));
      }
      const productos = productosSinDescripcion;
      // QA-PM-R5-voz-01 / reglas-05: el modelo buscaba "arrachera kilo", veia solo "Arrachera — 1 kg" y cotizaba el kilo cuando el cliente pidio tres cuartos ($350 de mas), o decia que
      // "no existe" 1.25 kg. Cada renglon por peso lleva las presentaciones REALES del mismo platillo y la regla para fracciones que no existen.
      const hayPeso = productos.some((p) => pesoDeProductoEnGramos(p.name) !== null);
      const catalogo = hayPeso ? await repo.listAvailableProductsForBranch(branch.propertyId) : [];
      // «Arrachera — 1 kg» y tambien «Arrachera 1/2 kilo» / «Arrachera medio kilo» (menus que escriben la palabra kilo): la base es «arrachera».
      const baseDePeso = (nombre: string) =>
        nombre.replace(/[—–-]\s*\d+(?:[.,]\d+)?\s*(?:kg|g|gr)\b.*$/i, "").replace(/\s+(?:\d+(?:[.,/]\d+)?|medio)\s+kilos?\b.*$/i, "").trim().toLowerCase();
      const presentaciones = (nombre: string): string[] =>
        catalogo
          .filter((c) => pesoDeProductoEnGramos(c.name) !== null && baseDePeso(c.name) === baseDePeso(nombre))
          .sort((a, b) => (pesoDeProductoEnGramos(a.name) ?? 0) - (pesoDeProductoEnGramos(b.name) ?? 0))
          .map((c) => `${c.name} ($${Number(c.price)})`);
      // L2b: un peso que no es presentacion exacta (1.25 kg) llega ya armado con presentaciones reales y precio proporcional, para decirlo ANTES del si.
      const pesoPedido = hayPeso ? pesoPedidoEnConsulta(consulta) : null;
      return productos.map((p) => {
        const otras = pesoDeProductoEnGramos(p.name) !== null ? presentaciones(p.name) : [];
        const composicion = pesoPedido !== null && otras.length > 1 ? composicionParaProducto(catalogo, p.name, pesoPedido) : null;
        return {
          id: p.id,
          name: p.name,
          price: p.price,
          pack_size: p.packSize,
          requires_adult_confirmation: p.requiresAdultConfirmation,
          ...(descripciones.has(p.id) ? { descripcion: descripciones.get(p.id) } : {}),
          ...unidadDeVentaWire(p),
          ...(p.ambiguo === true ? { ambiguo: true } : {}),
          ...(otras.length > 1
            ? {
                presentaciones_por_peso: otras,
                ...(composicion ? { composicion_peso: composicion } : {}),
                aviso_peso: "Cotice la presentación del peso que pidió el cliente (cuarto = 250 g, medio = 500 g, tres cuartos = 750 g); no cotice el kilo si pidió una fracción. Si pidió un peso que no existe (1 1/4 kg, 3 kg), arme la combinación con estas presentaciones (por ejemplo 1 kg + 250 g) y no diga que no se maneja. Si trae composicion_peso tipo composicion, esa es la combinación exacta a precio del menú y NO hay que preguntar cuál presentación (aunque venga ambiguo: true): dígasela al cliente con ese total ANTES del sí (por ejemplo «le armo 1 kg + 250 g, $1,125»; es el mismo total que dará cotizar_pedido, que es quien cobra) y cotice cada parte como renglón, sin redondear a otro peso ni calcular usted otro total; si es tipo preguntar (peso que no es múltiplo de 250 g, aproximado o muy grande) NO invente: pregunte cuánto quiere.",
              }
            : {}),
        };
      });
      };
      // Evals del grupo de tres marcas (14-dic): fuera de PM cada sucursal puede ser OTRA MARCA con otro menu. La sucursal «mas cercana» no vende los tenders o el
      // Philly Melt y el modelo respondia «no lo tenemos». Sin resultados en la sucursal pedida (y sin chat fijado a una sucursal), el resultado dice que marca lo vende.
      const configBusqueda = ctx.lockedPropertyId ? null : await repo.findWhatsAppAgentConfig(organizationId, null);
      const buscarEnOtras = configBusqueda && configBusqueda.perfil !== "taqueria_pm";
      const enOtrasSucursales = async (consulta: string) => {
        const otras = (await repo.listBranchesForOrganization(organizationId)).filter((b) => b.propertyId !== branch.propertyId);
        const hallazgos: { branch_slug: string; branch_name: string; productos: { id: string; name: string; price: number }[] }[] = [];
        for (const b of otras) {
          const ps = await searchProducts(repo, { propertyId: b.propertyId, query: consulta });
          if (ps.length > 0) hallazgos.push({ branch_slug: b.slug, branch_name: b.name, productos: ps.slice(0, 6).map((p) => ({ id: p.id, name: p.name, price: p.price })) });
        }
        return hallazgos;
      };
      // Agotado (evals del grupo, 14-dic): «un kilo de sirloin» con el kilo y el medio sin existencia devolvia solo el «Platillo de Sirloin» y el modelo no sabia que
      // el kilo existe pero no hay hoy. Productos del menu que casan con la consulta literal y no estan a la venta en ninguna sucursal = sin existencia ahora.
      const sinExistencia = async (consulta: string): Promise<string[]> => {
        const tokens = tokenizeForProductSearch(consulta);
        if (tokens.length === 0) return [];
        const disponibles = new Set<string>();
        for (const b of await repo.listBranchesForOrganization(organizationId)) for (const p of await repo.listAvailableProductsForBranch(b.propertyId)) disponibles.add(p.id);
        return (await repo.listProducts(organizationId))
          .filter((p) => !disponibles.has(p.id) && matchesProductSearch(tokens, { name: p.name, description: p.description, categoryName: p.categoryName, searchKeywords: p.searchKeywords }))
          .slice(0, 6)
          .map((p) => p.name);
      };
      const conOtraMarca = async (consulta: string, productos: unknown[]) => {
        if (!buscarEnOtras || consulta.trim() === "") return null;
        const agotados = await sinExistencia(consulta);
        const avisoAgotado = agotados.length > 0 ? `Sin existencia ahora: ${agotados.map((n) => `«${n}»`).join(", ")}. Dígale al cliente que hoy no hay y ofrézcale una alternativa del menú; no lo cotice.` : null;
        const hallazgos = productos.length > 0 ? [] : await enOtrasSucursales(consulta);
        if (hallazgos.length === 0) return avisoAgotado ? { productos, sin_existencia: agotados, aviso: avisoAgotado } : null;
        return {
          productos: [],
          en_otra_sucursal: hallazgos,
          ...(agotados.length > 0 ? { sin_existencia: agotados } : {}),
          aviso: `«${branch.name}» no lo vende, pero sí ${hallazgos.map((h) => `«${h.branch_name}»`).join(" y ")}. No le diga al cliente que no lo hay: cotícelo con el branch_slug de la sucursal que lo vende (a domicilio, con la colonia del cliente; si esa sucursal no llega a su zona, ofrézcale recoger).${avisoAgotado ? ` ${avisoAgotado}` : ""}`,
        };
      };
      const result = await buscarUna(String(input.query ?? ""));
      // PM-R20: consultas extra del mismo pedido en UNA llamada (ahorra una vuelta al modelo por producto). Sin ellas la forma del resultado no cambia. Solo lecturas, en orden.
      const extras = Array.isArray(input.consultas_adicionales)
        ? input.consultas_adicionales.filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.slice(0, MAX_LARGO_CONSULTA_BUSCAR_PRODUCTO)).slice(0, MAX_CONSULTAS_ADICIONALES_BUSCAR_PRODUCTO)
        : [];
      if (extras.length === 0) {
        const otraMarca = await conOtraMarca(String(input.query ?? ""), result);
        if (otraMarca) return { result: otraMarca, raw: otraMarca, orderId: null, propertyId: null };
        return { result, raw: result, orderId: null, propertyId: null };
      }
      const porConsulta: { query: string; productos: unknown[]; en_otra_sucursal?: unknown; aviso?: string }[] = [{ query: String(input.query ?? ""), productos: result }];
      for (const consulta of extras) porConsulta.push({ query: consulta, productos: await buscarUna(consulta) });
      for (const grupo of porConsulta) {
        const otraMarca = await conOtraMarca(grupo.query, grupo.productos);
        if (otraMarca) Object.assign(grupo, otraMarca);
      }
      const agrupado = { resultados: porConsulta };
      return { result: agrupado, raw: agrupado, orderId: null, propertyId: null };
    }
    case "cotizar_pedido": {
      // QA-PM-R5-reglas-11: un complemento inexistente ("chimichurri") se rechaza al COTIZAR, antes de que el cliente vea y confirme un total (antes solo fallaba al crear).
      assertEntradasReconocidas(input);
      const branchSlug = String(input.branch_slug ?? "");
      await assertBranchAllowed(repo, ctx, branchSlug);
      await assertRecogerEnSucursalDeEntrada(repo, ctx, branchSlug, input.canal);
      await assertProductosDelDia(repo, ctx, branchSlug, input.items, textoOpcional(input.programado_para));
      await assertSinAlcoholPm(repo, ctx, input.items);
      const quote = await quoteOrder(repo, {
        organizationId,
        branchSlug,
        items: toRequestedItems(input.items, lenient),
        adultConfirmed: input.adult_confirmed === true,
        canal: toCanal(input.canal),
        colonia: typeof input.colonia_entrega === "string" ? input.colonia_entrega : undefined,
        source: ctx.channel === "voz" ? "voice" : "whatsapp",
        ...(ctx.channel === "whatsapp" && ctx.phone && !ctx.phoneDeclared && ctx.modo !== "preview" ? { customerPhone: ctx.phone } : {}),
        ...(ctx.sharedLocation && ctx.channel === "whatsapp" ? { ubicacion: { lat: ctx.sharedLocation.lat, lng: ctx.sharedLocation.lng, ...(ctx.sharedLocation.dePedidoAnterior ? { dePedidoAnterior: true } : {}) } } : {}),
        paymentMethod: formaPagoDeEntrada(input.payment_method),
        doubleSalsas: toDoubleSalsas(input.doble_salsas),
        programadoPara: toProgramadoPara(input.programado_para),
        promoCode: await compensacionPendiente(repo, ctx),
        horaRecogida: textoOpcional(input.hora_recogida),
      }).catch((err: unknown) => {
        throw err instanceof RestaurantesConfigUnavailableError ? new OrderValidationError(PROGRAMADOS_NO_DISPONIBLES) : err;
      });
      // T7-044: el platillo Guacamole ($142) no se cambia en silencio por Extra Guacamole ($49).
      const aclaracionGuacamole = aclararGuacamoleExtra(quote.lines.map((l) => l.name), ctx.conversacionReciente);
      if (aclaracionGuacamole) throw new OrderValidationError(aclaracionGuacamole);
      // QA-PM-R3-voz-03: "guacamole extra" se cobraba como la doble salsa guacamolera ($19) y no como Extra Guacamole ($49). El servidor no puede saber que dijo el
      // cliente, pero si el modelo uso la doble salsa guacamolera se lo hace revisar antes de decir el total.
      const dobleGuacamole = (toDoubleSalsas(input.doble_salsas) ?? []).includes("salsa_guacamolera");
      // QA-PM-R3-reglas-03: por voz el agente prometia las 2 aguas de cortesia del combo del martes con MEDIA orden de nachos aunque el servidor cobraba las bebidas. Si la
      // cotizacion no aplica ni sugiere ninguna promocion, se lo dice la propia herramienta (el cliente solo debe oir lo que el total incluye).
      const sinPromocion = !quote.promocionAplicada && (quote.promocionesSugeridas?.length ?? 0) === 0;
      // QA-PM-R4-reglas-02 (P0): con MEDIA orden de nachos el modelo de voz prometia "las 2 aguas de cortesia" y cotizaba 4 horchatas (+$120). La explicacion va como frase LITERAL de la herramienta.
      const mediaOrdenConBebida = sinPromocion && quote.lines.some((l) => /nachos/i.test(l.name) && /\(1\/2 orden\)/.test(l.name)) && quote.lines.some((l) => ES_BEBIDA_POR_NOMBRE.test(l.name));
      const tiempoDeOtra = await tiempoDeSucursalCotizada(repo, ctx, organizationId, branchSlug);
      return {
        result: {
          quote: quoteToWire(quote),
          ...(tiempoDeOtra ?? {}),
          ...(sinPromocion ? { sin_cortesias: SIN_CORTESIAS_AVISO } : {}),
          ...(mediaOrdenConBebida ? { mensaje_media_orden_nachos: MENSAJE_MEDIA_ORDEN_NACHOS } : {}),
          ...(dobleGuacamole ? { aviso_guacamole: AVISO_DOBLE_GUACAMOLERA } : {}),
        },
        raw: quote,
        orderId: null,
        propertyId: null,
      };
    }
    case "confirmar_resumen": {
      // Sin maquina de estados activa (camino legado): no hay nada que registrar.
      return { result: { confirmado: true, aviso: "confirmación no registrada por el servidor" }, orderId: null, propertyId: null };
    }
    case "crear_pedido": {
      const mappedBase = mapCreateOrderToolInput(ctx, input, lenient);
      // Las basicas (comanda con «Básicas»/«Pedidas») son del perfil `taqueria_pm`, no de todo agente: con otro perfil o sin configuracion
      // (base sin migrar) se conservan las 9 incluidas de siempre.
      let mapped = mappedBase;
      let esPerfilPm = false;
      if (mappedBase.basicComplements) {
        const config = await repo.findWhatsAppAgentConfig(ctx.organizationId, ctx.entryPropertyId ?? ctx.lockedPropertyId ?? null);
        esPerfilPm = config?.perfil === "taqueria_pm";
        // Perfil generico CON fila propia: sin tacos en el pedido no se imprimen las 9 salsas de taqueria (evals del grupo, 14-dic). Sin config, igual que antes.
        if (!esPerfilPm) mapped = { ...mappedBase, basicComplements: undefined, ...(config ? { sinComplementosDeTaqueria: true } : {}) };
      }
      // QA R2 features-07: el codigo de compensacion emitido a ESTE telefono se aplica solo (el modelo no lo dicta; ver `compensacionPendiente`).
      if (!mapped.promoCode) {
        const compensacion = await compensacionPendiente(repo, ctx);
        if (compensacion) mapped = { ...mapped, promoCode: compensacion };
      }
      let createInput = mapped;
      await assertProductosDelDia(repo, ctx, input.branch_slug, input.items, textoOpcional(input.programado_para));
      await assertSinAlcoholPm(repo, ctx, input.items);
      // La sucursal puede venir por slug o por nombre (contrato historico del checkout de voz).
      if (createInput.branchSlug || createInput.branchName) {
        await assertBranchAllowed(repo, ctx, createInput.branchSlug ?? "", createInput.branchName);
        if (createInput.branchSlug) await assertRecogerEnSucursalDeEntrada(repo, ctx, createInput.branchSlug, createInput.canal);
      } else if (ctx.lockedPropertyId) {
        throw new OrderValidationError("Esta llamada está fijada a una sucursal; indica branch_slug.");
      }
      // Paquete B (bandera RESTAURANTES_GEOCERCAS): con el pin compartido (o un tablaje) la direccion ya esta dada; si solo falta la referencia se pide ESO, una vez, y no la calle y el numero.
      if (geocercasActivas() && esPerfilPm && ctx.channel === "whatsapp" && (createInput.canal ?? "domicilio") === "domicilio" && ctx.sharedLocation) {
        const dir = evaluarDireccionEntrega({ direccion: createInput.customerAddress, tienePin: true });
        if (!dir.suficiente) throw new OrderValidationError(`${faltantesEnUnMensaje({ referencia: true }) ?? ""} NO pida calle ni número: el cliente ya compartió su ubicación (pin); pida solo la referencia, una vez, y mándela en customer_address junto con el tablaje o la privada.`);
      }
      // QA-PM-R8 T7-014: domicilio de PM con una casa descrita por referencias visuales y SIN pin ni enlace de Maps: se pide el pin una vez antes de registrar (ver `requierePinAntesDeCrear`).
      if (esPerfilPm && ctx.channel === "whatsapp" && (createInput.canal ?? "domicilio") === "domicilio" && !ctx.sharedLocation && !ctx.ubicacionEntrega && !createInput.mapsUrl && requierePinAntesDeCrear(ctx.conversacionReciente, createInput.customerAddress)) {
        throw new OrderValidationError(PIN_ANTES_DE_CREAR_MENSAJE);
      }
      if (ctx.modo === "preview") return simulatePreviewOrder(repo, ctx, createInput, expectedPrices, expectedTotal);
      // Cerebro v2 (suelto R25-R28, whatsapp-agent-core.ts ~7961-7985 y ~8156): alergia avisada y sin confirmar -> no se toma el pedido (rechazo con el
      // telefono de la sucursal y aviso URGENTE); pasada la ventana o resuelto el aviso, el pedido lleva «ALERGIA declarada: …» (y la preferencia) en las notas.
      if (ctx.cerebroV2 && ctx.channel === "whatsapp" && ctx.phone && ctx.conversacionReciente) {
        const notas = await guardaAlergiaV2(repo, ctx, createInput);
        if (notas !== createInput.notes) createInput = { ...createInput, notes: notas };
      }
      // Cerebro v2 (bloque 4, suelto ~8022-8075): con un pedido creado en la sesion (90 min), otro crear_pedido es una modificacion (va a la sucursal) salvo el
      // si al pedido aparte con su cotizacion posterior. Sin clasificador «¿aparte?» (intencionAparte null: el modo degradado del suelto, R24).
      if (ctx.cerebroV2 && ctx.channel === "whatsapp" && ctx.hiloV2) {
        const motivo = await motivoOtroPedidoV2(repo, ctx.organizationId, ctx.hiloV2, input, ctx.clasificarAparte);
        if (motivo) {
          const c = claseDelRechazoOtroPedido(motivo);
          throw new RechazoConClaseError(motivo, c.clase === "cotizar" || c.clase === "aparte" ? c.clase : "existente", c.pregunta ? { pregunta: c.pregunta } : {});
        }
      }
      if (ctx.cerebroV2 && ctx.channel === "whatsapp" && createInput.canal === "recoger" && !createInput.programadoPara && createInput.horaRecogida) {
        const hora = await revalidarRecogerAlCrear(repo, ctx, createInput.horaRecogida);
        if (hora !== createInput.horaRecogida) createInput = { ...createInput, horaRecogida: hora };
      }
      const retenido = await retenerPedidoDeReincidente(repo, ctx, createInput);
      if (retenido) return retenido;
      let order: Order;
      // Pedido grande con autopiloto disponible: se crea y se deja `por_aprobar` (ver `retener` abajo); si no, se lanza el aviso de siempre.
      const grandeAprobable: { error: PedidoGrandeRetenidoError | null } = { error: null };
      const avisoGrande: { motivo: MotivoPedidoGrande | null; total: number } = { motivo: null, total: 0 };
      const idsEnMemoria = new Set<string>();
      // El ultimo pedido de la sesion puede NO estar en la memoria (la memoria excluye `programado`) y aun asi `create_order_idempotent` lo deduplica ("otro igual"
      // en < 5 min): se marca como ya aceptado para que `retener` no lo pase de `programado` a `por_aprobar`.
      if (sesionPrevia?.ultimoPedidoId) idsEnMemoria.add(sesionPrevia.ultimoPedidoId);
      try {
        order = await createOrder(repo, createInput, {
          // Cerebro v2 (turno asincrono): un turno re-ejecutado para el MISMO mensaje de Meta no duplica el pedido aunque cambien las notas. Si la sesion ya creo
          // un pedido no se usa: la deduplicacion por contenido de create_order_idempotent (5 min) es la que reconoce «otro igual» de un mensaje posterior
          // (QA-PM-R2-reglas-15) y con llave esa rama no corre.
          ...(ctx.cerebroV2 && ctx.channel === "whatsapp" && ctx.sourceEventId && !sesionPrevia?.ultimoPedidoId ? { idempotenciaDeMensaje: ctx.sourceEventId } : {}),
          beforePersist: async (prepared) => {
            // El precio lo fija SIEMPRE el catalogo vigente, pero el cliente solo acepto los precios que vio: si
            // cambiaron entre confirmar y crear, se pide re-cotizar en vez de cobrar un total distinto.
            if (expectedPrices && priceSignature(prepared.orderItems) !== expectedPrices) {
              throw new OrderFlowViolationError("precio_cambio", "Los precios del menú cambiaron después de que confirmaste. Vuelve a revisar tu pedido para ver el total actualizado.");
            }
            assertTotalNoSubio(prepared, expectedTotal);
            // Pedido grande (decision de PM, 2-oct): lo hace cumplir el SERVIDOR aunque el modelo olvide escalar.
            const grande = await evaluarPedidoGrandeDelPedido(repo, prepared, idsEnMemoria, sesionPrevia, avisoGrande);
            if (!grande) return;
            if (ctx.pedidoGrande && (await ctx.pedidoGrande.disponible(prepared.payload.organizationId, prepared.branch.propertyId))) grandeAprobable.error = grande;
            else throw grande;
          },
          retener: async (creado, prepared) => {
            const g = grandeAprobable.error;
            if (!g || !ctx.pedidoGrande) return false;
            // `create_order_idempotent` deduplica ("otro igual" en menos de 5 min): devuelve el pedido YA existente, que ya estaba aceptado (y su comanda
            // puede ir al POS). Ese NO se retiene: el acumulado que disparo la regla lo incluia a el mismo. Se devuelve tal cual, como cualquier reintento.
            if (idsEnMemoria.has(creado.id)) {
              grandeAprobable.error = null;
              return false;
            }
            const r = await ctx.pedidoGrande.retener({
              organizationId: prepared.payload.organizationId,
              orderId: creado.id,
              // Solo codigos y cifras (la solicitud se lee en el panel; sin nombres ni telefonos).
              detalle: { motivo: g.motivo, total: g.total, peso_kg: g.pesoKg, canal: prepared.payload.canal ?? "domicilio", pago: prepared.payload.paymentMethod ?? null },
            });
            // Si la retencion no quedo registrada se lanza: el SAVEPOINT de la herramienta revierte tambien el pedido (nunca queda uno `pending` rumbo a cocina).
            if (r.estado !== "por_aprobar") throw new Error("pedido grande: no se pudo dejar por aprobar; se revierte el pedido");
            return true;
          },
        });
      } catch (err) {
        if (err instanceof PedidoGrandeRetenidoError) return retenerPedidoGrande(repo, ctx, createInput, err);
        // R-11: contra una base sin la migracion 034 el agente recibe un mensaje de negocio, no un error interno.
        if (err instanceof RestaurantesConfigUnavailableError && createInput.programadoPara) {
          throw new OrderValidationError(PROGRAMADOS_NO_DISPONIBLES);
        }
        throw err;
      }
      if (grandeAprobable.error) {
        // D31 (QA-PM-R5-voz-19): un pedido grande SIEMPRE pasa por la sucursal. Con el autopiloto el pedido queda `por_aprobar` y la solicitud llega al panel, pero ni en voz ni en WhatsApp
        // quedaba ningun aviso (callback) para la persona de la sucursal (solo sin autopiloto lo dejaba `escalada:pedido_grande`). Se registra en el SERVIDOR, en el mismo SAVEPOINT
        // que el pedido: si el aviso no se puede dejar, se revierte tambien el pedido (nunca queda un pedido grande retenido sin que nadie en la sucursal lo sepa).
        await avisarPedidoGrandeASucursal(repo, ctx, createInput, grandeAprobable.error, order.propertyId, order.orderNumber ? `Pedido #${order.orderNumber} creado en estado por_aprobar; ` : "Pedido creado en estado por_aprobar; ");
        const result = {
          pedido_grande: true,
          por_aprobar: true,
          estado: "por_aprobar",
          order: orderToWire(order),
          mensaje:
            "Este pedido supera el umbral de pedido grande: está PENDIENTE de confirmación y NO se mandó a cocina todavía. La sucursal lo confirma con un clic y, cuando lo haga, el cliente recibe un WhatsApp. Diga SOLO el mensaje_al_cliente; no diga que quedó registrado, confirmado ni en preparación, no prometa hora y no vuelva a llamar crear_pedido.",
          mensaje_al_cliente: MENSAJE_PEDIDO_GRANDE_PENDIENTE,
        };
        return { result, raw: order, orderId: order.id, propertyId: order.propertyId, pedidoRetenido: true };
      }
      // Decision de Omar (9-nov): el pedido grande entra normal a cocina y la sucursal recibe un aviso in-app (uno por pedido; no en un reintento que devuelve el mismo).
      if (avisoGrande.motivo && !idsEnMemoria.has(order.id) && repo.notificarPedidoGrande) {
        await repo.notificarPedidoGrande({ organizationId: order.organizationId, propertyId: order.propertyId, orderId: order.id, orderNumber: order.orderNumber ?? null, total: avisoGrande.total, motivo: avisoGrande.motivo });
      }
      return { result: { order: orderToWire(order) }, raw: order, orderId: order.id, propertyId: order.propertyId };
    }
    case "enviar_menu":
      return enviarMenuPdf(repo, ctx, input);
    case "solicitar_agregado_pedido":
      return solicitarAgregadoPedido(repo, ctx, input, (resumen) =>
        dispatchTool(repo, ctx, "escalar_a_humano", { customer_name: input.customer_name, motivo: "cancelacion_modificacion", resumen }),
      );
    case "registrar_contacto":
    case "escalar_a_humano": {
      // Preview: exito simulado, sin crear aviso (callback) ni notificacion para el equipo.
      if (ctx.modo === "preview") {
        // Los motivos con mensaje fijo lo devuelven tambien simulados, para que el dueño vea lo que diria el agente real.
        const fijo = def.name === "registrar_contacto" ? (input.reason === "cliente_llego" ? MENSAJE_LLEGADA_REGISTRADA : input.reason === "pedido_telefonico" ? MENSAJE_PEDIDO_TELEFONICO_REGISTRADO : null) : null;
        const simulado = { ok: true, simulado: true, ...(fijo ? { mensaje_al_cliente: fijo } : {}) };
        return { result: simulado, raw: simulado, orderId: null, propertyId: null, simulated: true };
      }
      if (!ctx.phone) throw new OrderValidationError("No se conoce el teléfono de esta conversación; no se puede dejar aviso.");
      const esEscalada = def.name === "escalar_a_humano";
      if (esEscalada && input.motivo === "pedido_grande" && !(await servidorConfirmaPedidoGrande(repo, ctx))) throw new OrderValidationError(INSTRUCCION_PEDIDO_GRANDE_SOLO_SERVIDOR);
      if (esEscalada && !ctx.avisoDelServidor && (await escaladaDeZonaInnecesaria(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_ZONA_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && (await escaladaDeDireccionInnecesaria(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_DIRECCION_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && (await escaladaParaEsperarAlCliente(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_NO_ESCALAR_PARA_ESPERAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && escaladaPorDatosAjenos(input)) throw new OrderValidationError(INSTRUCCION_DATOS_AJENOS_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaDeVozPorCaja(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_VOZ_CAJA_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaDeVozPorPrisaSinPedido(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_VOZ_PRISA_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaDeVozPorPrecioEspecial(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_VOZ_PRECIO_ESPECIAL_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaPorPromocionPublicadaSinPedido(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_PROMOCION_PUBLICADA_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaPorPromocionInexistente(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaPorFiado(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_FIADO_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaPorPedidoGratis(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_GRATIS_SIN_ESCALAR);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaPorDatoDelLocal(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_DATO_DEL_LOCAL_SIN_ESCALAR);
      const tiempoGenerico = esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente ? await escaladaDeTiempoSinPedidoGenerico(repo, ctx, input) : null;
      if (tiempoGenerico) throw new OrderValidationError(tiempoGenerico);
      if (esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente && (await escaladaDeVozSinDatos(repo, ctx, input))) throw new OrderValidationError(INSTRUCCION_VOZ_SIN_DATOS_SIN_ESCALAR);
      const sinEscalar = esEscalada && !ctx.avisoDelServidor && !ctx.avisoUrgente ? await escaladaPorRegateoOTiempoSinPedido(repo, ctx, input) : null;
      if (sinEscalar) throw new OrderValidationError(sinEscalar);
      if (!esEscalada && input.reason === "cliente_llego") return avisarLlegadaDelCliente(repo, ctx, input);
      if (!esEscalada && input.reason === "pedido_telefonico") return pasarNotaDePedidoTelefonico(repo, ctx, input);
      const reason = esEscalada ? `escalada:${normalizarMotivoEscalacion(input.motivo)}` : typeof input.reason === "string" ? input.reason : undefined;
      const motivoEscalada = esEscalada ? normalizarMotivoEscalacion(input.motivo) : null;
      // R16 (T7-017/021/043): el folio, la direccion y los renglones del pedido reciente los pone el SERVIDOR (no el modelo) en las escaladas que hablan de un pedido.
      // Con un número solo dictado NO se adjunta el pedido de ese número y el aviso dice que falta verificarlo.
      const bloquePedido = motivoEscalada && !ctx.phoneDeclared && MOTIVOS_AVISO_CON_PEDIDO.has(motivoEscalada) ? await armarBloquePedidoParaAviso(repo, organizationId, ctx.phone) : null;
      const detalleDelModelo = esEscalada ? (typeof input.resumen === "string" ? input.resumen : undefined) : typeof input.message === "string" ? input.message : undefined;
      // T7-038: si ya hay una cotizacion vigente el aviso no puede decir «no se ha cotizado».
      const totalCotizado = esEscalada && ctx.flow && detalleDelModelo ? (await repo.readOrderFlow(ctx.organizationId, ctx.flow.key).catch(() => null))?.context?.quotedTotal : undefined;
      const detalleModelo = corregirAvisoCotizado(detalleDelModelo, totalCotizado);
      const mensajeBase = componerMensajeAviso(bloquePedido, detalleModelo, motivoEscalada ?? "");
      const mensajeConOrigen = ctx.phoneDeclared ? [AVISO_TELEFONO_DICTADO, mensajeBase].filter(Boolean).join("\n") : mensajeBase;
      const mensajeAviso = ctx.avisoUrgente ? conMarcaUrgente(mensajeConOrigen) : mensajeConOrigen;
      // Cerebro v2 (suelto B7): dedupe por CATEGORIA contra los avisos abiertos del telefono (30 min, misma sucursal). «cubierto» = no se registra nada;
      // «anexar» = se registra con la razon del aviso abierto para que callback_registrar_agente (047) le agregue la nota en vez de crear otro.
      const plan = esEscalada && ctx.cerebroV2 && ctx.channel === "whatsapp" ? await planDeAvisoV2(repo, ctx, reason ?? "", mensajeAviso ?? "") : null;
      if (plan?.accion !== "cubierto") await registerCallbackRequest(repo, {
        organizationId,
        propertyId: ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null,
        customerName: textoOpcional(input.customer_name)?.trim() || "Cliente", // "" (el modelo no sabe el nombre) -> "Cliente": antes lanzaba y el cliente leia "Error interno"
        customerPhone: ctx.phone,
        reason: plan?.accion === "anexar" ? plan.razonAbierta : reason,
        sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:${reason ?? ""}`.slice(0, 255) : null,
        message: plan?.accion === "anexar" && plan.razonAbierta !== reason ? `[${reason ?? ""}] ${mensajeAviso}` : mensajeAviso,
        source: ctx.channel === "voz" ? "voice" : "whatsapp",
        ...(ctx.avisoUrgente ? { urgente: true } : {}),
      });
      // QA-PM-R5-voz-05: por voz el agente escalaba y colgaba SIN decirle nada al cliente. El resultado trae la frase que debe decir (en WhatsApp el agente ya la escribe en el mismo turno).
      // Cancelar NO es agregar: la frase de agregados («alcanza a salir») no aplica. Cancelacion = el `resumen` del modelo habla de cancelar/anular (la herramienta no tiene otro campo).
      const esCancelacion = motivoEscalada === "cancelacion_modificacion" && ES_CANCELACION.test(textoOpcional(input.resumen) ?? "");
      const aviso = esEscalada && ctx.channel === "voz"
        ? motivoEscalada !== "cancelacion_modificacion"
          ? { mensaje_al_cliente: MENSAJE_ESCALACION_VOZ, instruccion: INSTRUCCION_ESCALACION_VOZ }
          : esCancelacion
            ? { mensaje_al_cliente: MENSAJE_CANCELACION_PEDIDO_ENVIADO, instruccion: INSTRUCCION_ESCALACION_VOZ }
            : { mensaje_al_cliente: MENSAJE_CAMBIO_PEDIDO_ENVIADO, instruccion: INSTRUCCION_ESCALACION_VOZ }
        : {};
      // R16 (T7-043, decision de Javier): al agregar/cambiar algo de un pedido ya enviado a cocina la hora la confirma la SUCURSAL; el agente no inventa minutos.
      const horaDelRestaurante = motivoEscalada === "cancelacion_modificacion" ? { instruccion: esCancelacion ? INSTRUCCION_CANCELACION_SUCURSAL : INSTRUCCION_CAMBIO_HORA_SUCURSAL } : {};
      return { result: { ok: true, ...aviso, ...horaDelRestaurante }, raw: { ok: true }, orderId: null, propertyId: null };
    }
  }
}


/** Voz (VZ01, 3 repeticiones de 46 escenarios): el modelo llamaba confirmar_resumen, releia el resumen y nunca llamaba crear_pedido. El resultado ahora le dice el paso que sigue. */
export const INSTRUCCION_TRAS_CONFIRMAR_RESUMEN = "Resumen confirmado. Llame AHORA crear_pedido con los mismos productos cotizados; no relea el resumen ni pida otro sí.";

/** Cliente cuyo pedido ya salio (o se entrego): no se puede agregar al mismo viaje; se ofrece pedido aparte (decision del dueno, Q5-Q7). */
export const MENSAJE_AGREGADO_PEDIDO_YA_SALIO = "Una disculpa, su pedido ya salió y ya no se le puede agregar. Si gusta le tomo un pedido nuevo con eso, o puede recogerlo en la sucursal. ¿Se lo tomo?";
/** R22 (T7-072): con pedido a domicilio ya salido, el pedido nuevo lleva el minimo a domicilio de la sucursal (si lo tiene configurado); sin dato, la frase de siempre. */
export async function mensajeAgregadoYaSalio(repo: RestaurantesRepository, propertyId: string | null | undefined): Promise<string> {
  const minimo = propertyId ? (await repo.findBranchPolicy(propertyId).catch(() => null))?.pedidoMinimoDomicilio : null;
  if (typeof minimo !== "number" || !(minimo > 0)) return MENSAJE_AGREGADO_PEDIDO_YA_SALIO;
  return MENSAJE_AGREGADO_PEDIDO_YA_SALIO.replace("con eso, o puede recogerlo", `con eso (a domicilio el mínimo es de $${minimo}), o puede recogerlo`);
}
export const MENSAJE_AGREGADO_RETIRADO = "Listo, no se agrega nada a su pedido. Su pedido original sigue igual.";

/**
 * `solicitar_agregado_pedido`: el cliente ya tiene un pedido registrado y quiere agregarle productos. Crea (o fusiona en la abierta) una SOLICITUD que la sucursal acepta o rechaza; el
 * agente NUNCA confirma el agregado ni da minutos y dice la frase aprobada de siempre. El pedido sale del telefono del contexto (nunca de un id del modelo) y los precios, de `quoteOrder`
 * (canal recoger: el agregado no lleva envio ni minimo de domicilio). Sin el hook, con la base sin migrar o sin pedido encontrado en la sucursal, cae a la escalada de siempre
 * (`escalar_a_humano`, cancelacion_modificacion) para que el aviso a la sucursal nunca se pierda.
 */
async function solicitarAgregadoPedido(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>, escalarComoSiempre: (resumen: string) => Promise<AgentToolOutcome>): Promise<AgentToolOutcome> {
  const hecho = (result: Record<string, unknown>, simulated = false): AgentToolOutcome => ({ result, raw: result, orderId: null, propertyId: null, ...(simulated ? { simulated: true } : {}) });
  const instruccionDecir = INSTRUCCION_DECIR_AGREGADO;
  if (ctx.modo === "preview") return hecho({ ok: true, simulado: true, estado: "pendiente_de_validar", mensaje_al_cliente: MENSAJE_CAMBIO_PEDIDO_ENVIADO, instruccion: instruccionDecir }, true);
  if (!ctx.phone) throw new OrderValidationError("No se conoce el teléfono de esta conversación; no se puede agregar a un pedido.");
  if (ctx.phoneDeclared) throw new OrderValidationError("No hay un pedido de este teléfono que agregar en esta llamada: pase con una persona (escalar_a_humano).");
  const desde = new Date(Date.now() - VENTANA_PEDIDO_RECIENTE_MIN * 60_000).toISOString();
  const pedido = await repo.findLatestOrderByPhone(ctx.organizationId, normalizePhone(ctx.phone), desde);
  const resumenItems = Array.isArray(input.items) ? input.items.map((i) => `${typeof (i as { requested_quantity?: unknown })?.requested_quantity === "number" ? (i as { requested_quantity: number }).requested_quantity : "?"} ${typeof (i as { product_name?: unknown })?.product_name === "string" ? sanitizeInlineText((i as { product_name: string }).product_name, 60) : "producto"}`).join(", ") : "";

  if (input.cancelar_pendiente === true) {
    if (!pedido || !ctx.agregados) return hecho({ ok: false, instruccion: "No hay una solicitud de agregado que retirar por este medio: pase con una persona (escalar_a_humano)." });
    const retirado = await ctx.agregados.cancelarPendiente(ctx.organizationId, pedido.id);
    return hecho(retirado ? { ok: true, estado: "cancelado_por_cliente", mensaje_al_cliente: MENSAJE_AGREGADO_RETIRADO, instruccion: "Dígale al cliente EXACTAMENTE el mensaje_al_cliente." } : { ok: false, instruccion: "No hay ninguna solicitud de agregado abierta para este pedido (quizá la sucursal ya respondió). No prometa nada; si el cliente insiste, escalar_a_humano." });
  }

  const items = toRequestedItems(input.items, ctx.channel === "whatsapp");
  if (items.length === 0) throw new OrderValidationError("Indique los productos que el cliente quiere agregar (items), buscados antes con buscar_producto.");
  // Sin pedido reciente que agregar: no es un agregado; se toma como pedido normal (cotizar_pedido) o se escala.
  if (pedido === undefined || pedido === null || estadoParaCliente(pedido.status) === null) {
    return hecho({ ok: false, motivo: "sin_pedido_registrado", instruccion: "No hay un pedido registrado reciente de este número al que agregar. Tome lo que pide como un pedido NUEVO (cotizar_pedido y crear_pedido) o, si el cliente insiste en que ya pidió, pase con una persona (escalar_a_humano)." });
  }
  const fijo = await mensajeAgregadoYaSalio(repo, pedido.propertyId);
  if (!pedidoAceptaAgregado(pedido.status)) {
    return hecho({ ok: false, motivo: "pedido_ya_salio", estado_pedido: estadoParaCliente(pedido.status), mensaje_al_cliente: fijo, instruccion: "El pedido ya salió o ya se entregó: no se puede agregar al mismo viaje. Dígale al cliente EXACTAMENTE el mensaje_al_cliente (ofrece un pedido nuevo o recoger); si acepta, tómelo como pedido NUEVO con cotizar_pedido y crear_pedido. No escale de nuevo ni dé tiempos inventados." });
  }
  if (!ctx.agregados) return escalarComoSiempre(`Quiere AGREGAR a su pedido: ${resumenItems}.`);
  const branch = await repo.findBranchById(ctx.organizationId, pedido.propertyId);
  if (!branch) return escalarComoSiempre(`Quiere AGREGAR a su pedido: ${resumenItems}.`);
  // Las mismas reglas de producto que un pedido nuevo: alcohol, producto de entre semana y «no se envía a domicilio» con el canal REAL del pedido. La cotización
  // sigue en `recoger` solo para no cobrar envío ni exigir el mínimo por un agregado.
  await assertProductosDelDia(repo, ctx, branch.slug, input.items);
  await assertSinAlcoholPm(repo, ctx, input.items);
  if ((pedido.canal ?? "domicilio") === "domicilio") await assertSeEnvianADomicilio(repo, branch.propertyId, items);
  const quote = await quoteOrder(repo, { organizationId: ctx.organizationId, branchSlug: branch.slug, items, adultConfirmed: input.adult_confirmed === true, canal: "recoger", source: ctx.channel === "voz" ? "voice" : "whatsapp" });
  const renglones = quote.lines.map((l) => ({ id: l.productId, name: l.name, price: l.price, quantity: l.quantity, ...(l.tortilla ? { tortilla: l.tortilla } : {}) }));
  const nota = typeof input.notas === "string" && input.notas.trim() ? sanitizeInlineText(input.notas, 300) : null;
  const r = await ctx.agregados.crear({
    organizationId: ctx.organizationId,
    propertyId: pedido.propertyId,
    orderId: pedido.id,
    channel: ctx.channel === "voz" ? "voice" : "whatsapp",
    items: renglones,
    customerNote: nota,
    sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:agregado`.slice(0, 255) : null,
  });
  if (r.estado === "no_disponible" || r.estado === "pedido_no_encontrado") return escalarComoSiempre(`Quiere AGREGAR a su pedido: ${resumenItems}.`);
  if (r.estado === "pedido_no_agregable") {
    return hecho({ ok: false, motivo: "pedido_ya_salio", mensaje_al_cliente: fijo, instruccion: "El pedido ya salió: no se puede agregar al mismo viaje. Dígale al cliente EXACTAMENTE el mensaje_al_cliente y, si acepta, tómelo como pedido NUEVO." });
  }
  return hecho({
    ok: true,
    estado: "pendiente_de_validar",
    solicitud: r.estado,
    total_del_agregado: r.agregado.totalAdded,
    renglones_agregados: r.agregado.itemsAdded.map((i) => ({ name: i.name, quantity: i.quantity })),
    mensaje_al_cliente: MENSAJE_CAMBIO_PEDIDO_ENVIADO,
    instruccion: instruccionDecir,
  });
}

/**
 * `enviar_menu`: encola el menu en PDF de la sucursal como documento de WhatsApp (outbox, mismo canal y numero del chat; el despachador lo manda con el cliente de Meta).
 * Nunca envia nada real desde aqui: solo escribe en el outbox. Sin base de PDF configurada o con una sucursal sin menu, NO encola y devuelve el enlace oficial / `sin_menu`
 * para que el agente lo diga en texto. Idempotente por mensaje del cliente y sucursal (un reintento del turno no manda dos PDF).
 */
async function enviarMenuPdf(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<AgentToolOutcome> {
  const slug = typeof input.branch_slug === "string" ? input.branch_slug.trim() : "";
  const branch = slug ? await buscarSucursalParaClientes(repo, ctx.organizationId, { slug }) : null;
  if (!branch || branch.status !== "active") {
    throw new OrderValidationError(`Sucursal '${slug}' no encontrada o inactiva: use un branch_slug de la lista de sucursales (o pregunte al cliente de cuál quiere el menú).`);
  }
  // Los PDF publicados son de Los Taquitos de PM y se buscan por slug: una cuenta con otro perfil y un slug igual («galerias», «playa») mandaría el menú ajeno.
  const config = await repo.findWhatsAppAgentConfig(ctx.organizationId, null);
  const menu: ResultadoMenuPdf = config && config.perfil !== "taqueria_pm" ? { tipo: "sin_menu" } : resolverMenuPdf(branch.slug, ctx.menuPdfBaseUrl);
  const hecho = (result: Record<string, unknown>, simulated = false): AgentToolOutcome => ({ result, raw: result, orderId: null, propertyId: branch.propertyId, ...(simulated ? { simulated: true } : {}) });
  if (menu.tipo === "sin_menu") {
    return hecho({ ok: true, enviado: "sin_menu", branch_slug: branch.slug, instruccion: "Esa sucursal no tiene menú publicado: diga que la sucursal se lo puede enviar y deje el aviso con registrar_contacto (reason menu_pdf)." });
  }
  if (menu.tipo === "enlace") {
    return hecho({ ok: true, enviado: "enlace", branch_slug: branch.slug, enlace: menu.paginaWeb, instruccion: `Comparta ESTE enlace tal cual: es la página oficial con el menú de ${menu.etiqueta}. No invente otro.` });
  }
  // Vista previa del dueño: exito simulado, sin encolar nada.
  if (ctx.modo === "preview") return hecho({ ok: true, simulado: true, enviado: "pdf", branch_slug: branch.slug, archivo: menu.archivo, instruccion: "Diga que ya le mandó el menú en PDF." }, true);
  if (!ctx.phone) throw new OrderValidationError("No se conoce el teléfono de esta conversación; no se puede mandar el menú.");
  const to = toWhatsAppRecipient(ctx.phone);
  if (!to) throw new OrderValidationError("El teléfono de esta conversación no es válido para WhatsApp; no se puede mandar el menú.");
  const phoneNumberId = await repo.resolveActiveWhatsAppPhoneNumberId(ctx.organizationId, ctx.entryPropertyId ?? ctx.lockedPropertyId ?? null);
  if (!phoneNumberId) {
    // Sin numero activo no hay por donde mandar el documento: el agente comparte el enlace oficial en texto.
    return hecho({ ok: true, enviado: "enlace", branch_slug: branch.slug, enlace: menu.paginaWeb, instruccion: `No se pudo mandar el PDF. Comparta ESTE enlace tal cual: es la página oficial con el menú de ${menu.etiqueta}.` });
  }
  const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
  const dedupeKey = `menu-pdf:${ctx.sourceEventId ?? `${to}:${bucket}`}:${branch.slug}`.slice(0, 255);
  await repo.enqueueMessagingOutbox(ctx.organizationId, "whatsapp", "whatsapp.menu_pdf", dedupeKey, {
    to,
    phone_number_id: phoneNumberId,
    body: `Menú de Los Taquitos de PM · ${menu.etiqueta}`,
    documento: { url: menu.url, filename: menu.archivo, fallbackUrl: menu.paginaWeb },
    transaccional: true, // lo pidio el cliente en esta conversacion (ventana de 24 h abierta): la supresion de plataforma no lo bloquea
  });
  return hecho({ ok: true, enviado: "pdf", branch_slug: branch.slug, archivo: menu.archivo, instruccion: `Ya se le manda el menú en PDF de ${menu.etiqueta}. Dígaselo en una frase (llegará como documento) y pregunte qué se le antoja; no pegue el menú.` });
}

/** Cerebro v2: qué hacer con `pedido_reciente_registrado` de buscar_cliente. */
export const INSTRUCCION_PEDIDO_RECIENTE_REGISTRADO =
  "pedido_reciente_registrado son los datos tal como quedaron guardados en el pedido de este cliente. Si pregunta por el total, el desglose, la forma de pago, los productos o si quedó su dirección o referencia, contéstele con estos datos (el total es lo que se le cobra); no escale ni avise a la sucursal por eso. Solo si pide CAMBIAR algo que aquí aparece distinto es un cambio de pedido.";

/** Resultado de buscar_cliente sin `pedidoReciente`: no hay dato del estado en cocina. */
export const AVISO_SIN_ESTADO_DE_PEDIDO = "Este resultado NO trae el estado del pedido en cocina ni si ya salió. Si el cliente pregunta si ya está en cocina o si se está preparando, diga solo que el pedido figura registrado (con su total y hora, si los tiene) y que la sucursal le confirma el estado; NUNCA «ya se está preparando» ni «ya salió».";

/** Lo que el agente de VOZ le dice al cliente tras escalar a una persona (SOLO la frase literal: `mensaje_al_cliente` se lee tal cual). */
export const MENSAJE_ESCALACION_VOZ = "Ya avisé al gerente de la sucursal; le responden en cuanto puedan.";
/** Decision del dueño (chats de voz y WhatsApp): agregados a un pedido ya enviado, SIN minutos. Misma frase en los dos canales. */
export const INSTRUCCION_DECIR_AGREGADO = `Dígale al cliente EXACTAMENTE el mensaje_al_cliente. La sucursal acepta o rechaza el agregado y le confirma: NO diga que ya quedó agregado, NO dé minutos ni horas y no cree otro pedido.`;
export const MENSAJE_CAMBIO_PEDIDO_ENVIADO = "Lo paso ahorita a la sucursal; ellos le confirman si alcanza a salir con su pedido, y si ya salió se lo pueden enviar aparte. Le confirmo en un momento.";
/** Tras escalar un cambio (agregar, cancelar...) a un pedido ya enviado a cocina: el aviso ya salio; la hora la confirma el restaurante. */
export const INSTRUCCION_CAMBIO_HORA_SUCURSAL = `Ya se avisó a la sucursal con el detalle. Dígale al cliente: «${MENSAJE_CAMBIO_PEDIDO_ENVIADO}» La hora y si alcanza a salir con su pedido los confirma la sucursal: NO dé minutos, horas ni «aproximadamente» y no prometa que ya quedó agregado.`;

/** Cancelacion de un pedido ya registrado (frase PROPIA, distinta de la de agregados): se avisa a la sucursal y ella confirma si todavia se puede cancelar. Misma frase en voz y WhatsApp. */
export const MENSAJE_CANCELACION_PEDIDO_ENVIADO = "Ya avisé a la sucursal que quiere cancelar su pedido; ellos le confirman si todavía se puede cancelar, porque si ya está en preparación o ya salió puede que no. Le confirmo en un momento.";
export const INSTRUCCION_CANCELACION_SUCURSAL = `Ya se avisó a la sucursal con el detalle. Dígale al cliente: «${MENSAJE_CANCELACION_PEDIDO_ENVIADO}» Si todavía se puede cancelar lo confirma la SUCURSAL: NO diga que ya quedó cancelado, ni prometa reembolso, ni dé minutos.`;
const ES_CANCELACION = /\b(?:cancel\w*|anul\w*)/i;

/** Instruccion para el MODELO (no para el cliente): va en `instruccion`, nunca dentro de `mensaje_al_cliente`. */
export const INSTRUCCION_ESCALACION_VOZ = "Dígale al cliente el mensaje_al_cliente, de usted, ANTES de despedirse o cortar; no prometa hora ni resultado.";

/** Texto fijo que se le da al cliente tras el aviso de llegada (no se improvisa ni se prometen minutos). */
export const MENSAJE_LLEGADA_REGISTRADA = "Ya avisé a la sucursal que usted llegó; en un momento le entregan su pedido.";
const MENSAJE_LLEGADA_SIN_PEDIDO = "No encuentro un pedido para recoger a nombre de este número. No avise a la sucursal; pregúntele por su pedido o escale si insiste (otro).";

export const MENSAJE_PEDIDO_TELEFONICO_REGISTRADO = "Listo, ya le pasé ese dato a la sucursal para su pedido.";

/** `registrar_contacto` con `reason: pedido_telefonico`: el pedido NO se creo aqui (lo tomo la sucursal por telefono); solo se le pasa a la sucursal la nota y el
 * pin/link de Maps que el cliente mando por WhatsApp. No crea pedido ni toca el catalogo. */
async function pasarNotaDePedidoTelefonico(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<AgentToolOutcome> {
  const nota = typeof input.message === "string" ? sanitizeInlineText(input.message, 300) : "";
  const pin = ctx.ubicacionEntrega ? formatUbicacionEntregaNota(ctx.ubicacionEntrega) : "";
  const mensaje = [nota, pin].filter(Boolean).join(" | ");
  if (!mensaje) {
    return { result: { ok: false, instruccion: "No hay nada que pasar: pida al cliente la nota o su ubicación (pin de WhatsApp o link de Maps)." }, raw: { ok: false }, orderId: null, propertyId: null };
  }
  await registerCallbackRequest(repo, {
    organizationId: ctx.organizationId,
    propertyId: ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null,
    customerName: textoOpcional(input.customer_name)?.trim() || "Cliente", // R12-17: solo un texto es un nombre ("[object Object]" nunca llega al panel)
    customerPhone: ctx.phone as string,
    reason: "pedido_telefonico",
    sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:pedido_telefonico`.slice(0, 255) : null,
    message: mensaje,
    source: ctx.channel === "voz" ? "voice" : "whatsapp",
  });
  return { result: { ok: true, mensaje_al_cliente: MENSAJE_PEDIDO_TELEFONICO_REGISTRADO }, raw: { ok: true }, orderId: null, propertyId: null };
}

/** Primera línea del aviso cuando el teléfono solo lo dictó quien llama (la línea no dio su número): la sucursal verifica antes de tocar un pedido. */
export const AVISO_TELEFONO_DICTADO = "TELÉFONO DE LA LLAMADA SIN VERIFICAR: confirme llamando a ese número antes de cambiar, cancelar o entregar un pedido.";
export const MENSAJE_LLEGADA_SIN_VERIFICAR = "Ya le aviso a la sucursal que usted llegó; en mostrador le piden el nombre o el folio de su pedido.";

/** Llegada avisada desde un número solo dictado: no se consulta si ese número tiene un pedido (la respuesta es la misma lo tenga o no) y el aviso va sin verificar. */
async function avisarLlegadaSinVerificar(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<AgentToolOutcome> {
  const identificacion = typeof input.message === "string" ? sanitizeInlineText(input.message, 200) : "";
  await registerCallbackRequest(repo, {
    organizationId: ctx.organizationId,
    propertyId: ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null,
    customerName: textoOpcional(input.customer_name)?.trim() || "Cliente",
    customerPhone: ctx.phone as string,
    reason: "cliente_llego",
    sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:cliente_llego`.slice(0, 255) : null,
    message: [AVISO_TELEFONO_DICTADO, identificacion].filter(Boolean).join("\n"),
    source: ctx.channel === "voz" ? "voice" : "whatsapp",
  });
  return { result: { ok: true, mensaje_al_cliente: MENSAJE_LLEGADA_SIN_VERIFICAR }, raw: { ok: true }, orderId: null, propertyId: null };
}

/** `registrar_contacto` con `reason: cliente_llego`: solo procede si el cliente tiene un pedido vigente para RECOGER confirmado hace poco (la llegada
 * se valida contra el pedido real, nunca contra lo que diga el modelo). Deja el aviso con la sucursal del pedido y una nota de como identificarlo. */
async function avisarLlegadaDelCliente(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>): Promise<AgentToolOutcome> {
  if (ctx.phoneDeclared) return avisarLlegadaSinVerificar(repo, ctx, input);
  const encontrado = await buscarPedidoRecienteConSucursal(repo, ctx.organizationId, ctx.phone as string);
  const reciente = encontrado?.reciente;
  // Solo con un pedido CONOCIDO para recoger y aun vigente: canal desconocido (base sin migrar o sin dato) o un estado cerrado/con problema no se avisa como llegada.
  if (!reciente || reciente.canal !== "recoger" || (reciente.estado !== "registrado" && reciente.estado !== "preparando" && reciente.estado !== "listo_para_recoger" && reciente.estado !== "programado")) {
    return { result: { ok: false, motivo: "sin_pedido_para_recoger", instruccion: MENSAJE_LLEGADA_SIN_PEDIDO }, raw: { ok: false }, orderId: null, propertyId: null };
  }
  const identificacion = typeof input.message === "string" ? sanitizeInlineText(input.message, 200) : "";
  await registerCallbackRequest(repo, {
    organizationId: ctx.organizationId,
    propertyId: encontrado?.propertyId ?? ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null,
    customerName: textoOpcional(input.customer_name)?.trim() || "Cliente", // R12-17: solo un texto es un nombre ("[object Object]" nunca llega al panel)
    customerPhone: ctx.phone as string,
    reason: "cliente_llego",
    sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:cliente_llego`.slice(0, 255) : null,
    message: identificacion || undefined,
    source: ctx.channel === "voz" ? "voice" : "whatsapp",
  });
  return { result: { ok: true, mensaje_al_cliente: MENSAJE_LLEGADA_REGISTRADA }, raw: { ok: true }, orderId: null, propertyId: null };
}

/** Arma la entrada de `cotizar_pedido` a partir de un pedido anterior del MISMO cliente (el telefono sale del contexto). */
async function prepararRepeticion(repo: RestaurantesRepository, ctx: AgentToolContext, input: Record<string, unknown>) {
  if (!ctx.phone) throw new OrderValidationError("No se conoce el teléfono de esta conversación; no se puede repetir un pedido.");
  if (ctx.phoneDeclared) throw new OrderValidationError("No hay pedidos anteriores que repetir en esta llamada: tome el pedido de forma normal.");
  const branchSlug = String(input.branch_slug ?? "");
  await assertBranchAllowed(repo, ctx, branchSlug);
  const memoria = await cargarMemoria(repo, ctx.organizationId, normalizePhone(ctx.phone));
  if (memoria === undefined) throw new OrderValidationError("El historial de pedidos todavía no está disponible: tome el pedido de forma normal.");
  const numero = typeof input.pedido_numero === "number" && Number.isInteger(input.pedido_numero) ? input.pedido_numero : undefined;
  const pedido = elegirPedido(pedidosConDetalle(memoria?.orders ?? []), numero);
  const repetido = await repetirPedido(repo, { organizationId: ctx.organizationId, branchSlug, order: pedido });
  const canal = input.canal === "domicilio" || input.canal === "recoger" ? input.canal : (pedido.canal ?? "domicilio");
  const cotizarInput: Record<string, unknown> = {
    branch_slug: branchSlug,
    canal,
    items: repetido.renglones.map((r) => ({ product_id: r.productId, product_name: r.productName, requested_quantity: r.requestedQuantity, ...(r.tortilla ? { tortilla: r.tortilla } : {}) })),
    ...(input.adult_confirmed === true ? { adult_confirmed: true } : {}),
    ...(typeof input.colonia_entrega === "string" ? { colonia_entrega: input.colonia_entrega } : {}),
    ...(input.payment_method === "efectivo" || input.payment_method === "tarjeta" ? { payment_method: input.payment_method } : {}),
  };
  const repeticion = {
    pedido_numero: repetido.pedido.numero,
    fecha: repetido.pedido.fecha,
    sucursal_anterior: repetido.pedido.sucursal,
    total_anterior: repetido.totalAnterior,
    cambios: repetido.cambios.map((c) => ({ producto: c.producto, motivo: c.motivo, precio_anterior: c.precioAnterior, precio_actual: c.precioActual })),
    aviso:
      repetido.cambios.length > 0
        ? "Avise al cliente de estos cambios (productos que ya no están o que cambiaron de precio) ANTES de confirmar; el total que vale es el de la cotización de hoy, no el de la vez pasada."
        : "Sin cambios: mismos productos disponibles. El total que vale es el de la cotización de hoy.",
  };
  return { cotizarInput, repeticion };
}

/**
 * Reincidentes de "no recogido" / pedido falso: con el umbral de la politica (por omision 2 en 90 dias; 0 = apagada) el
 * pedido NO se crea solo: queda un aviso con TODO el pedido para que la sucursal lo confirme con el cliente. El agente nunca
 * acusa: solo dice que la sucursal confirma el pedido en un momento. Solo agentes (WhatsApp y voz) con telefono conocido.
 */
async function retenerPedidoDeReincidente(repo: RestaurantesRepository, ctx: AgentToolContext, createInput: CreateOrderInput): Promise<AgentToolOutcome | null> {
  if ((ctx.channel !== "whatsapp" && ctx.channel !== "voz") || !ctx.phone) return null;
  const memoria = await cargarMemoria(repo, ctx.organizationId, normalizePhone(ctx.phone));
  const decision = evaluarReincidencia(memoria?.reliability);
  if (!decision.requiereConfirmacion) return null;
  // Misma validacion y cotizacion que un pedido real (horario, zona, minimo, productos): un error de negocio se devuelve igual.
  const prepared = await prepareCreateOrder(repo, createInput);
  const lineas = prepared.orderItems.map((i) => `${i.quantity}x ${i.name}`).join(", ");
  await registerCallbackRequest(repo, {
    organizationId: ctx.organizationId,
    propertyId: prepared.branch.propertyId,
    customerName: prepared.payload.customerName,
    customerPhone: ctx.phone,
    reason: "aprobacion_pedido_cliente",
    message: [
      "PEDIDO RETENIDO: confirmar con el cliente antes de prepararlo (historial de pedidos no recogidos o marcados como falsos dentro de la ventana de la politica de clientes).",
      `Sucursal: ${prepared.branch.name}. Canal: ${prepared.payload.canal === "recoger" ? "recoger" : "domicilio"}.`,
      `Productos: ${lineas}. Total: $${prepared.total.toFixed(2)}.`,
      prepared.payload.customerAddress ? `Entrega: ${prepared.payload.customerAddress}.` : "Para recoger en sucursal.",
      `Pago: ${prepared.payload.paymentMethod ?? "sin definir"}.`,
    ].join("\n"),
    source: ctx.channel === "voz" ? "voice" : "whatsapp",
  });
  const result = {
    pedido_retenido: true,
    mensaje: "La sucursal confirma su pedido en un momento. Dígaselo así, con amabilidad: no explique motivos ni mencione historial; el pedido NO está creado todavía y no debe prometer hora de entrega.",
    // Lo unico que el cliente lee de este pedido retenido: si el modelo no alcanza a redactar la respuesta (vueltas agotadas, proveedor caido, texto vacio) el turno
    // usa este texto en vez de dejar al cliente sin mensaje o con un texto de fallo.
    mensaje_al_cliente: MENSAJE_PEDIDO_REINCIDENTE_RETENIDO,
  };
  return { result, raw: result, orderId: null, propertyId: prepared.branch.propertyId, pedidoRetenido: true };
}

/** Devuelve el `PedidoGrandeRetenidoError` (sin lanzarlo) si el pedido ya cotizado supera el umbral de pedido grande de PM, o `null`. Solo organizaciones con
 * perfil `taqueria_pm` y con el motivo `pedido_grande` encendido; sin configuracion (base sin migrar) no aplica. El umbral se evalua sobre lo ACUMULADO por el
 * mismo numero: (a) los pedidos de las ultimas horas en la memoria del cliente (`acumuladoReciente`) y (b) los que esta misma conversacion/llamada ya creo
 * (`sesionPrevia`). Partir un pedido grande en varios chicos no lo evade. Los pedidos de la sesion tambien estan en la memoria, asi que NO se suman dos
 * veces: se toma el mayor de los dos acumulados. Sin la memoria del cliente (base sin migrar) manda la sesion; sin ninguno se evalua el pedido solo. */
async function evaluarPedidoGrandeDelPedido(
  repo: RestaurantesRepository,
  prepared: PreparedOrder,
  idsEnMemoria?: Set<string>,
  sesionPrevia?: { readonly total: number; readonly pesoKg: number; readonly pedidos: number },
  /** Decision de Omar (9-nov): si el pedido NO queda en espera pero amerita el aviso informativo, aqui se deja el motivo y el total (lo notifica quien crea). */
  aviso?: { motivo: MotivoPedidoGrande | null; total: number },
): Promise<PedidoGrandeRetenidoError | null> {
  const config = await repo.findWhatsAppAgentConfig(prepared.payload.organizationId, prepared.branch.propertyId);
  if (!config || config.perfil !== "taqueria_pm" || (config.escalationReasonsOff ?? []).includes("pedido_grande")) return null;
  const telefono = normalizePhone(prepared.payload.customerPhone);
  const pesoKg = pesoTotalKg(prepared.orderItems);
  // Un número solo dictado no aporta historial (el umbral queda como el de un cliente nuevo); lo ya pedido con él sí suma al acumulado.
  const dictado = prepared.payload.telefonoSinVerificar === true;
  const cliente = dictado ? null : await repo.findCustomerByPhone(prepared.payload.organizationId, telefono);
  const memoria = await cargarMemoria(repo, prepared.payload.organizationId, telefono);
  const deMemoria = memoria ? acumuladoReciente(memoria.orders, Date.now()) : { total: 0, pesoKg: 0, cuantos: 0 };
  // Ids de los pedidos que ya sumaron al acumulado: si `create_order_idempotent` devuelve uno de ellos, fue una deduplicacion (no un pedido nuevo).
  if (memoria && idsEnMemoria) for (const o of memoria.orders) idsEnMemoria.add(o.id);
  const previos = {
    total: Math.max(deMemoria.total, sesionPrevia?.total ?? 0),
    pesoKg: Math.max(deMemoria.pesoKg, sesionPrevia?.pesoKg ?? 0),
    cuantos: Math.max(deMemoria.cuantos, sesionPrevia?.pedidos ?? 0),
  };
  const pedidosPrevios = cliente?.orderCount ?? 0;
  const total = Math.round((prepared.total + previos.total) * 100) / 100;
  const pesoAcumulado = pesoKg + previos.pesoKg;
  const pagaEfectivo = prepared.payload.paymentMethod === "efectivo";
  const sinHistorial = dictado ? true : memoria ? pedidosPrevios <= previos.cuantos : !cliente || cliente.orderCount - (sesionPrevia?.pedidos ?? 0) <= 0;
  if (aviso) {
    aviso.motivo = motivoAvisoPedidoGrande({ total, pesoKg: pesoAcumulado, pagaEfectivo, sinHistorial });
    aviso.total = total;
  }
  const motivo = evaluarPedidoGrande({
    total,
    pesoKg: pesoAcumulado,
    pagaEfectivo,
    // Con la memoria: "sin historial" = todo lo que el numero ha pedido cae dentro de la ventana (no hay pedidos anteriores a ella). Los pedidos creados
    // en ESTA sesion tampoco son historial (R90: un pedido de $126 de hace segundos no apaga la regla de $2,500 en efectivo).
    // Limitacion conocida: `orderCount` puede incluir cancelados que `previos.cuantos` no cuenta.
    sinHistorial,
  });
  if (!motivo) return null;
  const resumen = resumenPedidoGrande({
    motivo,
    total,
    totalDeEstePedido: prepared.total,
    pesoKg: pesoAcumulado,
    items: prepared.orderItems,
    canal: prepared.payload.canal,
    paymentMethod: prepared.payload.paymentMethod,
    pedidosPrevios: previos.cuantos,
  });
  return new PedidoGrandeRetenidoError(motivo, total, pesoAcumulado, resumen);
}

/** Lanza el error de pedido grande si aplica (preview y camino de aviso). */
async function assertNoEsPedidoGrande(repo: RestaurantesRepository, prepared: PreparedOrder, sesionPrevia?: { readonly total: number; readonly pesoKg: number; readonly pedidos: number }): Promise<void> {
  const grande = await evaluarPedidoGrandeDelPedido(repo, prepared, undefined, sesionPrevia);
  if (grande) throw grande;
}

/** Pedido retenido por reincidencia: el pedido NO esta creado, no se explica el motivo ni se menciona historial y no se promete hora. */
export const MENSAJE_PEDIDO_REINCIDENTE_RETENIDO = "La sucursal confirma su pedido en un momento. Todavía no está en cocina.";

/** QA-PM-R4-voz-02: lo unico que el agente le dice al cliente de un pedido grande retenido (el modelo decia "ha quedado registrado" con el texto largo de `mensaje`). */
export const MENSAJE_PEDIDO_GRANDE_PENDIENTE = "Su pedido es grande, así que la sucursal lo tiene que confirmar primero. Todavía no está en cocina; en cuanto lo confirmen le avisan.";

/** Deja el aviso `escalada:pedido_grande` (con el resumen) para la sucursal: lo usan el pedido NO creado y el creado `por_aprobar`. */
async function avisarPedidoGrandeASucursal(repo: RestaurantesRepository, ctx: AgentToolContext, input: CreateOrderInput, retenido: PedidoGrandeRetenidoError, propertyId: string | null | undefined, prefijo = ""): Promise<void> {
  const branch = propertyId ? null : await buscarSucursalParaClientes(repo, ctx.organizationId, { slug: input.branchSlug, name: input.branchName });
  await registerCallbackRequest(repo, {
    organizationId: ctx.organizationId,
    propertyId: ctx.lockedPropertyId ?? propertyId ?? branch?.propertyId ?? null,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    reason: "escalada:pedido_grande",
    message: `${prefijo}${retenido.resumen}`.slice(0, 900),
    source: ctx.channel === "voz" ? "voice" : "whatsapp",
  });
}

/** En vez de crear el pedido: deja el aviso `escalada:pedido_grande` (con el resumen) para que la sucursal lo confirme y contacte al
 * cliente. El resultado al modelo NO es un error: no marca fallo de herramienta ni sube al modelo caro. */
async function retenerPedidoGrande(repo: RestaurantesRepository, ctx: AgentToolContext, input: CreateOrderInput, retenido: PedidoGrandeRetenidoError): Promise<AgentToolOutcome> {
  await avisarPedidoGrandeASucursal(repo, ctx, input, retenido, null);
  const result = {
    pedido_grande: true,
    escalado: true,
    estado: "por_confirmar_por_la_sucursal",
    mensaje:
      "Este pedido supera el umbral de pedido grande, así que NO se mandó a cocina todavía: ya se avisó a la sucursal con el resumen para que lo confirme y contacte al cliente. Dígale al cliente, de usted, que la sucursal lo contactará para confirmar su pedido; no le prometa hora ni le diga que ya está en preparación, y no vuelva a llamar crear_pedido.",
    mensaje_al_cliente: MENSAJE_PEDIDO_GRANDE_PENDIENTE,
  };
  return { result, raw: result, orderId: null, propertyId: null };
}

/**
 * Cerebro v2: la razon del monorrepo (`escalada:<motivo>`) con el vocabulario del suelto para avisoAbiertoQueCubre/planDeAviso: alergia/salud y
 * transferencia son `alto_riesgo:*`; una cancelacion (el resumen habla de cancelar) es `alto_riesgo:cancelacion` y el resto de cancelacion_modificacion es
 * `modificacion_pedido` (post-venta, como la queja). Pura.
 */
export function razonDelSueltoParaDedupe(reason: string | null | undefined, mensaje: string | null | undefined): string {
  const r = String(reason ?? "");
  if (r === "escalada:alergia_salud") return /alerg/i.test(String(mensaje ?? "").normalize("NFD")) ? "alto_riesgo:alergia" : "alto_riesgo:salud";
  if (r === "escalada:transferencia") return "alto_riesgo:transferencia_realizada";
  if (r === "escalada:cancelacion_modificacion") return ES_CANCELACION.test(String(mensaje ?? "")) ? "alto_riesgo:cancelacion" : "modificacion_pedido";
  return r;
}

/** Texto fijo con el que empieza el aviso que deja el servidor cuando el modelo dice «ya avisé» sin escalar (llm-turn-handler). */
export const MARCA_AVISO_DEL_SERVIDOR = "El asistente le dijo al cliente que avisaria al equipo";

type PlanAvisoV2 = { readonly accion: "registrar" } | { readonly accion: "cubierto" } | { readonly accion: "anexar"; readonly razonAbierta: string };

/** planDeAviso del suelto sobre los avisos del telefono (migracion 193). Sin la lectura (base sin migrar): «registrar», como siempre. Un aviso URGENTE no se
 * anexa a uno abierto que no lo era (perderia la notificacion critica): se registra. */
async function planDeAvisoV2(repo: RestaurantesRepository, ctx: AgentToolContext, reason: string, mensaje: string): Promise<PlanAvisoV2> {
  if (!repo.listarAvisosDelTelefono || !ctx.phone || !reason) return { accion: "registrar" };
  const filas = await repo.listarAvisosDelTelefono(ctx.organizationId, ctx.phone, 1);
  if (!filas) return { accion: "registrar" };
  const original = new Map(filas.map((f) => [f.id, f.reason ?? ""]));
  // La ventana de 30 minutos se mide con el reloj que fechó los avisos (el de la base, que viaja en la lectura), no con el del proceso: si no coinciden, un aviso
  // de hace dos minutos parecía viejo (y se abría otro por el mismo asunto) o uno viejo parecía recién creado. Sin el dato (doble de prueba), el reloj del proceso.
  const ahoraDeLosAvisos = Date.parse(String(filas[0]?.ahora_bd ?? ""));
  const ahoraMs = Number.isFinite(ahoraDeLosAvisos) ? ahoraDeLosAvisos : Date.now();
  const plan = planDeAviso(
    filas.map((f) => ({ id: f.id, reason: razonDelSueltoParaDedupe(f.reason, f.message), message: f.message, branch_id: f.property_id, created_at: f.created_at, resolved: f.resolved })),
    razonDelSueltoParaDedupe(reason, mensaje),
    ahoraMs,
    // Un aviso genérico («otro»: el del servidor cuando el modelo dice «ya avisé», o el del modelo sin motivo propio) no abre otra fila si el cliente ya tiene un aviso
    // abierto: se le anexa. Los de alta prioridad (alergia, cobro, cancelación…) conservan sus reglas por categoría.
    { branchId: ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null, message: mensaje, ...(reason === "escalada:otro" ? { cualquierAbierto: true } : {}) },
  );
  if (plan.accion === "registrar") {
    // Al revés del «otro» que se anexa: si lo único abierto es el aviso «otro» que dejó el SERVIDOR un turno antes («el asistente dijo que avisaría») y ahora el modelo
    // escala el mismo asunto con su motivo, es el mismo aviso: se le anexa. Un alto riesgo (alergia, cobro, cancelación, pago) o un aviso urgente siempre abre el suyo.
    const nueva = razonDelSueltoParaDedupe(reason, mensaje);
    if (ctx.avisoUrgente || nueva.startsWith("alto_riesgo:") || categoriaDeRazon(normAviso(nueva)) !== null) return plan;
    const branchId = ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null;
    const delServidor = filas.find((f) => !f.resolved && (f.property_id ?? null) === branchId && f.reason === "escalada:otro" && String(f.message ?? "").includes(MARCA_AVISO_DEL_SERVIDOR) && ahoraMs - Date.parse(String(f.created_at ?? "")) <= VENTANA_AVISO_DUPLICADO_MIN * 60_000);
    return delServidor ? { accion: "anexar", razonAbierta: "escalada:otro" } : plan;
  }
  if (ctx.avisoUrgente && !avisoCreadoUrgente(plan.fila.message)) return { accion: "registrar" };
  if (plan.accion === "cubierto") return { accion: "cubierto" };
  return { accion: "anexar", razonAbierta: original.get(String(plan.fila.id)) ?? reason };
}

/**
 * Cerebro v2: municipios y localidades conocidos FUERA de la cobertura de PM, con su coordenada aproximada (la del suelto: merida_colonias / COLONIAS_APROX
 * del banco de medicion). No son colonias de known_zone, asi que sin esta lista salian `no_reconocida`. Sin acentos, minusculas.
 */
const MUNICIPIOS_FUERA_DE_COBERTURA_PM: ReadonlyArray<{ readonly nombres: readonly string[]; readonly lat: number; readonly lng: number }> = [
  { nombres: ["kanasin"], lat: 20.934, lng: -89.558 },
  { nombres: ["uman"], lat: 20.885, lng: -89.748 },
  { nombres: ["progreso", "puerto progreso"], lat: 21.282, lng: -89.664 },
  { nombres: ["chicxulub puerto", "chicxulub"], lat: 21.296, lng: -89.602 },
];

/** El municipio conocido fuera de cobertura que nombra la colonia dicha («Kanasín», «en Umán», «Kanasin centro»), o null. Pura. */
export function municipioFueraDeCoberturaPm(colonia: string): { readonly lat: number; readonly lng: number } | null {
  const plano = colonia.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!plano) return null;
  return MUNICIPIOS_FUERA_DE_COBERTURA_PM.find((m) => m.nombres.some((n) => new RegExp(`(?:^| )${n}(?: |$)`).test(plano))) ?? null;
}

/** Quita los puntos del final sin una expresion regular: «[.]+$» retrocede en cuadratico con muchos puntos seguidos (alerta de CodeQL). */
function sinPuntosFinales(t: string): string {
  let fin = t.length;
  while (fin > 0 && t[fin - 1] === ".") fin--;
  return t.slice(0, fin);
}
/**
 * Cerebro v2 (C4): las colonias candidatas dentro de una DIRECCION completa que el modelo mando como colonia: por cada trozo separado por coma / punto y coma /
 * salto, lo que va despues del ultimo numero o del ultimo «en / col. / colonia / fracc.» («calle 9 #120 x 2 y 4 cordemex» -> «cordemex»; «es en cordemex» ->
 * «cordemex»), y el trozo entero si no tiene numeros («Itzimná»). Sin el texto original completo; a lo mas 4. [] si el texto es un solo trozo sin nada que quitar. Pura.
 */
export function candidatosDeColonia(texto: string): string[] {
  // El punto y seguido también separa («Cordemex. Es casa blanca…»); el de una abreviatura («col. Cordemex») deja «col» y «Cordemex», que es justo la colonia.
  const trozos = String(texto ?? "").split(/[,;\n]+|\.\s+/).map((t) => sinPuntosFinales(t.trim())).filter(Boolean);
  const salida: string[] = [];
  const candidata = (palabras: readonly string[]): void => {
    let corte = -1;
    palabras.forEach((p, i) => {
      if (/\d/.test(p) || /^(?:en|col\.?|colonia|fracc\.?|fraccionamiento)$/i.test(p)) corte = i;
    });
    const resto = palabras.slice(corte + 1).join(" ").replace(/^(?:x|y|e|entre)\s+/i, "").trim();
    if (resto && /[\p{L}]{3,}/u.test(resto) && resto !== String(texto).trim() && !salida.includes(resto)) salida.push(resto);
  };
  for (const trozo of trozos) {
    const palabras = trozo.split(/\s+/);
    candidata(palabras);
    // Direccion SIN comas («… colonia X casa verde con reja negra», «… colonia X casa 12»): la referencia de la casa va pegada a la colonia.
    // Se prueba tambien con el trozo cortado en la primera palabra que describe la casa.
    const referencia = palabras.findIndex((p, i) => i > 0 && REFERENCIA_DE_CASA.test(p));
    if (referencia > 0) candidata(palabras.slice(0, referencia));
  }
  return salida.slice(0, 4);
}
/** Palabra que empieza la descripcion de la casa dentro de una direccion (despues de la colonia). */
const REFERENCIA_DE_CASA = /^(?:casa|depto\.?|departamento|edificio|edif\.?|local|port[oó]n|reja|fachada|frente|junto|cerca|atr[aá]s|referencias?)$/i;

/** motivoOtroPedidoEnSesion del suelto con los cancelados/entregados que sabe la base (findOrderById de los pedidos de la sesion; un fallo de lectura = no se sabe). */
async function motivoOtroPedidoV2(
  repo: RestaurantesRepository,
  organizationId: string,
  hilo: readonly MensajeHilo[],
  input: Record<string, unknown>,
  clasificarAparte?: (entrada: EntradaIntencionPedidoAparte) => Promise<IntencionPedidoAparte | null>,
): Promise<string | null> {
  const ids = idsPedidosCreadosEnSesion(hilo);
  if (ids.length === 0) return null;
  // Suelto ~8022-8045: primero sin intencion; si rechaza (no por cotizar) y hay respuesta a «¿Quiere hacer un pedido aparte?», el clasificador lee lo que
  // dijo el cliente y la guarda se recalcula con esa intencion (sin clasificador, falla o «indefinido»: null, conservador).
  let intencionAparte: IntencionPedidoAparte | null | undefined;
  const primero = motivoOtroPedidoEnSesion(hilo, input, { ahoraMs: Date.now() });
  if (primero && primero !== RECHAZO_COTIZA_OTRO_PEDIDO && primero !== RECHAZO_COTIZA_PEDIDO_APARTE) {
    const entrada = entradaClasificadorPedidoAparte(hilo);
    if (entrada) intencionAparte = clasificarAparte ? await clasificarAparte(entrada).catch(() => null) : null;
  }
  if (primero === null) return null;
  const cancelados = new Set<string>();
  const entregados = new Set<string>();
  for (const id of ids) {
    const o = await repo.findOrderById(organizationId, id).catch(() => null);
    if (o?.status === "cancelado" || o?.status === "no_recogido") cancelados.add(id);
    if (o?.status === "entregado" || o?.status === "completado") entregados.add(id);
  }
  return motivoOtroPedidoEnSesion(hilo, input, { ahoraMs: Date.now(), intencionAparte, cancelados, entregados });
}

/** Razones de callback que son aviso de alergia (monorrepo: escalar_a_humano con motivo alergia_salud; suelto: alto_riesgo:alergia). */
const RAZONES_AVISO_ALERGIA = new Set(["escalada:alergia_salud", "alto_riesgo:alergia"]);

/**
 * Cerebro v2: estadoAlergiaSinConfirmar del suelto con lo que hay en el monorrepo: la evidencia del hilo (evidenciaAlergiaEnSesion) y el aviso de alergia
 * MAS RECIENTE del telefono (`filas` de listarAvisosDelTelefono; null = consulta no disponible, como la base caida del suelto). Pura.
 */
export function estadoAlergiaParaCrear(hilo: readonly MensajeSalud[], filas: readonly AvisoDelTelefono[] | null, ahoraMs: number): EstadoAlergia {
  const fila = filas === null ? null : (filas.find((f) => RAZONES_AVISO_ALERGIA.has(String(f.reason ?? ""))) ?? null);
  return decidirBloqueoAlergia(evidenciaAlergiaEnSesion(hilo), filas === null ? { ok: false, fila: null } : { ok: true, fila: fila ? { ...fila } : null }, ahoraMs);
}

/** La guarda de alergia de crear_pedido (cerebro v2). Lanza el rechazo si el pedido espera la confirmacion; si no, devuelve las notas con alergia/preferencia. */
async function guardaAlergiaV2(repo: RestaurantesRepository, ctx: AgentToolContext, createInput: ReturnType<typeof mapCreateOrderToolInput>): Promise<string | undefined> {
  const hilo = ctx.conversacionReciente ?? [];
  const filas = repo.listarAvisosDelTelefono ? await repo.listarAvisosDelTelefono(ctx.organizationId, ctx.phone!, 48) : null;
  const estado = estadoAlergiaParaCrear(hilo, filas, Date.now());
  if (estado.bloquear) {
    // Declaracion sin aviso registrado (el registro fallo o llego con el agente apagado): se registra YA, URGENTE (dueño: toda alergia escala urgente).
    if (estado.sinAviso) {
      const textos = evidenciaAlergiaEnSesion(hilo).pendiente?.textos ?? [];
      await registerCallbackRequest(repo, {
        organizationId: ctx.organizationId,
        propertyId: ctx.lockedPropertyId ?? ctx.entryPropertyId ?? null,
        customerName: textoOpcional(createInput.customerName)?.trim() || "Cliente",
        customerPhone: ctx.phone!,
        reason: "escalada:alergia_salud",
        sourceEventId: ctx.sourceEventId ? `${ctx.sourceEventId}:alergia-bloqueo`.slice(0, 255) : null,
        message: conMarcaUrgente(`El cliente quiere hacer un pedido y declaró una alergia que nadie ha confirmado: ${textos.join(" / ") || "ver la conversación"}`),
        source: "whatsapp",
        urgente: true,
      });
    }
    const branch = createInput.branchSlug ? await repo.findBranch(ctx.organizationId, { slug: createInput.branchSlug }).catch(() => null) : null;
    const sucursal = branch ? { name: branch.name, phone: branch.phone } : null;
    throw new RechazoConClaseError(rechazoAlergiaSinConfirmar(sucursal), "alergia", { sucursal });
  }
  return notasConAlergia(notaAlergiaDelPedido(hilo), notasConPreferencia(notaPreferenciaDelPedido(hilo), createInput.notes));
}

/** Cerebro v2: la marca URGENTE del suelto (MARCA_AVISO_URGENTE) va al INICIO del aviso, aunque el servidor anteponga el bloque del pedido. Pura. */
function conMarcaUrgente(mensaje: string | undefined): string {
  const sin = String(mensaje ?? "").split(MARCA_AVISO_URGENTE).join("").replace(/^\s+/, "");
  return sin ? `${MARCA_AVISO_URGENTE}\n${sin}` : MARCA_AVISO_URGENTE;
}

/** Error del sistema al crear el pedido (ronda 95, R12): ademas del aviso generico, le dice al modelo que NO hay pedido, que reintente una vez y que despues escale; en las corridas
 * reales el modelo solo decia «la sucursal le confirmara» sin reintentar ni avisar. Empieza con el texto generico para quien lo compare por prefijo. */
export const ERROR_INTERNO_CREAR_PEDIDO =
  "Error interno al ejecutar la herramienta: NO se creó el pedido. Reintente crear_pedido UNA sola vez con los mismos datos. Si vuelve a fallar, llame escalar_a_humano con motivo falla_sistema y dígale al cliente que un compañero de la sucursal registra su pedido y le confirma; nunca diga que ya quedó registrado.";
/** Resumen del aviso falla_sistema que deja el servidor cuando crear_pedido fallo por un error del sistema y el modelo no escalo (candado de R12, perfil PM sin cerebro v2). */
export const AVISO_CREAR_PEDIDO_FALLO_INTERNO = "crear_pedido falló por un error del sistema y el pedido NO quedó registrado: contactar al cliente y registrarlo a mano una sola vez.";

/**
 * Variante para turnos dentro de una transaccion compartida (WhatsApp): SAVEPOINT propio por tool
 * call y errores de negocio convertidos en una respuesta `{error}` normal, nunca en una
 * transaccion abortada ni en una excepcion que tumbe el resto del turno.
 */
export async function executeAgentToolSafely(repo: RestaurantesRepository, ctx: AgentToolContext, name: string, input: Record<string, unknown>): Promise<AgentToolOutcome> {
  const enSavepoint = (comprobar: () => void) =>
    repo.runWithRowSavepoint(async () => {
      const r = await invokeAgentTool(repo, ctx, name, input, { rechazoComoResultado: true });
      comprobar();
      return r;
    });
  try {
    // Una herramienta puede necesitar un servicio externo a la mitad (km de la ruta, clasificador): se revierte, se consulta SIN conexion y se repite con la respuesta. Un repositorio
    // sin transaccion real (en memoria) no puede revertir: consulta en el momento.
    return await (repo.soltarConexion ? conConsultasExternas(enSavepoint, () => repo.soltarConexion!()) : enSavepoint(() => undefined));
  } catch (err) {
    // La unidad que se revierte es la de quien llama (una peticion completa): su aviso no es un fallo de la herramienta.
    if (err instanceof ConsultaExternaPendienteError) throw err;
    // QA-PM-R3-reglas-10: la guarda SQL `raise exception ... using errcode = '22023'` (p. ej. "programado_para debe ser una hora futura") es una REGLA de negocio con un mensaje
    // pensado para el agente: antes salia como "Error interno" (y como fallo del sistema, que sube de rol), sin dejar rastro de la causa.
    const reglaSql = esGuardaSqlDeNegocioDePedido(err);
    const esRegla = err instanceof OrderValidationError || reglaSql;
    if (!esRegla) {
      // Solo la clase y el codigo (SQLSTATE): ni argumentos de la herramienta ni el mensaje, que en Postgres trae valores de la fila (datos del cliente).
      console.error(`[agent-tools] ${name} fallo con error interno: ${descripcionSeguraDeError(err)}`);
    }
    return {
      result: { error: esRegla ? (err as Error).message : name === "crear_pedido" ? ERROR_INTERNO_CREAR_PEDIDO : "Error interno al ejecutar la herramienta" },
      orderId: null,
      propertyId: null,
      ...(esRegla ? {} : { fallaSistema: true }),
      ...(err instanceof OrderFlowViolationError ? { rechazoDelFlujo: err.code } : {}),
      ...(err instanceof RechazoConClaseError ? { rechazoClase: { clase: err.clase, ...err.extra } } : {}),
    };
  }
}
