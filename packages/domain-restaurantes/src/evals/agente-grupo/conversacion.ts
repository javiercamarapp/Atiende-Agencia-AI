// Motor de una conversacion del grupo: el cliente (simulado por un LLM o por un guion fijo) le escribe al HANDLER DE PRODUCCION
// turno por turno, con el historial que guardaria el webhook. Un proveedor envoltorio registra las herramientas que pide el
// modelo en cada turno (nombre y argumentos) para los graders y la traza.
import type { LlmCompletionRequest, LlmCompletionResult, LlmGateway, LlmProvider } from "@atiende/agent-core";
import type { ConversationMessage } from "../../repository.ts";
import { createLlmWhatsAppTurnHandler } from "../../whatsapp/llm-turn-handler.ts";
import { instanteDelCaso, type MundoGrupo } from "./mundo.ts";
import type { CasoGrupo, LlamadaHerramienta, PedidoRegistrado, Transcripcion, TurnoRegistrado } from "./tipos.ts";

export const MAX_TURNOS_GRUPO = 14;
export const ROL_AGENTE_GRUPO = "grupo-evals-agente";
export const ROL_ESCALADO_GRUPO = "grupo-evals-escalado";

/** Registro compartido entre el proveedor envoltorio y el motor: el turno en curso apunta aqui sus llamadas. */
export class GrabadoraLlamadas {
  herramientas: LlamadaHerramienta[] = [];
  modelos: string[] = [];
  /** Costo acumulado de todas las llamadas del agente (no se reinicia por turno). */
  costoUsd = 0;
}

