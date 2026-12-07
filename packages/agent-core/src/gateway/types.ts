// ═══════════════════════════════════════════════════════════════════════════
// Tipos públicos del GATEWAY LLM ÚNICO (packages/agent-core/src/gateway).
//
// Un solo punto de entrada para TODAS las verticales del monorepo fusionado
// (hoteles, restaurantes, rentas, citas, licitaciones) hacia cualquier
// proveedor de modelo. Sustituye los tres motores que existían por separado:
//   - atiende.ai: circuit breaker respaldado en Redis (src/lib/llm/circuit-breaker.ts).
//   - proyecto origen: escalera de fallback cross-provider (src/lib/llm/openrouter.ts)
//                 y presupuesto con reserva-antes-de-gastar (src/lib/llm/budget.ts).
//   - licitaciones: gate de residencia EE.UU. configurable, nunca hardcodeado
//                 a un proveedor (packages/agents/src/llm/router.ts + provider.ts).
// ═══════════════════════════════════════════════════════════════════════════

/** Carril de gasto: decide qué techo de presupuesto frena la llamada y si
 *  compite por la reserva protegida del camino interactivo. Mismo concepto
 *  que `PropositoIa` en el proyecto origen (interactivo/ocr_lote/fondo), renombrado a
 *  inglés porque este paquete es compartido entre 5 verticales, no solo la
 *  de origen. */
export type LlmLane = 'interactive' | 'batch' | 'background';

export const LLM_LANES: readonly LlmLane[] = ['interactive', 'batch', 'background'] as const;

/**
 * Una llamada a herramienta que el modelo decidió hacer — mismo shape que
 * `tool_calls[i]` en la respuesta de OpenAI/OpenRouter (`id` +
 * `function.name`/`function.arguments`, aplanado aquí a `name`/`argumentsJson`
 * porque el gateway es agnóstico de vertical y no necesita el envoltorio
 * `function`). `argumentsJson` es el JSON crudo tal como lo mandó el
 * proveedor — el llamador (turn handler de cada vertical) lo parsea, nunca el
 * gateway, para no imponer un schema de argumentos que el gateway no conoce.
 */
export interface LlmToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

/** Definición de una herramienta ofrecida al modelo — mismo shape reducido
 *  que `function` dentro de `tools[i]` en la Chat Completions API de
 *  OpenAI/OpenRouter (sin el envoltorio `{type:'function', function:{...}}}`,
 *  que los adaptadores arman internamente). `parameters` es un JSON Schema
 *  tal cual — el gateway no lo valida, solo lo reenvía al proveedor. */
export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** Audio de entrada (nota de voz) adjunto a un mensaje de usuario: se manda al proveedor como parte `input_audio`
 *  (base64 + formato) de Chat Completions. Los bytes viajan SOLO en la peticion: nunca se registran ni se guardan. */
export interface LlmAudioPart {
  /** Audio codificado en base64 (sin prefijo `data:`). */
  data: string;
  /** Formato de OpenRouter/OpenAI `input_audio.format`: 'ogg', 'mp3', 'wav', 'm4a', 'aac', 'flac'... */
  format: string;
}

/** Archivo de entrada (imagen o PDF, p. ej. el menu de un restaurante) adjunto a un mensaje de usuario: imagen como parte `image_url`
 *  (data URL) y PDF como parte `file` de Chat Completions/OpenRouter. Igual que el audio, los bytes viajan SOLO en la peticion: nunca se
 *  registran ni se guardan. Solo lo aceptan modelos con entrada de imagen/PDF (ver la modalidad de la actividad en apps/api). */
export interface LlmFilePart {
  kind: 'imagen' | 'pdf';
  /** image/png, image/jpeg, image/webp o application/pdf. */
  mimeType: string;
  /** Contenido en base64 (sin prefijo `data:`). */
  data: string;
  /** Nombre del archivo (solo PDF lo manda al proveedor). */
  filename: string;
}

