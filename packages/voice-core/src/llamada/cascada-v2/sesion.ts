// Cascada v2 en STREAMING (escalon `cascada-v2`): Deepgram STT (Nova-3) -> LLM por OpenRouter (streaming) -> Deepgram Aura-2 TTS, todo por PUERTOS (`puertos.ts`).
// Implementa `VozSesionLlamada`, asi que el `ControladorLlamada` la conduce igual que a Gemini Live o a la cascada actual.
//
//   audio del cliente --> STT (WebSocket, endpointing de Deepgram) --turnoFinal--> LLM (stream de texto) --frase cerrada--> TTS (WebSocket) --> audio al cliente
//
// - Fin de turno: lo decide el endpointing del STT (ya no hay corte por energia RMS).
// - Por frase: en cuanto el LLM cierra la primera oracion se manda al TTS; el primer audio sale ANTES de que el LLM termine de escribir.
// - Barge-in: si el STT entrega texto del cliente mientras el agente piensa, habla o aun suena su audio en la linea, se aborta el LLM y el TTS en curso con un `AbortController`
//   y se avisa `interrumpido` (el worker corta la cola del puente). Un `SpeechStarted` aislado NO corta (un ruido dejaria al agente mudo): se confirma con el primer parcial no vacio.
// - Historial: lo que queda como dicho por el agente es lo que SONO (estimado por el tiempo transcurrido desde el primer audio), no todo lo generado.
// - Frases al TTS: la primera sale sola (menor latencia); las siguientes se agrupan en un solo Flush (Deepgram limita a 20 Flush por minuto); con pocos Flush disponibles todo el turno va junto.
// - Herramientas: mismo registro y misma regla de la sesion de Gemini (`herramientas.ts`).
// - Errores: cualquier etapa que se cae sube `h.caido("v2_<etapa>[_<estado>]")` (codigo corto, sin PII); la escalera pasa al siguiente escalon con el resumen redactado.
// - Costo por COMPONENTE: `deepgram` (segundos de audio), `deepgram-aura-2` (caracteres), `openrouter:<modelo>` (costo real de OpenRouter).
//
// ESTADO DE VERIFICACION (honesto): se prueba contra WebSockets y un LLM FALSOS; no hay llave de Deepgram en este entorno. Ver `scripts/voz-cascada-v2-smoke/`.
import { VOZ_PLATAFORMA, costoDeepgramAura2MicroUsd, costoDeepgramMicroUsd, costoElevenLabsSttMicroUsd, costoElevenLabsTtsMicroUsd } from "../../config-plataforma.ts";
import type { ConfigPlataformaVoz } from "../../config-plataforma.ts";
import { VozNoConfiguradaError, VozProveedorError } from "../../provider.ts";
import type { MensajeLlmVoz, PuertoLlmVoz, RespuestaLlmVoz, ToolCallLlmVoz } from "../cascada-openrouter.ts";
import { eventoSinPII } from "../log-sin-pii.ts";
import type { SumideroLog } from "../log-sin-pii.ts";
import type { AbrirSesionLlamada, AperturaLlamada, ManejadoresSesion, VozSesionLlamada } from "../sesion.ts";
import { crearSegmentadorFrases, horasParaVoz, limpiarParaVoz } from "./frases.ts";
import { TITULO_REGLAS_CONDICIONALES, reglasActivadas } from "./reglas-condicionales.ts";
import { contieneTotal, esAfirmacion, esRechazo } from "./afirmacion.ts";
import { cierreServidorListo, compuertaAbierta, conError, ejecutarHerramientas, type EstadoEspera, type OpcionesHerramientas, type ReglaConfirmacion, type ResultadoHerramienta } from "./herramientas.ts";
import { ColaAsync } from "./puertos.ts";
import type { ContextoTurnoLlm, PuertoSttVoz, PuertoTtsVoz, SesionStt, SesionTts } from "./puertos.ts";
import { crearSttDeepgram, keytermsDe } from "./deepgram-stt.ts";
import { crearTtsDeepgram, resolverVozAura2 } from "./deepgram-tts.ts";
import { crearSttElevenLabs } from "./elevenlabs-stt.ts";
import { crearTtsElevenLabs, resolverVozElevenLabs } from "./elevenlabs-tts.ts";
import { completarConPlazo } from "./plazo-llm.ts";
import { sttConRespaldo, ttsConRespaldo } from "./respaldo.ts";
import type { CrearSocketDeepgram } from "./socket.ts";

export interface CascadaV2Opciones {
  /** `DEEPGRAM_API_KEY`: UNA sola llave para STT y TTS. Con ElevenLabs es el RESPALDO de cada etapa. Sin ninguna llave (y sin puertos inyectados) el escalon se salta con `VozNoConfiguradaError`. */
  readonly deepgramApiKey: string | null;
  /** `ELEVENLABS_API_KEY`: STT Scribe v2 Realtime y TTS eleven_v4_turbo como etapas PRINCIPALES (Deepgram de respaldo si tambien hay su llave). */
  readonly elevenlabsApiKey?: string | null;
  /** `fetch` del TTS de ElevenLabs (pruebas). */
  readonly fetchFn?: typeof fetch;
  /** Plazo al primer token con peticion de respaldo (ver `plazo-llm.ts`). APAGADO por omision: solo para un puerto LLM sin estado (OpenRouter), que admite dos
   * peticiones del mismo turno; un puerto con estado (cerebro suelto) procesaria el turno dos veces. */
  readonly plazoLlm?: false | { readonly plazoMs: number; readonly modeloRespaldo: string | null };
  /** Modelo RAPIDO para los turnos de cortesia (`elegirNivelModelo`); sin el, todos los turnos van al modelo por omision (o a `elegirModelo`). */
  readonly modeloRapido?: string;
  /** Mientras el agente prepara su respuesta (LLM o herramientas en curso), un asentimiento corto del cliente («si», «aja», «gracias», «aqui espero») NO lo
   * interrumpe ni abre otro turno: se ignora. Va con el plazo del LLM: tras la frase de espera la gente contesta «si» y, sin esto, cortaba la respuesta real
   * cada vez (medicion E2E del 6-nov-2026). Apagado por omision. */
  readonly ignorarAsentimientosOcupado?: boolean;
  /** Acuse rapido: en un turno que va al modelo PRECISO, si en `ACUSE_ESPERA_MS` no hubo voz del agente suena un acuse NEUTRO de la lista fija `ACUSES_NEUTROS`
   * (elegido de forma determinista; ningun modelo lo escribe: revision #752 P1-2). Nunca en un turno de riesgo (`esTurnoDeRiesgoVoz` u `omitirAcuse`); como mucho un
   * relleno por turno (acuse o frase de espera); si el preciso habla antes, no suena; nunca entra al historial. Apagado por omision. */
  readonly acuseRapido?: boolean;
  /** Guardia de riesgo de la vertical para el acuse: `true` = este turno no lleva acuse (alergia, cancelacion, pago, escalacion, precio o existencia...). */
  readonly omitirAcuse?: (texto: string) => boolean;
  /** Temporizador del plazo del LLM (pruebas). */
  readonly temporizador?: { readonly poner: (fn: () => void, ms: number) => unknown; readonly quitar: (id: unknown) => void };
  /** Puerto del LLM en streaming (en produccion `crearPuertoLlmVozV2` del worker, sobre OpenRouter). */
  readonly llm: PuertoLlmVoz;
  readonly config?: ConfigPlataformaVoz;
  /** Puertos alternativos (pruebas, o otro proveedor): por omision Deepgram. */
  readonly stt?: PuertoSttVoz;
  readonly tts?: PuertoTtsVoz;
  readonly crearSocket?: CrearSocketDeepgram;
  /** Herramientas de solo lectura que pueden correr en paralelo al inicio de un turno (el resto, en serie). */
  readonly herramientasEnParalelo?: ReadonlySet<string>;
  /** Si el modelo pide `confirmar` y `crear` en la MISMA respuesta, solo se ejecuta `confirmar`: `crear` espera la confirmacion del cliente en un turno posterior (restaurantes: confirmar_resumen / crear_pedido). */
  readonly confirmacionAntesDeCrear?: ReglaConfirmacion;
  /** Cierre del pedido por el servidor (ver `ConfigCascadaV2.cierreServidor`): el resumen de la cotizacion lo dice la sesion sin otra vuelta del modelo y, tras el «si» puro al
   * resumen leido, la sesion ejecuta confirmar y crear. Por omision `config.cascadaV2.cierreServidor.habilitado`. Exige `confirmacionAntesDeCrear` con `cotizar`. */
  readonly cierreServidor?: boolean;
  /** Espera maxima (ms) a que quien conduce la llamada termine de procesar lo que dijo el cliente (`usuarioDijo`: guardias y contador de turno) antes del cierre del
   * servidor; vencida, ese turno lo resuelve el modelo. Por omision `ESPERA_TURNO_CONTADO_MS`. */
  readonly esperaTurnoContadoMs?: number;
  /** Tope de vueltas modelo -> herramienta -> modelo dentro de un turno. */
  readonly vueltasToolMax?: number;
  /** Modelo del LLM por omision (de lo contrario `config.cascadaV2.llm.modelo`). */
  readonly modeloLlm?: string;
  /** Gancho para elegir el modelo POR TURNO (P3 lo usara para escalar entre modelos). Devuelve `undefined` para usar el modelo por omision. */
  readonly elegirModelo?: (contexto: ContextoTurnoLlm) => string | undefined;
  readonly log?: SumideroLog;
  /** Reloj (ms) para medir latencias; por omision `Date.now`. */
  readonly ahora?: () => number;
}

class ErrorEtapa extends Error {
  constructor(readonly etapa: "stt" | "llm" | "tts", readonly detalle?: string | number) {
    super(`v2_${etapa}${detalle !== undefined ? `_${detalle}` : ""}`);
  }
}

const CODIGO_RE = /^[a-z0-9_]{1,40}$/;

/** Codigo corto y sin PII para `h.caido`: nunca el mensaje del proveedor. */
function codigoDeError(err: unknown, etapa: "stt" | "llm" | "tts"): string {
  if (err instanceof ErrorEtapa) return err.message;
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === "number" && Number.isInteger(status)) return `v2_${etapa}_${status}`;
  const mensaje = err instanceof Error ? err.message : "";
  // Los adaptadores de Deepgram lanzan codigos cortos (`tts_ws_1006`, `tts_flush_limite`): se conservan si tienen la forma esperada.
  if (CODIGO_RE.test(mensaje)) return `v2_${mensaje.startsWith(`${etapa}_`) || mensaje === etapa ? mensaje : `${etapa}_${mensaje}`}`.slice(0, 48);
  return `v2_${etapa}`;
}

/** Frase del LLM con la vuelta (modelo -> herramienta -> modelo) en que se escribio. */
interface FraseLlm {
  readonly frase: string;
  readonly vuelta: number;
  /** Frase de espera del plazo del LLM: suena, pero nunca entra al historial del modelo (ni al interrumpir). */
  readonly espera?: boolean;
  /** Texto fijo del SERVIDOR (resumen de la cotizacion o confirmacion del pedido): ningun modelo lo escribio. Solo para la telemetria. */
  readonly servidor?: boolean;
}

