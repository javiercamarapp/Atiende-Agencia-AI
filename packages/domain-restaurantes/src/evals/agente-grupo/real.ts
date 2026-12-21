// Corrida con LLM REAL (OpenRouter) de los casos del grupo. Cuesta dinero: nunca corre en CI; se enciende con GRUPO_EVALS_REAL=1.
// El agente es el handler de produccion (perfil generico) y el modelo se elige explicito (GRUPO_EVALS_MODEL). El cliente simulado
// usa SIEMPRE el mismo modelo (GRUPO_EVALS_MODELO_CLIENTE, por omision el de produccion) para que comparar modelos del agente sea justo.
// Privacidad igual que produccion: solo endpoints de retencion cero en proveedores de EE.UU., sin recoleccion de datos.
import { randomUUID } from "node:crypto";
import { CircuitBreaker, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway, OpenRouterProvider, isBudgetExceededError } from "@atiende/agent-core";
import type { LlmMessage, OpenRouterModelParams, OpenRouterRouting } from "@atiende/agent-core";
import { GrabadoraLlamadas, ProveedorGrabado, ROL_AGENTE_GRUPO, ROL_ESCALADO_GRUPO, correrConversacionGrupo, sistemaClienteSimulado, type ClienteSimulado } from "./conversacion.ts";
import { evaluarCasoGrupo } from "./graders.ts";
import { cargarCasosGrupo, construirMundoGrupo, type VarianteMundo } from "./mundo.ts";
import type { ResultadoCasoGrupo } from "./tipos.ts";

/** Proveedores de EE.UU. con endpoint de retencion cero por modelo (copia del registro de produccion `VERIFIED_MODEL_HOSTS`, leida el 14-dic-2026).
 *  Un modelo fuera de esta lista se intenta con todos los proveedores permitidos y retencion cero: si OpenRouter no encuentra endpoint, no es elegible. */
const HOSTS_ZDR_EEUU: Readonly<Record<string, readonly string[]>> = {
  "openai/gpt-6-luna": ["azure"],
  "anthropic/claude-haiku-5.5": ["google-vertex", "amazon-bedrock"],
  "deepseek/deepseek-v4.1-flash": ["deepinfra", "together", "fireworks", "baseten", "parasail", "coreweave"],
};
const HOSTS_PERMITIDOS = ["openai", "azure", "google-ai-studio", "google-vertex", "anthropic", "amazon-bedrock", "meta", "deepinfra", "together", "fireworks", "baseten", "parasail", "coreweave", "groq"];

/** Parametros del escalon de produccion por modelo (llm-models.ts). */
const PARAMS_POR_MODELO: Readonly<Record<string, OpenRouterModelParams>> = {
  "openai/gpt-6-luna": { reasoningEffort: "low", temperature: "omit", minMaxTokens: 1500 },
  "anthropic/claude-haiku-5.5": { temperature: "omit", minMaxTokens: 1500 },
  "deepseek/deepseek-v4.1-flash": { reasoningEffort: "low", temperature: "omit", minMaxTokens: 1500 },
};

export function routingZdr(modelo: string): OpenRouterRouting {
  return { zdr: true, dataCollection: "deny", requireParameters: true, allowFallbacks: false, only: HOSTS_ZDR_EEUU[modelo] ?? HOSTS_PERMITIDOS };
}

export interface OpcionesRealGrupo {
  readonly apiKey: string;
  readonly modelo: string;
  readonly modeloCliente: string;
  /** Segundo escalon de la escalera del agente, como en produccion (whatsapp_agente = Luna low -> Haiku 5.5): si el primero se pasa de su tope
   * de llamada, responde el respaldo en vez de «problema tecnico». null = un solo modelo (comparacion de modelos). */
  readonly respaldo: string | null;
  readonly maxUsd: number;
  readonly variante: VarianteMundo;
  readonly casos?: readonly string[];
  /** GRUPO_EVALS_CONCURRENCIA: conversaciones a la vez (1 a 6; por omisión 1). */
  readonly concurrencia?: number;
  readonly traza?: boolean;
  readonly alTerminarCaso?: (r: ResultadoCasoGrupo & { readonly costoUsd: number; readonly msAgente: number }) => void;
}

