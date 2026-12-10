// UNA sola configuracion de voz de plataforma, igual para TODAS las verticales (restaurantes, hoteles y, despues, citas/licitaciones):
// la escalera de proveedores, los modelos y el precio por minuto con el que se estima el costo. Una vertical NO elige otro modelo ni otro
// proveedor por su cuenta (decision de Javier, 3-oct): lo suyo es la persona, el prompt, las tools y las guardias, no el motor ni el costo.
//
// Escalera HIBRIDA (decision de Javier, 3-oct 02:50; cascada v2 agregada el 13-oct):
//   1. Gemini Live directo (`GEMINI_API_KEY`, `gemini-3.8-live`)                         principal
//   2. Cascada v2 en streaming (`DEEPGRAM_API_KEY` + `OPENROUTER_API_KEY`): Deepgram STT -> LLM por OpenRouter -> Deepgram Aura-2 TTS
//   3. Cascada OpenRouter (`OPENROUTER_API_KEY`): STT -> Gemini por texto -> TTS          ultimo respaldo automatico si lo anterior falla o no hay llave
//   4. Humano / buzon con callback                                                         cuando no queda ningun escalon (maquina de la llamada)
// `gpt-live-1` salio de la escalera (pediria otra llave). El motor por sucursal y el reparto A/B (que escalon va primero) son del paquete P1, no de este archivo.
//
// Dinero siempre entero (micro-USD, como `core.llm_usage_daily`). Los precios son ESTIMACIONES de lista, no una factura: el evento de costo
// se registra con `costo_estimado = true` hasta conciliar contra el proveedor. Los identificadores de modelo de la cascada no se probaron contra
// la API real (no hay credencial en este entorno): se cambian AQUI, en un solo lugar, y aplican a todas las verticales a la vez.

export type EscalonVoz = "gemini-3.8-live" | "cascada-v2" | "cascada-openrouter";

/** Orden de la escalera: el primero que abre, atiende. */
export const ESCALERA_VOZ: readonly EscalonVoz[] = ["gemini-3.8-live", "cascada-v2", "cascada-openrouter"];

export interface ConfigPlataformaVoz {
  readonly escalera: readonly EscalonVoz[];
  readonly gemini: {
    readonly modelo: string;
    /** Temperatura de generacion por omision (0 = determinista: el agente vivo de PM corre asi, sin variar precios ni reglas). La de la ORGANIZACION (ajustes del agente) la reemplaza solo en Gemini Live y con tope
     * `TEMPERATURA_VOZ_LLAMADA_MAX` (0.4); la cascada conserva siempre `cascada.temperatura`. */
    readonly temperatura: number;
    /** `speechConfig.languageCode` del setup de la Gemini API (BCP-47); `null` = no enviarlo. Los modelos de audio nativo de la Gemini API ELIGEN el idioma
     * solos y no admiten `languageCode` (investigacion 4-oct): el idioma se fija en la instruccion (`instruccionIdioma`). */
    readonly idioma: string | null;
    /** `speechConfig.languageCode` del adaptador de Vertex AI, donde el parametro SI existe (por confirmar con la primera llamada real). */
    readonly idiomaVertex: string;
    /** Linea fija que va AL INICIO de la instruccion de sistema: fija el espanol de Mexico y el trato de usted (guia oficial de Live API). */
    readonly instruccionIdioma: string;
    /** Precio estimado por minuto de llamada (audio entrada + salida), micro-USD. Con la facturacion compuesta de Gemini Live (cada turno vuelve a cobrar
     * el audio acumulado) el punto medio de la investigacion es US$0.075/min; sirve de piso cuando el proveedor no reporta tokens. */
    readonly precioMicroUsdPorMinuto: number;
    /** Precio por MILLON de tokens (micro-USD por token) de `gemini-3.8-live`, nivel de pago: https://ai.google.dev/gemini-api/docs/pricing */
    readonly preciosTokenMicroUsd: { readonly textoEntrada: number; readonly audioEntrada: number; readonly textoSalida: number; readonly audioSalida: number };
    /** Como lee el worker `usageMetadata`: `por_turno` = cada mensaje trae los tokens de ESE turno (el prompt incluye el contexto acumulado, que Gemini vuelve a
     * cobrar: la facturacion compuesta) y se SUMAN; `acumulado` = cada mensaje trae el total de la sesion y se resta el anterior. VERIFICADO con la medicion cruda contra la API
     * (work/voz/medicion, 7 llamadas; investigacion §6.2): cada `usageMetadata` trae TODO el contexto del turno (el prompt crece turno a turno), asi que es `por_turno`
     * y NO se resta el anterior. No cambiar a `acumulado` por una conciliacion de factura sin revisar antes el desglose por modalidad. */
    readonly usoReportado: "por_turno" | "acumulado";
    /** Deteccion de actividad de voz del servidor. `silencioFinMs` cierra el turno del cliente; menos = responde antes pero corta al que hace pausas. */
    readonly vad: { readonly silencioFinMs: number; readonly prefijoMs: number; readonly sensibilidadFin: "END_SENSITIVITY_HIGH" | "END_SENSITIVITY_LOW" | null; readonly sensibilidadInicio: "START_SENSITIVITY_HIGH" | "START_SENSITIVITY_LOW" | null };
  };
  readonly cascada: {
    readonly baseUrl: string;
    readonly modeloStt: string;
    /** Modelo de texto: el que resuelva el gateway de agent-core para el rol de voz (la cascada solo lo nombra para el costo). */
    readonly modeloLlm: string;
    readonly modeloTts: string;
    /** Temperatura del modelo de texto de la cascada (mismo criterio que `gemini.temperatura`). */
    readonly temperatura: number;
    /** Tope de terminos de vocabulario (nombres y apodos del menu) que se pasan al STT como pista. */
    readonly vocabularioMax: number;
    /** Precio estimado por minuto de llamada, micro-USD (STT + LLM + TTS). Es el que usa el evento de costo. */
    readonly precioMicroUsdPorMinuto: number;
    /** Desglose de referencia (la cascada reporta costo por turno con estos). */
    readonly sttMicroUsdPorSegundoAudio: number;
    readonly ttsMicroUsdPorMilCaracteres: number;
  };
  /** Silencio (ms) que cierra el turno del cliente en la cascada (en Gemini lo decide el proveedor). */
  readonly cascadaSilencioFinTurnoMs: number;
  /** Cascada v2 en streaming: Deepgram (STT y TTS) + LLM por OpenRouter. Precios por componente (P4) y parametros del motor (P2). HeyGen queda solo como precio de referencia. */
  readonly cascadaV2: ConfigCascadaV2;
}