/** Audio de UNA sintesis (una o varias frases agrupadas): sus frases, su peso en caracteres, cuando empieza en la linea de tiempo del turno y cuanto lleva generado. */
interface OlaAudio {
  readonly frases: string[];
  readonly chars: number[];
  /** Por frase: es la frase de espera (no cuenta como dicha por el modelo). */
  readonly esperas: boolean[];
  readonly vuelta: number;
  inicioMs: number;
  ms: number;
}

interface LineaAudio {
  /** Instante (reloj de la sesion) del primer audio entregado; null si aun no hubo. */
  t0: number | null;
  /** Duracion (ms) del audio generado del turno: hasta t0 + totalMs se asume que sigue sonando. */
  totalMs: number;
  olas: OlaAudio[];
}

/** Con tan pocos Flush disponibles el nucleo deja de mandar frases sueltas y junta el resto del turno (Deepgram: 20 por 60 s). */
const FLUSH_MINIMOS_PARA_FRASE_SUELTA = 3;

const cuentaDeCaracteres = (texto: string): number => Array.from(texto).length;

class SesionCascadaV2 implements VozSesionLlamada {
  private readonly mensajes: MensajeLlmVoz[] = [];
  private stt: SesionStt | null = null;
  private tts: SesionTts | null = null;
  private cerrada = false;
  private ocupada = false;
  private generacion = 0;
  private control: AbortController | null = null;
  private cadena: Promise<void> = Promise.resolve();
  private bytesSttPendientes = 0;
  private turnosCliente = 0;
  /** Linea de tiempo del audio del turno (la ultima respuesta): lo generado, para estimar lo que ya sono. Persiste tras terminar el turno mientras el audio siga sonando. */
  private audio: LineaAudio | null = null;
  /** Regla confirmar -> crear a nivel de sesion (ver `herramientas.ts`): se apaga cuando el cliente vuelve a hablar. */
  private readonly esperandoAlCliente: EstadoEspera = { pendiente: false, huellaOida: null, huellaCotizada: null, cotizoEnTurno: false };
  /** Vuelta (modelo -> herramienta -> modelo) en curso: solo el texto de esa vuelta se corrige al interrumpir. */
  private vueltaActual = 0;
  /** `ejecutarHerramientas` enciende `cierreListo` sobre el mismo objeto; leerlo por un metodo evita que TS lo estreche a `false` por la asignacion de inicio de turno. */
  private cierreListo(): boolean {
    return this.esperandoAlCliente.cierreListo === true;
  }
  private porAprobar(): boolean {
    return this.esperandoAlCliente.pedidoPorAprobar === true;
  }
  private confirmadoEnTurno(): boolean {
    return this.esperandoAlCliente.confirmadoEnTurno === true;
  }
  /** El proveedor rechazo `tool_choice` forzado (400/422): no se vuelve a intentar en esta sesion. */
  private forzadoRechazado = false;
  /** Lo que ya sono al momento de interrumpir (se fija en `interrumpir`, antes de que el reloj avance). */
  private oidasAlInterrumpir: string[] | null = null;
  /** Posicion en `mensajes` del mensaje de texto final del turno en curso (para corregirlo si se interrumpe). */
  private indiceRespuestaFinal: number | null = null;
  private readonly ahora: () => number;
  /** El STT recibio `keyterm` (vocabulario del menu): Deepgram cobra el add-on Keyterm Prompting por minuto. */
  private readonly conKeyterms: boolean;

  constructor(
    private readonly apertura: AperturaLlamada,
    private readonly h: ManejadoresSesion,
    private readonly o: Required<Pick<CascadaV2Opciones, "llm" | "config" | "vueltasToolMax">> & Pick<CascadaV2Opciones, "cierreServidor" | "esperaTurnoContadoMs" | "herramientasEnParalelo" | "confirmacionAntesDeCrear" | "modeloLlm" | "elegirModelo" | "log" | "ahora" | "plazoLlm" | "temporizador" | "modeloRapido" | "ignorarAsentimientosOcupado" | "acuseRapido" | "omitirAcuse">,
    readonly vozTts: string,
  ) {
    this.ahora = o.ahora ?? Date.now;
    this.conKeyterms = keytermsDe(apertura.vocabulario, o.config.cascadaV2.deepgram.keytermsMax).length > 0;
  }

  /** Ids de las reglas condicionales ya agregadas a la conversacion. */
  private readonly reglasActivas = new Set<string>();

  /** Frase de espera ya dicha en esta LLAMADA (como mucho una; ver `esperaMinMs`). */
  private esperaDicha = false;

  private temporizador(): { readonly poner: (fn: () => void, ms: number) => unknown; readonly quitar: (id: unknown) => void } {
    return (
      this.o.temporizador ?? {
        poner: (fn, ms) => {
          const id = setTimeout(fn, ms);
          (id as { unref?: () => void }).unref?.();
          return id;
        },
        quitar: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
      }
    );
  }

  /** Proveedor del STT al abrir (el costo de lo pendiente se atribuye a el si la sesion ya se libero). */
  private ultimoProveedorStt: "deepgram" | "elevenlabs" = "deepgram";

  /** Abre STT y TTS en paralelo; si uno falla cierra el otro y propaga el error (el escalon se salta o la escalera pasa al siguiente). */
  async iniciar(stt: PuertoSttVoz, tts: PuertoTtsVoz): Promise<void> {
    const c = this.o.config.cascadaV2;
    const [rs, rt] = await Promise.allSettled([
      stt.abrir(
        { hzEntrada: c.deepgram.hzEntrada, ...(this.apertura.vocabulario ? { vocabulario: this.apertura.vocabulario } : {}) },
        {
          hablaIniciada: () => this.alHablaCliente(),
          parcial: (texto) => this.alParcial(texto),
          turnoFinal: (texto) => this.alTurnoFinal(texto),
          caido: (codigo) => this.falla(new ErrorEtapa("stt", codigo.replace(/^stt_/, ""))),
          descartado: (motivo) => this.log("v2_stt_descartado", { motivo }),
        },
      ),
      tts.abrir({ voz: this.vozTts, hzSalida: c.deepgramAura2.hzSalida }),
    ]);
    if (rs.status === "fulfilled") {
      this.stt = rs.value;
      this.ultimoProveedorStt = rs.value.proveedor?.() ?? "deepgram";
    }
    if (rt.status === "fulfilled") this.tts = rt.value;
    const rechazo = rs.status === "rejected" ? rs.reason : rt.status === "rejected" ? rt.reason : null;
    if (rechazo !== null) {
      await this.liberar();
      if (rechazo instanceof VozNoConfiguradaError || rechazo instanceof VozProveedorError) throw rechazo;
      throw new VozProveedorError("No se pudo abrir la cascada v2.");
    }
  }

  // ---- entrada ----

  enviarTexto(texto: string): void {
    if (this.cerrada) return;
    this.encolar(() => this.turno(texto));
  }

  enviarAudio(pcm16: Uint8Array): void {
    if (this.cerrada || pcm16.byteLength === 0 || !this.stt) return;
    this.bytesSttPendientes += pcm16.byteLength;
    this.stt.enviarAudio(pcm16);
  }

  /** El audio del agente sigue sonando en la linea (estimado: tiempo transcurrido desde el primer audio contra la duracion de lo generado). */
  private reproduciendo(): boolean {
    const a = this.audio;
    return a !== null && a.t0 !== null && this.ahora() < a.t0 + a.totalMs;
  }

  interrumpir(): void {
    if (this.cerrada) return;
    const enCurso = this.ocupada;
    if (!enCurso && !this.reproduciendo()) return;
    // Lo que ya sono se fija AHORA: despues el reloj sigue avanzando.
    this.oidasAlInterrumpir = this.oidasAhora();
    // Interrumpir una lectura que aun suena: el resumen cuenta como leido SOLO si la frase con el TOTAL ya termino de sonar (el cliente contesta «si» en cuanto oye el
    // total, encima del «¿es correcto?» final: E2E r2 7-nov-2026). Si el total no alcanzo a sonar completo, el siguiente «si» no responde al resumen (se lee de nuevo).
    this.resumenOidoAlInterrumpir();
    this.log("v2_interrupcion", { motivo: enCurso ? "generando" : "sonando", ok: (this.esperandoAlCliente.huellaOida ?? null) !== null });
    if (enCurso) {
      this.generacion += 1;
      this.control?.abort();
      this.ocupada = false;
    } else {
      // El turno ya termino pero su audio aun suena: se corrige el historial de inmediato y se corta la cola del puente (`interrumpido`).
      this.registrarInterrupcion();
    }
    if (this.audio) this.audio.totalMs = 0;
    this.h.interrumpido();
  }

  /** Turnos del cliente entregados por el STT (cada `turnoFinal`) y el ultimo que una guardia mando callar. */
  private seqCliente = 0;
  private silenciadoHasta = 0;

  /** Una guardia determinista del controlador (alergia, persona, crisis) actuo sobre lo ultimo que dijo el cliente y dira su propio texto: el turno del modelo para
   * ese mensaje (en curso o aun encolado) no habla, ni su acuse (revision #752 P2-1). `interrumpir` solo no basta: con la sesion libre no hace nada. */
  silenciarTurnoPendiente(): void {
    if (this.cerrada) return;
    this.silenciadoHasta = this.seqCliente;
    this.interrumpir();
  }

  async cerrar(): Promise<void> {
    if (this.cerrada) return;
    this.cerrada = true;
    this.generacion += 1;
    this.control?.abort();
    this.reportarSegundosStt();
    await this.liberar();
  }

  /** Espera a que termine lo que esta en curso (pruebas y simulador). */
  inactivo(): Promise<void> {
    return this.cadena;
  }

  // ---- eventos del STT ----

  private alHablaCliente(): void {
    // `SpeechStarted` solo avisa que hay energia de voz: un ruido (puerta, cocina) sin texto NO debe cortar al agente ni dejarlo mudo. El corte se confirma con el primer
    // parcial no vacio (`alParcial`), unos 200-300 ms despues.
  }

  /** Asentimiento corto mientras el agente prepara la respuesta: no corta ni abre turno (ver `ignorarAsentimientosOcupado`). */
  private asentimientoMientrasPiensa(texto: string): boolean {
    return this.o.ignorarAsentimientosOcupado === true && this.ocupada && esAsentimiento(texto);
  }

  /** Momento (reloj de la sesion) en que el cierre del servidor dejo el pedido creado en firme; null = no hubo o ya paso su ventana. */
  private cierreServidorEn: number | null = null;
  /** El cierre del servidor esta pidiendo confirmar / crear en este instante. */
  private cerrandoPorServidor = false;

  /** Cola de una afirmacion que el STT partio en dos turnos («Sí,» y, un segundo despues, «es correcto.»): el primero ya cerro el pedido por el servidor (o lo esta cerrando)
   * y el segundo no pide nada. No corta el texto fijo («quedó registrado») ni abre un turno del modelo. Solo afirmaciones PURAS y solo dentro de la ventana: un «no, espere»
   * o un cambio siguen cortando y abriendo turno como siempre. */
  private afirmacionResidual(texto: string): boolean {
    if (!esAfirmacion(texto)) return false;
    if (this.cerrandoPorServidor) return true;
    const t = this.cierreServidorEn;
    return t !== null && this.ahora() - t <= VENTANA_AFIRMACION_RESIDUAL_MS;
  }

