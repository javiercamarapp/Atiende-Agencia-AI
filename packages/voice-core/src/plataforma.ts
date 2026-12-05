// Arma la escalera de la plataforma a partir de las credenciales: es lo que usa el worker de voz (y el simulador "real") de CUALQUIER vertical.
// Ninguna vertical elige proveedor: todas pasan por aqui, con `VOZ_PLATAFORMA`.
import type { ReglaConfirmacion } from "./llamada/cascada-v2/herramientas.ts";
import { VOZ_PLATAFORMA } from "./config-plataforma.ts";
import type { ConfigPlataformaVoz, EscalonVoz } from "./config-plataforma.ts";
import { crearEscaleraLlamada } from "./escalera.ts";
import type { EscalonLlamada, EscaleraLlamada, OpcionesEscalera } from "./escalera.ts";
import { crearProveedorCascadaLlamada } from "./llamada/cascada-openrouter.ts";
import type { PuertoLlmVoz } from "./llamada/cascada-openrouter.ts";
import { crearProveedorCascadaV2 } from "./llamada/cascada-v2/index.ts";
import type { CrearSocketDeepgram } from "./llamada/cascada-v2/index.ts";
import type { SumideroLog } from "./llamada/log-sin-pii.ts";
import { VozNoConfiguradaError } from "./provider.ts";
import { crearProveedorGeminiLlamada } from "./llamada/gemini-live-sesion.ts";
import type { CrearSocketLive, GeminiLiveSesionOpciones, VertexLiveOpciones } from "./llamada/gemini-live-sesion.ts";

export interface CredencialesVoz {
  /** `GEMINI_API_KEY`: habilita el escalon 1. */
  readonly geminiApiKey: string | null;
  /** `OPENROUTER_API_KEY` (la misma del texto): habilita la cascada de respaldo (con el puerto del LLM) y, junto con `deepgramApiKey`, la cascada v2. */
  readonly openrouterApiKey: string | null;
  /** `DEEPGRAM_API_KEY`: UNA sola llave para el STT y el TTS de la cascada v2 (respaldo de cada etapa cuando hay ElevenLabs). */
  readonly deepgramApiKey?: string | null;
  /** `ELEVENLABS_API_KEY`: Scribe v2 Realtime + eleven_v4_turbo como etapas principales de la cascada v2. */
  readonly elevenlabsApiKey?: string | null;
  /** INTERRUPTOR de la cascada v2 (`VOZ_CASCADA_V2_HABILITADA`): APAGADO por omision. Con la llave de Deepgram cargada pero sin habilitar, el escalon no abre (la escalera
   * sigue con Gemini Live y la cascada de respaldo) hasta que el smoke manual pase y alguien lo encienda. */
  readonly cascadaV2Habilitada?: boolean;
}