/** Promocion de precio con fecha de fin EXPLICITA: se evalua con un reloj inyectado (`ahora`), nunca con `Date.now()` suelto. */
export interface PromocionPrecio {
  /** Precio promocional (misma unidad que el precio de lista). */
  readonly precio: number;
  /** Instante (ISO 8601 con zona) en que la promocion YA no aplica (exclusivo). */
  readonly terminaEn: string;
}

export interface ConfigElevenLabs {
  readonly stt: {
    /** `model_id` del WebSocket `/v1/speech-to-text/realtime`. */
    readonly modelo: string;
    /** `language_code` (ISO 639-1). */
    readonly idioma: string;
    /** `commit_strategy` del WebSocket: `vad` (por omision: silencio) o `turn_prediction` (solo `scribe_v3_live`: el servidor confirma el segmento cuando un parcial llega
     * a `turn_probability` >= 0.9; el silencio del VAD sigue de respaldo). */
    readonly commitStrategy?: "vad" | "turn_prediction";
    /** Silencio (s) con el que el VAD del servidor confirma el segmento (`vad_silence_threshold_secs`, `commit_strategy=vad`). Equivale al `min_silence_duration` de Silero (0.55 s). */
    readonly vadSilencioS: number;
    /** Espera minima (ms) desde el ultimo segmento confirmado antes de cerrar el turno: si el cliente sigue hablando dentro de esta ventana, el turno continua (min endpointing 0.4 s). */
    readonly finTurnoMinMs: number;
    /** Espera maxima (ms) con texto parcial sin confirmar: pasado este tiempo sin cambios se fuerza el commit (max endpointing 3.0 s: la gente piensa mientras dicta). */
    readonly finTurnoMaxMs: number;
    /** Espera (ms) que sustituye a `finTurnoMaxMs` cuando el parcial es SOLO una afirmacion («si, correcto») y no cambia: en ruido el VAD no encuentra silencio.
     * Ausente = apagado (por omision: no se ha medido; ver `conFinTurnoAfirmacion`). */
    readonly finTurnoAfirmacionMs?: number;
    /** Tope de terminos del menu enviados como `keyterms`. */
    readonly keytermsMax: number;
    /** US$ por HORA de audio en streaming y el add-on de keyterms (lista del 6-nov-2026; Scribe v2 Realtime 0.39 + 0.08 US$/h). */
    readonly usdPorHora: number;
    readonly usdPorHoraKeyterms: number;
    /** Compuerta de voz de fondo (pide `include_timestamps`): descarta un segmento confirmado `dbBajoVoz` dB por debajo de la mediana de los segmentos aceptados del
     * cliente Y con logprob medio por debajo de `logprobMax`, una vez aceptados `segmentosMin`. null = apagada (por omision; ver `COMPUERTA_FONDO_ELEVENLABS`). `filter_background_audio` NO se usa: medido el 6-nov-2026
     * con 100 clips, el WER pasa de 23.7 % a 24.0 % y el limpio de 8.9 % a 14.0 %. */
    readonly compuertaFondo: { readonly dbBajoVoz: number; readonly logprobMax: number; readonly segmentosMin: number } | null;
    /** Compuerta por NIVEL (no cambia el protocolo): el STT mide el audio que envia. Un parcial o segmento cuyo nivel (p80 de 300 ms) queda a menos de `dbSobrePiso` dB
     * del piso de ruido (p20 de los ultimos 10 s) Y, si ya hay referencia, `dbBajoCliente` dB por debajo de la voz del cliente (mediana de sus segmentos aceptados) es
     * platica de fondo: no corta al agente ni mantiene abierto el turno; con referencia (un segmento del cliente ya aceptado) tampoco abre turno. Tras `descartesMax` descartes seguidos se apaga en esa llamada (nunca sorda).
     * En linea limpia el piso es muy bajo y nunca actua. null = apagada. */
    readonly compuertaNivel?: { readonly dbSobrePiso: number; readonly dbBajoCliente: number; readonly descartesMax: number } | null;
  };
  readonly tts: {
    /** `model_id` (eleven_v4_turbo: el unico modelo rapido que leyo bien «#512 x 45» y «$345» en la medicion). */
    readonly modelo: string;
    /** Voz por omision: Regina - Contact Center (mexicana, biblioteca de ElevenLabs). La sucursal la cambia con su voz telefonica (`tts_voice_id`). */
    readonly voz: string;
    readonly idioma: string;
    /** PCM lineal a la tasa de salida de la sala (24 kHz): `output_format=pcm_24000`, sin remuestrear. */
    readonly hzSalida: number;
    /** US$ por 1 000 caracteres (se descuenta de los creditos del plan). */
    readonly usdPorMilCaracteres: number;
    /** Tope de espera (ms) por trozo de audio de una frase. */
    readonly fraseTimeoutMs: number;
    /** Tope (ms) desde que se pide la frase hasta el PRIMER trozo de audio (incluye conexion y cabeceras): vencido, la frase falla con `tts_el_timeout` y el
     * respaldo (Aura-2) la repite. Menor que el plazo del LLM para que el cliente no oiga silencio. */
    readonly primerByteTimeoutMs: number;
  };
}