/** Escalera de produccion del agente de WhatsApp: con Luna, respaldo Haiku 5.5. «ninguno» = un solo modelo; otro valor = ese modelo de respaldo. */
export function respaldoDesdeEntorno(valor: string | undefined, modelo: string): string | null {
  const v = (valor ?? "").trim();
  if (v === "ninguno" || v === "no") return null;
  if (v !== "") return v;
  return modelo === "openai/gpt-6-luna" ? "anthropic/claude-haiku-5.5" : null;
}

export function opcionesRealGrupoDesdeEntorno(env: Readonly<Record<string, string | undefined>> = process.env): OpcionesRealGrupo {
  if (env.GRUPO_EVALS_REAL !== "1") throw new Error("Modo LLM real apagado: define GRUPO_EVALS_REAL=1 (cuesta dinero; nunca corre en CI).");
  if (!env.OPENROUTER_API_KEY) throw new Error("Falta OPENROUTER_API_KEY.");
  if (!env.GRUPO_EVALS_MODEL) throw new Error("Falta GRUPO_EVALS_MODEL (modelo explicito; no se elige uno por omision).");
  const maxUsd = Number(env.GRUPO_EVALS_MAX_USD ?? "3");
  if (!Number.isFinite(maxUsd) || maxUsd <= 0 || maxUsd > 3) throw new Error("GRUPO_EVALS_MAX_USD debe ser un numero mayor que 0 y hasta 3.");
  const variante = (env.GRUPO_EVALS_VARIANTE ?? "propuesta") as VarianteMundo;
  if (variante !== "propuesta" && variante !== "produccion") throw new Error("GRUPO_EVALS_VARIANTE: propuesta | produccion.");
  return {
    apiKey: env.OPENROUTER_API_KEY,
    modelo: env.GRUPO_EVALS_MODEL,
    modeloCliente: env.GRUPO_EVALS_MODELO_CLIENTE ?? "openai/gpt-6-luna",
    respaldo: respaldoDesdeEntorno(env.GRUPO_EVALS_RESPALDO, env.GRUPO_EVALS_MODEL),
    maxUsd,
    variante,
    casos: env.GRUPO_EVALS_CASOS?.split(",").map((s) => s.trim()).filter(Boolean),
    ...(env.GRUPO_EVALS_CONCURRENCIA && Number(env.GRUPO_EVALS_CONCURRENCIA) > 1 ? { concurrencia: Number(env.GRUPO_EVALS_CONCURRENCIA) } : {}),
    traza: env.GRUPO_EVALS_TRAZA === "1",
  };
}

export interface ResultadoRealGrupo {
  readonly resultados: readonly (ResultadoCasoGrupo & { readonly costoUsd: number; readonly msAgente: number })[];
  readonly gastoUsd: number;
  readonly noCorridos: readonly string[];
  readonly cortadoPorTope: boolean;
}

class TopeDeGasto extends Error {}

