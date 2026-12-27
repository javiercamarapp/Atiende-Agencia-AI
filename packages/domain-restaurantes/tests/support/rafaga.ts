// Las dos fases del turno para pruebas en un solo proceso: el arrendamiento que toma la recepcion se entrega solo a la respuesta (en produccion lo pasa el webhook).
import type { RestaurantesRepository } from "../../src/repository.ts";
import { actorHash } from "../../src/rate-limit.ts";
import * as inbound from "../../src/whatsapp/inbound.ts";
import type { WhatsAppTurnHandler } from "../../src/whatsapp/turn-handler.ts";
import { ArrendamientoDeTurno } from "../../src/whatsapp/turno-por-tramos.ts";

type Recepcion = Extract<inbound.RecepcionConEspera, { estado: "responder" }>;
const recibidos = new WeakMap<RestaurantesRepository, Map<string, Recepcion>>();

export async function recibirMensajeConEspera(repo: RestaurantesRepository, args: Parameters<typeof inbound.recibirMensajeConEspera>[1]): Promise<inbound.RecepcionConEspera> {
  const r = await inbound.recibirMensajeConEspera(repo, args);
  if (r.estado === "responder") {
    if (!recibidos.has(repo)) recibidos.set(repo, new Map());
    recibidos.get(repo)!.set(args.messageId, r);
  }
  return r;
}

export type ArgsRespuesta = Omit<Parameters<typeof inbound.responderTrasEspera>[2], "turno" | "desdeUsuario">;

export async function responderTrasEspera(repo: RestaurantesRepository, handler: WhatsAppTurnHandler, args: ArgsRespuesta): Promise<inbound.InboundMessageOutcome> {
  const r = recibidos.get(repo)?.get(args.messageId);
  const turno = r?.turno ?? new ArrendamientoDeTurno(args.organizationId, actorHash(args.phone), args.messageId, 45);
  if (!(await turno.sigueVigente(repo))) await turno.tomar(repo);
  return inbound.responderTrasEspera(repo, handler, { ...args, turno, ...(r ? { desdeUsuario: r.desdeUsuario } : {}) });
}