export interface ConfigCascadaV2 {
  /** Cierre del pedido por el SERVIDOR (dos palancas de latencia y exactitud, ver `cascada-v2/sesion.ts`): (1) el resumen que entrega la herramienta de cotizar (`resumen_hablado`)
   * lo dice la sesion sin otra vuelta del modelo; (2) tras el «si» puro al resumen leido (la compuerta de siempre) y con `cierre_servidor` en la cotizacion, la sesion ejecuta
   * confirmar y crear sin el modelo y dice el texto fijo. Solo actua si la API manda esos campos; el worker lo apaga con `VOZ_CIERRE_SERVIDOR=0`. */
  readonly cierreServidor: {
    readonly habilitado: boolean;
    /** Lo que se dice tras crear el pedido si la herramienta no trae `mensaje_al_cliente`. No promete hora ni folio. */
    readonly fraseRegistrado: string;
  };
  readonly deepgram: {
    /** Modelo de STT en streaming: Nova-3 monolingue, codigos `es` / `es-419` (docs de Deepgram; `es-MX` no figura para Nova-3). */
    readonly modelo: string;
    /** `language` del STT. Nova-3 admite `es` y `es-419` (espanol latinoamericano); `es-MX` NO existe para Nova-3. */
    readonly idioma: string;
    /** `endpointing` (ms de silencio que cierran el turno: Deepgram devuelve `speech_final`). Recomendado 300-500 para conversacion. */
    readonly endpointingMs: number;
    /** `utterance_end_ms` (respaldo del fin de turno: mensaje `UtteranceEnd` tras este hueco entre palabras). Deepgram no da beneficio por debajo de 1000. */
    readonly utteranceEndMs: number;
    /** Tope de `keyterm` (terminos del menu) por conexion. Deepgram admite hasta 500 tokens; recomienda 20-50 terminos. */
    readonly keytermsMax: number;
    /** Tasa (Hz) del audio PCM16 que recibe la sesion de la sala. */
    readonly hzEntrada: number;
    /** US$ por minuto de audio, STREAMING, pago por uso: tarifa VIGENTE. */
    readonly usdPorMinuto: number;
    /** US$ por minuto: tarifa anterior (la que uso el plan de voz del 10-oct). La vigente se publica como promocional por tiempo limitado, SIN fecha de fin: si sube, vuelve aqui. */
    readonly usdPorMinutoAnterior: number;
    /** US$ por minuto del add-on Keyterm Prompting (streaming, pago por uso), que se suma cuando la llamada manda vocabulario del menu como `keyterm`. */
    readonly usdPorMinutoKeyterms: number;
  };
  /** TTS alternativo: Deepgram Aura-2 (mismo proveedor y llave que el STT). */
  readonly deepgramAura2: {
    /** US$ por 1 000 caracteres, pago por uso. */
    readonly usdPorMilCaracteres: number;
    /** Voz por omision: DECISION DE JAVIER (14-oct-2026, tras escuchar las muestras): Aura-2 `estrella`, femenina mexicana (es-mx), identificador EXACTO `aura-2-estrella-es`
     * (https://developers.deepgram.com/docs/tts-models, leido el 2026-10-13). `aura-2-olivia-es` queda como alternativa configurable (la sucursal la elige con su `voiceId`). */
    readonly voz: string;
    /** Tasa (Hz) del PCM lineal que se pide al TTS: igual a la de salida de la sala (24 kHz), asi no hay remuestreo. */
    readonly hzSalida: number;
    /** Recorte del silencio INICIAL que Aura-2 antepone a cada frase (medido 520-710 ms por REST; por WebSocket sin verificar): se descarta lo que no pase de `umbral`
     * (energia RMS normalizada 0..1 de una ventana de 10 ms), con un tope de `maxMs` y dejando `rellenoMs` antes de la voz para no comer el ataque. */
    readonly silencioInicial: { readonly umbral: number; readonly maxMs: number; readonly rellenoMs: number };
    /** Tope de espera (ms) por trozo/fin de una frase: si Deepgram nunca manda `Flushed`, la frase falla con `tts_timeout` y la escalera decide. */
    readonly fraseTimeoutMs: number;
  };
  /** ElevenLabs (stack elegido el 6-nov-2026 con la medicion `PRUEBAS-STT-TTS-NOV.md`): Scribe v2 Realtime como STT y `eleven_v4_turbo` como TTS. Deepgram queda de RESPALDO
   * automatico de cada etapa (Nova-3 y Aura-2) dentro de la misma sesion; sin `ELEVENLABS_API_KEY` la cascada v2 usa Deepgram como siempre. */
  readonly elevenlabs: ConfigElevenLabs;
  readonly heygen: {
    /** US$ por MILLON de caracteres, precio de lista. */
    readonly usdPorMillonCaracteres: number;
    readonly promocion: PromocionPrecio;
  };
  readonly llm: {
    /** Cerebro por omision del motor (decision de Javier, 13-oct): Sonnet 5.5 con esfuerzo BAJO. El de PM (GPT-6 Luna) va en `dosNiveles` y es opt-in. */
    readonly modelo: string;
    /** Modelo configurable para turnos faciles (el selector por turno lo usa si se le pasa). */
    readonly modeloFacil: string;
    /** Cerebro de DOS NIVELES con plazo al primer token (decision del dueno de PM, 6-nov-2026). APAGADO por omision: el worker lo enciende con
     * `VOZ_CEREBRO_DOS_NIVELES=1` y solo con el puerto LLM de OpenRouter (un puerto con estado, como el cerebro suelto, no admite peticiones duplicadas). */
    readonly dosNiveles: {
      /** Preciso: todo lo que no es cortesia. */
      readonly modelo: string;
      /** Rapido: saludo y cortesia sin pedido en juego. */
      readonly modeloRapido: string;
      /** Peticion de respaldo (hedge) si el primero no da su primer token a tiempo o falla antes de hablar. */
      readonly modeloRespaldo: string;
      /** Plazo (ms) al primer token. */
      readonly plazoPrimerTokenMs: number;
    };
    /** Frases cortas de espera (solo con el plazo encendido). Se dice UNA por llamada, como mucho, y solo si pasan `esperaMinMs` sin audio del agente. */
    readonly frasesEspera: readonly string[];
    /** Silencio minimo (ms) del agente en un turno antes de decir la frase de espera. Independiente del plazo del hedge: con el hedge a 2.5 s la frase sonaba
     * en casi cada turno y el cliente contestaba «si» encima de la respuesta real (E2E del 6-nov-2026). */
    readonly esperaMinMs: number;
    /** Lo que se dice si el modelo solo afirmo el registro del pedido sin que crear_pedido tuviera exito (la afirmacion no se dice). */
    readonly fraseSinRegistro: string;
    /** `reasoning.effort` de OpenRouter para los modelos Anthropic (Sonnet 5.5 tiene razonamiento obligatorio: `none` se rechaza). */
    readonly esfuerzo: "low" | "medium" | "high";
    /** RETENCION CERO (decision de Javier, 14-oct-2026): el cerebro de voz solo se enruta a endpoints con Zero Data Retention de OpenRouter (`provider.zdr: true`),
     * y de ellos solo a los de estos proveedores (Vertex y Bedrock sirven Claude con ZDR; Anthropic directo no figura en /api/v1/endpoints/zdr). Cuesta ~0.6 s mas al primer token. */
    readonly proveedoresZdr: readonly string[];
    /** Tope de tokens de salida, INCLUIDO el razonamiento. Es un PISO alto a proposito (igual que el gateway): con 400 el benchmark midio 5.3 % de respuestas cortadas y con 1 500, 0.03 %;
     * si el razonamiento agota el tope, OpenRouter devuelve el contenido vacio con finish_reason "length". La respuesta hablada sigue siendo corta por la instruccion, no por este tope. */
    readonly topeSalidaTokens: number;
    /** Lo que se dice si el modelo responde vacio dos veces seguidas (nunca se deja al cliente en silencio). */
    readonly fraseRespaldo: string;
    /** Lo que se dice tras una respuesta cortada por el tope de tokens (`finish_reason: length`) en lugar de leer la oracion truncada. */
    readonly fraseCorte: string;
    /** El costo del LLM NO se calcula con una tarifa: es el `usage.cost` que OpenRouter reporta en cada respuesta (`costo_estimado = false`). */
    readonly fuenteCosto: "openrouter-usage-cost";
  };
  /** Segmentacion del texto del LLM en frases para sintetizar por frase. */
  readonly frase: { readonly minCaracteres: number; readonly maxCaracteres: number };
  /** Piso estimado por minuto (micro-USD) cuando una etapa cae antes de reportar componentes: STT + TTS + LLM tipicos. El desglose por componente reemplaza este piso. */
  readonly precioMicroUsdPorMinuto: number;
}

