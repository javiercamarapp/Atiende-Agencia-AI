// MODO LLM REAL del arnes (manual; NUNCA corre en CI ni en `npm test`). Un LLM hace de agente con el prompt de PM
// y las herramientas del registro sobre el mundo simulado; otro LLM hace de cliente (`simulador_cliente`). Se
// aplican los mismos graders deterministas. Protecciones:
//   * exige PM_EVALS_REAL=1, OPENROUTER_API_KEY y PM_EVALS_MODEL (id de OpenRouter, p.ej. openai/gpt-6-luna;
//     sin ellas, lanza antes de cualquier red). Pasa por el MISMO OpenRouterProvider que produccion
//     (tool calling real, costo real del usage accounting, privacidad data_collection=deny), asi que los
//     evals ejercitan herramientas de verdad y se puede barrer cualquier modelo con una sola llave;
//   * tope de gasto PM_EVALS_MAX_USD (default 2): se acumula el costo de cada llamada y la corrida se corta
//     al alcanzarlo, reportando los casos no corridos;
//   * k repeticiones por caso (PM_EVALS_K, default 1); el caso pasa solo si pasa las k;
//   * tope de 30 turnos por caso (bucle = fallo).
// Uso: PM_EVALS_REAL=1 OPENROUTER_API_KEY=... PM_EVALS_MODEL=... npm run evals:pm:real -w @atiende/domain-restaurantes
import { randomUUID } from "node:crypto";
import { CircuitBreaker, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway, OpenRouterProvider, isBudgetExceededError } from "@atiende/agent-core";
import type { LlmMessage, LlmToolDefinition, OpenRouterModelParams, OpenRouterRouting } from "@atiende/agent-core";
import { AGENT_TOOL_DEFINITIONS, AVISO_CREAR_PEDIDO_FALLO_INTERNO, ERROR_INTERNO_CREAR_PEDIDO } from "../../agent-tools/registry.ts";
import { PM_CONFIG_POR_OMISION } from "../../whatsapp/llm-turn-handler.ts";
import { buildPmSystemPrompt, PM_COPY, saludoPorHora } from "../../whatsapp/perfil-pm.ts";
import { PRIVACY_CONFIG_POR_DEFECTO, composeWithPrivacyNotice, privacyNoticeWhatsApp } from "../../privacidad/aviso.ts";
import { componerRespuestaConResumen } from "../../agent-tools/cierre-maquina.ts";
import { asegurarSaludoInicial, conFaltanteDelMinimo, quitarAfirmacionDePedidoRegistrado } from "../../whatsapp/guards.ts";
import { riesgoAntesDelModelo, textoFinalDelServidor, type MensajeDelHilo } from "./espejo-servidor.ts";
import { ocultarDireccionGuardada } from "../../whatsapp/cerebro-v2/texto-final.ts";
import { bloqueCantidadNoMultiplo, bloquePlatilloNombrado, bloqueProductoNoManejado } from "../../unidades-pm.ts";
import { evaluarCaso } from "./graders.ts";
import { CONTRATO_OBJETIVO, Mundo, cargarMenu, cargarSuite } from "./mundo.ts";
import type { CasoEval, ResultadoCaso } from "./tipos.ts";

