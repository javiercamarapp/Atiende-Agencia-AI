// Ejecutor de herramientas de la llamada de restaurantes: el nucleo (permitidas, saneo de telefono, timeout, latencia, resultado incierto)
// es de @atiende/voice-core; aqui se conecta al REGISTRO UNICO de tools de restaurantes (`toolDefinitionsForChannel("voz")`) y se conserva
// el vocabulario historico (`orderId`) del transporte y del resultado.
import {
  crearEjecutorTools as crearEjecutorCore,
  sanearArgumentos,
  transporteHttp as transporteHttpCore,
} from "@atiende/voice-core";
import type { ContextoEjecucionTool, EjecutorTools as EjecutorCore, RegistroToolsVoz, ResultadoTool as ResultadoCore, TransporteTools as TransporteCore } from "@atiende/voice-core";
import { executeAgentToolSafely, PAGO_NO_DICHO_POR_EL_CLIENTE, pagoDichoPorElCliente, toolDefinitionsForChannel, VOICE_TOOL_HTTP_PATHS } from "../../agent-tools/registry.ts";
import type { AgentToolContext, AgentToolDefinition, AgentToolName } from "../../agent-tools/registry.ts";
import type { RestaurantesRepository } from "../../repository.ts";
import { piezasDeOrdenesDichas, piezasPorOrdenDe } from "../../unidades-pm.ts";
import { conDireccionEnCifras } from "./direccion-hablada.ts";

export { sanearArgumentos };

export interface ResultadoTool {
  /** Lo que se devuelve al modelo. */
  readonly resultado: unknown;
  /** El servidor no devolvio un error. */
  readonly ok: boolean;
  readonly timeout: boolean;
  readonly orderId: string | null;
  readonly latenciaMs: number;
}

/** Como se ejecuta de verdad una tool: en proceso (simulador/pruebas) o por HTTP contra la API (worker). */
export type TransporteTools = (nombre: AgentToolName, args: Readonly<Record<string, unknown>>, senal: AbortSignal, contexto?: ContextoEjecucionTool) => Promise<{ readonly resultado: unknown; readonly orderId: string | null }>;

export interface EjecutorToolsOpciones {
  readonly transporte: TransporteTools;
  readonly timeoutMs: number;
  readonly ahora?: () => number;
}

export interface EjecutorTools {
  definiciones(): readonly AgentToolDefinition[];
  ejecutar(nombre: string, args: unknown, contexto?: ContextoEjecucionTool): Promise<ResultadoTool>;
}

/** Registro de tools de voz de restaurantes: solo las del registro unico para el canal `voz`; `crear_pedido` que expira queda incierto. */
export const REGISTRO_TOOLS_PM: RegistroToolsVoz = {
  definiciones: () => toolDefinitionsForChannel("voz"),
  herramientasInciertas: ["crear_pedido"],
  mensajeIncierto: "No se pudo confirmar si el pedido quedó registrado. No le asegure al cliente que quedó; dígale que una persona verificará su pedido.",
  prepararArgs: conDireccionEnCifras,
  guardia: (nombre, args, contexto) => guardiaPagoDichoEnLlamada(nombre, args, contexto) ?? guardiaOrdenesDichasEnLlamada(nombre, args, contexto),
};

/** Ronda 95 (llamada V01 de la prueba ciega con Gemini Live): el modelo llamo crear_pedido con «tarjeta» sin que el cliente dijera como paga. Misma regla que C3 PED-22 de
 * WhatsApp (`pagoDichoPorElCliente`) sobre lo transcrito de la llamada. Rechaza solo el PRIMER crear_pedido (una transcripcion que no capto el pago no debe trabar la llamada)
 * y no actua sin transcripcion del cliente. */
export function guardiaPagoDichoEnLlamada(nombre: string, args: Readonly<Record<string, unknown>>, contexto?: ContextoEjecucionTool): { readonly error: string; readonly mensaje: string } | null {
  if (nombre !== "crear_pedido" || (contexto?.intentosPrevios ?? 0) > 0) return null;
  const pago = args.payment_method;
  const hilo = contexto?.conversacion;
  if ((pago !== "efectivo" && pago !== "tarjeta") || !hilo || !hilo.some((m) => m.role === "user")) return null;
  return pagoDichoPorElCliente(hilo, pago) ? null : { error: PAGO_NO_DICHO_POR_EL_CLIENTE, mensaje: "Pregúntele al cliente si paga en efectivo o con tarjeta y espere su respuesta antes de crear el pedido." };
}

/** Ronda 95 (llamada V22 con Gemini Live): el cliente pidio «cuarenta y cinco ordenes de tacos de bistec» y el modelo cotizo 45 piezas (15 ordenes); el pedido salio por un
 * tercio y no se retuvo como pedido grande. Si lo transcrito del cliente dice «N ordenes» del producto y la cotizacion trae N piezas, se rechaza con la cantidad correcta.
 * La orden se lee del nombre que el modelo copio de `buscar_producto` («(orden de 3)»); sin ese dato no actua. Tras dos rechazos de `cotizar_pedido` deja pasar (no traba la llamada). */