/** Compuerta de voz de fondo de ElevenLabs para encenderla a mano (`compuertaFondo`). APAGADA por omision (revision #752 P1-4): pide `include_timestamps`, que cambia
 * el protocolo de Scribe RT, y no hay una E2E que muestre beneficio; la alineacion de tiempos por sesion no esta confirmada con la API real. */
export const COMPUERTA_FONDO_ELEVENLABS = Object.freeze({ dbBajoVoz: 12, logprobMax: -1.4, segmentosMin: 2 });

/** Compuerta por nivel del STT de ElevenLabs (E2E r2 7-nov-2026: con platica a 10 dB la condicion 4 dio 0/12). Medido sobre la cama de restaurante del arnes: la platica
 * llega a 57-59 dB (p80 de 300 ms) sobre un piso de ~52; el cliente a 63-74 dB. */
export const COMPUERTA_NIVEL_ELEVENLABS = Object.freeze({ dbSobrePiso: 8, dbBajoCliente: 7, descartesMax: 3 });

export const VOZ_PLATAFORMA: ConfigPlataformaVoz = Object.freeze({
  escalera: ESCALERA_VOZ,
  gemini: Object.freeze({
    modelo: "gemini-3.8-live",
    temperatura: 0,
    idioma: null,
    idiomaVertex: "es-US",
    instruccionIdioma: "Responda siempre y únicamente en español de México, tratando al cliente de usted. RESPOND UNMISTAKABLY IN MEXICAN SPANISH.",
    precioMicroUsdPorMinuto: 75_000,
    preciosTokenMicroUsd: Object.freeze({ textoEntrada: 0.75, audioEntrada: 3, textoSalida: 4.5, audioSalida: 12 }),
    usoReportado: "por_turno" as const,
    vad: Object.freeze({ silencioFinMs: 500, prefijoMs: 60, sensibilidadFin: "END_SENSITIVITY_HIGH" as const, sensibilidadInicio: null }),
  }),
  cascada: Object.freeze({
    baseUrl: "https://openrouter.ai/api/v1",
    modeloStt: "openai/whisper-large-v3-turbo",
    modeloLlm: "google/gemini-3.8-flash",
    modeloTts: "google/gemini-3.8-flash-tts",
    temperatura: 0,
    vocabularioMax: 200,
    precioMicroUsdPorMinuto: 14_000,
    sttMicroUsdPorSegundoAudio: 70,
    ttsMicroUsdPorMilCaracteres: 15_000,
  }),
  cascadaSilencioFinTurnoMs: 700,
  cascadaV2: Object.freeze({
    cierreServidor: Object.freeze({ habilitado: true, fraseRegistrado: "Listo, su pedido quedó registrado. ¿Le puedo ayudar con algo más?" }),
    // Deepgram: https://deepgram.com/pricing (leida el 2026-10-13): Nova-3 Monolingual streaming US$0.0048/min (tachado US$0.0077), Multilingual US$0.0058/min
    // (tachado US$0.0092); el add-on Keyterm Prompting (streaming) cuesta US$0.0013/min extra, sin tachado (el brief manda las palabras del menu como keyterms: tarifa
    // efectiva US$0.0061/min con vocabulario). La pagina marca las tarifas de streaming como promocionales por tiempo limitado y NO publica fecha de fin. El plan usaba US$0.0077.
    // Parametros del STT verificados en https://developers.deepgram.com/reference/speech-to-text/listen-streaming y /docs/models-languages-overview (13-oct-2026).
    deepgram: Object.freeze({ modelo: "nova-3", idioma: "es-419", endpointingMs: 400, utteranceEndMs: 1000, keytermsMax: 50, hzEntrada: 16_000, usdPorMinuto: 0.0048, usdPorMinutoAnterior: 0.0077, usdPorMinutoKeyterms: 0.0013 }),
    // Deepgram Aura-2 (TTS alternativo): https://deepgram.com/pricing (leida el 2026-10-13): US$0.030 por 1 000 caracteres pago por uso (US$0.027 en plan Growth),
    // sin marca de promocion. Se usa la tarifa de pago por uso (la mas alta).
    deepgramAura2: Object.freeze({ usdPorMilCaracteres: 0.03, voz: "aura-2-estrella-es", hzSalida: 24_000, silencioInicial: Object.freeze({ umbral: 0.01, maxMs: 800, rellenoMs: 20 }), fraseTimeoutMs: 8_000 }),
    // HeyGen NO se da por la voz definitiva (investigacion de arquitectura): limite FIJO de 30 solicitudes por minuto en todos los planes y solo entrega WAV a 44.1 kHz;
    // se mantiene como parametro configurable junto a Aura-2. HeyGen Voice: US$30 por millon de caracteres de lista y US$15 en promocion hasta el 31-oct-2026 (cifras del plan de voz y del brief de Javier, 10-oct-2026;
    // NO se pudieron contrastar con la pagina publica de HeyGen: no expone el precio por caracter sin sesion). La promocion termina al acabar el 31-oct en Merida
    // (UTC-6 fijo desde 2022): 2026-11-01T00:00-06:00. Confirmar la zona con HeyGen.
    heygen: Object.freeze({ usdPorMillonCaracteres: 30, promocion: Object.freeze({ precio: 15, terminaEn: "2026-11-01T00:00:00-06:00" }) }),
    // OpenRouter, leido el 2026-10-13 (/api/v1/models/<id>/endpoints): Haiku 5.5 US$0.10 / 0.50 por millon (cache 0.01); Sonnet 5.5 US$2 / 10 (cache 0.10).
    // Cerebro (decision de Javier, 13-oct): Sonnet 5.5 en esfuerzo bajo por omision; Haiku 5.5 queda como modelo configurable para turnos faciles.
    // ElevenLabs (lista del 6-nov-2026, PRUEBAS-STT-TTS-NOV.md): Scribe v2 Realtime 0.39 US$/h + keyterms 0.08 US$/h; eleven_v4_turbo 0.04 US$ por 1 000 caracteres (creditos del plan).
    elevenlabs: Object.freeze({
      stt: Object.freeze({ modelo: "scribe_v2_realtime", idioma: "es", vadSilencioS: 0.55, finTurnoMinMs: 400, finTurnoMaxMs: 3_000, keytermsMax: 50, usdPorHora: 0.39, usdPorHoraKeyterms: 0.08, compuertaFondo: null, compuertaNivel: COMPUERTA_NIVEL_ELEVENLABS }),
      tts: Object.freeze({ modelo: "eleven_v4_turbo", voz: "9Godp7dNohUvXk6qp0gS", idioma: "es", hzSalida: 24_000, usdPorMilCaracteres: 0.04, fraseTimeoutMs: 8_000, primerByteTimeoutMs: 2_500 }),
    }),
    // Cerebro de dos niveles de PM (decision del dueno, 6-nov-2026; opt-in con VOZ_CEREBRO_DOS_NIVELES=1): rapido google/gemini-3.5-flash-lite para turnos faciles,
    // preciso openai/gpt-6-luna para el resto y anthropic/claude-haiku-5.5 como peticion de respaldo si el primero no da su primer token en 2.5 s. Los tres tienen
    // endpoint ZDR en OpenRouter (/api/v1/endpoints/zdr, leido el 6-nov-2026): gpt-6-luna solo en Azure, por eso `azure` entra a la lista.
    llm: Object.freeze({ modelo: "anthropic/claude-sonnet-5.5", modeloFacil: "anthropic/claude-haiku-5.5", dosNiveles: Object.freeze({ modelo: "openai/gpt-6-luna", modeloRapido: "google/gemini-3.5-flash-lite", modeloRespaldo: "anthropic/claude-haiku-5.5", plazoPrimerTokenMs: 2_500 }), frasesEspera: Object.freeze(["Mmm, permítame.", "Un segundito.", "Déjeme ver."]), esperaMinMs: 4_000, fraseSinRegistro: "Para registrar su pedido, ¿me lo confirma con un sí?", esfuerzo: "low" as const, proveedoresZdr: Object.freeze(["google-vertex", "amazon-bedrock", "azure"]), topeSalidaTokens: 1_500, fraseRespaldo: "Disculpe, ¿me lo puede repetir, por favor?", fraseCorte: "Disculpe, se me cortó la respuesta. ¿Quiere que se la repita?", fuenteCosto: "openrouter-usage-cost" as const }),
    frase: Object.freeze({ minCaracteres: 12, maxCaracteres: 220 }),
    // Piso por minuto (SUPUESTO a reemplazar con la medicion del smoke): Deepgram STT ~4 800 (+1 300 de keyterms) + Aura-2 ~600 caracteres/min (~18 000) + LLM ~24 000 micro-USD
    // (Sonnet 5.5 con esfuerzo bajo; con ~10 000 se subestimaba).
    precioMicroUsdPorMinuto: 47_000,
  }),
});