export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string; audio?: LlmAudioPart; archivos?: LlmFilePart[] }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface LlmCompletionRequest {
  system: string;
  messages: LlmMessage[];
  /** Herramientas ofrecidas al modelo en esta llamada — omitir cuando el rol
   *  no usa tool-calling (comportamiento idéntico al de antes de este campo). */
  tools?: LlmToolDefinition[];
  /** Fuerza que el modelo llame a ESTA herramienta (`tool_choice` de OpenAI/
   *  OpenRouter: `{type:'function', function:{name}}`). Solo tiene efecto si `tools`
   *  incluye una con ese nombre; omitirlo deja la elección al modelo (comportamiento
   *  anterior). Todos los proveedores vigentes (OpenRouter, OpenAI) lo soportan. */
  toolChoice?: { name: string };
  maxOutputTokens?: number;
  /** Se envia solo si el modelo concreto la acepta: varios modelos 2026 (GPT-6, Claude 5.x,
   *  Gemini Flash-Lite) la rechazan o no la soportan, y con `require_parameters` un parametro no
   *  soportado deja la ruta sin endpoints (ver OpenRouterProvider / docs/LLM-GATEWAY.md). */
  temperature?: number;
  /** Salida estructurada (`response_format: json_schema` estricto) cuando el modelo la soporta.
   *  El llamador valida igualmente el JSON contra su propio esquema. */
  responseFormat?: { name: string; schema: Record<string, unknown> };
  /** Streaming: si se pasa, el proveedor pide `stream: true` y llama aqui con cada trozo de texto.
   *  El resultado final (herramientas, tokens, costo) llega igual en la promesa. Un fallo A MEDIO
   *  STREAM no se reintenta ni cae al siguiente modelo (ya se emitio texto): sube como error. */
  onTextDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface LlmCompletionResult {
  /** Puede venir vacío cuando el modelo respondió ÚNICAMENTE con tool_calls
   *  (sin texto que decir todavía) — mismo contrato real de OpenAI/OpenRouter
   *  que ya asumía `whatsapp-agent-core.ts` del origen (`msg.content ?? ""`). */
  text: string;
  /** Herramientas que el modelo decidió invocar en esta respuesta, si las hay. */
  toolCalls?: LlmToolCall[];
  /** Modelo concreto que respondió (puede diferir del solicitado si el
   *  proveedor hace su propio ruteo interno). */
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** Tokens de entrada servidos desde la cache de prompt (incluidos en `tokensIn`). */
  tokensCached?: number;
  /** Tokens de razonamiento (incluidos en `tokensOut`). */
  tokensReasoning?: number;
  costUsd: number;
  /** De donde sale `costUsd`: 'provider' = costo real que reporta el proveedor (OpenRouter
   *  usage accounting); 'table' = tabla de precios de respaldo; 'conservative' = modelo sin
   *  precio ni costo reportado, se uso un tope conservador. */
  costSource?: 'provider' | 'table' | 'conservative';
  /** Motivo con el que termino la generacion segun el proveedor (`stop`, `length`, `tool_calls`...). `length` = se agoto el tope de tokens; con razonamiento activo el contenido
   *  puede llegar VACIO (OpenRouter: los tokens de razonamiento cuentan contra `max_tokens`). Ausente si el proveedor no lo reporto. */
  finishReason?: string;
  /** El proveedor marco la respuesta como una NEGATIVA del modelo o de su filtro de contenido (`message.refusal` de Chat Completions, o `finish_reason: "content_filter"`).
   *  `text` trae entonces el texto generico de la negativa (casi siempre en ingles): no es una respuesta para el usuario final; quien llama decide con que sustituirla. */
  refusal?: boolean;
}

/**
 * Un proveedor plegable: cualquier backend de modelo (OpenRouter, OpenAI
 * directo, o uno nuevo mañana) implementa esta interfaz para
 * entrar a la escalera de fallback del gateway. "Plegable" = se agrega o se
 * quita de la configuración sin tocar el motor del gateway.
 *
 * `countryOfResidence` es lo que el gate de residencia (residency.ts) lee
 * para decidir si un proveedor puede atender tráfico cuando el gate está
 * activo — mismo campo que `LLMProvider.countryOfResidence` en
 * licitaciones/packages/agents/src/llm/provider.ts.
 */
export interface LlmProvider {
  readonly id: string;
  /** Modelo concreto al que apunta este escalon (si aplica): el estimador de costo lo usa para
   *  reservar con el precio real del modelo en vez de un tope generico. */
  readonly model?: string;
  /** Tope de tokens de salida que ESTE escalon realmente manda al proveedor para `req` (puede ser mayor que
   *  `req.maxOutputTokens`: p.ej. el piso `minMaxTokens` de un modelo que razona). El estimador de costo lo
   *  usa para no sub-reservar; sin el, se usa `req.maxOutputTokens`. */
  effectiveMaxOutputTokens?(req: LlmCompletionRequest): number;
  /** ISO 3166-1 alpha-2, p.ej. 'US', 'DE', 'FR'. */
  readonly countryOfResidence: string;
  complete(req: LlmCompletionRequest): Promise<LlmCompletionResult>;
}

/** Estimador de costo previo a la llamada, para poder RESERVAR antes de
 *  gastar (no se puede reservar sobre un costo que solo se conoce después
 *  de que el proveedor responde). Mismo rol que `calcCost` + `cotaEntradaEnTokens`
 *  en proyecto-origen/budget.ts y openrouter.ts. */
export type LlmCostEstimator = (provider: LlmProvider, req: LlmCompletionRequest) => number;