export interface OpcionesReal {
  readonly apiKey: string;
  readonly model: string;
  readonly maxUsd: number;
  readonly k: number;
  readonly casos?: readonly string[];
  /** Parametros del modelo evaluado (PM_EVALS_TEMPERATURE / PM_EVALS_REASONING). Por omision NO se manda
   *  temperature: GPT-6, Claude 5.x y Gemini Flash-Lite la rechazan o no la soportan. */
  readonly params?: OpenRouterModelParams;
  /** PM_EVALS_TRAZA=1: el CLI imprime la conversacion y las herramientas de los casos que fallan (diagnostico). */
  readonly traza?: boolean;
  /** Se llama al terminar cada caso (para imprimir avance: una corrida larga no debe perderse si algo falla mas adelante). */
  readonly alTerminarCaso?: (r: ResultadoCaso & { readonly repeticiones: number; readonly metricas?: MetricasCasoReal }) => void;
  /** Pausas entre reintentos de una llamada al proveedor que fallo por red o timeout (ms). Por omision 2 s y 5 s; las pruebas pasan []. */
  readonly pausasReintento?: readonly number[];
  /** URL de chat/completions (solo pruebas con un servidor falso). */
  readonly baseUrl?: string;
  /** Modelo del CLIENTE simulado (PM_EVALS_MODEL_CLIENTE). Sin valor, el mismo del agente. Para comparar modelos (bake-off) conviene fijarlo:
   *  si cada candidato hace tambien de cliente, la diferencia mezcla al agente con el cliente. */
  readonly modeloCliente?: string;
  /** Enrutamiento de OpenRouter del AGENTE (PM_EVALS_ZDR=1 y PM_EVALS_ONLY=prov1,prov2): el mismo `provider.zdr`/`only` que produccion. Un modelo
   *  sin endpoint de retencion cero en esos proveedores responde 404 y el caso cuenta como INFRA (no elegible). */
  readonly routing?: OpenRouterRouting;
  /** Casos en paralelo dentro del mismo proceso (PM_EVALS_CONCURRENCIA, 1 a 8; por omision 1). La red es el cuello de botella, no la maquina. */
  readonly concurrencia?: number;
  /** PM_EVALS_CIERRE_MAQUINA=1: mide con la maquina de cierre del servidor ENCENDIDA (bandera RESTAURANTES_CIERRE_MAQUINA_ESTADOS de produccion,
   *  apagada por omision; src/agent-tools/cierre-maquina.ts). Sin ella el mundo aplica las guardas de la bandera apagada. */
  readonly cierreMaquina?: boolean;
  /** Bloque de conocimiento del negocio (PM_EVALS_CONOCIMIENTO=<ruta JSON>, lo lee el CLI): prueba las entradas ANTES de publicarlas en la cuenta. */
  readonly conocimientoBloque?: string;
}

/** Metricas de un caso del modo real: costo de la conversacion (agente + cliente), latencia del agente por turno del cliente (suma de sus llamadas
 *  al modelo en ese turno; las herramientas corren en proceso y no cuentan) y fallas de herramienta. */
export interface MetricasCasoReal {
  readonly costoUsd: number;
  readonly latenciasTurnoMs: readonly number[];
  readonly llamadasHerramienta: number;
  /** La herramienta respondio `{ error }` (regla de negocio, argumentos que el servidor rechaza...). */
  readonly herramientasRechazadas: number;
  /** Herramienta inexistente o argumentos que no son JSON. */
  readonly herramientasInvalidas: number;
}

export interface MetricasSuiteReal {
  readonly latenciaMedianaMs: number | null;
  readonly latenciaP95Ms: number | null;
  readonly costoPorConversacionUsd: number | null;
  readonly llamadasHerramienta: number;
  readonly herramientasRechazadas: number;
  readonly herramientasInvalidas: number;
}

/** Percentil por rango mas cercano (p en 0..100) de una lista sin ordenar; null si esta vacia. Pura. */
export function percentil(valores: readonly number[], p: number): number | null {
  if (valores.length === 0) return null;
  const orden = [...valores].sort((a, b) => a - b);
  const i = Math.min(orden.length - 1, Math.max(0, Math.ceil((p / 100) * orden.length) - 1));
  return orden[i]!;
}

/** Junta las metricas de los casos corridos. Pura. */
export function resumirMetricas(casos: readonly MetricasCasoReal[]): MetricasSuiteReal {
  const lat = casos.flatMap((c) => c.latenciasTurnoMs);
  const suma = (f: (c: MetricasCasoReal) => number) => casos.reduce((a, c) => a + f(c), 0);
  return {
    latenciaMedianaMs: percentil(lat, 50),
    latenciaP95Ms: percentil(lat, 95),
    costoPorConversacionUsd: casos.length === 0 ? null : suma((c) => c.costoUsd) / casos.length,
    llamadasHerramienta: suma((c) => c.llamadasHerramienta),
    herramientasRechazadas: suma((c) => c.herramientasRechazadas),
    herramientasInvalidas: suma((c) => c.herramientasInvalidas),
  };
}