export function precioPorMinutoMicroUsd(escalon: EscalonVoz, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  if (escalon === "gemini-3.8-live") return config.gemini.precioMicroUsdPorMinuto;
  return escalon === "cascada-v2" ? config.cascadaV2.precioMicroUsdPorMinuto : config.cascada.precioMicroUsdPorMinuto;
}

/** Costo estimado de un tramo de llamada (entero, redondeado hacia arriba: nunca subestima). */
export function costoEstimadoMicroUsd(escalon: EscalonVoz, duracionS: number, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  if (!Number.isFinite(duracionS) || duracionS <= 0) return 0;
  return Math.ceil((duracionS * precioPorMinutoMicroUsd(escalon, config)) / 60);
}

/** Subconjunto de `usageMetadata` de Gemini Live que importa para el costo. */
export interface UsoGemini {
  readonly promptTokenCount?: number;
  readonly responseTokenCount?: number;
  readonly toolUsePromptTokenCount?: number;
  readonly thoughtsTokenCount?: number;
  readonly totalTokenCount?: number;
  readonly promptTokensDetails?: readonly { readonly modality?: string; readonly tokenCount?: number }[];
  readonly responseTokensDetails?: readonly { readonly modality?: string; readonly tokenCount?: number }[];
}

const nat = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);