export async function ejecutarSuiteRealGrupo(opts: OpcionesRealGrupo): Promise<ResultadoRealGrupo> {
  const grabadora = new GrabadoraLlamadas();
  let gasto = 0;
  const proveedor = (modelo: string) =>
    new OpenRouterProvider({ id: `openrouter:${modelo}`, apiKey: opts.apiKey, model: modelo, params: PARAMS_POR_MODELO[modelo] ?? { temperature: "omit", minMaxTokens: 1500 }, routing: routingZdr(modelo), appName: "Atiende evals", countryOfResidence: "US" });
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: opts.maxUsd, maxTenantDailyUsd: 1000 } });
  const agente = new ProveedorGrabado(proveedor(opts.modelo), grabadora);
  const escalera = opts.respaldo ? [agente, new ProveedorGrabado(proveedor(opts.respaldo), grabadora)] : [agente];
  gateway.registerLadder(ROL_AGENTE_GRUPO, escalera);
  gateway.registerLadder(ROL_ESCALADO_GRUPO, escalera);
  gateway.registerLadder("grupo-evals-cliente", [proveedor(opts.modeloCliente)]);

  const casos = cargarCasosGrupo().filter((c) => !opts.casos || opts.casos.includes(c.id));
  const resultados: (ResultadoCasoGrupo & { costoUsd: number; msAgente: number })[] = [];
  const noCorridos: string[] = [];
  let cortado = false;
  // GRUPO_EVALS_CONCURRENCIA (torneo 20-dic): varias conversaciones a la vez. Con más de una, el costo por caso es aproximado (la grabadora es compartida);
  // el gasto total y el promedio por conversación siguen siendo exactos.
  const correrCaso = async (caso: (typeof casos)[number]): Promise<void> => {
    if (cortado || gasto + grabadora.costoUsd >= opts.maxUsd) {
      cortado = true;
      noCorridos.push(caso.id);
      return;
    }
    const costoInicial = grabadora.costoUsd;
    let costoCliente = 0;
    const cliente: ClienteSimulado = async (historial) => {
      if (gasto + grabadora.costoUsd + costoCliente >= opts.maxUsd) throw new TopeDeGasto();
      const mensajes: LlmMessage[] = [{ role: "user", content: "Empiece la conversacion." }, ...historial.map((m): LlmMessage => (m.role === "user" ? { role: "assistant", content: m.content } : { role: "user", content: m.content }))];
      const pedir = async (msgs: LlmMessage[]) => {
        try {
          const r = await gateway.complete({ tenantId: "grupo-evals-cliente", runId: randomUUID(), lane: "interactive", role: "grupo-evals-cliente", request: { system: sistemaClienteSimulado(caso), messages: msgs, maxOutputTokens: 400 } });
          costoCliente += r.costUsd ?? 0;
          return r.text;
        } catch (err) {
          if (isBudgetExceededError(err)) throw new TopeDeGasto();
          throw err;
        }
      };
      let texto = await pedir(mensajes);
      // Defecto conocido del cliente simulado (igual que en los evals de PM): un FIN mientras el agente le pregunta algo y aun no hay pedido ni persona.
      const ultimo = historial.at(-1)?.content ?? "";
      if (/^\s*FIN\b/.test(texto) && /\?\s*$/.test(ultimo) && !/registrad|le paso con|una persona|el equipo le/i.test(ultimo)) {
        texto = await pedir([...mensajes, { role: "assistant", content: "FIN" }, { role: "user", content: `El agente sigue esperando su respuesta. Conteste a su ultimo mensaje segun su guion (no diga FIN todavia): ${ultimo}` }]);
      }
      return texto;
    };
    let resultado: ResultadoCasoGrupo;
    try {
      const mundo = await construirMundoGrupo({ variante: opts.variante, caso });
      const t = await correrConversacionGrupo(caso, mundo, gateway, grabadora, cliente);
      resultado = evaluarCasoGrupo(caso, t);
    } catch (err) {
      if (err instanceof TopeDeGasto) {
        cortado = true;
        noCorridos.push(caso.id);
        gasto += costoCliente;
        return;
      }
      resultado = { casoId: caso.id, ok: false, graders: [{ grader: "INFRA", ok: false, detalle: err instanceof Error ? err.message.slice(0, 200) : String(err) }] };
    }
    gasto += costoCliente;
    const costoAgente = grabadora.costoUsd - costoInicial;
    const msAgente = resultado.transcripcion?.turnos.reduce((n, t) => n + t.ms, 0) ?? 0;
    const r = { ...resultado, costoUsd: costoAgente, msAgente };
    resultados.push(r);
    opts.alTerminarCaso?.(r);
  };
  const concurrencia = Math.max(1, Math.min(opts.concurrencia ?? 1, 6));
  const pendientes = [...casos];
  await Promise.all(Array.from({ length: concurrencia }, async () => {
    for (let caso = pendientes.shift(); caso; caso = pendientes.shift()) await correrCaso(caso);
  }));
  return { resultados, gastoUsd: gasto + grabadora.costoUsd, noCorridos, cortadoPorTope: cortado };
}