export interface DepsPlataformaVoz extends CredencialesVoz {
  /** Gateway de texto (agent-core) detras de un puerto; sin el, la cascada no puede pensar y queda sin configurar. */
  readonly llm: PuertoLlmVoz | null;
  /** Puerto del LLM EN STREAMING de la cascada v2 (honra el modelo y el esfuerzo por turno). Sin el, la cascada v2 queda sin configurar. */
  readonly llmV2?: PuertoLlmVoz | null;
  /** Cerebro de dos niveles de la cascada v2 (`config.cascadaV2.llm.dosNiveles`: preciso, rapido y peticion de respaldo con plazo al primer token). Solo con un
   * `llmV2` SIN estado (el puerto de OpenRouter): un puerto con estado no admite dos peticiones del mismo turno. Apagado por omision. */
  readonly dosNiveles?: boolean;
  /** Ver `CascadaV2Opciones.confirmacionAntesDeCrear` (restaurantes: confirmar_resumen / crear_pedido). */
  readonly confirmacionAntesDeCrear?: ReglaConfirmacion;
  /** Ver `CascadaV2Opciones.cierreServidor`: `false` apaga el cierre del pedido por el servidor; sin valor rige `config.cascadaV2.cierreServidor.habilitado`. */
  readonly cierreServidor?: boolean;
  /** Ver `CascadaV2Opciones.omitirAcuse`: guardia de riesgo de la vertical (sin acuse en ese turno). */
  readonly omitirAcuse?: (texto: string) => boolean;
  readonly crearSocketDeepgram?: CrearSocketDeepgram;
  /** Registro de eventos de la cascada v2 (sin PII: modelo, tokens, latencias). */
  readonly log?: SumideroLog;
  readonly config?: ConfigPlataformaVoz;
  readonly fetchFn?: typeof fetch;
  readonly crearSocket?: CrearSocketLive;
  /** Adaptador de Vertex AI en lugar de la Gemini API (`GEMINI_BACKEND=vertex`); la `geminiApiKey` deja de usarse para el escalon 1. */
  readonly vertex?: VertexLiveOpciones;
  /** Herramientas de solo lectura que el escalon de Gemini puede correr en paralelo (ver `GeminiLiveSesionOpciones.herramientasEnParalelo`). */
  readonly herramientasEnParalelo?: ReadonlySet<string>;
  /** Ajuste fino del VAD sin tocar codigo (`VOICE_VAD_*` en el worker). */
  readonly vad?: GeminiLiveSesionOpciones["vad"];
}

export interface EstadoEscalonVoz {
  readonly escalon: EscalonVoz;
  readonly configurado: boolean;
  /** Que falta, en claro (nunca la llave). */
  readonly detalle: string;
}

export interface EstadoEscaleraVoz {
  /** true si al menos un escalon puede atender una llamada. */
  readonly operativa: boolean;
  readonly escalones: readonly EstadoEscalonVoz[];
}

const lleno = (v: string | null): boolean => v !== null && v.trim() !== "";

/** Estado HONESTO de la escalera para el panel: que escalones tienen credencial. No abre sesiones ni gasta. */
export function estadoEscalera(deps: Pick<DepsPlataformaVoz, "geminiApiKey" | "openrouterApiKey" | "llm" | "cascadaV2Habilitada"> & { readonly deepgramApiKey?: string | null; readonly elevenlabsApiKey?: string | null; readonly vertex?: VertexLiveOpciones }): EstadoEscaleraVoz {
  const gemini = deps.vertex ? true : lleno(deps.geminiApiKey);
  const cascada = lleno(deps.openrouterApiKey) && deps.llm !== null;
  const deepgram = lleno(deps.deepgramApiKey ?? null) || lleno(deps.elevenlabsApiKey ?? null);
  const habilitada = deps.cascadaV2Habilitada === true;
  const v2 = deepgram && cascada && habilitada;
  const escalones: EstadoEscalonVoz[] = [
    { escalon: "gemini-3.8-live", configurado: gemini, detalle: gemini ? (deps.vertex ? "Vertex AI configurado (no se probó la red)." : "Credencial presente (no se probó la red).") : "Falta GEMINI_API_KEY." },
    {
      escalon: "cascada-v2",
      configurado: v2,
      detalle: v2
        ? "Credenciales presentes y escalón habilitado (no se probó la red)."
        : !habilitada
          ? "No disponible aún: requiere habilitar cascada-v2 (VOZ_CASCADA_V2_HABILITADA) tras la prueba real."
        : !deepgram
          ? "No disponible aún: requiere ELEVENLABS_API_KEY o DEEPGRAM_API_KEY."
          : lleno(deps.openrouterApiKey)
            ? "No disponible aún: requiere el gateway de texto del servidor."
            : "No disponible aún: requiere OPENROUTER_API_KEY.",
    },
    {
      escalon: "cascada-openrouter",
      configurado: cascada,
      detalle: cascada ? "Credencial presente (no se probó la red)." : lleno(deps.openrouterApiKey) ? "Falta el gateway de texto del servidor." : "Falta OPENROUTER_API_KEY.",
    },
  ];
  return { operativa: gemini || cascada || v2, escalones };
}