/** Costo (micro-USD, entero hacia arriba) de UN mensaje `usageMetadata` con la tarifa por modalidad. El desglose por modalidad NO suma el total: la medicion cruda
 * (work/voz/medicion, 7 llamadas) trae en cada turno tokens de entrada y de salida sin desglose (p. ej. 4759 TEXT + 251 AUDIO = 5010 contra promptTokenCount 5804). Lo que
 * falta del desglose (el conteo total menos lo detallado) se cobra a la tarifa de AUDIO (la mas cara): sobreestimar es el lado seguro del tope, subestimar es el bug.
 * Sin desglose alguno todo el conteo va a tarifa de audio. Los tokens de pensamiento y de uso de herramientas se cobran como texto. */
export function costoDeUsoGeminiMicroUsd(uso: UsoGemini, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  const p = config.gemini.preciosTokenMicroUsd;
  const entrada = (uso.promptTokensDetails ?? []).reduce((s, d) => s + nat(d.tokenCount) * (d.modality === "TEXT" ? p.textoEntrada : p.audioEntrada), 0);
  const detalladoEntrada = (uso.promptTokensDetails ?? []).reduce((s, d) => s + nat(d.tokenCount), 0);
  const entradaSinDesglose = Math.max(0, nat(uso.promptTokenCount) - detalladoEntrada) * p.audioEntrada;
  const salida = (uso.responseTokensDetails ?? []).reduce((s, d) => s + nat(d.tokenCount) * (d.modality === "TEXT" ? p.textoSalida : p.audioSalida), 0);
  const detalladoSalida = (uso.responseTokensDetails ?? []).reduce((s, d) => s + nat(d.tokenCount), 0);
  const salidaSinDesglose = Math.max(0, nat(uso.responseTokenCount) - detalladoSalida) * p.audioSalida;
  const extra = nat(uso.toolUsePromptTokenCount) * p.textoEntrada + nat(uso.thoughtsTokenCount) * p.textoSalida;
  return Math.ceil(entrada + entradaSinDesglose + salida + salidaSinDesglose + extra);
}