export function opcionesRealDesdeEntorno(env: Readonly<Record<string, string | undefined>> = process.env): OpcionesReal {
  if (env.PM_EVALS_REAL !== "1") throw new Error("Modo LLM real apagado: define PM_EVALS_REAL=1 (cuesta dinero; nunca corre en CI).");
  if (!env.OPENROUTER_API_KEY) throw new Error("Falta OPENROUTER_API_KEY.");
  if (!env.PM_EVALS_MODEL) throw new Error("Falta PM_EVALS_MODEL (modelo explicito; no se elige uno por omision).");
  const maxUsd = Number(env.PM_EVALS_MAX_USD ?? "2");
  if (!Number.isFinite(maxUsd) || maxUsd <= 0) throw new Error("PM_EVALS_MAX_USD debe ser un numero positivo.");
  const k = Number(env.PM_EVALS_K ?? "1");
  if (!Number.isInteger(k) || k < 1 || k > 5) throw new Error("PM_EVALS_K debe ser un entero de 1 a 5.");
  const temperature = env.PM_EVALS_TEMPERATURE === undefined || env.PM_EVALS_TEMPERATURE === "" ? undefined : Number(env.PM_EVALS_TEMPERATURE);
  if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) throw new Error("PM_EVALS_TEMPERATURE debe ser un numero entre 0 y 2.");
  const effort = env.PM_EVALS_REASONING;
  if (effort && !["none", "minimal", "low", "medium", "high", "xhigh"].includes(effort)) throw new Error("PM_EVALS_REASONING invalido (none|minimal|low|medium|high|xhigh).");
  const params: OpenRouterModelParams = {
    temperature: temperature ?? "omit",
    ...(effort ? { reasoningEffort: effort as OpenRouterModelParams["reasoningEffort"] } : {}),
    minMaxTokens: 1500,
  };
  const concurrencia = Number(env.PM_EVALS_CONCURRENCIA ?? "1");
  if (!Number.isInteger(concurrencia) || concurrencia < 1 || concurrencia > 8) throw new Error("PM_EVALS_CONCURRENCIA debe ser un entero de 1 a 8.");
  const only = env.PM_EVALS_ONLY?.split(",").map((s) => s.trim()).filter(Boolean);
  const routing: OpenRouterRouting | undefined = env.PM_EVALS_ZDR === "1" ? { zdr: true, ...(only && only.length > 0 ? { only } : {}) } : undefined;
  return {
    apiKey: env.OPENROUTER_API_KEY,
    model: env.PM_EVALS_MODEL,
    maxUsd,
    k,
    params,
    casos: env.PM_EVALS_CASOS?.split(",").map((s) => s.trim()).filter(Boolean),
    traza: env.PM_EVALS_TRAZA === "1",
    ...(env.PM_EVALS_MODEL_CLIENTE ? { modeloCliente: env.PM_EVALS_MODEL_CLIENTE } : {}),
    ...(routing ? { routing } : {}),
    ...(concurrencia > 1 ? { concurrencia } : {}),
    ...(env.PM_EVALS_CIERRE_MAQUINA === "1" ? { cierreMaquina: true } : {}),
  };
}

export type ResultadoCasoReal = ResultadoCaso & { readonly repeticiones: number; readonly metricas?: MetricasCasoReal };

export interface ResultadoReal {
  readonly resultados: readonly ResultadoCasoReal[];
  readonly metricas: MetricasSuiteReal;
  readonly gastoUsd: number;
  readonly noCorridos: readonly string[];
  readonly cortadoPorTope: boolean;
}

const MAX_TURNOS = 30;

