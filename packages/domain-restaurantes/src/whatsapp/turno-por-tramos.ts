// El turno de WhatsApp se contesta POR TRAMOS: ninguna transaccion ni conexion de base queda tomada mientras un modelo u otro servicio externo responde.
//
//   tramo 1 (corto): registra el mensaje, toma el ARRENDAMIENTO de la conversacion y lee lo necesario          -> confirma
//   (modelo, sin conexion; cada herramienta abre su propio tramo corto con el mismo rol, organizacion y RLS)
//   tramo 3 (corto): comprueba que el arrendamiento SIGUE siendo suyo, guarda la respuesta y encola el envio    -> confirma
//
// Lo que antes garantizaba la transaccion abierta lo garantiza el arrendamiento (`whatsapp_conversation_leases`): un dueno a la vez por conversacion, con vencimiento. Si el
// proceso muere, vence solo y otro retoma; si el proceso solo se atraso, al volver ve que ya no es suyo y no escribe nada (ni respuesta, ni pedido).
import { randomUUID } from "node:crypto";
import type { HandoffAgentGate } from "../conversaciones/repository.ts";
import type { PrivacidadRepository } from "../privacidad/repository.ts";
import type { RestaurantesRepository } from "../repository.ts";

/** Lo que un tramo puede usar: todo sobre la MISMA transaccion. No debe guardarse fuera del tramo. */
export interface PuertosDeTramo {
  readonly repo: RestaurantesRepository;
  readonly privacy?: PrivacidadRepository;
  readonly handoffGate?: HandoffAgentGate;
}

export interface TramosDeTurno {
  /** Corre `fn` en una transaccion propia: se confirma al terminar o se revierte entera si `fn` lanza. Nunca se espera a un servicio externo adentro. */
  tramo<T>(fn: (p: PuertosDeTramo) => Promise<T>): Promise<T>;
}

/** Un repositorio suelto (pruebas, o quien ya corre dentro de una sesion) se trata como una sesion unica: cada tramo es un SAVEPOINT suyo. */
export function comoTramos(base: RestaurantesRepository | TramosDeTurno, extras: Omit<PuertosDeTramo, "repo"> = {}): TramosDeTurno {
  if ("tramo" in base && typeof base.tramo === "function") return base;
  const repo = base as RestaurantesRepository;
  return { tramo: (fn) => repo.runWithRowSavepoint(() => fn({ repo, ...extras })) };
}

/** El turno ya no es de este proceso (se atraso y otro lo tomo): todo lo que falte se descarta. No es un fallo que reintentar: quien lo tomo contesta. */
export class TurnoPerdidoError extends Error {
  constructor() {
    super("turno de WhatsApp: el arrendamiento de la conversacion ya es de otro");
    this.name = "TurnoPerdidoError";
  }
}

/** Sin la migracion 217 el turno solo se da por vigente si queda al menos esto de su duracion. */
const MARGEN_SIN_FUNCION_MS = 5_000;

/** Los dos relojes: el de pared puede ajustarse hacia atras y el monotono puede pararse si la instancia se congela. Manda el que diga que paso mas tiempo. */
interface Instante {
  readonly pared: number;
  readonly monotono: number;
}
const ahora = (): Instante => ({ pared: Date.now(), monotono: performance.now() });
const transcurrido = (desde: Instante, hasta: Instante): number => Math.max(hasta.pared - desde.pared, hasta.monotono - desde.monotono);

/**
 * Arrendamiento de UNA conversacion tomado por UNA ejecucion. El dueno lleva un sufijo al azar: dos ejecuciones del MISMO mensaje (el reintento de Meta y un proceso atrasado)
 * son duenos distintos y una no puede hacerse pasar por la otra.
 */
export class ArrendamientoDeTurno {
  readonly dueno: string;
  private tomadoEn: Instante | null = null;

  constructor(
    private readonly organizationId: string,
    private readonly phoneHash: string,
    messageId: string,
    private readonly segundos: number,
  ) {
    // La base acepta hasta 255 caracteres.
    this.dueno = `${messageId.slice(0, 200)}#${randomUUID()}`;
  }

  /** `false` = la conversacion la tiene otro. Siempre deja bloqueada la fila del arrendamiento hasta que confirme el tramo: se toma ANTES de tocar la conversacion. */
  async tomar(repo: RestaurantesRepository): Promise<boolean> {
    const antes = ahora();
    const ok = await repo.claimWhatsAppConversation(this.organizationId, this.phoneHash, this.dueno, this.segundos);
    if (ok) this.tomadoEn = antes;
    return ok;
  }

  /** Comprueba y extiende. Con `true`, nadie puede tomar la conversacion hasta que confirme el tramo que pregunto. */
  async sigueVigente(repo: Pick<RestaurantesRepository, "renovarTurnoWhatsApp">): Promise<boolean> {
    const antes = ahora();
    const r = repo.renovarTurnoWhatsApp ? await repo.renovarTurnoWhatsApp(this.organizationId, this.phoneHash, this.dueno, this.segundos) : null;
    // Base sin la 217: medido desde ANTES de tomarlo, dentro de su duracion nadie mas pudo tomarlo.
    if (r === null) return this.tomadoEn !== null && transcurrido(this.tomadoEn, antes) < this.segundos * 1000 - MARGEN_SIN_FUNCION_MS;
    if (r) this.tomadoEn = antes;
    return r;
  }

  /** Suelta el arrendamiento si aun es de esta ejecucion (el de otro no se toca). */
  async soltar(repo: RestaurantesRepository): Promise<void> {
    // `finish_whatsapp_message` borra el arrendamiento de ESE dueno; ningun mensaje se llama como el, asi que no marca nada mas.
    await repo.finishWhatsAppMessage(this.organizationId, this.dueno, this.phoneHash, "processed", null);
  }
}