/** Reloj inyectable: las funciones de precio que dependen de la fecha lo reciben para que las pruebas fijen la hora. */
export type RelojFecha = () => Date;
const relojSistema: RelojFecha = () => new Date();

const microUsd = (usd: number): number => Math.round(usd * 1_000_000);

/** Costo estimado de Deepgram STT (micro-USD, entero hacia arriba) para `duracionS` segundos de audio enviados. `conKeyterms` suma el add-on Keyterm Prompting (la llamada
 * manda vocabulario del menu); sin vocabulario se cobra solo la tarifa base. */
export function costoDeepgramMicroUsd(duracionS: number, config: ConfigPlataformaVoz = VOZ_PLATAFORMA, conKeyterms = false): number {
  if (typeof duracionS !== "number" || !Number.isFinite(duracionS) || duracionS <= 0) return 0;
  const { usdPorMinuto, usdPorMinutoKeyterms } = config.cascadaV2.deepgram;
  return Math.ceil((duracionS * (microUsd(usdPorMinuto) + (conKeyterms === true ? microUsd(usdPorMinutoKeyterms) : 0))) / 60);
}

/** Costo estimado de Deepgram Aura-2 (micro-USD, entero hacia arriba) para `caracteres` sintetizados. US$ por 1 000 caracteres x 1 000 = micro-USD por caracter. */
export function costoDeepgramAura2MicroUsd(caracteres: number, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  if (typeof caracteres !== "number" || !Number.isFinite(caracteres) || caracteres <= 0) return 0;
  return Math.ceil(caracteres * microUsd(config.cascadaV2.deepgramAura2.usdPorMilCaracteres) / 1000);
}

