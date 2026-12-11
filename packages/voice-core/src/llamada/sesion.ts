// Puerto de UNA sesion de conversacion con un proveedor de voz-a-voz (Gemini Live, la cascada OpenRouter, el falso del simulador).
// El controlador (`controlador.ts`) conduce la llamada contra este puerto; el audio (SIP/LiveKit) y el protocolo del
// proveedor quedan del otro lado. En modo texto (`enviarTexto`) se usa para el simulador y la prueba ciega manual.
import type { ToolDefinicion } from "./ejecutor-tools.ts";

export interface ToolCallPedida {
  readonly id: string;
  readonly nombre: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** Lectura PRECARGADA por la sesion (no la pidio el modelo): si falla o expira no cuenta como falla de herramienta de la llamada. */
  readonly precarga?: boolean;
}

/** A que componente (`deepgram`, `heygen`, `openrouter:<modelo>`) pertenece un aviso de costo: la escalera lo desglosa en `core.usage_cost_event`. */
export interface ComponenteSesionCosto {
  readonly proveedor: string;
  readonly unidad: "segundo" | "unidad";
  readonly cantidad: number;
}

export interface ManejadoresSesion {
  /** Texto (o transcripcion) de lo que dice el agente. */
  agenteDijo(texto: string): void;
  /** El agente termino su turno (turnComplete). */
  agenteTermino(): void;
  /** El proveedor corto al agente porque el cliente hablo encima (barge-in nativo del proveedor). */
  interrumpido(): void;
  /** Transcripcion de lo que dijo el cliente, si el proveedor la entrega. El manejador PUEDE devolver una promesa que se cumple cuando quien conduce la llamada ya la
   * proceso (guardias aplicadas y turno del cliente contado): la sesion que pida herramientas por su cuenta la espera (la cascada v2 la detecta en tiempo de ejecucion). */
  usuarioDijo?(texto: string): void;
  /** El agente pide una herramienta; la respuesta se devuelve al proveedor tal cual. */
  ejecutarTool(llamada: ToolCallPedida): Promise<unknown>;
  /** Lecturas que la vertical quiere PRECARGAR antes de la primera vuelta del modelo en este turno del cliente (`turno` empieza en 1): solo herramientas de LECTURA
   * (buscar producto, sucursal, cliente). La sesion las corre con `ejecutarTool` y le entrega al modelo la llamada y su resultado como si el las hubiera pedido. */
  precargar?(texto: string, turno: number): readonly { readonly nombre: string; readonly args: Readonly<Record<string, unknown>> }[];
  /** Nota de la vertical sobre este turno del cliente (p. ej. el nombre que deletreo, ya armado en codigo): el modelo la recibe delante de lo que dijo. null = nada. */
  anotar?(texto: string): string | null;
  /** Audio PCM16 del agente (24 kHz mono en Gemini) para reproducirlo al cliente; solo en sesiones con audio. */
  audioAgente?(pcm16: Uint8Array): void;
  /** Costo adicional (micro-USD) desde el ultimo aviso. `real` = sale de los tokens que reporto el proveedor (`usageMetadata`), no de una tarifa. */
  costo?(microUsd: number, real?: boolean, componente?: ComponenteSesionCosto): void;
  /** El proveedor se cayo (cierre inesperado, error de red o `goAway`). Lleva el handle de reanudacion si lo hay. */
  caido(razon: string, handleReanudacion: string | null): void;
}

export interface AperturaLlamada {
  readonly instruccion: string;
  readonly voiceId: string;
  readonly herramientas: readonly ToolDefinicion[];
  /** `temperature` de la organizacion (0..1) para el modelo de voz; sin valor, el del proveedor. */
  readonly temperatura?: number | null;
  /** Modelo de TEXTO que la organizacion eligio para la cascada (id de OpenRouter, de la lista permitida). Lo resuelve el puerto del LLM. */
  readonly modeloLlm?: string | null;
  /** Handle de reanudacion de una sesion previa (reconexion). */
  readonly reanudarHandle?: string | null;
  /** Conversacion hasta la caida (ya redactada) para sembrar una sesion NUEVA cuando no hay handle de reanudacion: la sesion continua en vez de arrancar de cero. */
  readonly historial?: readonly { readonly rol: "cliente" | "agente"; readonly texto: string }[];
  /** Nombres y apodos del menu que el STT de la cascada recibe como pista de vocabulario (tope `cascada.vocabularioMax`). Gemini Live no lo usa. */
  readonly vocabulario?: readonly string[];
  /** Voz telefonica de la sucursal para el TTS de la cascada v2 (id de ElevenLabs, `branch_voice_config.tts_voice_id`); null = la de la plataforma (Regina). Gemini Live no la usa. */
  readonly vozTelefono?: string | null;
  /** Reglas del prompt que solo aplican a un tema (dieta del prompt de voz): la cascada v2 las agrega a la conversacion cuando el cliente toca el tema
   * (`reglasActivadas`); los demas escalones las reciben todas dentro de `instruccion` (la escalera las fija con `instruccionConReglasFijas`). */
  readonly reglasCondicionales?: readonly ReglaCondicional[];
}

/** Regla por tema: `patron` es el `source` de una RegExp SIN acentos y en minusculas, probada con la bandera "i" contra el texto del cliente normalizado. */
export interface ReglaCondicional {
  readonly id: string;
  readonly patron: string;
  readonly texto: string;
}

export interface VozSesionLlamada {
  enviarTexto(texto: string): void;
  enviarAudio?(pcm16: Uint8Array): void;
  /** Hace callar al agente (el controlador lo usa si la maquina ordena cortar el audio). */
  interrumpir(): void;
  /** Una guardia determinista del controlador actuo sobre lo ultimo que dijo el cliente: el turno del modelo para ese mensaje (en curso o encolado) no habla. Opcional. */
  silenciarTurnoPendiente?(): void;
  cerrar(): Promise<void>;
}

export type AbrirSesionLlamada = (apertura: AperturaLlamada, manejadores: ManejadoresSesion) => Promise<VozSesionLlamada>;
