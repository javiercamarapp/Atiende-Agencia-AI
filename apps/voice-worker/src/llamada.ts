// Atencion de UNA llamada, de punta a punta. Une las piezas que ya existen en main (token por llamada, `evaluarInicioLlamada`, `ControladorLlamada`
// con el ejecutor HTTP de restaurantes, escalera Gemini Live -> cascada, registrador de conversaciones) con el puente de audio de la telefonia.
//
//   1. DNIS -> sucursal (tabla de configuracion). Numero desconocido: se cuelga sin abrir nada.
//   2. Telefono del llamante SOLO del SIP From (`extraerTelefonoSipFrom`) Y solo si es CONFIABLE (`resolverTelefonoLlamante`): un From vacio, anonimo o que es un
//      numero puente / de la sucursal / del desvio (el desvio condicional puede re-originar la llamada) NO es del cliente. Entonces no se emite token todavia: el
//      agente PIDE el telefono al cliente y lo confirma, y solo con `confirmar_telefono_llamante` (herramienta del worker, una vez por llamada) se emite el token
//      con ESE telefono; mientras tanto ninguna otra herramienta corre.
//      Un telefono confiable pero que la red no CERTIFICO (`tel.numeroCertificado`) sirve para pedir, no para abrir la ficha: el agente ofrece `confirmar_dato_cliente` y,
//      si el dato coincide, la API devuelve un token identificado y las herramientas siguen con el.
//   3. Contexto de la API (instruccion, interruptor de la sucursal, gasto del mes), token de llamada, conversacion registrada con su modo de entrada.
//   4. `evaluarInicioLlamada` (dentro de `controlador.iniciar`) con el interruptor y el tope mensual: si no pasa, NO se abre sesion con el proveedor: pregrabado + callback.
//   5. Escalera, puente de audio, controlador. Al terminar: se vacia la despedida, se cuelga, se registran turnos, costo por escalon y cierre.
//
// El worker nunca contesta a medias: sin contexto de la API (o sin token) dice el pregrabado de falla y cuelga, sin abrir sesion con el proveedor.
import { createHmac } from "node:crypto";
import { ControladorLlamada, afirmaPedidoRegistrado, canonicalizeMexicanPhone, consultasDeProductoDelMensaje, crearEjecutorTools, crearGuardiaPersonaVoz, evaluarPersonaVoz, transporteHttp, LIMITES_VOZ_PM, MAX_DATO_CHARS } from "@atiende/domain-restaurantes";
import type { AbrirSesionLlamada, EjecutorTools, MensajeId, SumideroLog, TransporteTools, VozResultado } from "@atiende/domain-restaurantes";
import { MezcladorSalida, conAvisosDeHerramienta, esAfirmacion, costoTotalMicroUsd, eventoSinPII, eventosCostoLlamada, referenciaLlamada } from "@atiende/voice-core";
import type { EscaleraLlamada, LimitesLlamada, VozSesionLlamada } from "@atiende/voice-core";
import { ErrorApi } from "./api-cliente.ts";
import type { AperturaPrivacidad, ClienteApi, ContextoLlamada, TurnoRegistro } from "./api-cliente.ts";
import { franjaDeHora, modoEntradaDeLlamada, normalizarNumero, resolverTopeMensualMicroUsd } from "./config.ts";
import { DEFINICION_CONFIRMAR_DATO, DEFINICION_CONFIRMAR_TELEFONO, INSTRUCCION_NUMERO_SIN_CERTIFICAR, INSTRUCCION_TELEFONO_NO_CONFIABLE, TOOL_CONFIRMAR_DATO, TOOL_CONFIRMAR_TELEFONO, resolverTelefonoLlamante } from "./telefono-llamante.ts";
import type { ConfigWorker, EntradaDnis } from "./config.ts";
import { PuenteAudio } from "./puente-audio.ts";
import type { AudioWav } from "./audio/pcm.ts";
import type { LlamadaTelefonica } from "./telefonia/puerto.ts";

/** Texto que dispara el saludo: el agente habla primero (la instruccion le dice como saludar). No es una frase del cliente y no se registra como turno. */
export const DISPARADOR_SALUDO = "(La llamada acaba de conectarse. Salude al cliente siguiendo sus instrucciones.)";

/** Frase que dispara el saludo y, si la API trajo el guion de apertura, le pide al agente decirlo TAL CUAL (aviso de privacidad + grabacion). */
export function disparadorDeApertura(apertura: AperturaPrivacidad | null): string {
  if (!apertura) return DISPARADOR_SALUDO;
  // El sistema (no el modelo) interpreta la respuesta de grabacion: si el cliente sigue con su pedido, la llamada queda SIN grabar y el modelo no debe repreguntar
  // (E2E r2 7-nov-2026: «espere la respuesta antes de tomar el pedido» hacia que el modelo preguntara «¿autoriza grabar…?» dos o tres veces).
  const espera = apertura.pideConsentimientoGrabacion
    ? " Pregunte por la grabación una sola vez: el sistema registra la respuesta. Si el cliente contesta con su pedido u otra cosa, no vuelva a preguntar por la grabación: atiéndalo sin grabar y siga con su pedido."
    : "";
  return `${DISPARADOR_SALUDO} Después del saludo diga al cliente, tal cual y sin cambiar nada, este aviso: «${apertura.guion}».${espera}`;
}

