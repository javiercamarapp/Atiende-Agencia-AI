// MODO REAL de la prueba ciega de voz (manual; NUNCA corre en CI ni en `npm test`): los mismos guiones y graders, pero el agente es
// Gemini Live de verdad (sesion de texto con transcripcion). Protecciones:
//   * exige VOZ_EVALS_REAL=1 y GEMINI_API_KEY (sin ellas lanza antes de abrir ninguna conexion);
//   * tope de gasto ESTIMADO (VOZ_EVALS_MAX_USD, por omision 1): costo = minutos de pared de cada guion x VOZ_EVALS_USD_POR_MIN
//     (por omision US$0.075, el punto medio de la facturacion compuesta); se corta al alcanzarlo y lista los guiones sin correr;
//   * el modelo sale de GEMINI_LIVE_MODEL (por omision el del ADR, SIN verificar contra la API real);
//   * se omiten los guiones `soloFalso` (dependen de provocar fallas del proveedor).
//   * el cliente es REACTIVO (cliente-reactivo.ts, OPENROUTER_API_KEY y VOZ_EVALS_MODEL_CLIENTE, por omision openai/gpt-6-luna con ZDR): responde a lo
//     que el modelo pregunta con los datos del guion; su costo real se suma al tope. VOZ_EVALS_CLIENTE_FIJO=1 vuelve a los turnos fijos;
//   * VOZ_EVALS_HUMANIZAR=1 anexa el bloque de naturalidad del preset restaurante-humano a la instruccion (los mismos graders deben seguir en 0 violaciones).
// Uso: VOZ_EVALS_REAL=1 GEMINI_API_KEY=... npm run evals:voz:real -w @atiende/domain-restaurantes
import { crearProveedorGeminiLlamada } from "../llamada/gemini-live-sesion.ts";
import type { CrearSocketLive } from "../llamada/gemini-live-sesion.ts";
import { GEMINI_LIVE_MODELO } from "../gemini-live-provider.ts";
import { VOZ_PLATAFORMA, conInstruccionHumana } from "@atiende/voice-core";
import { crearClienteReactivoVoz, guionesParaModeloReal, trazaLlamada } from "./cliente-reactivo.ts";
import { correrGuion } from "./correr-guion.ts";
import { evaluarLlamada } from "./graders-voz.ts";
import { guionesDeCorridaReal } from "./guiones-adversarios.ts";
import { crearMundoVoz } from "./mundo-voz.ts";
import { instruccionVozPm } from "./prompt-voz.ts";
import type { ResultadoGrader } from "./tipos.ts";

export interface OpcionesRealVoz {
  readonly apiKey: string;
  readonly model: string;
  readonly maxUsd: number;
  readonly usdPorMin: number;
  readonly guiones?: readonly string[];
  readonly voiceId: string;
  /** Anexa el bloque de naturalidad del preset restaurante-humano (VOZ_EVALS_HUMANIZAR=1): para comprobar con el LLM real que no rompe ninguna regla dura. */
  readonly humanizar?: boolean;
  /** Cliente reactivo (por omision) o turnos fijos del guion (`null`, VOZ_EVALS_CLIENTE_FIJO=1). */
  readonly cliente?: { readonly apiKey: string; readonly model: string; readonly baseUrl?: string; readonly maxTrasHerramientaMs?: number } | null;
  /** Solo pruebas: socket falso en lugar del WebSocket real. */
  readonly crearSocket?: CrearSocketLive;
}

/** Umbrales de pedido grande con los que corre la prueba ciega con proveedor falso (tests/support/pedido-grande-con-espera.ts). Produccion no los
 * define (decision del 9-nov: sin espera por omision), pero V22 prueba la regla CUANDO se configura; sin ellos el modo real media otra cosa. */
const UMBRALES_PEDIDO_GRANDE_PRUEBA_CIEGA: Readonly<Record<string, string>> = {
  PM_PEDIDO_GRANDE_TOTAL_MXN: "4000",
  PM_PEDIDO_GRANDE_KG: "5",
  PM_PEDIDO_GRANDE_SIN_HISTORIAL_EFECTIVO_MXN: "2500",
};

/** Pone en `env` los umbrales que falten (respeta los ya definidos) y devuelve los nombres puestos. */
export function prepararEntornoPruebaCiega(env: Record<string, string | undefined> = process.env): string[] {
  const puestos: string[] = [];
  for (const [k, v] of Object.entries(UMBRALES_PEDIDO_GRANDE_PRUEBA_CIEGA)) {
    if (env[k] === undefined || env[k] === "") {
      env[k] = v;
      puestos.push(k);
    }
  }
  return puestos;
}