/** Costo estimado de ElevenLabs Scribe v2 Realtime (micro-USD, entero hacia arriba) por `duracionS` segundos de audio enviados; `conKeyterms` suma el add-on. */
export function costoElevenLabsSttMicroUsd(duracionS: number, config: ConfigPlataformaVoz = VOZ_PLATAFORMA, conKeyterms = false): number {
  if (typeof duracionS !== "number" || !Number.isFinite(duracionS) || duracionS <= 0) return 0;
  const { usdPorHora, usdPorHoraKeyterms } = config.cascadaV2.elevenlabs.stt;
  return Math.ceil((duracionS * (microUsd(usdPorHora) + (conKeyterms === true ? microUsd(usdPorHoraKeyterms) : 0))) / 3600);
}

/** Costo estimado de ElevenLabs TTS (micro-USD, entero hacia arriba) por `caracteres` sintetizados. */
export function costoElevenLabsTtsMicroUsd(caracteres: number, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  if (typeof caracteres !== "number" || !Number.isFinite(caracteres) || caracteres <= 0) return 0;
  return Math.ceil(caracteres * microUsd(config.cascadaV2.elevenlabs.tts.usdPorMilCaracteres) / 1000);
}

/** US$ por millon de caracteres de HeyGen en el instante `reloj()`: el precio promocional hasta su fecha de fin (exclusiva) y el de lista despues. */
export function heygenUsdPorMillonCaracteres(reloj: RelojFecha = relojSistema, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  const { usdPorMillonCaracteres, promocion } = config.cascadaV2.heygen;
  const fin = Date.parse(promocion.terminaEn);
  // Una fecha de fin ilegible no regala la promocion: se cobra la lista (el lado seguro del tope).
  return Number.isFinite(fin) && reloj().getTime() < fin ? promocion.precio : usdPorMillonCaracteres;
}

/** Costo estimado de HeyGen (micro-USD, entero hacia arriba) para `caracteres` sintetizados. US$ por millon = micro-USD por caracter. */
export function costoHeygenMicroUsd(caracteres: number, reloj: RelojFecha = relojSistema, config: ConfigPlataformaVoz = VOZ_PLATAFORMA): number {
  if (typeof caracteres !== "number" || !Number.isFinite(caracteres) || caracteres <= 0) return 0;
  return Math.ceil(caracteres * heygenUsdPorMillonCaracteres(reloj, config));
}

/** Configuracion de la plataforma con el cierre anticipado de afirmaciones del STT de ElevenLabs (`VOZ_STT_FIN_AFIRMACION_MS` en el worker); null = sin cambios. */
export function conFinTurnoAfirmacion(config: ConfigPlataformaVoz, ms: number | null): ConfigPlataformaVoz {
  if (ms === null) return config;
  const stt = { ...config.cascadaV2.elevenlabs.stt, finTurnoAfirmacionMs: ms };
  return { ...config, cascadaV2: { ...config.cascadaV2, elevenlabs: { ...config.cascadaV2.elevenlabs, stt } } };
}

/** Variantes medibles del STT de ElevenLabs (`VOZ_STT_ELEVENLABS` en el worker). `scribe_v2_realtime` es lo de produccion. */
export const VARIANTES_STT_ELEVENLABS = ["scribe_v2_realtime", "scribe_v3_live", "scribe_v3_live_vad"] as const;
export type VarianteSttElevenLabs = (typeof VARIANTES_STT_ELEVENLABS)[number];

/**
 * Configuracion de la plataforma con otra variante del STT de ElevenLabs, para medirla como condicion aparte (no cambia `VOZ_PLATAFORMA`):
 *  - `scribe_v3_live`: modelo `scribe_v3_live` con `commit_strategy=turn_prediction` (prediccion de fin de turno; referencia oficial del WebSocket realtime, 7-dic-2026);
 *  - `scribe_v3_live_vad`: el mismo modelo con el commit por silencio de siempre (separa el efecto del modelo del de la prediccion).
 * El precio por hora NO se verifico: el costo estimado sigue usando el de Scribe v2 Realtime.
 */
export function conSttElevenLabs(config: ConfigPlataformaVoz, variante: VarianteSttElevenLabs): ConfigPlataformaVoz {
  if (variante === "scribe_v2_realtime") return config;
  const stt = { ...config.cascadaV2.elevenlabs.stt, modelo: "scribe_v3_live", commitStrategy: variante === "scribe_v3_live" ? ("turn_prediction" as const) : ("vad" as const) };
  return { ...config, cascadaV2: { ...config.cascadaV2, elevenlabs: { ...config.cascadaV2.elevenlabs, stt } } };
}