/** Regla confirmar -> crear de la cascada v2 de PM: con el «si» al resumen el pedido se crea antes de cualquier escalacion, y una frase que afirma el registro
 * (`afirmaPedidoRegistrado`, la misma guardia de WhatsApp) no se dice hasta que crear_pedido tuvo exito. */
export const CONFIRMACION_VOZ_PM = { confirmar: "confirmar_resumen", crear: "crear_pedido", cotizar: "cotizar_pedido", escalar: "escalar_a_humano", afirmaRegistro: afirmaPedidoRegistrado } as const;

/** Sin acuse rapido en un turno que la guardia de voz de PM marca como riesgo o como pedir una persona (alergia, cobro, privacidad, queja, urgencia...): la guardia del
 * controlador dira su propio texto (revision #752 P1-2). La plataforma ademas omite el acuse en sus propios turnos de riesgo (`esTurnoDeRiesgoVoz`). */
export const OMITIR_ACUSE_VOZ_PM = (texto: string): boolean => evaluarPersonaVoz(texto) !== null;

/** Lecturas que el worker de PM PRECARGA antes de la primera vuelta del modelo (latencia, E2E r3: una vuelta de Luna ~2.5 s solo para pedirlas). Primer turno:
 * `buscar_cliente` y `consultar_sucursal`; cualquier turno que nombre productos: `buscar_producto` por producto (hasta 3). Una afirmacion pura no precarga. */
export function precargaVozPm(texto: string, turno: number, branchSlug: string): { nombre: string; args: Record<string, unknown> }[] {
  const out: { nombre: string; args: Record<string, unknown> }[] = [];
  if (turno === 1) out.push({ nombre: "buscar_cliente", args: {} }, { nombre: "consultar_sucursal", args: { branch_slug: branchSlug } });
  if (!esAfirmacion(texto)) {
    const { entera, partes } = consultasDeProductoDelMensaje(texto);
    const consultas = partes.length > 0 ? partes : entera ? [entera] : [];
    for (const query of consultas.slice(0, 3)) out.push({ nombre: "buscar_producto", args: { query, branch_slug: branchSlug } });
  }
  return out.slice(0, 4);
}

/** Una respuesta ambigua a la pregunta de grabacion con al menos estas palabras ya es el cliente siguiendo con su pedido: no se repregunta. */
export const PALABRAS_RESPUESTA_CON_CONTENIDO = 4;
const palabrasDe = (t: string): number => t.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Cuantas veces se repite la pregunta de grabacion ante una respuesta ambigua antes de atender la llamada sin grabar. */
export const REINTENTOS_CONSENTIMIENTO = 2;

export interface DepsAtencion {
  readonly config: ConfigWorker;
  readonly pregrabados: ReadonlyMap<MensajeId, AudioWav>;
  readonly api: ClienteApi;
  /** Escalera NUEVA por llamada (lleva estado: quien ya fallo y los tramos para el costo). */
  readonly crearEscalera: () => EscaleraLlamada;
  readonly log: SumideroLog;
  /** `fetch` de las herramientas del agente (por omision el global; las pruebas lo apuntan a la API en proceso). */
  readonly fetchFn?: typeof fetch;
  readonly ahora?: () => number;
  /** Programa una tarea periodica y devuelve como cancelarla. Por omision `setInterval`; las pruebas pasan tiempo manual. */
  readonly programar?: (tarea: () => void, ms: number) => () => void;
  /** Limites de la llamada. Por omision los de PM (`LIMITES_VOZ_PM`: un solo "¿sigue ahi?", 3 reconexiones con espera creciente): antes el worker caia en
   * los de plataforma y la reconexion y el silencio de PM nunca llegaban a produccion (QA-PM-R2-voz-05). */
  readonly limites?: LimitesLlamada;
  /** Silencio maximo del agente tras el resultado de una herramienta antes de decir "un momento, por favor" (ms). Por omision `VIGILAR_SILENCIO_AGENTE_MS`. */
  readonly vigilarSilencioAgenteMs?: number;
  /** Tope (ms) de espera a que la despedida termine de sonar antes de colgar. Por omision `TOPE_VACIAR_SALIDA_MS`. */
  readonly topeVaciarSalidaMs?: number;
  /** Cada cuanto se vuelcan los turnos nuevos al registrador (ms). */
  readonly volcadoTurnosMs?: number;
}

export interface ResumenAtencion {
  /** Resultado del registrador (`pedido_creado` | `escalado` | `abandonado`) o un motivo de no atencion. */
  readonly resultado: VozResultado | "dnis_desconocido" | "api_no_disponible";
  readonly costoMicroUsd: number;
  readonly conversationId: string | null;
  readonly orderId: string | null;
  readonly latenciasMs: readonly number[];
  readonly modoEntrada: string | null;
}

/** Si el modelo no dice nada 12 s despues de recibir el resultado de una herramienta, el cliente oye "un momento, por favor" (QA-PM-R2-voz-06: en la corrida real el
 * modelo se colgo 55 a 105 s). 12 s deja pasar una pausa normal del modelo con una herramienta lenta (cotizar tarda 1-4 s) sin dejar al cliente en silencio. */
export const VIGILAR_SILENCIO_AGENTE_MS = 12_000;