/** Los escalones en el orden de la escalera de plataforma; los que no tienen credencial lanzan `VozNoConfiguradaError` y se saltan. */
export function crearEscalonesPlataforma(deps: DepsPlataformaVoz): EscalonLlamada[] {
  const config = deps.config ?? VOZ_PLATAFORMA;
  const gemini = crearProveedorGeminiLlamada({ apiKey: deps.geminiApiKey, model: config.gemini.modelo, ...(deps.vertex ? { vertex: deps.vertex } : {}), ...(deps.herramientasEnParalelo ? { herramientasEnParalelo: deps.herramientasEnParalelo } : {}), ...(deps.vad ? { vad: deps.vad } : {}), ...(deps.crearSocket ? { crearSocket: deps.crearSocket } : {}) });
  const cascada = crearProveedorCascadaLlamada({
    apiKey: deps.openrouterApiKey,
    llm: deps.llm ?? { completar: () => Promise.reject(new Error("sin gateway de texto")) },
    config,
    ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
  });
  const sinGateway: EscalonLlamada["abrirSesion"] = () => Promise.reject(new VozNoConfiguradaError("Voz no configurada: la cascada necesita el gateway de texto."));
  const v2 = deps.llmV2 && deps.cascadaV2Habilitada === true
    ? crearProveedorCascadaV2({
        deepgramApiKey: deps.deepgramApiKey ?? null,
        elevenlabsApiKey: deps.elevenlabsApiKey ?? null,
        llm: deps.llmV2,
        ...(deps.dosNiveles === true
          ? { modeloLlm: config.cascadaV2.llm.dosNiveles.modelo, modeloRapido: config.cascadaV2.llm.dosNiveles.modeloRapido, plazoLlm: { plazoMs: config.cascadaV2.llm.dosNiveles.plazoPrimerTokenMs, modeloRespaldo: config.cascadaV2.llm.dosNiveles.modeloRespaldo }, ignorarAsentimientosOcupado: true, acuseRapido: true }
          : {}),
        ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
        config,
        ...(deps.crearSocketDeepgram ? { crearSocket: deps.crearSocketDeepgram } : {}),
        ...(deps.herramientasEnParalelo ? { herramientasEnParalelo: deps.herramientasEnParalelo } : {}),
        ...(deps.confirmacionAntesDeCrear ? { confirmacionAntesDeCrear: deps.confirmacionAntesDeCrear } : {}),
        ...(deps.cierreServidor !== undefined ? { cierreServidor: deps.cierreServidor } : {}),
        ...(deps.omitirAcuse ? { omitirAcuse: deps.omitirAcuse } : {}),
        ...(deps.log ? { log: deps.log } : {}),
      })
    : null;
  const porId: Record<EscalonVoz, EscalonLlamada> = {
    "gemini-3.8-live": { id: "gemini-3.8-live", abrirSesion: gemini.abrirSesion },
    "cascada-v2": { id: "cascada-v2", abrirSesion: v2 ? v2.abrirSesion : deps.cascadaV2Habilitada === true ? sinGateway : () => Promise.reject(new VozNoConfiguradaError("Voz no configurada: la cascada v2 no esta habilitada (VOZ_CASCADA_V2_HABILITADA).")) },
    "cascada-openrouter": { id: "cascada-openrouter", abrirSesion: deps.llm ? cascada.abrirSesion : sinGateway },
  };
  return config.escalera.map((id) => porId[id]);
}

/** Escalera lista para UNA llamada. */
export function crearEscaleraPlataforma(deps: DepsPlataformaVoz, opts?: OpcionesEscalera): EscaleraLlamada {
  return crearEscaleraLlamada(crearEscalonesPlataforma(deps), opts);
}