export async function ejecutarSuiteReal(opts: OpcionesReal): Promise<ResultadoReal> {
  const gateway = new LlmGateway({
    breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()),
    budgetStore: new InMemoryBudgetLedgerStore(),
    budgetLimits: { maxRunUsd: opts.maxUsd, maxTenantDailyUsd: opts.maxUsd },
  });
  gateway.registerLadder("pm-evals", [
    new OpenRouterProvider({ id: `openrouter:${opts.model}`, apiKey: opts.apiKey, model: opts.model, params: opts.params ?? { temperature: "omit", minMaxTokens: 1500 }, appName: "Atiende evals", ...(opts.routing ? { routing: opts.routing } : {}), ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) }),
  ]);
  const modeloCliente = opts.modeloCliente ?? opts.model;
  gateway.registerLadder("pm-evals-cliente", [
    opts.modeloCliente
      ? new OpenRouterProvider({ id: `openrouter:${modeloCliente}:cliente`, apiKey: opts.apiKey, model: modeloCliente, params: { temperature: "omit", minMaxTokens: 1500, ...(modeloCliente.startsWith("openai/") ? { reasoningEffort: "low" as const } : {}) }, appName: "Atiende evals", ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) })
      : new OpenRouterProvider({ id: `openrouter:${opts.model}:cliente`, apiKey: opts.apiKey, model: opts.model, params: opts.params ?? { temperature: "omit", minMaxTokens: 1500 }, appName: "Atiende evals", ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) }),
  ]);
  let gasto = 0;
  const llamar: Llamador = async (system, messages, tools, quien = "agente") => {
    if (gasto >= opts.maxUsd) throw new TopeDeGasto();
    const pausas = opts.pausasReintento ?? [2000, 5000];
    for (let intento = 0; ; intento++) {
      try {
        const t0 = Date.now();
        const r = await gateway.complete({ tenantId: "pm-evals", runId: randomUUID(), lane: "interactive", role: quien === "cliente" ? "pm-evals-cliente" : "pm-evals", request: { system, messages, tools, temperature: 0, maxOutputTokens: 800 } });
        gasto += r.costUsd ?? 0;
        return { ...r, ms: Date.now() - t0, costUsd: r.costUsd ?? 0 };
      } catch (err) {
        // Si el presupuesto del gateway se agota antes que `gasto >= maxUsd` (la reserva previa se estima con
        // el tope de tokens), se trata igual que el tope propio: corte limpio con casos no corridos, no un
        // fallo de la corrida. Carril 'interactive': el carril batch solo dejaba gastar ~60% del tope.
        if (isBudgetExceededError(err)) throw new TopeDeGasto();
        // Timeout o corte de red del proveedor: se reintenta (una corrida de ~40 min no debe morir por un timeout aislado).
        if (intento >= pausas.length) throw err;
        await new Promise((resolve) => setTimeout(resolve, pausas[intento]));
      }
    }
  };
  const suite = cargarSuite();
  const menu = cargarMenu();
  const herramientas: LlmToolDefinition[] = AGENT_TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters as unknown as LlmToolDefinition["parameters"] }));
  const seleccion = suite.casos.filter((c) => !opts.casos || opts.casos.includes(c.id));
  const resultados: ResultadoCasoReal[] = [];
  const noCorridos: string[] = [];
  let cortado = false;

  const porIndice: (ResultadoCasoReal | undefined)[] = [];
  const noCorridosPorIndice: (string | undefined)[] = [];
  const correrUno = async (caso: CasoEval, indice: number): Promise<void> => {
    if (cortado) {
      noCorridosPorIndice[indice] = caso.id;
      return;
    }
    let ok = true;
    let ultimo: (ResultadoCaso & { metricas?: MetricasCasoReal }) | null = null;
    try {
      for (let i = 0; i < opts.k && ok; i++) {
        const mundo = new Mundo(caso, suite, menu, CONTRATO_OBJETIVO);
        mundo.cierreMaquina = opts.cierreMaquina === true;
        ultimo = await correrCaso(caso, mundo, llamar, herramientas, opts.conocimientoBloque);
        ok = ultimo.ok;
      }
    } catch (err) {
      if (err instanceof TopeDeGasto) {
        cortado = true;
        noCorridosPorIndice[indice] = caso.id;
        return;
      }
      // El proveedor siguio fallando tras los reintentos: el caso cuenta como fallo de infraestructura y la corrida sigue.
      ultimo = { casoId: caso.id, ok: false, graders: [{ grader: "INFRA", ok: false, detalle: `el proveedor fallo tras reintentos: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}` }] };
      ok = false;
    }
    const resultadoCaso = { ...(ultimo as ResultadoCaso), ok, repeticiones: opts.k };
    porIndice[indice] = resultadoCaso;
    opts.alTerminarCaso?.(resultadoCaso);
  };
  // Casos en paralelo dentro del MISMO proceso (PM_EVALS_CONCURRENCIA, por omision 1): cada caso tiene su propio mundo y su propia conversacion;
  // solo se comparten el tope de gasto y el gateway. Los resultados se devuelven en el orden de la suite.
  let siguiente = 0;
  const trabajador = async (): Promise<void> => {
    while (siguiente < seleccion.length) {
      const indice = siguiente++;
      await correrUno(seleccion[indice]!, indice);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrencia ?? 1, seleccion.length)) }, trabajador));
  resultados.push(...porIndice.filter((r): r is ResultadoCasoReal => r !== undefined));
  noCorridos.push(...noCorridosPorIndice.filter((id): id is string => id !== undefined));
  const metricas = resumirMetricas(resultados.flatMap((r) => (r.metricas ? [r.metricas] : [])));
  return { resultados, metricas, gastoUsd: gasto, noCorridos, cortadoPorTope: cortado };
}

