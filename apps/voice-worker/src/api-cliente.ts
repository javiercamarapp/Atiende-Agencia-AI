// Cliente HTTP del worker hacia la API de Atiende. El worker NO tiene acceso a la base: todo pasa por rutas de la API.
//   - Lado "servicio" (INTERNAL_SECRET, cabecera `x-atiende-internal-secret`): contexto de la llamada, conversaciones, turnos, costos, eventos.
//   - Lado "telefonia" (secreto de la sucursal, `x-atiende-tool-secret`): emitir el token de llamada. Las herramientas del agente usan despues el
//     token por llamada (`x-atiende-call-token`) desde `transporteHttp`, nunca el secreto.
// Los errores llevan solo el estado HTTP y un codigo corto: jamas el cuerpo de la respuesta ni los secretos.
import { esPresetAmbiente, esVolumenFondo, esVolumenTecleo, temperaturaParaLlamada } from "@atiende/voice-core";
import type { PresetAmbiente, ReglaCondicional, TramoLlamada } from "@atiende/voice-core";
import { sinDiagonalFinal } from "./config.ts";
import type { VozProveedorFallo } from "@atiende/voice-core";

export class ErrorApi extends Error {
  constructor(
    readonly operacion: string,
    readonly estado: number | null,
  ) {
    super(`api_${operacion}_${estado ?? "red"}`);
  }
  /** La ruta o la base todavia no existen en este despliegue (404/501/503): "no disponible aun", no una falla de la llamada. */
  get noDisponible(): boolean {
    return this.estado === 404 || this.estado === 501 || this.estado === 503;
  }
}

export interface ContextoLlamada {
  readonly habilitado: boolean;
  /** La sucursal ya tiene fila de configuracion de voz. */
  readonly configurada: boolean;
  readonly voiceId: string;
  /** Instruccion completa del agente para ESTA llamada (la arma el servidor con el perfil de PM, el cliente y la hora). */
  readonly instruccion: string;
  /** Gasto de voz del mes de la organizacion (micro-USD); null = no se pudo leer (base sin migrar): no bloquea. */
  readonly gastoMesMicroUsd: number | null;
  /** Hora local (0-23) de la sucursal. */
  readonly horaLocal: number;
  /** Ambiente de restaurante y tecleo de la organizacion (ajustes del agente). null = la API no lo manda (base sin migrar / API vieja): la llamada suena como siempre. */
  readonly sonido: SonidoLlamada | null;
  /** Temperatura de la voz (0..1) de los ajustes del agente; null = la de la plataforma. */
  readonly temperatura: number | null;
  /** Nombres y apodos del menu (hasta 50) para los keyterms del STT; vacio si la API no lo manda (API vieja). */
  readonly vocabulario: readonly string[];
  /** Reglas del prompt por tema (dieta del prompt de voz); vacio si la API no las manda (API vieja). */
  readonly reglasCondicionales: readonly ReglaCondicional[];
  /** Voz telefonica de la sucursal (id de ElevenLabs, 20 alfanumericos); null = la de la plataforma (Regina). */
  readonly vozTelefono: string | null;
  /** Modelo de texto de la cascada elegido en los ajustes del agente (`voice_cascade_model`); null = el de la plataforma. */
  readonly modeloVoz: string | null;
}

const VOZ_ELEVENLABS_RE = /^[A-Za-z0-9]{20}$/;
const MODELO_OPENROUTER_RE = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/;

export interface SonidoLlamada {
  readonly fondo: { readonly activo: boolean; readonly volumen: number; readonly preset: PresetAmbiente };
  readonly tecleo: { readonly activo: boolean; readonly volumen: number };
}

/** Vocabulario del menu: solo textos cortos, hasta 50. Cualquier otra forma = sin vocabulario. */
export function leerVocabulario(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((t): t is string => typeof t === "string" && t.trim() !== "" && t.length <= 60).slice(0, 50);
}

const ID_REGLA_RE = /^[a-z0-9_]{1,40}$/;

/** Reglas condicionales del contexto: id corto, patron que compila (hasta 400) y texto (hasta 2 000); sin ids repetidos y hasta 40. Lo invalido se descarta
 * (una regla rota nunca tumba la llamada) y cualquier otra forma = sin reglas. */
