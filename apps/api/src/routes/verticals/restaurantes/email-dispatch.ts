// Hallazgo de auditoría (severidad MEDIA, "restaurantes no envía ningún correo:
// sin plantilla, sin dispatcher, sin remitente — solo WhatsApp"): POST/GET
// /internal/restaurantes/email-dispatch drena el canal `email` de
// `restaurantes.messaging_outbox` vía Resend. Fail-closed real: sin
// RESEND_API_KEY configurada (deps.env.resend.apiKey === null), fix a2b hace
// que NINGÚN job se reclame -- quedan 'pending' intactos, ver
// `notConfigured`/`INLINE_BATCH_SIZE` abajo. CON la key configurada, cada job
// que Resend rechace falla explícito — la ruta responde 200 igual (el fallo
// por job ya quedó reflejado en el resumen; esto es un barrido periódico, no
// una operación que deba tumbar el scheduler) pero NUNCA marca ningún job
// 'sent' sin que Resend en verdad lo haya aceptado.
//
// Wiring real del scheduler: `vercel.json::crons` invoca este mismo path por
// GET (única frecuencia/método real que permite el plan Hobby de Vercel, ver
// docs/DEPLOY.md#resumen-de-costo-por-plataforma) con
// `Authorization: Bearer <CRON_SECRET>`. `internalOrCronSecretMatches` acepta
// esa forma además del header manual `x-atiende-internal-secret` que ya usan
// los tests/invocaciones manuales — mismo secreto (`INTERNAL_SECRET`), dos
// formas de mandarlo.
//
// Este cron es la red de seguridad: el webhook de WhatsApp (whatsapp.ts) llama a `runRestaurantesEmailDispatch` al terminar cada turno, ya confirmado, para no
// esperar a la siguiente corrida.
import { Hono } from "hono";
import { dispatchPendingEmailJobs } from "@atiende/domain-restaurantes";
import type { EmailDispatchSummary } from "@atiende/domain-restaurantes";
import { conSesionPorTramos, emitirNotificacion } from "@atiende/db";
import { Errors } from "../../../errors.ts";
import { internalOrCronSecretMatches } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import { CronPartialFailureError, withHeartbeat } from "../../../salud/with-heartbeat.ts";
import type { AppDeps } from "../../../deps.ts";
import { crearGuardCorreo } from "../../../supresion/index.ts";

/** Correos que se envian al terminar un turno de WhatsApp. */
export const INLINE_BATCH_SIZE = 5;
/** Correos por corrida del cron y su presupuesto de tiempo: la funcion vive 60 s y cada envio puede tardar hasta RESEND_FETCH_TIMEOUT_MS. */
export const CORREOS_POR_CORRIDA = 25;
export const PRESUPUESTO_CORRIDA_MS = 40_000;

/**
 * Un envio por vuelta: antes el lote entero (hasta 25 envios) compartia una transaccion, asi que un corte a la mitad revertia tambien los correos ya enviados y retenia
 * una conexion hasta 100 s. Cada correo se reclama y se confirma ANTES de llamar a Resend, y la conexion se suelta mientras contesta; se cierra en otro tramo. Si la funcion
 * muere en medio, el correo queda `processing` y la 202 lo vuelve a ofrecer (Resend no lo duplica: misma llave de idempotencia). Un fallido no se repite en la misma
 * corrida: la base lo aparta con espera creciente (`next_attempt_at`, 0031).
 */