  /** Instante del PRIMER parcial de lo que el cliente esta diciendo (reloj de la sesion) y del ultimo: dicen cuando EMPEZO a hablar, no cuando se transcribio. */
  private hablaDesde: number | null = null;
  private ultimoParcial = 0;

  private marcarHabla(texto: string): void {
    if (texto.trim() === "") return;
    const ahora = this.ahora();
    if (this.hablaDesde === null || ahora - this.ultimoParcial > HABLA_CONTINUA_MS) this.hablaDesde = ahora;
    this.ultimoParcial = ahora;
  }

  /** Instante en que termina (o termino) de sonar la frase con la que queda dicho el TOTAL cotizado en el audio vigente; null = ese audio no lleva el total. */
  private finDelTotal(): number | null {
    const a = this.audio;
    const e = this.esperandoAlCliente;
    const total = e.totalCotizado ?? e.totalOido ?? e.totalUltimo ?? null;
    if (!a || a.t0 === null || total === null) return null;
    let dicho = "";
    for (const ola of a.olas) {
      const chars = ola.chars.reduce((n, c) => n + c, 0) || 1;
      let antes = 0;
      for (const [i, frase] of ola.frases.entries()) {
        antes += ola.chars[i] ?? 0;
        if (ola.esperas[i] === true) continue;
        dicho += ` ${frase}`;
        if (contieneTotal(dicho, total)) return a.t0 + ola.inicioMs + ola.ms * (antes / chars);
      }
    }
    return null;
  }

  private alParcial(texto: string): void {
    this.marcarHabla(texto);
    if (texto.trim() === "" || this.asentimientoMientrasPiensa(texto) || this.afirmacionResidual(texto)) return;
    // Una sola palabra en el parcial (un «oye» de la mesa de al lado, un golpe transcrito) no corta al agente: hacen falta dos. El turno final siempre corta.
    if (texto.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 2) return;
    this.interrumpir();
  }

  private alTurnoFinal(texto: string): void {
    if (this.cerrada || texto.trim() === "") return;
    if (this.asentimientoMientrasPiensa(texto)) {
      this.log("v2_asentimiento_ignorado", { motivo: "agente_pensando" });
      return;
    }
    if (this.afirmacionResidual(texto)) {
      this.log("v2_afirmacion_residual", { motivo: this.cerrandoPorServidor ? "cerrando" : "pedido_creado" });
      return;
    }
    this.cierreServidorEn = null;
    // Una afirmacion que el cliente EMPEZO antes de que sonara el total no responde al resumen, aunque se transcriba despues (E2E r6: «Sí, correcto» a media lectura).
    const desde = this.hablaDesde;
    this.hablaDesde = null;
    const finTotal = desde !== null && esAfirmacion(texto) ? this.finDelTotal() : null;
    const anticipada = finTotal !== null && desde !== null && desde < finTotal;
    this.interrumpir();
    if (anticipada && (this.esperandoAlCliente.huellaOida ?? null) !== null) {
      this.esperandoAlCliente.huellaOida = null;
      this.esperandoAlCliente.totalOido = null;
      this.log("v2_resumen_olvidado", { motivo: "si_antes_del_total", ok: false });
    }
    this.esperandoAlCliente.pendiente = false; // el cliente respondio: ya puede crearse el pedido
    this.reportarSegundosStt();
    const seq = ++this.seqCliente;
    // Telemetria de latencia: el instante en que el STT cerro el turno del cliente (de aqui al primer audio con contenido es lo que el cliente espera).
    const tSttFinal = this.ahora();
    this.log("v2_stt_final", { intento: seq });
    const contado: unknown = this.h.usuarioDijo?.(texto);
    this.encolar(() => this.turno(texto, seq, tSttFinal, contado));
  }

  // ---- costo ----

  private reportarSegundosStt(): void {
    const bytes = this.bytesSttPendientes;
    if (bytes <= 0) return;
    this.bytesSttPendientes = 0;
    const c = this.o.config.cascadaV2;
    const segundos = bytes / 2 / c.deepgram.hzEntrada;
    const proveedor = this.stt?.proveedor?.() ?? this.ultimoProveedorStt;
    const keyterms = this.stt?.conKeyterms?.() ?? this.conKeyterms;
    if (proveedor === "elevenlabs") this.h.costo?.(costoElevenLabsSttMicroUsd(segundos, this.o.config, keyterms), false, { proveedor: "elevenlabs", unidad: "segundo", cantidad: segundos });
    else this.h.costo?.(costoDeepgramMicroUsd(segundos, this.o.config, keyterms), false, { proveedor: "deepgram", unidad: "segundo", cantidad: segundos });
  }

  // ---- internos ----

  private encolar(fn: () => Promise<void>): void {
    this.cadena = this.cadena.then(fn).catch(() => undefined);
  }

  private log(evento: string, campos: Record<string, unknown> = {}): void {
    if (this.o.log) eventoSinPII(this.o.log, evento, campos);
  }

  private async liberar(): Promise<void> {
    const stt = this.stt;
    const tts = this.tts;
    this.stt = null;
    this.tts = null;
    await Promise.allSettled([stt?.cerrar(), tts?.cerrar()]);
  }

  private falla(err: unknown, etapa: "stt" | "llm" | "tts" = "stt"): void {
    if (this.cerrada) return;
    const codigo = codigoDeError(err, etapa);
    this.cerrada = true;
    this.generacion += 1;
    this.control?.abort();
    this.audio = null;
    this.reportarSegundosStt();
    this.log("v2_caida", { codigo });
    // Se cierran los sockets: el STT factura por segundo de audio enviado y no debe quedar abierto tras la caida.
    void this.liberar();
    this.h.caido(codigo, null);
  }

  private modeloDelTurno(vuelta: number, textoCliente: string): string {
    // El modelo de los ajustes del agente (panel) reemplaza al PRECISO de la plataforma; el rapido sigue siendo el de la plataforma.
    const preferidoOrg = typeof this.apertura.modeloLlm === "string" && this.apertura.modeloLlm.trim() !== "" ? this.apertura.modeloLlm.trim() : null;
    // Orden: el modelo de los ajustes del agente (panel; la API solo manda modelos con ZDR) > el del motor (`modeloLlm`) > el de la plataforma.
    const porDefecto = preferidoOrg ?? this.o.modeloLlm ?? this.o.config.cascadaV2.llm.modelo;
    const pedidoEnJuego = this.esperandoAlCliente.pendiente === true || (this.esperandoAlCliente.huellaOida ?? null) !== null || (this.esperandoAlCliente.huellaUltima ?? null) !== null;
    const contexto = { turno: this.turnosCliente, vuelta, modeloPorDefecto: porDefecto, textoCliente, pedidoEnJuego };
    const elegido = this.o.elegirModelo ? this.o.elegirModelo(contexto) : this.o.modeloRapido ? elegirNivelModelo(contexto, this.o.modeloRapido) : undefined;
    return typeof elegido === "string" && elegido.trim() !== "" ? elegido : porDefecto;
  }

  private async completar(modelo: string, senal: AbortSignal, alTexto: (delta: string) => void, alVencer: () => void, forzar?: string): Promise<{ respuesta: RespuestaLlmVoz; modelo: string }> {
    const cfgLlm = this.o.config.cascadaV2.llm;
    const plazo = this.o.plazoLlm ? this.o.plazoLlm : { plazoMs: 0, modeloRespaldo: null };
    // Plazo al primer token con peticion de respaldo (ver `plazo-llm.ts`); la herramienta forzada (bucle R1) viaja igual en las dos peticiones.
    const pedir = async (herramientaForzada?: string): Promise<{ respuesta: RespuestaLlmVoz; modelo: string }> => {
      const r = await completarConPlazo(
        this.o.llm,
        {
          system: this.apertura.instruccion,
          mensajes: this.mensajes,
          herramientas: this.apertura.herramientas,
          modeloPreferido: modelo,
          esfuerzo: cfgLlm.esfuerzo,
          onTextDelta: alTexto,
          senal,
          ...(herramientaForzada ? { herramientaForzada } : {}),
        },
        {
          plazoMs: plazo.plazoMs,
          modeloRespaldo: plazo.modeloRespaldo,
          alVencer,
          ...(herramientaForzada ? { respaldoEnFalla: false } : {}),
          alGanarRespaldo: (motivo) => this.log("v2_llm_respaldo", { proveedor: plazo.modeloRespaldo ?? "", motivo }),
          ...(this.o.temporizador ? { temporizador: this.o.temporizador } : {}),
        },
      );
      return { respuesta: r.respuesta, modelo: r.modelo };
    };
    try {
      if (forzar && !this.forzadoRechazado) {
        try {
          return await pedir(forzar);
        } catch (err) {
          if (senal.aborted) throw err;
          // Solo un 400/422 (parametro no admitido) cuenta como rechazo del `tool_choice`: se recuerda por sesion y se sigue sin forzar. 429, 5xx, timeout o sin status son fallas
          // del proveedor y siguen el camino normal de error (no se repite la peticion como si fuera un rechazo).
          const status = (err as { status?: unknown } | null)?.status;
          if (status !== 400 && status !== 422) throw err;
          this.forzadoRechazado = true;
          this.log("v2_crear_forzado_rechazado", { herramienta: forzar });
        }
      }
      return await pedir();
    } catch (err) {
      if (senal.aborted) throw err;
      const status = (err as { status?: unknown } | null)?.status;
      // El puerto marca `motivo: "sin_zdr"` cuando el cuerpo del 404 dice que no hay endpoint con retencion cero (falla claro, nunca cae a uno que retenga). Un 404 por otra causa
      // (parametro no admitido, modelo inexistente) sube como `v2_llm_404`.
      const motivo = (err as { motivo?: unknown } | null)?.motivo;
      const detalle = motivo === "sin_zdr" ? "sin_zdr" : typeof status === "number" && Number.isInteger(status) ? status : undefined;
      throw new ErrorEtapa("llm", detalle);
    }
  }