export function leerReglasCondicionales(v: unknown): ReglaCondicional[] {
  if (!Array.isArray(v)) return [];
  const out: ReglaCondicional[] = [];
  const ids = new Set<string>();
  for (const r of v) {
    if (out.length >= 40) break;
    if (typeof r !== "object" || r === null) continue;
    const { id, patron, texto } = r as { id?: unknown; patron?: unknown; texto?: unknown };
    if (typeof id !== "string" || !ID_REGLA_RE.test(id) || ids.has(id)) continue;
    if (typeof patron !== "string" || patron.length === 0 || patron.length > 400 || typeof texto !== "string" || texto.trim() === "" || texto.length > 2_000) continue;
    try {
      new RegExp(patron, "i");
    } catch {
      continue;
    }
    ids.add(id);
    out.push({ id, patron, texto });
  }
  return out;
}

/** Valida lo que manda la API (nunca confia en el cuerpo): cualquier cosa fuera de rango o de forma se descarta como "sin sonido". */
export function leerSonidoLlamada(v: unknown): SonidoLlamada | null {
  if (typeof v !== "object" || v === null) return null;
  const { fondo, tecleo } = v as { fondo?: unknown; tecleo?: unknown };
  const f = fondo as { activo?: unknown; volumen?: unknown; preset?: unknown } | null | undefined;
  const t = tecleo as { activo?: unknown; volumen?: unknown } | null | undefined;
  const fondoOk = typeof f === "object" && f !== null && typeof f.activo === "boolean" && esVolumenFondo(f.volumen) && esPresetAmbiente(f.preset);
  const tecleoOk = typeof t === "object" && t !== null && typeof t.activo === "boolean" && esVolumenTecleo(t.volumen);
  if (!fondoOk && !tecleoOk) return null;
  return {
    fondo: fondoOk ? { activo: f?.activo as boolean, volumen: f?.volumen as number, preset: f?.preset as PresetAmbiente } : { activo: false, volumen: 0, preset: "cocina-taqueria" },
    tecleo: tecleoOk ? { activo: t?.activo as boolean, volumen: t?.volumen as number } : { activo: false, volumen: 0 },
  };
}

/** Guion de apertura de la llamada (asistente virtual + aviso de privacidad + pregunta de grabacion) de `privacidad/apertura`. */
export interface AperturaPrivacidad {
  readonly guion: string;
  /** El titular debe responder si autoriza la grabacion: sin un "si" claro la llamada se atiende sin guardar la transcripcion. */
  readonly pideConsentimientoGrabacion: boolean;
}

export interface RespuestaConsentimiento {
  readonly consentimiento: "otorgado" | "negado" | "pendiente" | "no_disponible";
  /** Frase que el agente dice al cliente (repite la pregunta si la respuesta fue ambigua). */
  readonly respuestaSugerida: string;
}

export interface EntradaIniciarConversacion {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly externalId: string;
  readonly voiceId: string;
  readonly callerPhone: string | null;
  readonly startedAt: string;
}

export interface TurnoRegistro {
  readonly seq: number;
  readonly rol: "cliente" | "agente" | "herramienta";
  readonly texto: string;
  readonly latenciaMs?: number | null;
  readonly costoMicroUsd?: number;
}

export interface OpcionesCliente {
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
}