export async function runRestaurantesEmailDispatch(deps: AppDeps, batchSize: number = CORREOS_POR_CORRIDA): Promise<EmailDispatchSummary> {
  const reloj = deps.relojMs ?? Date.now;
  const inicioMs = reloj();
  const total: EmailDispatchSummary = { processed: 0, sent: 0, failed: 0, dead: 0, errors: [], notConfigured: false };
  for (let i = 0; i < batchSize && reloj() - inicioMs < PRESUPUESTO_CORRIDA_MS; i += 1) {
    const uno = await conSesionPorTramos(deps.engine, { userId: null }, ({ db, soltar }) =>
      dispatchPendingEmailJobs(deps.restaurantesRepo(db), deps.env.resend, { batchSize: 1, suppression: crearGuardCorreo(db), antesDeEnviar: soltar }),
    );
    if (uno.notConfigured) return uno;
    if (uno.processed === 0) break;
    total.processed += uno.processed;
    total.sent += uno.sent;
    total.failed += uno.failed;
    total.dead += uno.dead;
    total.errors.push(...uno.errors);
    if (uno.suppressed) total.suppressed = (total.suppressed ?? 0) + uno.suppressed;
    if (uno.muertos) (total.muertos ??= []).push(...uno.muertos);
  }
  await avisarCorreosMuertosBestEffort(deps, total.muertos ?? []);
  return total;
}

/** Campana del negocio: un correo agoto sus intentos (uno por correo, sin PII). Best-effort en su propia sesion de sistema; sin la 0039 no hace nada. */
async function avisarCorreosMuertosBestEffort(deps: AppDeps, muertos: NonNullable<EmailDispatchSummary["muertos"]>): Promise<void> {
  if (muertos.length === 0) return;
  try {
    await deps.engine.withAppSession({ userId: null }, async (db) => {
      for (const m of muertos) await emitirNotificacion(db, { evento: "restaurantes.correo.no_entregado", organizationId: m.organizationId, clave: m.jobId, entidadTipo: "messaging_outbox", entidadId: m.jobId });
    });
  } catch {
    // best-effort
  }
}

export function restaurantesEmailDispatchRoutes(deps: AppDeps): Hono {
  const app = new Hono();

  app.on(["GET", "POST"], "/internal/restaurantes/email-dispatch", async (c) => {
    if (!internalOrCronSecretMatches(c.req.raw, deps.env.internalSecret)) throw Errors.unauthorized();

    // Ruta interna de scheduler, sin authMiddleware/dbSession -- barre TODA la
    // plataforma (channel='email' del outbox no está particionado por
    // organización), en sesión de sistema.
    return withHeartbeat(deps, "/internal/restaurantes/email-dispatch", async () => {
      const summary = await runRestaurantesEmailDispatch(deps);

      // HALLAZGO ALTO de la auditoría final: se deja el status code en 200 (contrato de Vercel
      // Cron), la corrección real es loguear estructurado con severidad `error`.
      // Fix a2b (parte A) -- `summary.notConfigured` implica `failed === 0 &&
      // dead === 0` (nunca se llegó a reclamar nada), así que este `if` YA no
      // dispara una alerta falsa cuando falta RESEND_API_KEY -- ver `status`
      // de abajo.
      if (summary.failed > 0 || summary.dead > 0) {
        logEvent(c, "error", "restaurantes_email_dispatch_cron_con_fallos", {
          processed: summary.processed,
          failed: summary.failed,
          dead: summary.dead,
          errors: summary.errors.map((e) => ({ job_id: e.jobId, error: e.error })),
        });
      }

      const respuesta = c.json({
        ok: true,
        status: summary.notConfigured ? "not_configured" : "ok",
        processed: summary.processed,
        sent: summary.sent,
        failed: summary.failed,
        dead: summary.dead,
        errors: summary.errors.map((e) => ({ job_id: e.jobId, error: e.error })),
      });
      // 200 para Vercel (no reintenta: la proxima corrida retoma los `failed`), pero el latido y la bitacora quedan con la falla. Solo conteos, sin PII.
      if (summary.failed > 0 || summary.dead > 0) throw new CronPartialFailureError(`${summary.failed} correo(s) fallaron y se reintentan; ${summary.dead} quedaron sin entregar`, respuesta);
      return respuesta;
    })();
  });

  return app;
}