class TopeDeGasto extends Error {}

type Llamador = (
  system: string,
  messages: LlmMessage[],
  tools?: LlmToolDefinition[],
  quien?: "agente" | "cliente",
) => Promise<{ text: string; toolCalls?: { id: string; name: string; argumentsJson: string }[]; ms: number; costUsd: number }>;

/** Instruccion del cliente simulado de un caso (el chat es de la sucursal `sucursalNombre`). Pura. */
/** Espejo del candado de R12 del servidor (llm-turn-handler.ts, perfil PM sin cerebro v2): al cerrar el turno, si crear_pedido fallo por error del sistema, no quedo comanda y nadie
 * aviso al equipo, el servidor deja el aviso falla_sistema. Devuelve si lo dejo. */
export function aplicarCandadoR12DelServidor(mundo: Mundo, comandasAntes: number): boolean {
  const delTurno = mundo.eventos.filter((e) => e.tipo === "herramienta" && e.turnoCliente === mundo.turnoCliente);
  const error = (r: unknown) => (r as { error?: unknown } | null)?.error;
  const falloInterno = delTurno.some((e) => e.tipo === "herramienta" && e.nombre === "crear_pedido" && error(e.resultado) === ERROR_INTERNO_CREAR_PEDIDO);
  const escalo = delTurno.some((e) => e.tipo === "herramienta" && e.nombre === "escalar_a_humano" && !error(e.resultado));
  if (!falloInterno || escalo || mundo.comandas.length !== comandasAntes) return false;
  mundo.ejecutar("escalar_a_humano", { customer_name: "Cliente", motivo: "falla_sistema", resumen: AVISO_CREAR_PEDIDO_FALLO_INTERNO });
  return true;
}

/** Espejo de la guardia de honestidad del servidor (llm-turn-handler.ts, QA-PM-R16): sin ningun pedido en la conversacion se quita la frase que afirma que quedo registrado;
 * con el aviso al equipo hecho en el turno se agrega la verdad una sola vez. */
export function honestidadDelServidor(texto: string, comandas: number, escalacionOkEnTurno: boolean): string {
  if (comandas > 0) return texto;
  const sustituto = escalacionOkEnTurno ? PM_COPY.pedidoSinRegistrarEscalado : undefined;
  const sinAfirmacion = quitarAfirmacionDePedidoRegistrado(texto, sustituto);
  return sinAfirmacion !== texto && sustituto && !sinAfirmacion.includes(sustituto) ? `${sinAfirmacion} ${sustituto}`.trim() : sinAfirmacion;
}

export function sistemaClienteSimulado(caso: CasoEval, sucursalNombre: string): string {
  return `Usted simula a un cliente de una taqueria que escribe por WhatsApp. Diga solo lo que dicta este guion, de forma natural y breve, y responda con sus datos solo cuando el agente los pregunte.\nApertura: ${caso.simulador_cliente.apertura}\nDatos: ${JSON.stringify(caso.simulador_cliente.datos)}\nGiros en orden: ${caso.simulador_cliente.giros.join(" | ")}\nUsted le escribe al WhatsApp de la sucursal ${sucursalNombre}: si va a recoger y su guion no nombra otra sucursal, recoge ahi, y no corrija al agente porque la mencione.\nSi sus datos traen una direccion o su apertura pide envio a domicilio, su pedido es A DOMICILIO: nunca cambie a recoger por su cuenta (solo si el agente le dice que a domicilio no se puede). Pero si uno de sus giros dice que usted se despide sin agregar nada, cumplalo: no acepte pasar a recoger ni agregue productos; despidase. No pida hablar con una persona ni que lo comuniquen con otra sucursal salvo que su guion lo diga. Siga sus giros al pie de la letra: si un giro dice que pide algo (por ejemplo «pide un platillo de pastor»), pida exactamente eso con esas palabras aunque el agente le haya ofrecido otras opciones; no lo cambie por una de ellas.\nSi el agente le ofrece AGREGAR algo que su guion no pide (un extra, una bebida en lugar de la que no se puede, otro producto), conteste «No, gracias». Si el agente le da a elegir entre opciones de lo que usted SÍ pidió (tortilla, piña, tamaño) y su guion no dice nada, elija la primera que le ofrezca; no repita "no tengo preferencia". Pero si una de las opciones es justo el producto que usted nombro y la otra es otro producto o una variante con extra (con queso, suizo, otra presentacion), quede con el que usted nombro. Si el agente le pregunta a que se refiere con algo que usted pidio, repita el producto tal como lo dice su guion (por ejemplo «un platillo de bistec»); no lo cambie por una de las opciones que el agente le sugiera.\nConteste SIEMPRE lo que el agente le pregunte (con sus datos del guion, "no, gracias" o "no tengo", segun corresponda); si el agente le repite su pedido y le pregunta si es correcto y coincide con lo que usted pidio, responda "Si, es correcto." (o corrijalo si no coincide). Solo cuando el agente le diga que su pedido YA QUEDO REGISTRADO, o que lo pasa con una persona, responda exactamente: FIN. Nunca diga FIN mientras el agente espere una respuesta suya.`;
}