/** Opciones de la escalera de proveedores del worker: un escalon caido se reabre tantas veces como reconexiones de PM (la espera creciente la pone el controlador). */
export const OPCIONES_ESCALERA_PM = { reintentosPorEscalon: LIMITES_VOZ_PM.reconexionesMax } as const;

const programarPorDefecto = (tarea: () => void, ms: number): (() => void) => {
  const id = setInterval(tarea, ms);
  return () => clearInterval(id);
};

/** Semilla estable (FNV-1a) del `callId`: el ambiente de cada llamada es distinto pero reproducible. */
export function semillaDeLlamada(callId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < callId.length; i++) {
    h ^= callId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Herramientas durante las cuales NO suena el tecleo. */
export const HERRAMIENTAS_SIN_TECLEO: ReadonlySet<string> = new Set(["escalar_a_humano", TOOL_CONFIRMAR_TELEFONO, TOOL_CONFIRMAR_DATO]);

/** Tope (ms) de espera a que la despedida termine de sonar antes de colgar. Pasado el tope se corta y se cuelga: la llamada nunca espera para siempre. */
export const TOPE_VACIAR_SALIDA_MS = 20_000;

const CALL_ID_INVALIDO = /[^A-Za-z0-9._:-]/g;
const sanearCallId = (id: string): string => id.replace(CALL_ID_INVALIDO, "-").slice(0, 128) || "llamada";
/** Id de la llamada hacia la API y los logs. El nombre de la sala lo arma LiveKit y puede llevar el telefono de quien llama: aqui solo sale su HMAC con la llave
 * del worker (estable por sala, asi que los reintentos siguen siendo la misma llamada). */
export const idDeLlamada = (sala: string, llave: string): string => sanearCallId(`voz-${createHmac("sha256", llave).update(sala).digest("hex").slice(0, 40)}`);

/** Atiende la llamada hasta que termina. `senal` aborta (apagado del worker): se cuelga y la conversacion se cierra como `abandonado`. */
export async function atenderLlamada(tel: LlamadaTelefonica, deps: DepsAtencion, senal?: AbortSignal): Promise<ResumenAtencion> {
  const ahora = deps.ahora ?? (() => Date.now());
  const programar = deps.programar ?? programarPorDefecto;
  const callId = deps.config.internalSecret ? idDeLlamada(tel.id, deps.config.internalSecret) : sanearCallId(tel.id);
  const ref = referenciaLlamada(callId);
  const log = (evento: string, campos: Record<string, unknown> = {}): void => eventoSinPII(deps.log, evento, { callRef: ref, ...campos });
  const iniciadaEn = ahora();
  const topeVaciarMs = deps.topeVaciarSalidaMs ?? TOPE_VACIAR_SALIDA_MS;

  const entrada: EntradaDnis | undefined = deps.config.dnis.get(normalizarNumero(tel.dnis) ?? "");
  if (!entrada) {
    log("dnis_desconocido");
    await tel.colgar();
    return { resultado: "dnis_desconocido", costoMicroUsd: 0, conversationId: null, orderId: null, latenciasMs: [], modoEntrada: null };
  }
  const { organizationId, propertyId } = entrada;
  const numerosPuente = new Set(deps.config.dnis.keys());
  const origen = resolverTelefonoLlamante({ sipFrom: tel.sipFrom, desviadaDesde: tel.desviadaDesde, entrada, numerosPuente });
  // Solo un telefono confiable viaja a la API (contexto, privacidad, token). Sin el, el agente lo pide y lo confirma (ver `confirmarTelefono` abajo).
  const telefono = origen.telefono;
  const telefonoPendiente = !origen.confiable;
  const certificado = !telefonoPendiente && tel.numeroCertificado;
  if (telefonoPendiente) log("telefono_no_confiable", { motivo: origen.motivo, desviada: origen.desviada });

  // Cuelgue del cliente: se aplica al controlador cuando exista y se recuerda para el cierre.
  let clienteColgo = false;
  // Cierra la salida mezclada (si hay) cuando el cliente cuelga: la voz que el puente encole despues no se va a consumir y no debe dejar la llamada esperando.
  let cerrarSalidaMezclada: (() => void) | null = null;
  let alColgarCliente: (() => void) | null = null;
  tel.alColgar(() => {
    clienteColgo = true;
    cerrarSalidaMezclada?.();
    alColgarCliente?.();
  });

  const reproducirSolo = async (id: MensajeId): Promise<void> => {
    const a = deps.pregrabados.get(id);
    if (!a || clienteColgo) return;
    await tel.reproducir(a.muestras, a.hz);
  };

  // 1) Contexto. Sin el no se sabe si la sucursal esta habilitada ni con que instruccion atender: se dice el pregrabado de falla y se cuelga.
  let contexto: ContextoLlamada;
  try {
    contexto = await deps.api.contexto({ organizationId, propertyId, callerPhone: telefono, ...(certificado ? { telefonoVerificado: true } : {}) });
  } catch (err) {
    log("contexto_fallo", { codigo: err instanceof ErrorApi ? String(err.estado ?? "red") : "error" });
    await reproducirSolo("proveedor_caido");
    await tel.colgar();
    return { resultado: "api_no_disponible", costoMicroUsd: 0, conversationId: null, orderId: null, latenciasMs: [], modoEntrada: null };
  }

  // 2) SEGUNDA OLA, en paralelo (antes eran viajes secuenciales a la API antes de que el agente pudiera saludar; la latencia de arranque era la suma):
  //    conversacion registrada (no fatal: si el registrador falla se atiende igual, solo sin historial), aviso de privacidad por voz (migracion 030: guion de apertura
  //    y evidencia de entrega; no fatal: si falla, el agente saluda sin el aviso y la llamada se atiende SIN grabar) y token de llamada (el secreto de la sucursal
  //    solo sirve para esto; con telefono no confiable NO se emite aun: lo emite `confirmarTelefono`). El token y el aviso se piden DESPUES del contexto, nunca
  //    antes: si el contexto falla no se deja evidencia de un aviso que no se dijo.
  let callToken: string | null = null;
  const emitirToken = async (callerPhone: string, telefonoDeclarado = false): Promise<void> => {
    callToken = await deps.api.pedirToken({ orgSlug: entrada.orgSlug, secreto: entrada.secreto, callId, callerPhone, branchSlug: entrada.branchSlug, ...(telefonoDeclarado ? { telefonoDeclarado: true } : {}), ...(certificado ? { telefonoVerificado: true } : {}) });
  };
  const codigoDe = (err: unknown): string => (err instanceof ErrorApi ? String(err.estado ?? "red") : "error");
  const [convR, avisoR, tokenR] = await Promise.allSettled([
    deps.api.iniciarConversacion({ organizationId, propertyId, externalId: callId, voiceId: contexto.voiceId, callerPhone: telefono, startedAt: new Date(iniciadaEn).toISOString() }),
    deps.api.privacidadApertura({ organizationId, callerPhone: telefono }),
    !telefonoPendiente && telefono !== null ? emitirToken(telefono) : Promise.resolve(),
  ]);
  let conversationId: string | null = null;
  if (convR.status === "fulfilled") conversationId = convR.value;
  else log("conversacion_no_registrada", { codigo: codigoDe(convR.reason) });
  let aviso: AperturaPrivacidad | null = null;
  if (avisoR.status === "fulfilled") aviso = avisoR.value;
  else log("apertura_privacidad_fallo", { codigo: codigoDe(avisoR.reason) });
  const modo = modoEntradaDeLlamada(entrada.modoEntrada, tel.desviadaDesde);

  const cerrarConversacion = async (resultado: VozResultado, orderId: string | null): Promise<void> => {
    if (!conversationId) return;
    try {
      await deps.api.cerrar({ organizationId, conversationId, resultado, orderId, endedAt: new Date(ahora()).toISOString() });
    } catch (err) {
      // Si falla, el barrido de llamadas huerfanas de la API cierra la conversacion mas tarde (no se duplica aqui).
      log("cierre_no_registrado", { codigo: err instanceof ErrorApi ? String(err.estado ?? "red") : "error" });
    }
  };

  const tope = resolverTopeMensualMicroUsd(deps.config.topeMensualPlataformaMicroUsd, entrada.topeMensualUsd);

  // Tareas NO criticas que ya no retrasan el saludo (corren en segundo plano y se esperan al terminar la llamada, para que ninguna se pierda ni quede colgando):
  //  - modo de entrada / franja del KPI (base sin migrar: 404/503 = "no disponible aun", no es una falla de la llamada);
  //  - aviso in-app al owner/admin cuando el gasto del mes llega al 80 % del tope y cuando lo alcanza (el servidor deduplica por organizacion y mes).
  const segundoPlano: Promise<void>[] = [];
  if (conversationId) {
    const id = conversationId;
    segundoPlano.push(
      deps.api.marcarModoEntrada({ organizationId, conversationId: id, modo, franja: franjaDeHora(contexto.horaLocal) }).catch((err: unknown) => log("modo_entrada_no_registrado", { codigo: codigoDe(err) })),
    );
  }
  if (tope !== null && contexto.gastoMesMicroUsd !== null && contexto.gastoMesMicroUsd * 100 >= tope * 80) {
    const nivel = contexto.gastoMesMicroUsd >= tope ? "alcanzado" : "80";
    segundoPlano.push(deps.api.avisarTopeMensual({ organizationId, propertyId, nivel, usadoMicroUsd: contexto.gastoMesMicroUsd, limiteMicroUsd: tope }).catch((err: unknown) => log("aviso_tope_no_enviado", { codigo: codigoDe(err) })));
  }

  if (tokenR.status === "rejected") {
    log("token_fallo", { codigo: codigoDe(tokenR.reason) });
    await reproducirSolo("proveedor_caido");
    await tel.colgar();
    await cerrarConversacion("escalado", null);
    await Promise.allSettled(segundoPlano);
    return { resultado: "api_no_disponible", costoMicroUsd: 0, conversationId, orderId: null, latenciasMs: [], modoEntrada: modo };
  }

  // 5) Controlador + escalera + puente.
  const limites = deps.limites ?? LIMITES_VOZ_PM;
  const escalera = deps.crearEscalera();
  let orderId: string | null = null;
  // El transporte se arma cuando hay token (de inmediato con caller ID confiable; tras `confirmarTelefono` si no).
  let transporteBase: TransporteTools | null = null;
  const armarTransporte = (): void => {
    transporteBase = transporteHttp({ baseUrl: deps.config.apiBaseUrl, orgSlug: entrada.orgSlug, callToken: callToken!, ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}) });
  };
  if (callToken !== null) armarTransporte();
  // El turno del cliente (`x-atiende-call-turn`) lo lleva el controlador en `contexto.turno` (contador monotono de hablas inteligibles del cliente; el modelo no lo elige ni lo ve)
  // y `transporteHttp` lo pone en la cabecera. El servidor lo usa para no confirmar en el mismo turno que se cotiza. Aqui solo se reenvia, sin tocarlo.
  const transporte: TransporteTools = async (nombre, args, sig, contexto) => {
    if (!transporteBase) return { resultado: { error: "telefono_pendiente", mensaje: "Pida y confirme el teléfono del cliente y regístrelo con confirmar_telefono_llamante antes de usar otras herramientas." }, orderId: null };
    const salida = await transporteBase(nombre, args, sig, contexto);
    if (nombre === "crear_pedido" && salida.orderId) orderId = salida.orderId;
    return salida;
  };
  let sesionActual: VozSesionLlamada | null = null;
  // Ambiente de restaurante y tecleo (ajustes del agente). Solo si la telefonia sabe bombear una salida mezclada Y hay algo activo; si no, la llamada suena como siempre.
  const sonido = contexto.sonido;
  const mezclador =
    tel.abrirSalidaMezclada && sonido
      ? new MezcladorSalida({
          ...(sonido.fondo.activo ? { ambiente: { volumen: sonido.fondo.volumen, preset: sonido.fondo.preset, semilla: semillaDeLlamada(callId) } } : {}),
          ...(sonido.tecleo.activo ? { tecleo: { volumen: sonido.tecleo.volumen, semilla: semillaDeLlamada(callId) + 1 } } : {}),
        })
      : null;
  const salidaMezclada = mezclador !== null && mezclador.conEfectos ? mezclador : null;
  // Si el bombeo falla, la llamada vuelve al audio sin mezcla (tel.reproducir) en vez de quedarse muda o colgada; el codigo es corto y sin PII.
  let alFalloSonido: (() => void) | null = null;
  let alTomarVozSonido: ((ms: number) => void) | null = null;
  if (salidaMezclada) {
    cerrarSalidaMezclada = () => salidaMezclada.cerrar();
    // El cliente pudo colgar ANTES de que se abriera la salida (mientras se pedia el contexto): se cierra ya.
    if (clienteColgo) salidaMezclada.cerrar();
    tel.abrirSalidaMezclada!(salidaMezclada, {
      alFallo: (codigo) => {
        log("sonido_mezclador_fallo", { codigo });
        alFalloSonido?.();
      },
      alTomarVoz: (ms) => alTomarVozSonido?.(ms),
    });
    log("sonido_ambiente", { mensaje: salidaMezclada.ambiente !== null && salidaMezclada.tecleo !== null ? "fondo+tecleo" : salidaMezclada.ambiente !== null ? "fondo" : "tecleo" });
  }
  const puente = new PuenteAudio({
    tel,
    ahora,
    ...(salidaMezclada ? { mezclador: salidaMezclada } : {}),
    eventos: {
      usuarioHabla: () => controlador.usuarioHabla(),
      silencio: (ms) => controlador.silencio(ms),
      dtmf: (d) => controlador.dtmf(d),
      tick: (s) => controlador.tick(s),
    },
    enviarASesion: (pcm) => sesionActual?.enviarAudio?.(pcm),
  });
  alFalloSonido = () => puente.desactivarMezclador();
  alTomarVozSonido = (ms) => puente.registrarColaSalida(ms);
  // Consentimiento de grabacion: la primera respuesta clara del cliente DESPUES de que el agente termino el aviso se manda al servidor, que la interpreta
  // (conservador: lo ambiguo es "no grabar"). Una respuesta ambigua repite la pregunta hasta REINTENTOS_CONSENTIMIENTO veces.
  const pideConsentimiento = aviso?.pideConsentimientoGrabacion === true && conversationId !== null;
  let consentimiento: "pendiente" | "otorgado" | "negado" | "no_disponible" = "pendiente";
  let consentimientoResuelto = !pideConsentimiento;
  let avisoDicho = false;
  let intentosConsentimiento = 0;
  let consultandoConsentimiento = false;
  const procesarConsentimiento = async (texto: string): Promise<void> => {
    if (consentimientoResuelto || consultandoConsentimiento || !avisoDicho || !conversationId) return;
    consultandoConsentimiento = true;
    try {
      const r = await deps.api.consentimientoGrabacion({ organizationId, conversationId, respuesta: texto });
      if (r.consentimiento === "pendiente") {
        intentosConsentimiento += 1;
        // El cliente siguio con lo suyo (su pedido, una pregunta) en vez de contestar: NO se repregunta (chocaba con el turno del pedido y el agente decia
        // «no lo escuché bien»); la llamada sigue sin grabar, que es lo conservador. Solo una respuesta corta y confusa («¿mande?») repite la pregunta.
        if (palabrasDe(texto) >= PALABRAS_RESPUESTA_CON_CONTENIDO) {
          consentimientoResuelto = true;
          log("consentimiento_resuelto", { resultado: "sin_respuesta" });
          return;
        }
        if (intentosConsentimiento >= REINTENTOS_CONSENTIMIENTO) consentimientoResuelto = true; // sin respuesta clara: se atiende sin grabar
        else (sesionActual as VozSesionLlamada | null)?.enviarTexto(`(El cliente no respondió con claridad a la pregunta de grabación. Repítala tal cual: «${r.respuestaSugerida}»)`);
        return;
      }
      consentimiento = r.consentimiento;
      consentimientoResuelto = true;
      log("consentimiento_resuelto", { resultado: r.consentimiento });
    } catch (err) {
      // Sin poder registrarlo, la llamada sigue y NO se graba.
      intentosConsentimiento = REINTENTOS_CONSENTIMIENTO;
      consentimientoResuelto = true;
      log("consentimiento_fallo", { codigo: err instanceof ErrorApi ? String(err.estado ?? "red") : "error" });
    } finally {
      consultandoConsentimiento = false;
    }
  };
  const abrirSesion: AbrirSesionLlamada = async (apertura, h) => {
    const sesion = await escalera.abrirSesion(contexto.temperatura !== null ? { ...apertura, temperatura: contexto.temperatura } : apertura, {
      ...h,
      audioAgente: (pcm) => puente.audioAgente(pcm),
      agenteTermino: () => {
        avisoDicho = true;
        h.agenteTermino();
      },
      usuarioDijo: (texto) => {
        h.usuarioDijo?.(texto);
        void procesarConsentimiento(texto);
      },
      precargar: (texto, turno) => precargaVozPm(texto, turno, entrada.branchSlug),
      interrumpido: () => {
        puente.cortarAudio();
        h.interrumpido();
      },
    });
    sesionActual = sesion;
    return sesion;
  };
  // Telefono dictado por el cliente cuando el caller ID no sirve. UNA sola vez por llamada (cambiarlo despues dejaria enumerar clientes ajenos con
  // `buscar_cliente`), nunca un numero puente o de la sucursal, y la ultima palabra la tiene la API: el token se emite con ESE telefono canonico y marcado `telefono_declarado`: nadie verifico que sea del llamante, asi que la API no le devuelve nombre, direcciones ni pedidos de ese numero (Cliente 360 lo trata como cliente nuevo).
  const confirmarTelefono = async (args: Readonly<Record<string, unknown>>): Promise<unknown> => {
    if (callToken !== null) return { ok: true, ya_registrado: true, mensaje: "El teléfono ya quedó registrado; continúe con el pedido." };
    const crudo = typeof args.numero === "string" ? args.numero : "";
    const numero = crudo.length > 0 && crudo.length <= 40 ? canonicalizeMexicanPhone(crudo) : null;
    if (numero === null) return { error: "telefono_invalido", mensaje: "No son 10 dígitos válidos. Pídale al cliente que se lo repita completo." };
    const clave = normalizarNumero(numero);
    if (clave !== null && (numerosPuente.has(clave) || entrada.numerosSucursal.includes(clave))) return { error: "telefono_no_valido", mensaje: "Ese es un número del restaurante. Pídale al cliente su teléfono personal." };
    try {
      await emitirToken(numero, true);
    } catch (err) {
      log("token_fallo", { codigo: err instanceof ErrorApi ? String(err.estado ?? "red") : "error", tras: "confirmar_telefono" });
      return { error: "no_se_pudo_registrar", mensaje: "No se pudo registrar el teléfono. Intente una vez más o pase con una persona." };
    }
    armarTransporte();
    log("telefono_confirmado_por_cliente", { motivo: origen.motivo });
    return { ok: true, mensaje: "Teléfono registrado." };
  };
  const ejecutorBase = crearEjecutorTools({ transporte, timeoutMs: limites.toolTimeoutMs });
  // Numero de la linea sin certificar: el cliente dice un dato suyo y la API lo compara (con intentos limitados). El token nuevo se queda en el worker.
  let datoConfirmado = false;
  const confirmarDato = async (args: Readonly<Record<string, unknown>>): Promise<unknown> => {
    if (datoConfirmado) return { ok: true, mensaje: "La identidad ya quedó confirmada; continúe." };
    const dato = typeof args.dato === "string" ? args.dato.trim() : "";
    if (dato === "" || dato.length > MAX_DATO_CHARS || callToken === null) return { error: "dato_invalido", mensaje: "Pídale al cliente el número de un pedido reciente o su colonia." };
    let token: string | null;
    try {
      token = await deps.api.confirmarDato({ orgSlug: entrada.orgSlug, callToken, dato });
    } catch (err) {
      log("dato_no_comprobado", { codigo: codigoDe(err) });
      return { error: "no_se_pudo_comprobar", mensaje: "No se pudo comprobar. Tome el pedido con los datos que le dicte el cliente." };
    }
    if (token === null) return { error: "no_coincide", mensaje: "No se pudo confirmar. No dé pistas: tome el pedido con los datos que le dicte el cliente o pase con una persona." };
    callToken = token;
    datoConfirmado = true;
    armarTransporte();
    log("cliente_confirmado");
    return { ok: true, mensaje: "Identidad confirmada. Llame buscar_cliente para consultar sus datos." };
  };
  // Herramienta propia del worker para esta llamada (una u otra, nunca las dos): registrar el telefono dictado, o confirmar un dato si la red no certifico el numero.
  const propia = telefonoPendiente
    ? { definicion: DEFINICION_CONFIRMAR_TELEFONO, ejecutar: confirmarTelefono, anexo: INSTRUCCION_TELEFONO_NO_CONFIABLE }
    : certificado
      ? null
      : { definicion: DEFINICION_CONFIRMAR_DATO, ejecutar: confirmarDato, anexo: INSTRUCCION_NUMERO_SIN_CERTIFICAR };
  const ejecutorSinSonido: EjecutorTools = propia
    ? {
        definiciones: () => [...ejecutorBase.definiciones(), propia.definicion as unknown as ReturnType<EjecutorTools["definiciones"]>[number]],
        async ejecutar(nombre, args, contexto) {
          if (nombre !== propia.definicion.name) return ejecutorBase.ejecutar(nombre, args, contexto);
          const t0 = ahora();
          const resultado = await propia.ejecutar(args !== null && typeof args === "object" ? (args as Record<string, unknown>) : {});
          const ok = typeof resultado === "object" && resultado !== null && !("error" in resultado);
          return { resultado, ok, timeout: false, orderId: null, latenciaMs: Math.max(0, ahora() - t0) };
        },
      }
    : ejecutorBase;
  // Tecleo sincronizado con la duracion REAL de cada herramienta (mismo punto para Gemini Live y para la cascada: ambos pasan por el ejecutor del controlador).
  const ejecutor: EjecutorTools = salidaMezclada?.tecleo
    ? conAvisosDeHerramienta(ejecutorSinSonido, {
        inicia: (id) => salidaMezclada.herramientaInicia(id),
        termina: (id, ok) => salidaMezclada.herramientaTermina(id, ok),
        // Pasar con una persona (incluida la guardia de crisis) y registrar el telefono dictado no son «anotar el pedido»: no suena tecleo.
        incluir: (nombre) => !HERRAMIENTAS_SIN_TECLEO.has(nombre),
      })
    : ejecutorSinSonido;
  const controlador = new ControladorLlamada({
    callId,
    propertyId,
    organizationId,
    abrirSesion,
    ejecutor,
    instruccion: propia ? `${contexto.instruccion}\n\n${propia.anexo}` : contexto.instruccion,
    voiceId: contexto.voiceId,
    // Cascada v2: nombres del menu como keyterms del STT, modelo de los ajustes del agente y voz telefonica de la sucursal (la API vieja no los manda: valores de la plataforma).
    vocabulario: contexto.vocabulario,
    ...(contexto.reglasCondicionales.length > 0 ? { reglasCondicionales: contexto.reglasCondicionales } : {}),
    ...(contexto.modeloVoz ? { modeloLlm: contexto.modeloVoz } : {}),
    ...(contexto.vozTelefono ? { vozTelefono: contexto.vozTelefono } : {}),
    limites,
    vigilarSilencioAgenteMs: deps.vigilarSilencioAgenteMs ?? VIGILAR_SILENCIO_AGENTE_MS,
    reproducir: async (id) => {
      const a = deps.pregrabados.get(id);
      if (!a) {
        log("pregrabado_faltante", { mensaje: id });
        return;
      }
      await puente.reproducirPregrabado(a);
    },
    cortarAudio: () => puente.cortarAudio(),
    // Pedir una persona de viva voz escala SIN depender del modelo (R1-14, reabierto como QA-restaurantes-R2-agentes-12: el simulador la tenia, el worker real no).
    // No hay sintesis local en el worker: se reproduce el pregrabado "handoff", que dice lo mismo que la guardia (pasa con una persona o devuelve la llamada).
    guardiaCliente: crearGuardiaPersonaVoz(async () => {
      const a = deps.pregrabados.get("handoff");
      if (a) await puente.reproducirPregrabado(a);
      else log("pregrabado_faltante", { mensaje: "handoff" });
    }),
    log: deps.log,
    kpi: async (e) => {
      try {
        if (e.tipo === "tool_call") await deps.api.registrarEvento({ organizationId, propertyId, conversationId, tipo: "tool_call", herramienta: e.herramienta, latenciaMs: e.latenciaMs });
        else await deps.api.registrarEvento({ organizationId, propertyId, conversationId, tipo: "error_proveedor", proveedor: e.proveedor, codigo: e.codigo });
      } catch {
        /* el KPI es informativo: nunca rompe la llamada */
      }
    },
  });
  alColgarCliente = () => void controlador.clienteCuelga();
  if (clienteColgo) void controlador.clienteCuelga();
  const alAbortar = (): void => void controlador.clienteCuelga();
  senal?.addEventListener("abort", alAbortar, { once: true });

  // Volcado de turnos: todos menos el ultimo en el camino; el ultimo (con el costo total) al cerrar.
  let enviados = 0;
  let previoRol: TurnoRegistro["rol"] | null = null;
  let latenciasUsadas = 0;
  const volcarTurnos = async (final: boolean, costoFinalMicroUsd = 0): Promise<void> => {
    if (!conversationId) return;
    // Sin consentimiento claro la base no guarda turnos (migracion 030): no se intenta, para no marcarlos como enviados y perderlos.
    if (pideConsentimiento && consentimiento !== "otorgado") return;
    const turnos = controlador.transcripcion;
    // Lo ultimo que dijo el cliente se guarda cuando ya no puede cambiar (un numero dictado en partes se redacta al completarse).
    const limite = final ? turnos.length : Math.min(Math.max(0, turnos.length - 1), controlador.turnosEstables());
    while (enviados < limite) {
      const t = turnos[enviados]!;
      const esRespuesta = t.rol === "agente" && previoRol === "cliente";
      const latenciaMs = esRespuesta ? puente.latenciasMs[latenciasUsadas] : undefined;
      const ultimo = enviados === turnos.length - 1;
      try {
        await deps.api.registrarTurno(organizationId, conversationId, { seq: enviados, rol: t.rol, texto: t.texto, latenciaMs: latenciaMs ?? null, costoMicroUsd: final && ultimo ? costoFinalMicroUsd : 0 });
      } catch {
        return; // se reintenta en el siguiente volcado (idempotente por seq)
      }
      if (esRespuesta) latenciasUsadas += 1;
      if (t.rol !== "herramienta") previoRol = t.rol;
      enviados += 1;
    }
  };

  const cancelarReloj = programar(() => puente.tickSegundo(), 1000);
  const cancelarVolcado = programar(() => void volcarTurnos(false), deps.volcadoTurnosMs ?? 15_000);

  let resultado: VozResultado = "abandonado";
  let costoMicroUsd = 0;
  try {
    const { iniciada } = await controlador.iniciar({ habilitado: contexto.habilitado, gastoMesMicroUsd: contexto.gastoMesMicroUsd, topeMensualMicroUsd: tope, horaLocal: contexto.horaLocal });
    if (iniciada) (sesionActual as VozSesionLlamada | null)?.enviarTexto(disparadorDeApertura(aviso));
    const fin = await controlador.terminada;
    resultado = fin.resultado;
    // La despedida o el pregrabado terminal tienen que sonar antes de colgar (con tope). Si el cliente ya colgo, nadie la oye y la voz en cola no se va a consumir: se descarta.
    if (clienteColgo || senal?.aborted === true) puente.cortarAudio();
    else if (!(await puente.vaciar(topeVaciarMs))) log("salida_no_vacio", { ms: topeVaciarMs });
  } finally {
    cancelarReloj();
    cancelarVolcado();
    senal?.removeEventListener("abort", alAbortar);
    puente.cerrar();
    await tel.colgar().catch(() => undefined);
  }

  // 6) Cierre: costo por escalon (en `core.usage_cost_event`), turnos, conversacion. La duracion y el p95 los calcula la base desde los turnos.
  const tramos = escalera.tramos();
  // Avisos de costo no finitos o negativos que la escalera descarto (sin PII: solo el conteo). Si hubo, el costo de la llamada podria estar subestimado.
  if (escalera.costosInvalidos() > 0) log("costos_invalidos", { invalidos: escalera.costosInvalidos() });
  const eventos = eventosCostoLlamada({ vertical: "restaurantes", llamadaId: callId, organizationId, propertyId, ocurridoEn: new Date(iniciadaEn).toISOString(), tramos });
  costoMicroUsd = costoTotalMicroUsd(eventos);
  if (conversationId && tramos.length > 0) {
    try {
      await deps.api.registrarCosto({ organizationId, propertyId, conversationId, llamadaId: callId, ocurridoEn: new Date(iniciadaEn).toISOString(), tramos });
    } catch (err) {
      log("costo_no_registrado", { codigo: err instanceof ErrorApi ? String(err.estado ?? "red") : "error" });
    }
  }
  await volcarTurnos(true, costoMicroUsd);
  // Retraso que anadio la cola del bombeo de la salida mezclada a cada respuesta (solo con ambiente/tecleo).
  if (puente.colasSalidaMs.length > 0) {
    const ord = [...puente.colasSalidaMs].sort((a, b) => a - b);
    const pc = (p: number): number => ord[Math.min(ord.length - 1, Math.max(0, Math.ceil(p * ord.length) - 1))] ?? 0;
    log("salida_cola_p50", { ms: Math.round(pc(0.5)), intento: ord.length });
    log("salida_cola_p95", { ms: Math.round(pc(0.95)), intento: ord.length });
  }
  // Latencia de voz a voz de cada respuesta (B-36) como EVENTO operativo (sin texto): se mide aunque la llamada no se grabe.
  if (puente.latenciasMs.length > 0) {
    const ordenadas = [...puente.latenciasMs].sort((a, b) => a - b);
    const pct = (p: number): number => ordenadas[Math.min(ordenadas.length - 1, Math.max(0, Math.ceil(p * ordenadas.length) - 1))] ?? 0;
    log("latencia_p50", { ms: Math.round(pct(0.5)), intento: ordenadas.length });
    log("latencia_p95", { ms: Math.round(pct(0.95)), intento: ordenadas.length });
    await Promise.allSettled(puente.latenciasMs.map((ms) => deps.api.registrarEvento({ organizationId, propertyId, conversationId, tipo: "latencia_voz", latenciaMs: Math.round(ms) })));
  }
  await cerrarConversacion(resultado, orderId);
  await Promise.allSettled(segundoPlano);
  log("atencion_fin", { resultado, costoMicroUsd, propertyId, organizationId });
  return { resultado, costoMicroUsd, conversationId, orderId, latenciasMs: [...puente.latenciasMs], modoEntrada: modo };
}