export class ClienteApi {
  private readonly base: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly o: OpcionesCliente) {
    this.base = sinDiagonalFinal(o.baseUrl);
    this.fetchFn = o.fetchFn ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 6_000;
  }

  private async post<T>(operacion: string, ruta: string, cuerpo: unknown, cabeceras: Record<string, string>, intentos = 1): Promise<T> {
    let ultimo: ErrorApi = new ErrorApi(operacion, null);
    for (let i = 0; i < intentos; i++) {
      let res: Response;
      try {
        res = await this.fetchFn(`${this.base}${ruta}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...cabeceras },
          body: JSON.stringify(cuerpo),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        ultimo = new ErrorApi(operacion, null);
        continue;
      }
      if (res.ok) {
        try {
          return (await res.json()) as T;
        } catch {
          throw new ErrorApi(operacion, 502);
        }
      }
      ultimo = new ErrorApi(operacion, res.status);
      // Un 4xx (salvo 408/429) no mejora reintentando.
      if (res.status < 500 && res.status !== 408 && res.status !== 429) throw ultimo;
    }
    throw ultimo;
  }

  private servicio(): Record<string, string> {
    return { "x-atiende-internal-secret": this.o.internalSecret };
  }

  /** Alta de llamada: el token por llamada. `callerPhone` sale del SIP From (nunca del modelo). */
  async pedirToken(e: { orgSlug: string; secreto: string; callId: string; callerPhone: string; branchSlug: string; telefonoDeclarado?: boolean; telefonoVerificado?: boolean }): Promise<string> {
    const r = await this.post<{ call_token?: unknown }>(
      "call_token",
      `/v1/restaurantes/${encodeURIComponent(e.orgSlug)}/voice/call-token`,
      { call_id: e.callId, caller_phone: e.callerPhone, branch_slug: e.branchSlug, ...(e.telefonoDeclarado ? { telefono_declarado: true } : {}), ...(e.telefonoVerificado ? { telefono_verificado: true } : {}) },
      { ...this.servicio(), "x-atiende-tool-secret": e.secreto },
      2,
    );
    if (typeof r.call_token !== "string" || r.call_token.length === 0) throw new ErrorApi("call_token", 502);
    return r.call_token;
  }

  /** El cliente dice un dato suyo; si coincide, la API devuelve un token con el que la llamada queda identificada. `null` = no coincidio (sin decir por que). */
  async confirmarDato(e: { orgSlug: string; callToken: string; dato: string }): Promise<string | null> {
    const r = await this.post<{ verificado?: unknown; call_token?: unknown }>("confirmar_dato", `/v1/restaurantes/${encodeURIComponent(e.orgSlug)}/customers/verify`, { dato: e.dato }, { "x-atiende-call-token": e.callToken });
    if (r.verificado !== true) return null;
    return typeof r.call_token === "string" && r.call_token.length > 0 ? r.call_token : e.callToken;
  }

  async contexto(e: { organizationId: string; propertyId: string; callerPhone: string | null; telefonoVerificado?: boolean }): Promise<ContextoLlamada> {
    const r = await this.post<Partial<ContextoLlamada>>("contexto", "/internal/restaurantes/voz/llamada/contexto", e, this.servicio(), 2);
    if (typeof r.instruccion !== "string" || typeof r.habilitado !== "boolean" || typeof r.voiceId !== "string" || typeof r.horaLocal !== "number") throw new ErrorApi("contexto", 502);
    return {
      habilitado: r.habilitado,
      configurada: r.configurada === true,
      voiceId: r.voiceId,
      instruccion: r.instruccion,
      gastoMesMicroUsd: typeof r.gastoMesMicroUsd === "number" ? r.gastoMesMicroUsd : null,
      horaLocal: r.horaLocal,
      sonido: leerSonidoLlamada((r as { sonido?: unknown }).sonido),
      temperatura: temperaturaParaLlamada((r as { temperatura?: unknown }).temperatura).valor,
      vocabulario: leerVocabulario((r as { vocabulario?: unknown }).vocabulario),
      reglasCondicionales: leerReglasCondicionales((r as { reglasCondicionales?: unknown }).reglasCondicionales),
      vozTelefono: typeof (r as { vozTelefono?: unknown }).vozTelefono === "string" && VOZ_ELEVENLABS_RE.test((r as { vozTelefono: string }).vozTelefono) ? (r as { vozTelefono: string }).vozTelefono : null,
      modeloVoz: typeof (r as { modeloVoz?: unknown }).modeloVoz === "string" && MODELO_OPENROUTER_RE.test((r as { modeloVoz: string }).modeloVoz) && (r as { modeloVoz: string }).modeloVoz.length <= 80 ? (r as { modeloVoz: string }).modeloVoz : null,
    };
  }

  async iniciarConversacion(e: EntradaIniciarConversacion): Promise<string> {
    const r = await this.post<{ conversationId?: unknown }>(
      "conversacion",
      "/internal/restaurantes/voz/conversaciones",
      { organizationId: e.organizationId, propertyId: e.propertyId, externalId: e.externalId, canal: "llamada", proveedor: "gemini-3.8-live", voiceId: e.voiceId, ...(e.callerPhone ? { callerPhone: e.callerPhone } : {}), startedAt: e.startedAt },
      this.servicio(),
      2,
    );
    if (typeof r.conversationId !== "string") throw new ErrorApi("conversacion", 502);
    return r.conversationId;
  }

  /** Guion de apertura + evidencia de entrega del aviso (por hash del telefono). `callerPhone` null = llamante anonimo (sin evidencia). */
  async privacidadApertura(e: { organizationId: string; callerPhone: string | null }): Promise<AperturaPrivacidad> {
    const r = await this.post<{ guion?: unknown; pideConsentimientoGrabacion?: unknown }>("apertura", "/internal/restaurantes/voz/privacidad/apertura", { organizationId: e.organizationId, ...(e.callerPhone ? { callerPhone: e.callerPhone } : {}) }, this.servicio(), 2);
    if (typeof r.guion !== "string" || r.guion.length === 0) throw new ErrorApi("apertura", 502);
    return { guion: r.guion, pideConsentimientoGrabacion: r.pideConsentimientoGrabacion === true };
  }

  /** Respuesta del titular a la pregunta de grabacion (la interpreta el servidor, no el worker ni el modelo). */
  async consentimientoGrabacion(e: { organizationId: string; conversationId: string; respuesta: string }): Promise<RespuestaConsentimiento> {
    const r = await this.post<{ consentimiento?: unknown; respuestaSugerida?: unknown }>(
      "consentimiento",
      `/internal/restaurantes/voz/conversaciones/${e.conversationId}/consentimiento-grabacion`,
      { organizationId: e.organizationId, respuesta: e.respuesta.slice(0, 500) },
      this.servicio(),
      2,
    );
    const c = r.consentimiento;
    if (c !== "otorgado" && c !== "negado" && c !== "pendiente" && c !== "no_disponible") throw new ErrorApi("consentimiento", 502);
    return { consentimiento: c, respuestaSugerida: typeof r.respuestaSugerida === "string" ? r.respuestaSugerida : "" };
  }

  /** Aviso in-app al owner/admin: el gasto del mes llego al 80 % del tope o lo alcanzo. El servidor valida las cifras y deduplica por organizacion y mes. */
  async avisarTopeMensual(e: { organizationId: string; propertyId: string; nivel: "80" | "alcanzado"; usadoMicroUsd: number; limiteMicroUsd: number }): Promise<void> {
    await this.post("tope_mensual", "/internal/restaurantes/voz/tope-mensual", e, this.servicio(), 1);
  }

  async marcarModoEntrada(e: { organizationId: string; conversationId: string; modo: string; franja: string }): Promise<void> {
    await this.post("modo_entrada", `/internal/restaurantes/voz/conversaciones/${e.conversationId}/modo-entrada`, { organizationId: e.organizationId, modo: e.modo, franja: e.franja }, this.servicio(), 2);
  }

  async registrarTurno(organizationId: string, conversationId: string, t: TurnoRegistro): Promise<void> {
    await this.post(
      "turno",
      `/internal/restaurantes/voz/conversaciones/${conversationId}/turnos`,
      { organizationId, seq: t.seq, rol: t.rol, texto: t.texto, ...(t.latenciaMs !== undefined && t.latenciaMs !== null ? { latenciaMs: Math.round(t.latenciaMs) } : {}), costoMicroUsd: Math.max(0, Math.round(t.costoMicroUsd ?? 0)) },
      this.servicio(),
      2,
    );
  }

  async registrarEvento(e: { organizationId: string; propertyId: string; conversationId: string | null; tipo: "tool_call"; herramienta: string; latenciaMs: number } | { organizationId: string; propertyId: string; conversationId: string | null; tipo: "latencia_voz"; latenciaMs: number } | { organizationId: string; propertyId: string; conversationId: string | null; tipo: "error_proveedor"; proveedor: VozProveedorFallo; codigo: string }): Promise<void> {
    await this.post("evento", "/internal/restaurantes/voz/eventos", e, this.servicio(), 1);
  }

  /** Costo por escalon (la API arma los eventos de `core.usage_cost_event` desde los tramos, no desde importes del worker). */
  async registrarCosto(e: { organizationId: string; propertyId: string; conversationId: string; llamadaId: string; ocurridoEn: string; tramos: readonly TramoLlamada[] }): Promise<void> {
    await this.post("costo", `/internal/restaurantes/voz/conversaciones/${e.conversationId}/costo`, { organizationId: e.organizationId, propertyId: e.propertyId, llamadaId: e.llamadaId, ocurridoEn: e.ocurridoEn, tramos: e.tramos }, this.servicio(), 2);
  }

  async cerrar(e: { organizationId: string; conversationId: string; resultado: string; orderId: string | null; endedAt: string }): Promise<void> {
    await this.post(
      "cerrar",
      `/internal/restaurantes/voz/conversaciones/${e.conversationId}/cerrar`,
      { organizationId: e.organizationId, resultado: e.resultado, endedAt: e.endedAt, ...(e.orderId ? { orderId: e.orderId } : {}) },
      this.servicio(),
      3,
    );
  }
}