  /** Un turno completo: LLM en streaming (con herramientas) -> frases -> TTS. `texto` = lo que dijo el cliente (ya transcrito) o el disparador del saludo. */
  private async turno(texto: string, seq?: number, tSttFinal?: number, contado?: unknown): Promise<void> {
    if (this.cerrada) return;
    const silenciado = (): boolean => seq !== undefined && seq <= this.silenciadoHasta;
    if (silenciado()) {
      this.log("v2_turno_silenciado", { motivo: "guardia" });
      return;
    }
    const mia = ++this.generacion;
    const vigente = (): boolean => !this.cerrada && this.generacion === mia && !silenciado();
    const control = new AbortController();
    this.control = control;
    const senal = control.signal;
    this.ocupada = true;
    this.audio = { t0: null, totalMs: 0, olas: [] };
    this.oidasAlInterrumpir = null;
    this.indiceRespuestaFinal = null;
    this.vueltaActual = 0;
    this.turnosCliente += 1;
    // Reglas condicionales (dieta del prompt): las del tema que el cliente toca entran UNA vez, delante de su mensaje; la instruccion no cambia (cache del proveedor).
    const nuevas = reglasActivadas(this.apertura.reglasCondicionales, texto, this.reglasActivas);
    for (const r of nuevas) this.reglasActivas.add(r.id);
    if (nuevas.length > 0) this.log("v2_reglas_activadas", { cantidad: nuevas.length });
    // Nota de la vertical (nunca sobre el disparador del saludo, que no es del cliente).
    const nota = seq === undefined ? null : (this.h.anotar?.(texto) ?? null);
    const previo = [...(nuevas.length > 0 ? [TITULO_REGLAS_CONDICIONALES, ...nuevas.map((r) => r.texto)] : []), ...(nota !== null ? [nota] : [])];
    this.mensajes.push({ role: "user", content: previo.length > 0 ? `${previo.join("\n")}\n\n# LO QUE DIJO EL CLIENTE\n${texto}` : texto });
    this.esperandoAlCliente.cotizoEnTurno = false;
    this.esperandoAlCliente.huellaCotizada = null;
    this.esperandoAlCliente.totalCotizado = null;
    this.esperandoAlCliente.habladoTrasCotizar = "";
    // El codigo interpreta el turno del cliente: solo una afirmacion («si», «ok», «correcto»...) cuenta como confirmacion del resumen.
    this.esperandoAlCliente.afirmacion = esAfirmacion(texto);
    this.esperandoAlCliente.cierreListo = false;
    this.esperandoAlCliente.forzadoEnTurno = false;
    this.esperandoAlCliente.confirmadoEnTurno = false;
    this.esperandoAlCliente.crearEnTurno = null;
    this.esperandoAlCliente.pedidoPorAprobar = false;
    this.esperandoAlCliente.forzarSiguiente = null;
    this.esperandoAlCliente.resumenServidor = null;
    // Un rechazo/cancelacion deja sin vigencia el resumen leido (ver el cierre del turno).
    const rechazo = !this.esperandoAlCliente.afirmacion && esRechazo(texto);
    let habladoTurno = "";
    const inicioMensajesTurno = this.mensajes.length;
    // Frases que AFIRMAN el registro del pedido escritas antes de que crear_pedido tuviera exito: se retienen; suenan tras el exito o nunca. Se clasifican con el
    // clasificador de la vertical Y con el de voz de la plataforma («Listo, queda registrado.», «Ya quedó.» con un pedido en juego: revision #752 P1-3).
    const regla = this.o.confirmacionAntesDeCrear;
    const afirmaRegistro = regla ? (f: string): boolean => regla.afirmaRegistro?.(f) === true || afirmaRegistroVoz(f, this.pedidoEnJuego()) : null;
    const retenidas: FraseLlm[] = [];
    /** Retenidas cuyo pedido ya se creo: suenan al terminar la vuelta siguiente (delante de lo que esa vuelta escribio), salvo que esa vuelta traiga su PROPIO anuncio
     * del registro: entonces se descartan y el registro se anuncia una sola vez (P2-3b). */
    let porLiberar: FraseLlm[] = [];
    let enEspera: FraseLlm[] = [];
    /** Frases que el modelo escribio y NO sonaron (retenidas descartadas): se quitan del historial. */
    const noDichas: string[] = [];
    /** Ya sono un relleno en este turno (acuse o frase de espera): como mucho uno (P2-2). */
    let rellenoEmpujado = false;

    const cola = new ColaAsync<FraseLlm>();
    const empujarDirecto = (f: FraseLlm): void => {
      if (f.frase.trim() !== "") habladoTurno += ` ${f.frase}`;
      if (this.esperandoAlCliente.cotizoEnTurno === true && f.frase.trim() !== "") this.esperandoAlCliente.habladoTrasCotizar = `${this.esperandoAlCliente.habladoTrasCotizar ?? ""} ${f.frase}`;
      cola.push(f);
    };
    const liberar = (conRetenida: boolean): void => {
      const p = porLiberar;
      const e = enEspera;
      porLiberar = [];
      enEspera = [];
      if (p.length > 0) {
        // Solo la mas reciente: dos «quedó registrado» del mismo pedido serian un doble anuncio.
        noDichas.push(...(conRetenida ? p.slice(0, -1) : p).map((x) => x.frase));
        if (conRetenida) empujarDirecto(p[p.length - 1]!);
      }
      for (const x of e) empujarDirecto(x);
    };
    const empujar = (f: FraseLlm): void => {
      if (porLiberar.length > 0 && f.espera !== true && f.frase.trim() !== "") {
        if (afirmaRegistro?.(f.frase) === true) {
          liberar(false);
          empujarDirecto(f);
        } else enEspera.push(f);
        return;
      }
      if (afirmaRegistro && f.espera !== true && this.esperandoAlCliente.pedidoCreado !== true && f.frase.trim() !== "" && afirmaRegistro(f.frase)) {
        retenidas.push(f);
        return;
      }
      empujarDirecto(f);
    };
    let fallaTts: unknown = null;
    const bombeo = this.bombearFrases(cola, senal, vigente, tSttFinal).catch((err: unknown) => {
      // El TTS se cayo: se detiene tambien el LLM (no tiene caso seguir escribiendo una respuesta que nadie puede decir).
      fallaTts = err;
      control.abort();
    });
    const cfg = this.o.config.cascadaV2;
    const reloj = this.temporizador();
    const turnoAudio = this.audio;
    const callado = (): boolean => rellenoEmpujado || !vigente() || habladoTurno.trim() !== "" || (turnoAudio?.t0 ?? null) !== null;
    const empujarRelleno = (frase: string): void => {
      rellenoEmpujado = true;
      cola.push({ frase, vuelta: this.vueltaActual, espera: true });
    };
    // Frase de espera (solo con el plazo del LLM encendido): si en `esperaMinMs` no hubo ni audio ni texto del modelo, UNA frase corta, una sola vez por llamada.
    // No depende del plazo del hedge (2.5 s): ahi sonaba casi en cada turno e invitaba al cliente a hablar encima de la respuesta.
    const tEspera =
      this.o.plazoLlm && !this.esperaDicha && cfg.llm.frasesEspera.length > 0
        ? reloj.poner(() => {
            if (this.esperaDicha || callado()) return;
            this.esperaDicha = true;
            this.log("v2_frase_espera", { ms: cfg.llm.esperaMinMs });
            empujarRelleno(cfg.llm.frasesEspera[this.turnosCliente % cfg.llm.frasesEspera.length]!);
          }, cfg.llm.esperaMinMs)
        : null;
    // Acuse rapido (ver `acuseRapido`): lista fija, determinista, sin modelo; nunca en un turno de riesgo.
    const conAcuse =
      this.o.acuseRapido === true &&
      !/^[([]/.test(texto) &&
      !esAsentimiento(texto) &&
      !esAfirmacion(texto) &&
      !esDespedidaCliente(texto) &&
      !esTurnoDeRiesgoVoz(texto) &&
      this.o.omitirAcuse?.(texto) !== true &&
      (!this.o.modeloRapido || this.modeloDelTurno(0, texto) !== this.o.modeloRapido);
    const tAcuse = conAcuse
      ? reloj.poner(() => {
          if (callado()) return;
          this.log("v2_acuse", { ms: ACUSE_ESPERA_MS });
          empujarRelleno(ACUSES_NEUTROS[(this.turnosCliente - 1) % ACUSES_NEUTROS.length]!);
        }, ACUSE_ESPERA_MS)
      : null;
    let errorLlm: unknown = null;
    /** Texto fijo del servidor: se parte en frases (el primer audio sale antes y, si el cliente interrumpe, el historial conserva lo que si sono), suena y queda como dicho por el agente. */
    const decirTextoServidor = (textoServidor: string): void => {
      const segmentador = crearSegmentadorFrases(cfg.frase);
      const frases = segmentador.agregar(`${textoServidor} `);
      const resto = segmentador.vaciar();
      if (resto !== null) frases.push(resto);
      for (const frase of frases) empujarDirecto({ frase, vuelta: this.vueltaActual, servidor: true });
      this.mensajes.push({ role: "assistant", content: textoServidor });
      this.indiceRespuestaFinal = this.mensajes.length - 1;
    };
    const opcionesTools: OpcionesHerramientas = {
      ...(this.o.herramientasEnParalelo ? { enParalelo: this.o.herramientasEnParalelo } : {}),
      ...(this.o.confirmacionAntesDeCrear ? { confirmacionAntesDeCrear: this.o.confirmacionAntesDeCrear } : {}),
      continuar: vigente,
      esperandoAlCliente: this.esperandoAlCliente,
      log: (evento, campos) => this.log(evento, campos ?? {}),
    };
    // Palanca 2: «si» puro al resumen leido y el servidor tiene todo -> confirmar y crear sin el modelo. Si no termina en un pedido creado en firme, sigue el modelo (ve los resultados).
    // Antes se espera a que el controlador haya procesado esta habla (`contado`): su guardia puede callar el turno y el turno del cliente que viaja al servidor debe ser ya
    // el del «si» (el servidor rechaza confirmar en el turno de la cotizacion). Si no llega a tiempo, decide el modelo.
    let cerradoPorServidor = false;
    if (this.o.cierreServidor === true && regla?.cotizar !== undefined && cierreServidorListo(this.esperandoAlCliente) && vigente()) {
      if (!(await this.turnoContado(contado))) this.log("v2_cierre_servidor_omitido", { motivo: "turno_sin_contar" });
      else if (vigente() && cierreServidorListo(this.esperandoAlCliente)) cerradoPorServidor = await this.cerrarPorServidor(regla, opcionesTools, vigente, decirTextoServidor);
    }
    if (!cerradoPorServidor) await this.precargarLecturas(texto, vigente);
    try {
      let vuelta = 0;
      let vacios = 0;
      let forzadosEscalar = 0;
      let forzarCrear: string | undefined;
      // `vigente()`: si el cliente interrumpio durante el cierre del servidor, no se abre una vuelta del modelo para un turno que ya no existe.
      while (!cerradoPorServidor && vigente() && vuelta <= this.o.vueltasToolMax) {
        this.vueltaActual = vuelta;
        const segmentador = crearSegmentadorFrases(cfg.frase);
        const frasesRonda: string[] = [];
        const modeloPedido = this.modeloDelTurno(vuelta, texto);
        const t0 = this.ahora();
        let ttft: number | null = null;
        const { respuesta: r, modelo } = await this.completar(
          modeloPedido,
          senal,
          (delta) => {
            if (ttft === null) ttft = this.ahora() - t0;
            for (const f of segmentador.agregar(delta)) {
              frasesRonda.push(f);
              empujar({ frase: f, vuelta });
            }
          },
          () => {
            // Plazo del hedge vencido: corre la peticion de respaldo en silencio (la frase de espera tiene su propio plazo, `esperaMinMs`).
          },
          forzarCrear,
        );
        forzarCrear = undefined;
        // El costo se registra SIEMPRE que el proveedor lo reporto, aunque el cliente haya interrumpido mientras tanto (una llamada abortada antes de terminar no trae uso).
        this.registrarLlm(r, modelo, ttft, this.ahora() - t0);
        if (!vigente()) break;
        const truncada = r.finishReason === "length" && r.toolCalls.length === 0 && r.texto.trim() !== "";
        // Una respuesta cortada por el tope de tokens termina a media oracion: ese fragmento NO se dice; se cierra con una frase de respaldo.
        const resto = truncada ? (segmentador.vaciar(), null) : segmentador.vaciar();
        if (resto !== null) empujar({ frase: resto, vuelta });
        // Termino la vuelta que siguio al registro sin anunciarlo ella misma: suena lo retenido y despues lo que esa vuelta escribio.
        if (porLiberar.length > 0) liberar(true);
        if (truncada) {
          this.log("v2_respuesta_cortada", { proveedor: modelo, motivo: "length" });
          empujar({ frase: cfg.llm.fraseCorte, vuelta });
          this.mensajes.push({ role: "assistant", content: [...frasesRonda, cfg.llm.fraseCorte].join(" ") });
          this.indiceRespuestaFinal = this.mensajes.length - 1;
          break;
        }
        const sinTexto = r.texto.trim() === "" && resto === null;
        if (sinTexto && r.toolCalls.length === 0) {
          // Respuesta vacia (p. ej. el razonamiento agoto el tope: finish_reason "length"): un reintento; si vuelve vacia, una frase de respaldo. Nunca silencio.
          this.log("v2_respuesta_vacia", { proveedor: modelo, motivo: r.finishReason ?? "desconocido" });
          if (vacios < 1) {
            vacios += 1;
            continue;
          }
          empujar({ frase: cfg.llm.fraseRespaldo, vuelta });
          this.mensajes.push({ role: "assistant", content: cfg.llm.fraseRespaldo });
          this.indiceRespuestaFinal = this.mensajes.length - 1;
          break;
        }
        this.mensajes.push({ role: "assistant", content: r.texto, ...(r.toolCalls.length ? { toolCalls: r.toolCalls } : {}) });
        if (r.toolCalls.length === 0) {
          this.indiceRespuestaFinal = this.mensajes.length - 1;
          // Afirmo «quedó registrado» sin llamar crear y el cliente SI confirmo el resumen leido: se registra de verdad (vuelta forzada) en vez de callarlo.
          const regla = this.o.confirmacionAntesDeCrear;
          if (regla && retenidas.length > 0 && compuertaAbierta(this.esperandoAlCliente) && forzadosEscalar < 2 && vuelta < this.o.vueltasToolMax) {
            forzadosEscalar += 1;
            forzarCrear = this.confirmadoEnTurno() ? regla.crear : regla.confirmar;
            this.log("v2_crear_forzado", { herramienta: forzarCrear, motivo: "afirmo_registro_sin_crear" });
            vuelta += 1;
            continue;
          }
          break;
        }
        // El historial queda consistente aunque el cliente interrumpa a media herramienta: SIEMPRE se anotan las respuestas de las herramientas pedidas
        // (las que no llegaron a correr por la interrupcion o por esperar la confirmacion del cliente llevan un error explicito).
        const resultados = await ejecutarHerramientas(r.toolCalls, (l) => this.h.ejecutarTool(l), opcionesTools);
        for (const res of resultados) this.mensajes.push({ role: "tool", toolCallId: res.llamada.id, content: JSON.stringify(res.salida ?? null) });
        // Palanca 1: la cotizacion trajo el resumen ya redactado por el servidor -> se dice tal cual y el turno termina, sin otra vuelta del modelo solo para leerlo.
        const resumenServidor = vigente() ? this.resumenDelServidor(resultados) : null;
        if (resumenServidor !== null) {
          this.log("v2_resumen_servidor", { herramienta: regla?.cotizar ?? "" });
          decirTextoServidor(resumenServidor);
          break;
        }
        // El pedido ya existe (y no quedo por aprobar): lo retenido («quedó registrado») ya es cierto; suena tras la vuelta siguiente, salvo que ella lo anuncie.
        if (this.esperandoAlCliente.pedidoCreado === true && retenidas.length > 0) porLiberar = retenidas.splice(0);
        // Escalacion bloqueada con la compuerta abierta: la vuelta siguiente DEBE registrar el pedido (confirmar y luego crear).
        const forzar = this.esperandoAlCliente.forzarSiguiente ?? null;
        if (forzar !== null && this.o.confirmacionAntesDeCrear && forzadosEscalar < 2) {
          forzadosEscalar += 1;
          this.esperandoAlCliente.forzarSiguiente = null;
          forzarCrear = forzar;
          if (forzar === this.o.confirmacionAntesDeCrear.crear) this.esperandoAlCliente.forzadoEnTurno = true;
          this.log("v2_crear_forzado", { herramienta: forzar, motivo: "escalar_sin_crear" });
        }
        // Bucle R1: el «si» ya confirmo el resumen (compuerta abierta) y el modelo solo llamo confirmar: la vuelta siguiente DEBE llamar crear (una sola vez; la compuerta sigue valiendo).
        if (this.cierreListo() && this.o.confirmacionAntesDeCrear && forzarCrear === undefined) {
          forzarCrear = this.o.confirmacionAntesDeCrear.crear;
          this.esperandoAlCliente.cierreListo = false;
          this.esperandoAlCliente.forzadoEnTurno = true;
          this.log("v2_crear_forzado", { herramienta: forzarCrear });
        }
        if (!vigente()) break;
        vuelta += 1;
      }
    } catch (err) {
      errorLlm = err;
    }
    if (tEspera !== null) reloj.quitar(tEspera);
    if (tAcuse !== null) reloj.quitar(tAcuse);
    if (porLiberar.length > 0 || enEspera.length > 0) {
      if (errorLlm === null && vigente()) liberar(true);
      else {
        noDichas.push(...porLiberar.map((f) => f.frase));
        porLiberar = [];
        enEspera = [];
      }
    }
    if (retenidas.length > 0) {
      // Afirmo el registro sin pedido creado (o quedo por aprobar): nunca se dice ni queda en el historial (el modelo no debe creer que ya lo dijo).
      this.log("v2_registro_sin_crear", { motivo: this.porAprobar() ? "por_aprobar" : (this.esperandoAlCliente.crearEnTurno ?? "sin_crear") });
      noDichas.push(...retenidas.map((f) => f.frase));
    }
    this.quitarDelHistorial(inicioMensajesTurno, noDichas);
    // Sin pedido creado y sin nada dicho: se pide el «si» para registrarlo. Si crear SI corrio (pedido por aprobar), no: el modelo da el aviso de la sucursal.
    if (retenidas.length > 0 && habladoTurno.trim() === "" && errorLlm === null && vigente() && this.esperandoAlCliente.crearEnTurno !== "ok") {
      const f = cfg.llm.fraseSinRegistro;
      empujarDirecto({ frase: f, vuelta: this.vueltaActual });
      const i = this.indiceRespuestaFinal;
      if (i !== null && this.mensajes[i]?.role === "assistant") this.mensajes[i] = { ...this.mensajes[i]!, content: f } as MensajeLlmVoz;
      else this.mensajes.push({ role: "assistant", content: f });
    }
    cola.cerrar();
    await bombeo;

    try {
      if (!vigente()) {
        this.registrarInterrupcion();
        return;
      }
      if (fallaTts !== null) {
        this.falla(fallaTts, "tts");
        return;
      }
      if (errorLlm !== null) {
        if (senal.aborted) {
          this.registrarInterrupcion();
          return;
        }
        this.falla(errorLlm, "llm");
        return;
      }
      // El agente termino de hablar tras cotizar y nadie lo interrumpio: ese resumen ya se le leyo al cliente (el «si» siguiente responde a EL).
      // «Resumen leido» exige que lo dicho DESDE la ultima cotizacion incluya el TOTAL (cifra o palabras). Sin total conocido (la herramienta no lo trajo) la compuerta NO se abre
      // (evento v2_total_desconocido): nunca se adivina con un minimo de palabras. Un «un momento, consulto» no cuenta.
      const e = this.esperandoAlCliente;
      const total = e.totalCotizado ?? null;
      const hablado = e.habladoTrasCotizar ?? "";
      if (e.cotizoEnTurno === true && e.huellaCotizada && hablado.trim() !== "") {
        if (total !== null && contieneTotal(hablado, total)) {
          e.huellaOida = e.huellaCotizada;
          e.totalOido = total;
        } else this.log("v2_resumen_sin_total", { motivo: "sin_total", ok: false });
      } else if (rechazo && e.cotizoEnTurno !== true) {
        // El cliente rechazo o cancelo: ese resumen ya no esta vigente aunque el agente mencione el total de pasada («Cancelado el pedido de 328. ¿Algo mas?»). Se olvida la huella oida
        // Y la ultima (la rama de «releyo» ya no puede restaurarla): solo una cotizacion nueva + su lectura + un «si» nuevo abren la compuerta.
        if ((e.huellaOida ?? null) !== null) this.log("v2_resumen_olvidado", { motivo: "rechazo_del_cliente", ok: false });
        e.huellaOida = null;
        e.huellaUltima = null;
        e.totalOido = null;
        e.totalUltimo = null;
      } else if (e.cotizoEnTurno !== true && habladoTurno.trim() !== "" && (e.huellaUltima ?? null) !== null) {
        // El agente hablo en un turno sin re-cotizar (pregunta intermedia, aclaracion): el resumen cuenta como leido SOLO si repitio el total vigente; si no, el siguiente «si»
        // ya no responde a un resumen leido. Lo hecho al reves (releer el total tras una pregunta) lo vuelve a abrir.
        const relee = e.totalUltimo !== null && e.totalUltimo !== undefined && contieneTotal(habladoTurno, e.totalUltimo);
        if (relee) {
          e.huellaOida = e.huellaUltima ?? null;
          e.totalOido = e.totalUltimo ?? null;
        } else if ((e.huellaOida ?? null) !== null) {
          e.huellaOida = null;
          this.log("v2_resumen_olvidado", { motivo: "sin_releer_total", ok: false });
        }
      }
      this.h.agenteTermino();
    } finally {
      if (this.generacion === mia) this.ocupada = false;
    }
  }

  /** Corre las lecturas que precarga la vertical (ver `ManejadoresSesion.precargar`) y entrega al modelo las que trajeron resultado, como un intercambio
   * assistant(tool_calls) + tool. Hasta `PRECARGA_MAX` lecturas en paralelo y `PRECARGA_MAX_CHARS` por resultado; una con error o vacia no entra (el modelo la pide). */
  private async precargarLecturas(texto: string, vigente: () => boolean): Promise<void> {
    const pedidas = this.h.precargar?.(texto, this.turnosCliente) ?? [];
    if (pedidas.length === 0 || !vigente()) return;
    const t0 = this.ahora();
    const llamadas: ToolCallLlmVoz[] = pedidas.slice(0, PRECARGA_MAX).map((p, i) => ({ id: `precarga_${this.turnosCliente}_${i}`, nombre: p.nombre, argsJson: JSON.stringify(p.args) }));
    const resultados = await Promise.all(
      llamadas.map(async (tc) => {
        try {
          // Plazo propio corto: una lectura lenta no retrasa el turno (el modelo la pide si la necesita).
          const plazo = new Promise<null>((r) => {
            const t = setTimeout(() => r(null), PRECARGA_PLAZO_MS);
            (t as { unref?: () => void }).unref?.();
          });
          return { tc, salida: await Promise.race([this.h.ejecutarTool({ id: tc.id, nombre: tc.nombre, args: JSON.parse(tc.argsJson) as Record<string, unknown>, precarga: true }), plazo]) };
        } catch {
          return { tc, salida: null };
        }
      }),
    );
    const utiles = resultados.filter((r) => resultadoUtil(r.salida));
    this.log("v2_precarga", { intento: llamadas.length, invalidos: llamadas.length - utiles.length, ms: Math.round(this.ahora() - t0) });
    if (utiles.length === 0 || !vigente()) return;
    this.mensajes.push({ role: "assistant", content: "", toolCalls: utiles.map((u) => u.tc) });
    for (const u of utiles) this.mensajes.push({ role: "tool", toolCallId: u.tc.id, content: JSON.stringify(u.salida).slice(0, PRECARGA_MAX_CHARS) });
  }

  /**
   * Palanca 1. Resumen del servidor que procede decir tras esta respuesta del modelo, o null (camino de siempre: otra vuelta del modelo). Procede solo si:
   *  - la cotizacion de la respuesta (una sola) tuvo exito y trajo `resumen_hablado` (el servidor no lo manda sin forma de pago ni con avisos que pidan criterio), con huella y total,
   *    y el cliente aun NO oyo ese resumen;
   *  - ese texto contiene el total cotizado (lo que la compuerta «total oido» exige; si no, lee el modelo);
   *  - nada mas en la respuesta necesita al modelo: las demas herramientas son lecturas declaradas (`herramientasEnParalelo`) sin error, o un confirmar / crear que NO corrio
   *    con exito (el servidor o la compuerta lo rechazo: el cliente aun no oye el resumen). Una escalacion, un error o un pedido creado dejan hablar al modelo.
   */
  private resumenDelServidor(resultados: readonly ResultadoHerramienta[]): string | null {
    const regla = this.o.confirmacionAntesDeCrear;
    const e = this.esperandoAlCliente;
    if (this.o.cierreServidor !== true || !regla?.cotizar) return null;
    const texto = e.resumenServidor ?? null;
    const total = e.totalCotizado ?? null;
    if (texto === null || total === null || (e.huellaCotizada ?? null) === null || (e.forzarSiguiente ?? null) !== null || this.cierreListo()) return null;
    // El cliente YA oyo este mismo resumen (el modelo re-cotizo el mismo carrito, tipicamente en el turno del «si»): no se relee; el modelo sigue (confirmar y crear).
    if ((e.huellaOida ?? null) !== null && e.huellaOida === e.huellaCotizada) return null;
    let ultimaCotizacion = -1;
    resultados.forEach((r, i) => {
      if (r.llamada.nombre === regla.cotizar) ultimaCotizacion = i;
    });
    if (ultimaCotizacion < 0 || conError(resultados[ultimaCotizacion]!.salida)) return null;
    for (const [i, r] of resultados.entries()) {
      if (i === ultimaCotizacion) continue;
      const nombre = r.llamada.nombre;
      if (nombre === regla.confirmar || nombre === regla.crear) {
        if (!conError(r.salida)) return null;
      } else if (nombre === regla.cotizar || this.o.herramientasEnParalelo?.has(nombre) !== true || conError(r.salida)) return null;
    }
    const limpio = limpiarParaVoz(texto);
    return limpio !== "" && contieneTotal(limpio, total) ? limpio : null;
  }

  /** Espera (con tope) a que `usuarioDijo` termine; true = ya se proceso (o el manejador es sincrono). Un rechazo o el tope vencido = false. */
  private async turnoContado(contado: unknown): Promise<boolean> {
    if (contado === null || typeof contado !== "object" || typeof (contado as { then?: unknown }).then !== "function") return true;
    const promesa = contado as PromiseLike<unknown>;
    let reloj: ReturnType<typeof setTimeout> | undefined;
    const tope = new Promise<boolean>((r) => {
      reloj = setTimeout(() => r(false), this.o.esperaTurnoContadoMs ?? ESPERA_TURNO_CONTADO_MS);
      (reloj as { unref?: () => void }).unref?.();
    });
    try {
      return await Promise.race([Promise.resolve(promesa).then(() => true, () => false), tope]);
    } finally {
      if (reloj !== undefined) clearTimeout(reloj);
    }
  }

  /**
   * Palanca 2. El cliente contesto con una afirmacion pura al resumen que ya oyo (`cierreServidorListo`: la compuerta de siempre + el servidor tiene todos los datos de ESA huella).
   * La sesion pide `confirmar` y, solo si la compuerta deja el cierre listo, `crear` con `cierre_servidor` (el servidor arma el pedido con lo cotizado). Las dos pasan por
   * `ejecutarHerramientas`: la compuerta sigue siendo la unica llave y el estado queda igual que si el modelo las hubiera pedido. Quedan en el historial como llamadas del asistente.
   * Devuelve true solo si el pedido quedo creado en firme y ya se dijo el texto fijo; con cualquier otra cosa (rechazo, falla, pedido por aprobar, interrupcion) devuelve false
   * y el modelo sigue con los resultados a la vista: nunca se afirma un pedido que no se registro.
   */
  private async cerrarPorServidor(regla: ReglaConfirmacion, opciones: OpcionesHerramientas, vigente: () => boolean, decir: (texto: string) => void): Promise<boolean> {
    const e = this.esperandoAlCliente;
    const huella = e.huellaOida ?? null;
    if (huella === null) return false;
    const t0 = this.ahora();
    const args = JSON.stringify({ quote_hash: huella });
    const confirmar: ToolCallLlmVoz = { id: `cierre_${this.turnosCliente}_confirmar`, nombre: regla.confirmar, argsJson: args };
    const crear: ToolCallLlmVoz = { id: `cierre_${this.turnosCliente}_crear`, nombre: regla.crear, argsJson: JSON.stringify({ cierre_servidor: true, quote_hash: huella }) };
    const resultados: ResultadoHerramienta[] = [];
    this.cerrandoPorServidor = true;
    try {
      resultados.push(...(await ejecutarHerramientas([confirmar], (l) => this.h.ejecutarTool(l), opciones)));
      if (this.cierreListo() && vigente()) {
        e.cierreListo = false;
        e.forzadoEnTurno = true;
        resultados.push(...(await ejecutarHerramientas([crear], (l) => this.h.ejecutarTool(l), opciones)));
      }
    } finally {
      this.cerrandoPorServidor = false;
    }
    this.mensajes.push({ role: "assistant", content: "", toolCalls: resultados.map((r) => r.llamada) });
    for (const r of resultados) this.mensajes.push({ role: "tool", toolCallId: r.llamada.id, content: JSON.stringify(r.salida ?? null) });
    const creado = e.crearEnTurno === "ok" && e.pedidoCreado === true && !this.porAprobar();
    this.log("v2_cierre_servidor", { ok: creado, ms: Math.round(this.ahora() - t0), motivo: creado ? "creado" : resultados.length < 2 ? "confirmar_rechazado" : this.porAprobar() ? "por_aprobar" : "crear_fallo" });
    if (creado) this.cierreServidorEn = this.ahora();
    if (!creado || !vigente()) return false;
    const salida = resultados[resultados.length - 1]?.salida;
    const fijo = salida && typeof salida === "object" && !Array.isArray(salida) ? (salida as Record<string, unknown>)["mensaje_al_cliente"] : undefined;
    const texto = typeof fijo === "string" ? limpiarParaVoz(fijo) : "";
    decir(texto !== "" ? texto : this.o.config.cascadaV2.cierreServidor.fraseRegistrado);
    return true;
  }

  /** Hay un pedido en juego (cotizado, resumen leido o esperando el «si»): «ya quedó» / «ya está» se refieren a el. */
  private pedidoEnJuego(): boolean {
    const e = this.esperandoAlCliente;
    return e.pendiente === true || e.cotizoEnTurno === true || (e.huellaOida ?? null) !== null || (e.huellaUltima ?? null) !== null || (e.huellaCotizada ?? null) !== null;
  }

  /** Quita del historial del turno las frases que el modelo escribio y no sonaron. Las frases vienen LIMPIAS (`limpiarParaVoz`); el mensaje puede traer markdown o saltos de
   * linea, asi que si no aparecen tal cual se busca en el texto limpio del mensaje (revision #752 P2-3a). */
  private quitarDelHistorial(desde: number, frases: readonly string[]): void {
    const quitar = frases.map((f) => f.trim()).filter((f) => f !== "");
    if (quitar.length === 0) return;
    for (let i = desde; i < this.mensajes.length; i++) {
      const m = this.mensajes[i]!;
      if (m.role !== "assistant" || typeof m.content !== "string") continue;
      let c = m.content;
      for (const q of quitar) {
        if (c.includes(q)) c = c.split(q).join(" ");
        else {
          const limpio = limpiarParaVoz(c);
          if (limpio.includes(q)) c = limpio.split(q).join(" ");
        }
      }
      c = c.replace(/\s+/g, " ").trim();
      if (c !== m.content) this.mensajes[i] = { ...m, content: c };
    }
  }

  /** Registra el uso del turno del LLM: costo por componente (real solo si el proveedor lo reporto) y, sin texto, el modelo, los tokens y la lectura de cache. */
  private registrarLlm(r: RespuestaLlmVoz, modelo: string, ttftMs: number | null, ms: number): void {
    this.h.costo?.(r.costoMicroUsd, r.costoReal === true, { proveedor: `openrouter:${modelo}`, unidad: "unidad", cantidad: 1 });
    this.log("v2_llm", {
      proveedor: modelo,
      ms,
      ...(ttftMs !== null ? { ttftMs: Math.round(ttftMs) } : {}),
      ...(typeof r.tokensEntrada === "number" ? { tokensEntrada: r.tokensEntrada } : {}),
      ...(typeof r.tokensSalida === "number" ? { tokensSalida: r.tokensSalida } : {}),
      ...(typeof r.tokensCache === "number" ? { tokensCache: r.tokensCache } : {}),
      ...(r.finishReason ? { motivo: r.finishReason } : {}),
    });
  }

  /** Frases (de la vuelta pedida) cuyo audio YA empezo a sonar, estimado por el tiempo desde el primer audio: el audio se genera mas rapido que en tiempo real y el puente lo encola. */
  private oidasAhora(vuelta: number = this.vueltaActual): string[] {
    const a = this.audio;
    if (!a || a.t0 === null) return [];
    const transcurrido = this.ahora() - a.t0;
    const oidas: string[] = [];
    for (const ola of a.olas) {
      if (ola.vuelta !== vuelta) continue;
      const total = ola.chars.reduce((n, c) => n + c, 0) || 1;
      let antes = 0;
      ola.frases.forEach((f, i) => {
        const inicio = ola.inicioMs + ola.ms * (antes / total);
        antes += ola.chars[i] ?? 0;
        if (inicio <= transcurrido && ola.esperas[i] !== true) oidas.push(f);
      });
    }
    return oidas;
  }

  /** Frases del turno (todas sus vueltas, sin rellenos) cuyo audio ya TERMINO de sonar: la siguiente frase de su ola ya empezo o la ola entera ya sono. */
  private oidasCompletas(): string[] {
    const a = this.audio;
    if (!a || a.t0 === null) return [];
    const transcurrido = this.ahora() - a.t0;
    const oidas: string[] = [];
    for (const ola of a.olas) {
      const total = ola.chars.reduce((n, c) => n + c, 0) || 1;
      let antes = 0;
      ola.frases.forEach((f, i) => {
        antes += ola.chars[i] ?? 0;
        const fin = ola.inicioMs + ola.ms * (antes / total);
        if (fin <= transcurrido && ola.esperas[i] !== true) oidas.push(f);
      });
    }
    return oidas;
  }

  /** Al interrumpir: el resumen vigente (el cotizado en este turno o el ya leido antes) queda como oido solo si su total ya sono completo en este turno. */
  private resumenOidoAlInterrumpir(): void {
    const e = this.esperandoAlCliente;
    const enTurno = e.cotizoEnTurno === true;
    const huella = enTurno ? (e.huellaCotizada ?? null) : (e.huellaOida ?? null);
    const total = enTurno ? (e.totalCotizado ?? null) : (e.totalOido ?? null);
    if (huella !== null && total !== null && contieneTotal(this.oidasCompletas().join(" "), total)) {
      e.huellaOida = huella;
      e.totalOido = total;
      this.log("v2_resumen_oido_al_interrumpir", { ok: true });
      return;
    }
    e.huellaOida = null;
  }

  /** El turno se interrumpio: el historial debe reflejar lo que el cliente SI oyo, no lo que el modelo alcanzo a escribir ni lo que el TTS alcanzo a generar. */
  private registrarInterrupcion(): void {
    const dicho = (this.oidasAlInterrumpir ?? this.oidasAhora()).join(" ").trim();
    const i = this.indiceRespuestaFinal;
    if (i !== null && this.mensajes[i]?.role === "assistant") {
      if (dicho === "") this.mensajes.splice(i, 1);
      else this.mensajes[i] = { role: "assistant", content: dicho };
    } else if (dicho !== "") {
      // El LLM no alcanzo a terminar la vuelta: queda lo que ya se dijo en voz alta EN ESA vuelta (el texto de las anteriores ya esta en su mensaje).
      this.mensajes.push({ role: "assistant", content: dicho });
    }
    this.indiceRespuestaFinal = null;
    this.oidasAlInterrumpir = null;
  }

  /** Consume las frases del LLM y las sintetiza, entregando el audio conforme llega. La primera frase sale sola; las siguientes se agrupan en una sola sintesis (un Flush). Lanza si el TTS falla. */
  private async bombearFrases(cola: ColaAsync<FraseLlm>, senal: AbortSignal, vigente: () => boolean, tSttFinal?: number): Promise<void> {
    const tts = this.tts;
    const turnoAudio = this.audio;
    const hz = this.o.config.cascadaV2.deepgramAura2.hzSalida; // ElevenLabs entrega a la misma tasa (24 kHz)
    let primera = true;
    /** Aun no sono audio con CONTENIDO en este turno (un acuse o la frase de espera no cuentan). */
    let sinContenido = true;
    const t0 = this.ahora();
    for (;;) {
      const primero = await cola.siguiente();
      if (primero === null || !vigente() || senal.aborted || !tts || !turnoAudio) return;
      const lote: FraseLlm[] = [primero];
      const pocosFlush = typeof tts.flushesDisponibles === "function" && tts.flushesDisponibles() <= FLUSH_MINIMOS_PARA_FRASE_SUELTA;
      if (pocosFlush) {
        // Cerca del limite de Flush: todo lo que falta del turno va en UNA sintesis (degrada la latencia, no cae el escalon).
        for (let f = await cola.siguiente(); f !== null; f = await cola.siguiente()) lote.push(f);
      } else if (!primera) {
        lote.push(...cola.tomarDisponibles());
      }
      if (!vigente() || senal.aborted) return;
      const texto = lote.map((l) => l.frase).join(" ");
      // Deepgram factura por caracteres enviados: se anota al mandar el texto.
      const caracteres = cuentaDeCaracteres(texto);
      if ((tts.proveedor?.() ?? "deepgram-aura-2") === "elevenlabs-tts") this.h.costo?.(costoElevenLabsTtsMicroUsd(caracteres, this.o.config), false, { proveedor: "elevenlabs-tts", unidad: "unidad", cantidad: caracteres });
      else this.h.costo?.(costoDeepgramAura2MicroUsd(caracteres, this.o.config), false, { proveedor: "deepgram-aura-2", unidad: "unidad", cantidad: caracteres });
      const ola: OlaAudio = { frases: lote.map((l) => l.frase), chars: lote.map((l) => cuentaDeCaracteres(l.frase)), esperas: lote.map((l) => l.espera === true), vuelta: lote[lote.length - 1]!.vuelta, inicioMs: turnoAudio.totalMs, ms: 0 };
      let empezo = false;
      // Hueco de reproduccion: si el audio anterior ya se agoto cuando llega este, empieza a sonar AHORA, no pegado al anterior (E2E r6: 10 s entre dos sintesis y el
      // reloj daba el total por oido).
      const alDia = (): void => {
        const transcurrido = turnoAudio.t0 === null ? 0 : this.ahora() - turnoAudio.t0;
        if (transcurrido > ola.inicioMs + ola.ms) ola.inicioMs = transcurrido - ola.ms;
      };
      try {
        // Al TTS la hora de reloj va en palabras (`horasParaVoz`); el historial y la transcripcion conservan lo que escribio el modelo.
        for await (const pcm of tts.sintetizar(horasParaVoz(texto), senal)) {
          if (!vigente() || senal.aborted) return;
          if (!empezo) {
            empezo = true;
            turnoAudio.olas.push(ola);
            turnoAudio.t0 ??= this.ahora();
            if (primera) {
              primera = false;
              this.log("v2_primer_audio", { ms: this.ahora() - t0 });
            }
            const contenido = lote.find((l) => l.espera !== true);
            if (sinContenido && contenido !== undefined) {
              sinContenido = false;
              // `ms` desde el fin del STT (o desde el inicio del turno si no lo abrio el STT); `motivo` = quien escribio lo que suena (el modelo o un texto fijo del servidor).
              this.log("v2_primer_audio_contenido", { ms: this.ahora() - (tSttFinal ?? t0), motivo: contenido.servidor === true ? "servidor" : "modelo", intento: this.turnosCliente });
            }
            this.h.agenteDijo(`${texto} `);
          }
          alDia();
          ola.ms += (pcm.byteLength / 2 / hz) * 1000;
          turnoAudio.totalMs = ola.inicioMs + ola.ms;
          this.h.audioAgente?.(pcm);
        }
      } catch (err) {
        if (senal.aborted || !vigente()) return;
        throw new ErrorEtapa("tts", err instanceof Error && CODIGO_RE.test(err.message) ? err.message.replace(/^tts_/, "") : undefined);
      }
    }
  }
}

export interface ProveedorCascadaV2Llamada {
  readonly abrirSesion: AbrirSesionLlamada;
  inactivo(): Promise<void>;
}

/** Fabrica de sesiones de la cascada v2. Sin `DEEPGRAM_API_KEY` (y sin puertos inyectados) lanza `VozNoConfiguradaError`: el escalon se salta, nunca finge. */
export function crearProveedorCascadaV2(opts: CascadaV2Opciones): ProveedorCascadaV2Llamada {
  let ultima: SesionCascadaV2 | null = null;
  const abrirSesion: AbrirSesionLlamada = async (apertura, manejadores) => {
    const config = opts.config ?? VOZ_PLATAFORMA;
    const pila = armarPilaStt(opts, config, apertura, opts.log);
    const stt = pila.stt;
    const tts = pila.tts;
    const voz = pila.voz;
    const sesion = new SesionCascadaV2(
      apertura,
      manejadores,
      { llm: opts.llm, config, vueltasToolMax: opts.vueltasToolMax ?? 4, cierreServidor: opts.cierreServidor ?? config.cascadaV2.cierreServidor.habilitado, ...(opts.esperaTurnoContadoMs !== undefined ? { esperaTurnoContadoMs: opts.esperaTurnoContadoMs } : {}), ...(opts.plazoLlm !== undefined ? { plazoLlm: opts.plazoLlm } : {}), ...(opts.modeloRapido ? { modeloRapido: opts.modeloRapido } : {}), ...(opts.ignorarAsentimientosOcupado ? { ignorarAsentimientosOcupado: true } : {}), ...(opts.acuseRapido ? { acuseRapido: true } : {}), ...(opts.omitirAcuse ? { omitirAcuse: opts.omitirAcuse } : {}), ...(opts.temporizador ? { temporizador: opts.temporizador } : {}), ...(opts.herramientasEnParalelo ? { herramientasEnParalelo: opts.herramientasEnParalelo } : {}), ...(opts.confirmacionAntesDeCrear ? { confirmacionAntesDeCrear: opts.confirmacionAntesDeCrear } : {}), ...(opts.modeloLlm ? { modeloLlm: opts.modeloLlm } : {}), ...(opts.elegirModelo ? { elegirModelo: opts.elegirModelo } : {}), ...(opts.log ? { log: opts.log } : {}), ...(opts.ahora ? { ahora: opts.ahora } : {}) },
      voz,
    );
    await sesion.iniciar(stt, tts);
    ultima = sesion;
    return sesion;
  };
  return { abrirSesion, inactivo: () => ultima?.inactivo() ?? Promise.resolve() };
}

/** Palabras de cortesia/saludo que no traen pedido: un turno hecho SOLO de ellas (hasta 5) va al modelo RAPIDO. «Eso es todo» / «nada mas» NO estan: ese turno
 * cierra el pedido (cotizar / confirmar) y va al preciso. */
const PALABRAS_CORTESIA = new Set(["hola", "bueno", "buenas", "buenos", "dias", "tardes", "noches", "que", "tal", "oiga", "disculpe", "perdon", "mande", "gracias", "muchas", "adios", "hasta", "luego", "bye", "ok", "okay", "va", "vale"]);

const normalizarCortesia = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Nivel del modelo por turno (cerebro de dos niveles, decision del dueno 6-nov-2026). RAPIDO (`modeloFacil`) solo cuando no hay nada que perder:
 *   - el saludo (turno 1, primera vuelta), o
 *   - una frase de pura cortesia («hola», «bueno», «gracias», «eso es todo») en la primera vuelta y SIN un resumen de pedido esperando respuesta.
 * Todo lo demas (pedidos, direcciones, afirmaciones que pueden crear el pedido, vueltas tras una herramienta) va al PRECISO. `undefined` = el modelo por omision.
 */
export function elegirNivelModelo(c: ContextoTurnoLlm, modeloFacil: string): string | undefined {
  if (c.vuelta !== 0 || c.pedidoEnJuego === true) return undefined;
  if (c.turno === 1 && (c.textoCliente === undefined || /^[([]/.test(c.textoCliente))) return modeloFacil;
  const palabras = normalizarCortesia(c.textoCliente ?? "").split(" ").filter((w) => w !== "");
  return palabras.length > 0 && palabras.length <= 5 && palabras.every((w) => PALABRAS_CORTESIA.has(w)) ? modeloFacil : undefined;
}

/** Arma STT y TTS de la sesion: ElevenLabs principal con Deepgram de respaldo, o solo uno de los dos, segun las llaves. */
function armarPilaStt(opts: CascadaV2Opciones, config: ConfigPlataformaVoz, apertura: AperturaLlamada, log?: SumideroLog): { stt: PuertoSttVoz; tts: PuertoTtsVoz; voz: string } {
  const llaveDg = opts.deepgramApiKey?.trim() ?? "";
  const llaveEl = opts.elevenlabsApiKey?.trim() ?? "";
  const vozAura = resolverVozAura2(apertura.vozTelefono ?? apertura.voiceId, config.cascadaV2.deepgramAura2.voz);
  const vozEl = resolverVozElevenLabs(apertura.vozTelefono, config.cascadaV2.elevenlabs.tts.voz);
  if (opts.stt && opts.tts) return { stt: opts.stt, tts: opts.tts, voz: llaveEl !== "" ? vozEl : vozAura };
  if (llaveDg === "" && llaveEl === "") throw new VozNoConfiguradaError("Voz no configurada: falta ELEVENLABS_API_KEY o DEEPGRAM_API_KEY para la cascada v2.");
  const comunesDg = { apiKey: llaveDg, ...(opts.crearSocket ? { crearSocket: opts.crearSocket } : {}), ...(opts.ahora ? { ahora: opts.ahora } : {}) };
  const sttDg = llaveDg !== "" ? crearSttDeepgram({ ...comunesDg, config: config.cascadaV2.deepgram }) : null;
  const ttsDg = llaveDg !== "" ? crearTtsDeepgram({ ...comunesDg, config: config.cascadaV2.deepgramAura2 }) : null;
  if (llaveEl === "") return { stt: opts.stt ?? sttDg!, tts: opts.tts ?? ttsDg!, voz: vozAura };
  const sttEl = crearSttElevenLabs({ apiKey: llaveEl, config: config.cascadaV2.elevenlabs.stt, ...(opts.crearSocket ? { crearSocket: opts.crearSocket } : {}) });
  const ttsEl = crearTtsElevenLabs({ apiKey: llaveEl, config: config.cascadaV2.elevenlabs.tts, ...(opts.fetchFn ? { fetchFn: opts.fetchFn } : {}) });
  const avisar = (etapa: "stt" | "tts", momento: "apertura" | "caida", codigo: string): void => {
    if (log) eventoSinPII(log, "v2_respaldo", { proveedor: etapa, motivo: momento, codigo });
  };
  return {
    stt: opts.stt ?? (sttDg ? sttConRespaldo(sttEl, sttDg, avisar) : sttEl),
    tts: opts.tts ?? (ttsDg ? ttsConRespaldo(ttsEl, ttsDg, vozAura, avisar) : ttsEl),
    voz: vozEl,
  };
}

/** Ventana (ms) tras el cierre del servidor en la que una afirmacion pura del cliente es la cola del mismo «si» (el STT parte «Sí, es correcto.» en dos turnos a ~1.2 s:
 * medicion E2E r4) y no un turno nuevo. */
export const VENTANA_AFIRMACION_RESIDUAL_MS = 4_000;

/** Parciales separados por mas de esto son hablas distintas (el STT fuerza el cierre de un turno a los 3 s). */
export const HABLA_CONTINUA_MS = 3_000;

/** Tope de espera a que el controlador cuente el turno del cliente antes del cierre del servidor (su cola suele tardar milisegundos). */
export const ESPERA_TURNO_CONTADO_MS = 1_000;

/** Lecturas precargadas por turno y caracteres por resultado (el contexto precargado no debe encarecer el prompt mas de lo que ahorra). */
export const PRECARGA_MAX = 5;
export const PRECARGA_MAX_CHARS = 3_000;
/** Plazo de cada lectura precargada: pasado, se descarta y el turno sigue (E2E r4: la API local tardo 4 s y retraso 6 s el turno). */
export const PRECARGA_PLAZO_MS = 1_200;

/** Resultado de lectura que vale la pena entregar: sin error y con contenido (una lista vacia o `null` no). */
function resultadoUtil(salida: unknown): boolean {
  if (salida === null || salida === undefined || typeof salida !== "object") return false;
  const o = salida as Record<string, unknown>;
  if (("error" in o && o["error"] !== undefined && o["error"] !== null && o["error"] !== false) || o["ok"] === false) return false;
  if (Array.isArray(salida)) return salida.length > 0;
  return Object.values(o).some((v) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== ""));
}

/** Acuses NEUTROS del acuse rapido (revision #752 P1-2): no afirman nada del pedido, del menu ni de la cuenta; ningun modelo los escribe. */
/** Todos piden esperar (E2E r2 7-nov-2026: tras un «Claro.» suelto el agente callaba 2-3 s y el cliente lo tomaba como fin de turno y hablaba encima). */
export const ACUSES_NEUTROS: readonly string[] = Object.freeze(["Claro, un momento.", "Déjeme ver.", "Entendido, lo reviso.", "Con gusto, déjeme ver."]);

/** Silencio del agente (ms) antes del acuse: pasado este plazo ya no suena (el temporizador corre una sola vez por turno). */
export const ACUSE_ESPERA_MS = 700;

const normalizarRiesgo = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

/** Turno de RIESGO para el acuse: alergias y salud, cancelacion, pago y cobros, pedir una persona o quejarse, privacidad, urgencias, precio o existencia de algo.
 * Ahi un relleno puede sonar como respuesta («Claro.» a «¿el mole tiene cacahuate?»): no se dice. Conservador a proposito. */
export function esTurnoDeRiesgoVoz(texto: string): boolean {
  const t = normalizarRiesgo(texto);
  return /\b(alerg\w*|celiac\w*|gluten|cacahuate\w*|mani|nuez|nueces|marisco\w*|lactosa|intoleran\w*|anafila\w*|diabet\w*|embaraz\w*|cancel\w*|ya no (lo |la |los |las )?quiero|devol\w*|reembols\w*|cobr\w*|pag\w*|tarjeta|transferencia|efectivo|factura\w*|cuenta|persona|humano|gerente|encargad\w*|asesor\w*|queja\w*|reclam\w*|hablar con|precio\w*|cuanto|cuesta\w*|costo\w*|vale|valen|hay|tienen|tiene|tendran?|queda|quedan|disponible\w*|lleva|llevan|trae|traen|contiene\w*|urgen\w*|emergencia|ambulancia|datos personales|privacidad)\b/.test(t);
}

/** Clasificador de VOZ de la plataforma para frases que afirman que el pedido ya quedo (revision #752 P1-3): el de la vertical exige el sujeto «pedido» y el segmentador
 * corta por oracion, asi que «Listo, queda registrado.» llegaba sola. Con un pedido en juego atrapa tambien «Ya quedó.» / «Ya está.». Una pregunta, un condicional
 * o una negacion no afirman nada; un dato personal anotado («queda registrada su direccion») no es el pedido. */
export function afirmaRegistroVoz(frase: string, pedidoEnJuego: boolean): boolean {
  if (!pedidoEnJuego || typeof frase !== "string" || /[?¿]/.test(frase)) return false;
  if (/(?:^|[\s¡,;:(])si(?=[\s,])/.test(frase.toLowerCase())) return false;
  const t = normalizarRiesgo(frase);
  if (/\b(no|nunca|todavia|aun|falta|cuando|para que|en cuanto|una vez|antes de|hasta que|quedaria|podria|va a)\b/.test(t)) return false;
  if (/\b(direccion|domicilio|nombre|telefono|correo|referencia|ubicacion)\b/.test(t)) return false;
  if (/\b(queda|quedo|quedan|quedaron|esta|estan)\s+(ya\s+)?(registrad|confirmad|apuntad|anotad|levantad|tomad|capturad)\w*/.test(t)) return true;
  if (/\b(queda|quedo|esta)\s+(ya\s+)?list[oa]s?\b/.test(t)) return true;
  if (/\bya\s+(queda|quedo|esta)\b/.test(t)) return true;
  return /\b(lo|la)\s+(registre|registramos|anote|anotamos|apunte|apuntamos|confirme|confirmamos|levante|capture)\b/.test(t);
}

/** Vocabulario de un agradecimiento o despedida del cliente (sin contenido de pedido). */
const PALABRAS_DESPEDIDA = new Set(["gracias", "muchas", "mil", "muy", "amable", "hasta", "luego", "pronto", "adios", "bye", "ahi", "paso", "pasamos", "nos", "vemos", "buen", "buena", "buenas", "dia", "tarde", "tardes", "noche", "noches", "igualmente", "es", "seria", "todo", "nada", "mas", "no", "listo", "perfecto", "ok", "okay", "si", "bueno", "bien", "esta", "eso", "ya", "entonces", "que", "tenga", "le", "usted", "a", "por", "favor", "excelente"]);
const MARCA_DESPEDIDA = /\b(?:gracias|hasta luego|hasta pronto|adios|bye|ahi paso|nos vemos|es todo|seria todo|nada mas)\b/;

/** El turno del cliente es SOLO un agradecimiento o una despedida («Gracias, ahí paso.», «No, nada más, muchas gracias.»): no hay nada que «revisar», asi que no lleva acuse.
 * Hasta 10 palabras, todas del vocabulario de cortesia y con una marca de despedida; una pregunta o cualquier palabra de pedido lo descarta. */
export function esDespedidaCliente(texto: string): boolean {
  if (/[?¿]/.test(texto)) return false;
  const n = normalizarCortesia(texto);
  const palabras = n.split(" ").filter((w) => w !== "");
  return palabras.length > 0 && palabras.length <= 10 && palabras.every((w) => PALABRAS_DESPEDIDA.has(w)) && MARCA_DESPEDIDA.test(n);
}

/** Palabras de asentimiento / espera (sin contenido de pedido). */
const PALABRAS_ASENTIMIENTO = new Set(["si", "aja", "mhm", "ok", "okay", "va", "vale", "sale", "bueno", "claro", "gracias", "esta", "bien", "perfecto", "de", "acuerdo", "aqui", "espero", "le", "lo"]);

/** El texto es SOLO un asentimiento corto («si», «aja», «esta bien, gracias», «aqui espero»): hasta 4 palabras, todas de la lista. «Si, pero...» o «no» no lo son. */
export function esAsentimiento(texto: string): boolean {
  const palabras = normalizarCortesia(texto).split(" ").filter((w) => w !== "");
  return palabras.length > 0 && palabras.length <= 4 && palabras.every((w) => PALABRAS_ASENTIMIENTO.has(w)) && !palabras.every((w) => w === "de" || w === "le" || w === "lo");
}