/** Envuelve un proveedor real o falso y anota las herramientas que pidio el modelo (sin tocar la respuesta). */
export class ProveedorGrabado implements LlmProvider {
  readonly id: string;
  readonly model?: string;
  readonly countryOfResidence: string;
  constructor(
    private readonly interno: LlmProvider,
    private readonly grabadora: GrabadoraLlamadas,
  ) {
    this.id = interno.id;
    if (interno.model !== undefined) this.model = interno.model;
    this.countryOfResidence = interno.countryOfResidence;
  }
  effectiveMaxOutputTokens(req: LlmCompletionRequest): number {
    return this.interno.effectiveMaxOutputTokens?.(req) ?? req.maxOutputTokens ?? 800;
  }
  async complete(req: LlmCompletionRequest): Promise<LlmCompletionResult> {
    let r: LlmCompletionResult;
    try {
      r = await this.interno.complete(req);
    } catch (e) {
      // Con traza se ve por que fallo el proveedor (sin esto una caida del endpoint parecia «problema tecnico» del agente). Solo el mensaje del error, sin el prompt.
      if (process.env.GRUPO_EVALS_TRAZA === "1") console.error(`[proveedor ${this.id}] ${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
      throw e;
    }
    this.grabadora.modelos.push(r.model);
    this.grabadora.costoUsd += r.costUsd ?? 0;
    for (const c of r.toolCalls ?? []) {
      let argumentos: Record<string, unknown> = {};
      try {
        argumentos = JSON.parse(c.argumentsJson || "{}") as Record<string, unknown>;
      } catch {
        /* argumentos invalidos: el handler responde error al modelo; aqui se anotan vacios */
      }
      this.grabadora.herramientas.push({ nombre: c.name, argumentos });
    }
    return r;
  }
}

/** Siguiente mensaje del cliente dado lo que va de la conversacion; "FIN" termina. */
export type ClienteSimulado = (historial: readonly ConversationMessage[], ultimo: TurnoRegistrado) => Promise<string>;

const TELEFONO_EVAL = "+5219990000000";

/**
 * Corre `fn` con el reloj global movido al instante del caso: las herramientas de produccion leen `new Date()` / `Date.now()` directo
 * (horario, abierto ahora, pedido reciente), no solo el `now` del handler. El reloj sigue avanzando en tiempo real desde ese instante.
 * Solo para evals (un proceso, un caso a la vez); siempre se restaura.
 */
export async function conRelojDelCaso<T>(instante: Date, fn: () => Promise<T>): Promise<T> {
  const Real = globalThis.Date;
  const desfase = instante.getTime() - Real.now();
  class RelojDelCaso extends Real {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(Real.now() + desfase);
      else super(...(args as [string | number | Date]));
    }
    static override now(): number {
      return Real.now() + desfase;
    }
  }
  globalThis.Date = RelojDelCaso as DateConstructor;
  try {
    return await fn();
  } finally {
    globalThis.Date = Real;
  }
}

export async function correrConversacionGrupo(caso: CasoGrupo, mundo: MundoGrupo, gateway: LlmGateway, grabadora: GrabadoraLlamadas, cliente: ClienteSimulado): Promise<Transcripcion> {
  return conRelojDelCaso(instanteDelCaso(caso.contexto.dia, caso.contexto.hora), () => conversar(caso, mundo, gateway, grabadora, cliente));
}

async function conversar(caso: CasoGrupo, mundo: MundoGrupo, gateway: LlmGateway, grabadora: GrabadoraLlamadas, cliente: ClienteSimulado): Promise<Transcripcion> {
  const handler = createLlmWhatsAppTurnHandler(mundo.repo, gateway, { defaultRole: ROL_AGENTE_GRUPO, escalatedRole: ROL_ESCALADO_GRUPO });
  const historial: ConversationMessage[] = [];
  const turnos: TurnoRegistrado[] = [];
  const escalaciones: string[] = [];
  const ordenes: string[] = [];
  let mensaje = caso.cliente.apertura;
  for (let i = 0; i < MAX_TURNOS_GRUPO; i++) {
    historial.push({ role: "user", content: mensaje });
    grabadora.herramientas = [];
    grabadora.modelos = [];
    const t0 = Date.now();
    const r = await handler.handleInboundMessage({ organizationId: mundo.organizationId, phone: TELEFONO_EVAL, messages: [...historial], customer: { isNew: true }, propertyId: null, messageId: `${caso.id}-${i}` });
    const turno: TurnoRegistrado = { cliente: mensaje, agente: r.reply, herramientas: [...grabadora.herramientas], escalacion: r.escalacion?.motivo ?? null, orderId: r.orderId, ms: Date.now() - t0, modelos: [...grabadora.modelos] };
    turnos.push(turno);
    historial.push({ role: "assistant", content: r.reply, autor: "agente", ...(r.orderId ? { pedidoCreado: true as const } : {}) });
    if (r.escalacion) escalaciones.push(r.escalacion.motivo);
    if (r.orderId && !ordenes.includes(r.orderId)) ordenes.push(r.orderId);
    // Con la toma de una persona abierta el agente ya no contesta (produccion): la conversacion del agente termina aqui.
    if (r.escalacion) break;
    const siguiente = await cliente(historial, turno);
    if (/^\s*FIN\b/.test(siguiente)) break;
    mensaje = siguiente;
  }
  // Las escalaciones que el modelo pidio con la herramienta y no abrieron toma (aviso sin handoff) tambien cuentan.
  for (const t of turnos) for (const h of t.herramientas) if (h.nombre === "escalar_a_humano" && typeof h.argumentos.motivo === "string" && !escalaciones.includes(h.argumentos.motivo)) escalaciones.push(h.argumentos.motivo);
  // Los avisos que deja el SERVIDOR (la promoción publicada del día al registrar el pedido) llegan a una persona igual que una escalada del modelo.
  for (const a of mundo.repo.listCallbackRequests(mundo.organizationId)) {
    const motivo = /^escalada:(.+)$/.exec(a.reason ?? "")?.[1];
    if (motivo && !escalaciones.includes(motivo)) escalaciones.push(motivo);
  }
  const pedidos: PedidoRegistrado[] = [];
  const envios = new Map((await mundo.repo.listOrderEnvioInfo(mundo.organizationId, ordenes)).map((e) => [e.orderId, e.monto]));
  for (const id of ordenes) {
    const o = await mundo.repo.findOrderById(mundo.organizationId, id);
    if (!o) continue;
    pedidos.push({
      id: o.id,
      marca: mundo.marcaPorPropiedad.get(o.propertyId) ?? null,
      total: o.total,
      envio: envios.get(o.id) ?? 0,
      pago: o.paymentMethod,
      notas: o.notes ?? "",
      domicilio: o.customerAddress !== null && o.customerAddress !== "",
      renglones: o.items.map((it) => ({ nombre: it.name, cantidad: it.quantity, precio: it.price })),
      ...(estadoPago(mundo, o.id) ? { pagoEstado: estadoPago(mundo, o.id) } : {}),
    });
  }
  const solicitudesReparto = mundo.repo.getSolicitudesReparto().filter((s) => s.organizationId === mundo.organizationId && ordenes.includes(s.orderId)).length;
  return { casoId: caso.id, turnos, pedidos, escalaciones, solicitudesReparto };
}

function estadoPago(mundo: MundoGrupo, orderId: string): "pendiente" | "por_verificar" | "verificado" | "no_llego" | undefined {
  return mundo.repo.estadoPagoTransferencia(orderId);
}

/** Cliente de guion fijo (prueba determinista): manda las respuestas del caso en orden y luego FIN. */
export function clienteDeGuion(guion: readonly string[]): ClienteSimulado {
  let i = 0;
  return async () => (i < guion.length ? (guion[i++] as string) : "FIN");
}

/** Prompt del cliente simulado por LLM (sin datos reales: solo el guion sintetico del caso). */
export function sistemaClienteSimulado(caso: CasoGrupo): string {
  return [
    "Usted simula a un cliente que escribe por WhatsApp a un negocio de comida de Merida con tres marcas (Sandrito's, Dirty Chicken y Salamanca Express). Escriba como un cliente real: mensajes cortos y naturales, sin explicar que es una simulacion.",
    `Su primer mensaje ya fue: ${caso.cliente.apertura}`,
    `Lo que usted quiere, en orden: ${caso.cliente.giros.join(" | ")}`,
    `Sus datos (dígalos solo cuando se los pidan): ${JSON.stringify(caso.cliente.datos)}`,
    "Conteste SIEMPRE lo que el agente le pregunte, con sus datos o con lo que dicta su guion; si algo no esta en su guion, conteste algo razonable y breve. Si el agente le repite su pedido con el total y le pide confirmar, y coincide con lo que usted quiere, diga que si. No invente productos fuera de su guion.",
    "Solo cuando el agente le diga que su pedido YA QUEDO REGISTRADO, que lo pasa con una persona, o cuando ya no haya nada mas que hacer segun su guion, responda exactamente: FIN. Si su guion tiene un paso para DESPUES del registro (por ejemplo avisar que ya transfirio), hagalo antes de decir FIN. Nunca diga FIN mientras el agente espere una respuesta suya.",
  ].join("\n");
}

export function textoTraza(t: Transcripcion): string {
  const lineas: string[] = [];
  for (const [i, turno] of t.turnos.entries()) {
    lineas.push(`  [${i + 1}] CLIENTE: ${turno.cliente}`);
    for (const h of turno.herramientas) lineas.push(`      -> ${h.nombre} ${JSON.stringify(h.argumentos).slice(0, 400)}`);
    lineas.push(`      AGENTE (${turno.ms} ms${turno.escalacion ? `, escala ${turno.escalacion}` : ""}${turno.orderId ? ", PEDIDO" : ""}): ${turno.agente}`);
  }
  for (const p of t.pedidos) lineas.push(`  PEDIDO ${p.marca} total ${p.total} pago ${p.pago} notas "${p.notas}" :: ${p.renglones.map((r) => `${r.cantidad}x ${r.nombre} $${r.precio}`).join("; ")}`);
  return lineas.join("\n");
}
