// Retomar una conversacion de WhatsApp pasadas 24 h desde el ultimo mensaje del cliente. Meta ya no admite texto libre (`responder` contesta 409): una persona
// del equipo puede mandar la plantilla `retomar_conversacion` y, en cuanto el cliente responde, la conversacion sigue normal.
//   GET  .../admin/handoffs/:handoffId/retomar   { puede, motivo, mensaje, vistaPrevia }   (no escribe nada)
//   POST .../admin/handoffs/:handoffId/retomar   { confirmar: true }                       encola UN mensaje y deja una nota interna
//
// Reglas: solo quien tiene tomada la conversacion; solo con la ventana cerrada; solo con la plantilla aprobada; respeta la BAJA del cliente; una vez por pausa (hasta
// que el cliente vuelva a escribir). El mensaje sale solo como plantilla (`solo_plantilla`) y el despachador vuelve a comprobar aprobacion y baja al enviarlo.
// Ni la respuesta ni el log llevan el telefono.
import { Hono } from "hono";
import type { Context } from "hono";
import { assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { ConversacionesNoDisponibleError, ConversacionesRechazadaError, MANAGER_ROLES, VENTANA_WHATSAPP_HORAS } from "@atiende/domain-restaurantes";
import type { ContextoRetomar } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { plantillasAprobadas } from "../../../mensajeria/aprobadas.ts";
import { crearGuardTelefono } from "../../../supresion/index.ts";
import { resolveEffectivePropertyIds } from "./admin-scope.ts";

export const PLANTILLA_RETOMAR = { name: "retomar_conversacion", language: "es_MX" } as const;
/** Nota interna que deja el envio: es lo que ve el equipo y lo que impide mandarlo dos veces en la misma pausa. */
export const NOTA_RETOMAR = "Se envió al cliente el mensaje de seguimiento por WhatsApp.";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MotivoNoRetomar = "no_es_suya" | "ventana_abierta" | "ya_enviado" | "sin_numero" | "sin_plantilla" | "baja";

const MENSAJE: Readonly<Record<MotivoNoRetomar, string>> = {
  no_es_suya: "Primero toma la conversación: solo quien la tiene puede enviar el mensaje.",
  ventana_abierta: "El cliente escribió en las últimas 24 horas: puedes responderle normalmente.",
  ya_enviado: "Ya se envió el mensaje de seguimiento. Espera a que el cliente responda o llámale.",
  sin_numero: "La sucursal no tiene un número de WhatsApp configurado.",
  sin_plantilla: "Falta que Meta apruebe el mensaje de seguimiento. Mientras tanto, llama al cliente.",
  baja: "El cliente pidió no recibir mensajes. Contáctalo por llamada.",
};

const textoRetomar = (sucursal: string): string =>
  `Hola, le escribimos de ${sucursal} para dar seguimiento a la conversación que quedó pendiente por este medio.\n\nSi todavía necesita ayuda, responda a este mensaje y una persona del equipo le atenderá.`;

interface Evaluacion {
  readonly motivo: MotivoNoRetomar | null;
  readonly sucursal: string;
  readonly contexto: ContextoRetomar;
  readonly phoneNumberId: string | null;
}

export function restaurantesConversacionesRetomarRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const path = "/v1/restaurantes/:propertyId/admin/handoffs/:handoffId/retomar";
  app.use(path, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  async function ids(c: Context<CoreAuthHonoEnv>): Promise<{ organizationId: string; propertyId: string; handoffId: string }> {
    assertVerticalRole(c, MANAGER_ROLES);
    const organizationId = c.get("organizationId");
    const propertyId = c.req.param("propertyId") ?? "";
    await resolveEffectivePropertyIds(deps, c, organizationId, propertyId);
    const handoffId = c.req.param("handoffId") ?? "";
    if (!UUID_RE.test(handoffId)) throw Errors.notFound("Conversación no encontrada.");
    return { organizationId, propertyId, handoffId };
  }

  function conversaciones(c: Context<CoreAuthHonoEnv>) {
    if (!deps.conversacionesRepo) throw Errors.serviceUnavailable("Las conversaciones con handoff no están disponibles en este despliegue.");
    return deps.conversacionesRepo(c.get("db"));
  }

  async function evaluar(c: Context<CoreAuthHonoEnv>, a: { organizationId: string; propertyId: string; handoffId: string }): Promise<Evaluacion> {
    const conv = conversaciones(c);
    const repo = deps.restaurantesRepo(c.get("db"));
    try {
      const lectura = await conv.contextoRetomar(a.organizationId, a.propertyId, a.handoffId);
      if (!lectura.disponible) throw new ConversacionesNoDisponibleError();
      const contexto = lectura.valor;
      if (!contexto) throw Errors.notFound("Conversación no encontrada.");
      const sucursal = (await repo.findBranchById(a.organizationId, a.propertyId))?.name.replace(/\s+/g, " ").trim() || "el restaurante";
      const base = { sucursal, contexto };
      const no = (motivo: MotivoNoRetomar): Evaluacion => ({ ...base, motivo, phoneNumberId: null });

      if (contexto.estado !== "tomada" || contexto.tomadaPor !== c.get("userId")) return no("no_es_suya");
      const ultimo = Date.parse(contexto.ultimoClienteAt);
      if (Date.now() - ultimo < VENTANA_WHATSAPP_HORAS * 3_600_000) return no("ventana_abierta");
      const notas = (await conv.listarNotas(a.organizationId, a.propertyId, a.handoffId)).valor;
      if (notas.some((n) => n.texto === NOTA_RETOMAR && Date.parse(n.createdAt) > ultimo)) return no("ya_enviado");
      const phoneNumberId = await repo.resolveActiveWhatsAppPhoneNumberId(a.organizationId, a.propertyId);
      if (!phoneNumberId) return no("sin_numero");
      // Catalogo y lista de bajas solo se leen en sesion de sistema; el acceso de la persona ya quedo comprobado arriba.
      return await deps.engine.withAppSession({ userId: null }, async (db): Promise<Evaluacion> => {
        if (!(await plantillasAprobadas(deps, a.organizationId, [PLANTILLA_RETOMAR.name], db)).has(PLANTILLA_RETOMAR.name)) return no("sin_plantilla");
        let suprimido: boolean;
        try {
          suprimido = await crearGuardTelefono(db)(contexto.telefono, a.organizationId);
        } catch {
          // Fail-closed, como el despachador: sin poder comprobar la baja no se contacta.
          throw Errors.serviceUnavailable("No se pudo comprobar si el cliente acepta mensajes. Intenta de nuevo en unos minutos.");
        }
        return suprimido ? no("baja") : { ...base, motivo: null, phoneNumberId };
      });
    } catch (err) {
      if (err instanceof ConversacionesNoDisponibleError) throw Errors.serviceUnavailable(err.message);
      if (err instanceof ConversacionesRechazadaError) throw Errors.forbidden(err.message);
      throw err;
    }
  }

  app.get(path, async (c) => {
    const e = await evaluar(c, await ids(c));
    return c.json({ puede: e.motivo === null, motivo: e.motivo, mensaje: e.motivo ? MENSAJE[e.motivo] : null, vistaPrevia: textoRetomar(e.sucursal) });
  });

  app.post(path, async (c) => {
    const a = await ids(c);
    const body = await readJsonCapped<{ confirmar?: unknown }>(c.req.raw, 1024);
    if (body?.confirmar !== true) throw Errors.validation("Confirma el envío: se manda un mensaje al cliente.");
    const e = await evaluar(c, a);
    if (e.motivo !== null || !e.phoneNumberId) {
      const mensaje = MENSAJE[e.motivo ?? "sin_numero"];
      throw e.motivo === "no_es_suya" ? Errors.forbidden(mensaje) : Errors.conflict(mensaje);
    }
    // La nota y el mensaje viajan en la misma transaccion. La clave lleva el ultimo mensaje del cliente: un doble clic no manda dos.
    await deps.restaurantesRepo(c.get("db")).enqueueMessagingOutbox(a.organizationId, "whatsapp", "whatsapp.retomar_conversacion", `handoff-retomar:${a.handoffId}:${Date.parse(e.contexto.ultimoClienteAt)}`, {
      to: e.contexto.telefono,
      phone_number_id: e.phoneNumberId,
      body: textoRetomar(e.sucursal),
      template: { ...PLANTILLA_RETOMAR, params: [e.sucursal.slice(0, 200)] },
      solo_plantilla: true,
      transaccional: false, // Lo inicia el negocio: respeta la lista de bajas.
    });
    try {
      await conversaciones(c).agregarNota(a.organizationId, a.propertyId, a.handoffId, NOTA_RETOMAR);
    } catch (err) {
      if (err instanceof ConversacionesRechazadaError) throw Errors.forbidden(err.message);
      throw err;
    }
    logEvent(c, "info", "restaurantes_handoff_retomado", { actorUserId: c.get("userId"), organizationId: a.organizationId, propertyId: a.propertyId, handoffId: a.handoffId });
    return c.json({ encolado: true }, 201);
  });

  return app;
}
