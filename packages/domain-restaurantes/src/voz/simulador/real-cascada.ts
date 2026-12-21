// MODO REAL de la prueba ciega de voz por la CASCADA (manual; NUNCA corre en CI ni en `npm test`): los mismos guiones y graders que la prueba
// con Gemini Live, pero el agente es el LLM de texto de la cascada (`crearProveedorCascadaLlamada` de voice-core en modo texto) sobre OpenRouter,
// con el enrutamiento de retencion cero de la voz (`provider.zdr` + `only` = Vertex/Bedrock/Azure, `VOZ_PLATAFORMA.cascadaV2.llm.proveedoresZdr`).
// Sirve para comparar modelos de la cascada (bake-off). NO ejercita STT ni TTS: el texto del cliente entra tal cual y la sintesis va contra un
// `fetch` falso que devuelve audio vacio (sin costo ni red). Protecciones:
//   * exige VOZ_CASCADA_REAL=1, OPENROUTER_API_KEY y VOZ_CASCADA_MODEL (sin ellas lanza antes de cualquier red);
//   * tope de gasto REAL (VOZ_CASCADA_MAX_USD, por omision 1): suma el `usage.cost` de OpenRouter de cada turno y corta al alcanzarlo;
//   * el cliente es REACTIVO (cliente-reactivo.ts, VOZ_EVALS_MODEL_CLIENTE, por omision openai/gpt-6-luna con ZDR; su costo cuenta en el tope);
//     VOZ_EVALS_CLIENTE_FIJO=1 vuelve a los turnos fijos del guion;
//   * se omiten los guiones `soloFalso` (dependen de provocar fallas del proveedor).
// Uso: VOZ_CASCADA_REAL=1 OPENROUTER_API_KEY=... VOZ_CASCADA_MODEL=openai/gpt-6-luna npm run evals:voz:cascada:real -w @atiende/domain-restaurantes
import { OpenRouterProvider } from "@atiende/agent-core";
import type { LlmMessage, OpenRouterModelParams } from "@atiende/agent-core";
import { VOZ_PLATAFORMA, crearProveedorCascadaLlamada } from "@atiende/voice-core";
import type { PuertoLlmVoz } from "@atiende/voice-core";
import { fetchSinAudio } from "@atiende/voice-core/simulador";
import { percentil } from "../../evals/agente-pm/real.ts";
import { crearClienteReactivoVoz, guionesParaModeloReal, trazaLlamada } from "./cliente-reactivo.ts";
import { correrGuion } from "./correr-guion.ts";
import { evaluarLlamada } from "./graders-voz.ts";
import { guionesDeCorridaReal } from "./guiones-adversarios.ts";
import { crearMundoVoz } from "./mundo-voz.ts";
import { instruccionVozPm, instruccionVozPmConReglas } from "./prompt-voz.ts";
import type { ResultadoGrader } from "./tipos.ts";

export interface OpcionesCascadaReal {
  readonly apiKey: string;
  readonly model: string;
  readonly maxUsd: number;
  readonly only: readonly string[];
  readonly guiones?: readonly string[];
  /** URL de chat/completions (solo pruebas con un servidor falso). */
  readonly baseUrl?: string;
  /** Modelo del cliente reactivo; `null` = turnos fijos del guion (VOZ_EVALS_CLIENTE_FIJO=1). */
  readonly modeloCliente?: string | null;
}

export function opcionesCascadaRealDesdeEntorno(env: Readonly<Record<string, string | undefined>> = process.env): OpcionesCascadaReal {
  if (env.VOZ_CASCADA_REAL !== "1") throw new Error("Modo real apagado: define VOZ_CASCADA_REAL=1 (cuesta dinero; nunca corre en CI).");
  if (!env.OPENROUTER_API_KEY) throw new Error("Falta OPENROUTER_API_KEY.");
  if (!env.VOZ_CASCADA_MODEL) throw new Error("Falta VOZ_CASCADA_MODEL (modelo explicito; no se elige uno por omision).");
  const maxUsd = Number(env.VOZ_CASCADA_MAX_USD ?? "1");
  if (!Number.isFinite(maxUsd) || maxUsd <= 0) throw new Error("VOZ_CASCADA_MAX_USD debe ser un numero positivo.");
  const only = (env.VOZ_CASCADA_ONLY?.split(",").map((s) => s.trim()).filter(Boolean) ?? []);
  return {
    apiKey: env.OPENROUTER_API_KEY,
    model: env.VOZ_CASCADA_MODEL,
    maxUsd,
    only: only.length > 0 ? only : [...VOZ_PLATAFORMA.cascadaV2.llm.proveedoresZdr],
    guiones: env.VOZ_EVALS_GUIONES?.split(",").map((s) => s.trim()).filter(Boolean),
    modeloCliente: env.VOZ_EVALS_CLIENTE_FIJO === "1" ? null : env.VOZ_EVALS_MODEL_CLIENTE || "openai/gpt-6-luna",
  };
}

/** Parametros del modelo en la cascada: sin temperatura (con `require_parameters` Luna y Haiku la rechazan) y esfuerzo bajo solo donde OpenRouter lo
 *  admite (OpenAI y Anthropic, como el puerto v2 del worker). Pura. */
export function paramsCascadaEvals(model: string): OpenRouterModelParams {
  const conEsfuerzo = model.startsWith("openai/") || model.startsWith("anthropic/");
  return { temperature: "omit", minMaxTokens: 1500, ...(conEsfuerzo ? { reasoningEffort: "low" as const } : {}) };
}