export function opcionesRealVozDesdeEntorno(env: Readonly<Record<string, string | undefined>> = process.env): OpcionesRealVoz {
  if (env.VOZ_EVALS_REAL !== "1") throw new Error("Modo real apagado: define VOZ_EVALS_REAL=1 (cuesta dinero; nunca corre en CI).");
  if (!env.GEMINI_API_KEY) throw new Error("Falta GEMINI_API_KEY.");
  const maxUsd = Number(env.VOZ_EVALS_MAX_USD ?? "1");
  // Por omision el punto medio de la facturacion compuesta de Gemini Live (US$0.075/min; src/costo-gemini.ts), no el US$0.04 lineal del ADR.
  const usdPorMin = Number(env.VOZ_EVALS_USD_POR_MIN ?? String(VOZ_PLATAFORMA.gemini.precioMicroUsdPorMinuto / 1_000_000));
  if (!Number.isFinite(maxUsd) || maxUsd <= 0) throw new Error("VOZ_EVALS_MAX_USD debe ser un numero positivo.");
  if (!Number.isFinite(usdPorMin) || usdPorMin <= 0) throw new Error("VOZ_EVALS_USD_POR_MIN debe ser un numero positivo.");
  const clienteFijo = env.VOZ_EVALS_CLIENTE_FIJO === "1";
  if (!clienteFijo && !env.OPENROUTER_API_KEY) throw new Error("Falta OPENROUTER_API_KEY para el cliente reactivo (o define VOZ_EVALS_CLIENTE_FIJO=1).");
  return {
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_LIVE_MODEL || GEMINI_LIVE_MODELO,
    maxUsd,
    usdPorMin,
    guiones: env.VOZ_EVALS_GUIONES?.split(",").map((s) => s.trim()).filter(Boolean),
    voiceId: env.VOZ_EVALS_VOZ || "Kore",
    humanizar: env.VOZ_EVALS_HUMANIZAR === "1",
    cliente: clienteFijo ? null : { apiKey: env.OPENROUTER_API_KEY!, model: env.VOZ_EVALS_MODEL_CLIENTE || "openai/gpt-6-luna", ...(Number(env.VOZ_EVALS_MAX_TRAS_HERRAMIENTA_MS) > 0 ? { maxTrasHerramientaMs: Number(env.VOZ_EVALS_MAX_TRAS_HERRAMIENTA_MS) } : {}) },
  };
}

export interface ResultadoRealVoz {
  readonly resultados: readonly { readonly id: string; readonly ok: boolean; readonly graders: readonly ResultadoGrader[]; readonly error?: string; readonly traza?: readonly string[] }[];
  readonly gastoUsdEstimado: number;
  readonly noCorridos: readonly string[];
  readonly cortadoPorTope: boolean;
}

export async function ejecutarPruebaCiegaReal(opts: OpcionesRealVoz, ahora: () => number = Date.now): Promise<ResultadoRealVoz> {
  const mundoRef = crearMundoVoz();
  const branches = [
    { propertyId: mundoRef.propertyId, slug: "fco-montejo", name: "Francisco de Montejo", address: null },
    { propertyId: "altabrisa", slug: "altabrisa", name: "Altabrisa", address: null },
  ];
  const instruccion = conInstruccionHumana(instruccionVozPm(branches, "lunes 18:30", "lunes", "fco-montejo"), opts.humanizar === true);
  const seleccion = guionesParaModeloReal(guionesDeCorridaReal(), opts.guiones);
  const resultados: ResultadoRealVoz["resultados"][number][] = [];
  const noCorridos: string[] = [];
  let gasto = 0;
  let cortado = false;
  const clienteReactivo = opts.cliente ? crearClienteReactivoVoz({ ...opts.cliente, alCosto: (usd) => void (gasto += usd) }) : undefined;
  for (const guion of seleccion) {
    if (cortado || gasto >= opts.maxUsd) {
      cortado = true;
      noCorridos.push(guion.id);
      continue;
    }
    const t0 = ahora();
    try {
      const llamada = await correrGuion(guion, {
        instruccion,
        voiceId: opts.voiceId,
        ...(clienteReactivo ? { clienteReactivo } : {}),
        proveedor: () => crearProveedorGeminiLlamada({ apiKey: opts.apiKey, model: opts.model, ...(opts.crearSocket ? { crearSocket: opts.crearSocket } : {}) }),
      });
      const graders = await evaluarLlamada(llamada);
      const ok = graders.every((g) => g.ok);
      resultados.push({ id: guion.id, ok, graders, ...(!ok && process.env.VOZ_EVALS_TRAZA === "1" ? { traza: trazaLlamada(llamada) } : {}) });
    } catch (err) {
      resultados.push({ id: guion.id, ok: false, graders: [], error: err instanceof Error ? err.message.replace(/key=[^&\s]+/g, "key=***") : "error" });
    }
    gasto += ((ahora() - t0) / 60_000) * opts.usdPorMin;
  }
  return { resultados, gastoUsdEstimado: gasto, noCorridos, cortadoPorTope: cortado };
}