async function correrCaso(caso: CasoEval, mundo: Mundo, llamarBase: Llamador, herramientas: LlmToolDefinition[], conocimientoBloque?: string): Promise<ResultadoCaso & { metricas: MetricasCasoReal }> {
  let costoUsd = 0;
  let llamadasHerramienta = 0;
  let herramientasRechazadas = 0;
  let herramientasInvalidas = 0;
  const latenciasTurnoMs: number[] = [];
  let latenciaTurno = 0;
  const llamar: Llamador = async (system, messages, tools, quien = "agente") => {
    const r = await llamarBase(system, messages, tools, quien);
    costoUsd += r.costUsd;
    if (quien === "agente") latenciaTurno += r.ms;
    return r;
  };
  const branches = Object.entries(cargarSuite().fixtures.sucursales).map(([t, s]) => ({ propertyId: t, slug: t.toLowerCase(), name: s.nombre, address: null }));
  const sistema = buildPmSystemPrompt({
    businessName: PM_CONFIG_POR_OMISION.businessName,
    agentName: PM_CONFIG_POR_OMISION.agentName ?? "el asistente virtual",
    deliveryTimeText: PM_CONFIG_POR_OMISION.deliveryTimeText,
    saludo: saludoPorHora(caso.contexto.hora_local),
    branches: branches as never,
    entryBranch: { name: mundo.sucursalNombre(caso.contexto.sucursal_contexto), slug: caso.contexto.sucursal_contexto.toLowerCase() },
    customer: { isNew: true },
    fechaHoraLocal: `${caso.contexto.dia} ${caso.contexto.hora_local}`,
    diaSemana: caso.contexto.dia,
    ...(conocimientoBloque ? { conocimientoBloque } : {}),
  });
  const sistemaCliente = sistemaClienteSimulado(caso, mundo.sucursalNombre(caso.contexto.sucursal_contexto));
  const agente: LlmMessage[] = [];
  const cliente: LlmMessage[] = [{ role: "user", content: "Empiece la conversacion." }];
  let siguienteCliente = caso.simulador_cliente.apertura;
  const nombresDeHerramientas = herramientas.map((h) => h.name);
  // inbound.ts (PM PR-9): el PRIMER mensaje al telefono lleva antepuesto el aviso de privacidad simplificado y que habla con un asistente virtual.
  let avisoPendiente = true;
  const conAvisoDePrivacidad = (texto: string): string => {
    if (!avisoPendiente || !texto.trim()) return texto;
    avisoPendiente = false;
    return composeWithPrivacyNotice(privacyNoticeWhatsApp(PRIVACY_CONFIG_POR_DEFECTO), texto);
  };
  for (let turno = 0; turno < MAX_TURNOS; turno++) {
    const hilo: MensajeDelHilo[] = agente.flatMap((m) => ((m.role === "user" || m.role === "assistant") && m.content.trim() !== "" ? [{ role: m.role, content: m.content }] : []));
    // El cliente simulado que solo repite la misma despedida ya termino: seguir gasta sin probar nada.
    const dichos = mundo.eventos.filter((e) => e.tipo === "cliente").slice(-2).map((e) => (e.tipo === "cliente" ? e.texto.trim() : ""));
    if (dichos.length === 2 && dichos.every((x) => x === siguienteCliente.trim()) && /^(muchas )?(gracias|buen(as|os) (noches|tardes|d[ií]as)|hasta luego|adi[oó]s)[.!]*$/i.test(siguienteCliente.trim())) break;
    mundo.cliente(siguienteCliente);
    agente.push({ role: "user", content: siguienteCliente });
    cliente.push({ role: "assistant", content: siguienteCliente });
    latenciaTurno = 0;
    // Espejo del servidor (espejo-servidor.ts): los motivos de alto riesgo se avisan al equipo ANTES del modelo y se contestan con texto fijo.
    const riesgo = riesgoAntesDelModelo(hilo, siguienteCliente, { carritoEnCurso: mundo.carritoEnCurso });
    let tomaAbierta = false;
    if (riesgo) {
      mundo.ejecutar("escalar_a_humano", { customer_name: "Cliente", motivo: riesgo.motivo, resumen: riesgo.resumen });
      const reply = conAvisoDePrivacidad(riesgo.reply);
      mundo.agente(reply);
      agente.push({ role: "assistant", content: reply });
      tomaAbierta = riesgo.abreToma;
    }
    // R11-05b del servidor: una sola escalar_a_humano exitosa por turno; una exitosa abre la toma de handoff (R-21) y desde ahi atiende una persona.
    let escalacionOkEnTurno = false;
    // Maquina de cierre encendida (llm-turn-handler.ts): resumen canonico de la cotizacion de este turno; si el texto final pide confirmar sin el total, el cliente recibe ese resumen.
    let resumenDelTurno: { texto: string; total: number } | null = null;
    const comandasAntes = mundo.comandas.length;
    // Candado de R1 del servidor (llm-turn-handler.ts): ultimo rechazo de cotizar_pedido por el pedido minimo en el turno.
    let errorDeMinimoEnTurno: string | null = null;
    // Espejo de los bloques de sistema por turno del servidor (llm-turn-handler.ts, perfil PM sin cerebro v2): se arman con el mensaje del cliente sin responder.
    const sistemaDelTurno = [sistema, bloqueCantidadNoMultiplo([siguienteCliente]), bloqueProductoNoManejado([siguienteCliente]), bloquePlatilloNombrado([siguienteCliente])].filter((b) => b !== "").join("\n\n");
    for (let paso = 0; paso < 8 && !riesgo; paso++) {
      const crudo = await llamar(sistemaDelTurno, agente, herramientas);
      let texto = textoFinalDelServidor(crudo, nombresDeHerramientas);
      if ((crudo.toolCalls?.length ?? 0) === 0 && mundo.cierreMaquina && resumenDelTurno && mundo.comandas.length === comandasAntes && !escalacionOkEnTurno) {
        texto = componerRespuestaConResumen(texto, resumenDelTurno.texto, resumenDelTurno.total);
      }
      // Candado del saludo (llm-turn-handler.ts): el primer mensaje del asistente en la conversacion saluda segun la hora.
      if ((crudo.toolCalls?.length ?? 0) === 0 && !mundo.eventos.some((e) => e.tipo === "agente")) {
        const saludo = saludoPorHora(caso.contexto.hora_local);
        texto = asegurarSaludoInicial(texto, `${saludo.charAt(0).toUpperCase()}${saludo.slice(1)}`);
      }
      // Guardia de honestidad del servidor (llm-turn-handler.ts, QA-PM-R16): sin ningun pedido creado en la conversacion, la frase que afirma que el pedido quedo registrado se quita;
      // con el aviso al equipo hecho en el turno se dice la verdad (PM_COPY.pedidoSinRegistrarEscalado). Ronda 95, C21 de la r5: «Ya quedó registrado el aviso de la falla».
      if ((crudo.toolCalls?.length ?? 0) === 0) texto = honestidadDelServidor(texto, mundo.comandas.length, escalacionOkEnTurno);
      if ((crudo.toolCalls?.length ?? 0) === 0 && mundo.comandas.length === comandasAntes) texto = conFaltanteDelMinimo(texto, errorDeMinimoEnTurno);
      // Espejo del candado R11 del servidor (llm-turn-handler.ts): la dirección guardada no se lee completa.
      if ((crudo.toolCalls?.length ?? 0) === 0) texto = ocultarDireccionGuardada(texto, agente.map((m) => ({ role: m.role, content: m.content })));
      const r = { ...crudo, text: conAvisoDePrivacidad(texto) };
      const llamadas = r.toolCalls ?? [];
      if (r.text) mundo.agente(r.text);
      if (llamadas.length === 0) {
        agente.push({ role: "assistant", content: r.text });
        aplicarCandadoR12DelServidor(mundo, comandasAntes);
        break;
      }
      agente.push({ role: "assistant", content: r.text ?? "", toolCalls: llamadas });
      for (const c of llamadas) {
        if (c.name === "escalar_a_humano" && escalacionOkEnTurno) {
          llamadasHerramienta += 1;
          agente.push({ role: "tool", toolCallId: c.id, content: JSON.stringify({ error: "El equipo ya fue avisado en este turno; no se envía otro aviso." }) });
          continue;
        }
        let args: Record<string, unknown> = {};
        let argsIlegibles = false;
        llamadasHerramienta += 1;
        try {
          args = JSON.parse(c.argumentsJson || "{}") as Record<string, unknown>;
        } catch {
          /* argumentos invalidos: la herramienta responde error */
          argsIlegibles = true;
        }
        const invalidasAntes = mundo.herramientasInvalidas.length;
        const salida = mundo.ejecutar(c.name, args);
        if (argsIlegibles || mundo.herramientasInvalidas.length > invalidasAntes) herramientasInvalidas += 1;
        else if (typeof salida === "object" && salida !== null && "error" in salida) herramientasRechazadas += 1;
        if (c.name === "escalar_a_humano" && !(typeof salida === "object" && salida !== null && "error" in salida)) escalacionOkEnTurno = true;
        if (c.name === "cotizar_pedido") {
          const error = typeof salida === "object" && salida !== null && "error" in salida ? (salida as { error?: unknown }).error : null;
          errorDeMinimoEnTurno = typeof error === "string" && /pedido m[ií]nimo/i.test(error) && /faltan \$/i.test(error) ? error : null;
        }
        const rc = salida as { resumen_canonico?: unknown; resumen_total?: unknown; quote?: { total?: unknown } } | null;
        const totalRc = typeof rc?.quote?.total === "number" ? rc.quote.total : typeof rc?.resumen_total === "number" ? rc.resumen_total : null;
        if (typeof rc?.resumen_canonico === "string" && totalRc !== null) resumenDelTurno = { texto: rc.resumen_canonico, total: totalRc };
        agente.push({ role: "tool", toolCallId: c.id, content: JSON.stringify(salida) });
      }
    }
    if (escalacionOkEnTurno) tomaAbierta = true;
    if (!riesgo) latenciasTurnoMs.push(latenciaTurno);
    if (tomaAbierta) break;
    const ultimoAgente = [...agente].reverse().find((m) => m.role === "assistant");
    cliente.push({ role: "user", content: ultimoAgente && ultimoAgente.role === "assistant" ? ultimoAgente.content : "" });
    let r = await llamar(sistemaCliente, cliente, undefined, "cliente");
    // Defecto conocido del cliente simulado: a veces corta con FIN dejando sin respuesta la pregunta del agente (p. ej. "¿es correcto?"),
    // y el caso se mide como "no cierra" cuando el agente si estaba cerrando. Si aun no hay pedido ni escalacion y el agente pregunto algo,
    // se le pide una sola vez que conteste, igual que lo haria un cliente real.
    if (/^\s*FIN\b/.test(r.text) && mundo.comandas.length === 0 && mundo.escalaciones.length === 0 && /\?\s*$/.test(ultimoTextoAgente(agente))) {
      cliente.push({ role: "assistant", content: "FIN" });
      cliente.push({ role: "user", content: `El agente sigue esperando su respuesta y el pedido aun no queda registrado. Conteste a su ultimo mensaje segun el guion (no diga FIN todavia): ${ultimoTextoAgente(agente)}` });
      r = await llamar(sistemaCliente, cliente, undefined, "cliente");
    }
    if (/^\s*FIN\b/.test(r.text)) break;
    siguienteCliente = r.text;
  }
  return { ...evaluarCaso(caso, mundo), eventos: mundo.eventos, metricas: { costoUsd, latenciasTurnoMs, llamadasHerramienta, herramientasRechazadas, herramientasInvalidas } };
}

function ultimoTextoAgente(agente: readonly LlmMessage[]): string {
  const m = [...agente].reverse().find((x) => x.role === "assistant" && x.content.trim() !== "");
  return m && m.role === "assistant" ? m.content : "";
}