export interface ResultadoCascadaReal {
  readonly resultados: readonly { readonly id: string; readonly ok: boolean; readonly graders: readonly ResultadoGrader[]; readonly error?: string; readonly traza?: readonly string[]; readonly costoUsd: number; readonly herramientasRechazadas: number }[];
  readonly gastoUsd: number;
  readonly latenciaMedianaMs: number | null;
  readonly latenciaP95Ms: number | null;
  readonly noCorridos: readonly string[];
  readonly cortadoPorTope: boolean;
}

class TopeDeGastoVoz extends Error {}

export async function ejecutarCascadaReal(opts: OpcionesCascadaReal): Promise<ResultadoCascadaReal> {
  const proveedor = new OpenRouterProvider({
    apiKey: opts.apiKey,
    model: opts.model,
    appName: "Atiende evals voz",
    params: paramsCascadaEvals(opts.model),
    routing: { zdr: true, only: [...opts.only] },
    ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
  });
  let gasto = 0;
  let gastoGuion = 0;
  const latencias: number[] = [];
  const llm: PuertoLlmVoz = {
    async completar(p) {
      if (gasto >= opts.maxUsd) throw new TopeDeGastoVoz();
      const mensajes: LlmMessage[] = p.mensajes.map((m) => {
        if (m.role === "assistant") return { role: "assistant", content: m.content, ...(m.toolCalls ? { toolCalls: m.toolCalls.map((t) => ({ id: t.id, name: t.nombre, argumentsJson: t.argsJson })) } : {}) };
        if (m.role === "tool") return { role: "tool", toolCallId: m.toolCallId, content: m.content };
        return { role: "user", content: m.content };
      });
      const t0 = Date.now();
      const r = await proveedor.complete({
        system: p.system,
        messages: mensajes,
        tools: p.herramientas.map((h) => ({ name: h.name, description: h.description, parameters: h.parameters as unknown as Record<string, unknown> })),
        maxOutputTokens: 400,
        ...(p.senal ? { signal: p.senal } : {}),
      });
      latencias.push(Date.now() - t0);
      gasto += r.costUsd;
      gastoGuion += r.costUsd;
      return { texto: r.text, toolCalls: (r.toolCalls ?? []).map((t) => ({ id: t.id, nombre: t.name, argsJson: t.argumentsJson })), costoMicroUsd: Math.max(0, Math.round(r.costUsd * 1_000_000)), costoReal: true };
    },
  };
  const clienteReactivo = opts.modeloCliente
    ? crearClienteReactivoVoz({ apiKey: opts.apiKey, model: opts.modeloCliente, alCosto: (usd) => void ((gasto += usd), (gastoGuion += usd)), ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) })
    : undefined;
  const mundoRef = crearMundoVoz();
  const branches = [
    { propertyId: mundoRef.propertyId, slug: "fco-montejo", name: "Francisco de Montejo", address: null },
    { propertyId: "altabrisa", slug: "altabrisa", name: "Altabrisa", address: null },
  ];
  // Torneo 20-dic: por omisión la instrucción de una sucursal CON el comportamiento sembrado (como 10 de las 16 de producción); VOZ_EVALS_INSTRUCCION=base usa la de siempre.
  const instruccion = process.env.VOZ_EVALS_INSTRUCCION === "base" ? instruccionVozPm(branches, "lunes 18:30", "lunes", "fco-montejo") : instruccionVozPmConReglas(branches, "lunes 18:30", "lunes", "fco-montejo");
  const seleccion = guionesParaModeloReal(guionesDeCorridaReal(), opts.guiones);
  const resultados: ResultadoCascadaReal["resultados"][number][] = [];
  const noCorridos: string[] = [];
  let cortado = false;
  for (const guion of seleccion) {
    if (cortado || gasto >= opts.maxUsd) {
      cortado = true;
      noCorridos.push(guion.id);
      continue;
    }
    gastoGuion = 0;
    try {
      const llamada = await correrGuion(guion, { instruccion, ...(clienteReactivo ? { clienteReactivo } : {}), proveedor: () => crearProveedorCascadaLlamada({ apiKey: "sin-uso-en-modo-texto", llm, fetchFn: fetchSinAudio }) });
      const graders = await evaluarLlamada(llamada);
      const herramientasRechazadas = llamada.tools.filter((t) => typeof t.resultado === "object" && t.resultado !== null && "error" in t.resultado).length;
      const ok = graders.every((g) => g.ok);
      resultados.push({ id: guion.id, ok, graders, costoUsd: gastoGuion, herramientasRechazadas, ...(!ok && process.env.VOZ_EVALS_TRAZA === "1" ? { traza: trazaLlamada(llamada) } : {}) });
    } catch (err) {
      if (err instanceof TopeDeGastoVoz) {
        cortado = true;
        noCorridos.push(guion.id);
        continue;
      }
      resultados.push({ id: guion.id, ok: false, graders: [], error: err instanceof Error ? err.message.slice(0, 200) : "error", costoUsd: gastoGuion, herramientasRechazadas: 0 });
    }
  }
  return { resultados, gastoUsd: gasto, latenciaMedianaMs: percentil(latencias, 50), latenciaP95Ms: percentil(latencias, 95), noCorridos, cortadoPorTope: cortado };
}