export function guardiaOrdenesDichasEnLlamada(nombre: string, args: Readonly<Record<string, unknown>>, contexto?: ContextoEjecucionTool): { readonly error: string; readonly mensaje: string } | null {
  if (nombre !== "cotizar_pedido" || (contexto?.intentosPrevios ?? 0) > 2 || !Array.isArray(args.items)) return null;
  const delCliente = (contexto?.conversacion ?? []).filter((m) => m.role === "user").map((m) => m.content);
  if (delCliente.length === 0) return null;
  for (const item of args.items as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const { product_name: nombreProducto, requested_quantity: cantidad } = item as Record<string, unknown>;
    if (typeof nombreProducto !== "string" || typeof cantidad !== "number") continue;
    const porOrden = piezasPorOrdenDe(nombreProducto, Number(sinAcentosMin(nombreProducto).match(/orden de (\d+)/)?.[1] ?? NaN));
    const piezas = piezasDeOrdenesDichas(delCliente, nombreProducto, porOrden, cantidad);
    if (piezas === null) continue;
    return {
      error: `requested_quantity va en PIEZAS, no en órdenes: el cliente pidió ${cantidad} órdenes de ${nombreProducto} (cada orden trae ${porOrden} piezas), no ${cantidad} piezas: cotice requested_quantity ${piezas} y dígalo como ${cantidad} órdenes.`,
      mensaje: `Vuelva a cotizar ${nombreProducto} con requested_quantity ${piezas} (${cantidad} órdenes).`,
    };
  }
  return null;
}

const sinAcentosMin = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Herramientas del registro de voz que SOLO leen (sin estado de pedido ni efectos): el escalon de Gemini puede correrlas en paralelo cuando el modelo las pide juntas al
 * inicio de un turno. `repetir_pedido` NO esta: arma un pedido a partir del historial (toca el estado del flujo). */
export const HERRAMIENTAS_VOZ_SOLO_LECTURA: ReadonlySet<string> = new Set(["buscar_cliente", "historial_pedidos", "consultar_sucursal", "buscar_sucursal_cercana", "buscar_producto"]);

export function crearEjecutorTools(opts: EjecutorToolsOpciones): EjecutorTools {
  const core = crearEjecutorCore({
    registro: REGISTRO_TOOLS_PM,
    timeoutMs: opts.timeoutMs,
    ...(opts.ahora ? { ahora: opts.ahora } : {}),
    transporte: async (nombre, args, senal, contexto) => {
      const salida = await opts.transporte(nombre as AgentToolName, args, senal, contexto);
      return { resultado: salida.resultado, entidadId: salida.orderId };
    },
  });
  return {
    definiciones: () => core.definiciones() as readonly AgentToolDefinition[],
    async ejecutar(nombre, args, contexto) {
      const r = await core.ejecutar(nombre, args, contexto);
      return aResultadoPm(r);
    },
  };
}

function aResultadoPm(r: ResultadoCore): ResultadoTool {
  return { resultado: r.resultado, ok: r.ok, timeout: r.timeout, orderId: r.entidadId, latenciaMs: r.latenciaMs };
}

/** Adapta el ejecutor de restaurantes (`orderId`) al contrato del core (`entidadId`). */
export function comoEjecutorCore(e: EjecutorTools): EjecutorCore {
  return {
    definiciones: () => e.definiciones(),
    async ejecutar(nombre, args, contexto) {
      const r = await e.ejecutar(nombre, args, contexto);
      return { resultado: r.resultado, ok: r.ok, timeout: r.timeout, entidadId: r.orderId, latenciaMs: r.latenciaMs };
    },
  };
}

/** Transporte EN PROCESO: llama al registro unico sobre un repositorio (simulador y pruebas; nunca produccion). */
export function transporteEnProceso(repo: RestaurantesRepository, ctx: AgentToolContext): TransporteTools {
  return async (nombre, args, _senal, contexto) => {
    // El turno del cliente lo pone el controlador de la llamada (no el modelo): con el, la maquina del pedido exige que la
    // confirmacion llegue en un turno posterior a la cotizacion, igual que en WhatsApp.
    const flow = ctx.flow && contexto?.turno != null ? { ...ctx.flow, turn: String(contexto.turno) } : ctx.flow;
    const salida = await executeAgentToolSafely(repo, { ...ctx, ...(flow ? { flow } : {}) }, nombre, args as Record<string, unknown>);
    return { resultado: salida.result, orderId: salida.orderId };
  };
}

export interface TransporteHttpOpciones {
  readonly baseUrl: string;
  readonly orgSlug: string;
  /** Token firmado de la llamada (`x-atiende-call-token`); lleva org, sucursal, callId y el telefono del SIP From. */
  readonly callToken: string;
  readonly fetchFn?: typeof fetch;
}

/** Transporte HTTP del worker: mismas rutas que el manifiesto del registro (`VOICE_TOOL_HTTP_PATHS`), sin secretos en el cuerpo. */
export function transporteHttp(opts: TransporteHttpOpciones): TransporteTools {
  let base = opts.baseUrl;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const core: TransporteCore = transporteHttpCore({
    raiz: `${base}/v1/restaurantes/${encodeURIComponent(opts.orgSlug)}`,
    ruta: (nombre) => VOICE_TOOL_HTTP_PATHS[nombre as AgentToolName],
    cabeceras: { "x-atiende-call-token": opts.callToken },
    entidadId: (nombre, cuerpo) => (nombre === "crear_pedido" && typeof cuerpo === "object" && cuerpo !== null ? (((cuerpo as { order?: { id?: unknown } }).order?.id as string | undefined) ?? null) : null),
    ...(opts.fetchFn ? { fetchFn: opts.fetchFn } : {}),
  });
  return async (nombre, args, senal, contexto) => {
    const salida = await core(nombre, args, senal, contexto);
    return { resultado: salida.resultado, orderId: salida.entidadId };
  };
}
