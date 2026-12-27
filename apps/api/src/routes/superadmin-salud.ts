// Back office de plataforma — "Salud operativa": el superadmin hoy no tiene
// forma de saber si los 17 crons de `vercel.json` corrieron, si una cola de
// mensajería está atascada/con muertos (ver comentario de cabecera de
// `packages/db/migrations/0014_superadmin_salud_operativa.sql` para el hueco
// real que esto cierra). Archivo NUEVO a propósito — mismo criterio que
// `superadmin-integraciones.ts`/`superadmin-llm-usage.ts`/
// `superadmin-facturacion.ts`: cada concern de plataforma en su propio
// archivo, montado por separado en `app.ts`.
//
// Autorización real: las 2 funciones SQL que `deps.saludRepo` consume
// (`core.list_cron_heartbeats_for_superadmin`/etc.) YA verifican
// `auth.uid() = p_caller_id` + `core.is_platform_superadmin(p_caller_id)` por
// dentro -- el middleware de aquí (`requireSuperadmin`, MISMO patrón que el
// resto del back office) es defensa en profundidad (403 explícito en vez de
// arreglos vacíos silenciosos), nunca la única autoridad real.
//
// Cada lectura se envuelve en try/catch INDEPENDIENTE: un fallo en, p. ej.,
// `getOutboxHealthForSuperadmin` nunca debe tumbar la lectura de crons o de
// gasto de LLM -- se convierte en `null` para esa sección, que el motor puro
// (`../salud/motor.ts::calcularAlertas`) transforma en su propia alerta "no
// se pudo leer" (nunca en "todo bien").
import { Hono } from "hono";
import { authMiddleware } from "@atiende/core-auth";
import { rateLimit } from "@atiende/core-ratelimit";
import { isMigrationPendingError } from "@atiende/db";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { Errors } from "../errors.ts";
import { cadenciaMinutosPorRuta, expresionPorRuta, horaDeCron, rutasDeCronDeclaradas } from "../salud/cadencia.ts";
import { calcularAlertas, juzgarLatido, type CronConEstado, type CronHeartbeatRow, type OutboxQueueHealthRow } from "../salud/motor.ts";
import { redactarTexto } from "../alertas/index.ts";
import { requestActor } from "../http-security.ts";
import { logEvent } from "../logger.ts";
import { envioIncierto, motivoNoReintentable, tipoDeMensaje } from "../salud/mensajes-muertos.ts";
import type { AppDeps } from "../deps.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tope de la funcion SQL `core.list_outbox_mensajes_muertos_for_superadmin` (con la 0115, los mas recientes). */
const MAX_MUERTOS = 100;

/** Combina los latidos reales con los paths DECLARADOS en `vercel.json`
 *  (`../salud/cadencia.ts`) -- un cron agregado a `vercel.json` que todavía
 *  no corrió ni una vez aparece igual, con `heartbeat: null` ->
 *  `estado: "sin_latido"` (nunca omitido del panel, nunca tratado como
 *  error). Un latido "huérfano" (cron_name que ya no está en vercel.json,
 *  p. ej. uno removido) también se incluye -- mejor mostrar de más que
 *  esconder un latido real. */
function construirEstadoCrons(heartbeats: readonly CronHeartbeatRow[], ahora: Date): CronConEstado[] {
  const cadencias = cadenciaMinutosPorRuta();
  const porNombre = new Map(heartbeats.map((h) => [h.cronName, h]));
  const nombres = new Set<string>([...rutasDeCronDeclaradas(), ...porNombre.keys()]);

  return [...nombres]
    .sort((a, b) => a.localeCompare(b))
    .map((cronName) => {
      const heartbeat = porNombre.get(cronName) ?? null;
      const cadenciaMin = cadencias[cronName] ?? 0;
      return { cronName, estado: juzgarLatido(heartbeat, cadenciaMin, ahora), heartbeat };
    });
}

interface HorarioCron {
  /** Minutos entre corridas; `null` = no se sabe leer su horario. */
  readonly cadenciaMin: number | null;
  /** La primera corrida que no llego (solo si esta vencido). */
  readonly esperadaEn: string | null;
  /** Cuando le toca de nuevo. */
  readonly siguienteEn: string | null;
}

/** Cuando debia correr y cuando le toca: sale del horario declarado en vercel.json, nunca de una suposicion sobre corridas pasadas (no se guardan). */
export function conHorario(crons: readonly CronConEstado[], ahora: Date): readonly (CronConEstado & HorarioCron)[] {
  const cadencias = cadenciaMinutosPorRuta();
  const expresiones = expresionPorRuta();
  return crons.map((c) => {
    const expresion = expresiones[c.cronName];
    const ultima = c.heartbeat?.lastStartedAt ?? c.heartbeat?.lastFinishedAt ?? null;
    const esperada = expresion && ultima && c.estado === "vencido" ? horaDeCron(expresion, new Date(ultima), "siguiente") : null;
    const siguiente = expresion ? horaDeCron(expresion, ahora, "siguiente") : null;
    return { ...c, cadenciaMin: cadencias[c.cronName] || null, esperadaEn: esperada?.toISOString() ?? null, siguienteEn: siguiente?.toISOString() ?? null };
  });
}

async function leerCronsConEstado(deps: AppDeps, callerId: string): Promise<readonly CronConEstado[] | null> {
  try {
    const heartbeats = await deps.saludRepo.listCronHeartbeatsForSuperadmin(callerId);
    return construirEstadoCrons(heartbeats, new Date());
  } catch {
    return null;
  }
}

async function leerColas(deps: AppDeps, callerId: string): Promise<readonly OutboxQueueHealthRow[] | null> {
  try {
    return await deps.saludRepo.getOutboxHealthForSuperadmin(callerId);
  } catch {
    return null;
  }
}

/** Gasto de LLM -- reutiliza `deps.llmUsageRepo` (ya expuesto en
 *  `superadmin-llm-usage.ts`), NUNCA se duplica esa lectura aquí. */
async function leerGastoLlm(deps: AppDeps, callerId: string) {
  try {
    return await deps.llmUsageRepo.getPlatformBudgetForSuperadmin(callerId);
  } catch {
    return null;
  }
}

export function superadminSaludRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.use("/superadmin/salud", authMiddleware(deps.env));
  app.use("/superadmin/salud/*", authMiddleware(deps.env));
  app.use("/superadmin/salud", async (c, next) => {
    if (!(await deps.coreRepo.isPlatformSuperadmin(c.get("userId")))) {
      throw Errors.forbidden("Este panel es exclusivo del back office de plataforma.");
    }
    await next();
  });
  app.use("/superadmin/salud/*", async (c, next) => {
    if (!(await deps.coreRepo.isPlatformSuperadmin(c.get("userId")))) {
      throw Errors.forbidden("Este panel es exclusivo del back office de plataforma.");
    }
    await next();
  });

  app.get("/superadmin/salud", async (c) => {
    const callerId = c.get("userId");
    const [crons, colas, llmPlatformBudget] = await Promise.all([
      leerCronsConEstado(deps, callerId),
      leerColas(deps, callerId),
      leerGastoLlm(deps, callerId),
    ]);

    const alertas = calcularAlertas({ crons, colas, llmPlatformBudget });

    return c.json({
      alertas,
      resumen: {
        crons: crons === null ? null : { total: crons.length, ok: crons.filter((x) => x.estado === "ok").length, vencido: crons.filter((x) => x.estado === "vencido").length, sinLatido: crons.filter((x) => x.estado === "sin_latido").length, error: crons.filter((x) => x.estado === "error").length },
        colas: colas === null ? null : { total: colas.length, muertos: colas.reduce((sum, c2) => sum + c2.deadCount, 0), pendientes: colas.reduce((sum, c2) => sum + c2.pendingCount, 0) },
      },
    });
  });

  // Las 2 rutas de detalle de abajo NO envuelven la lectura en try/catch --
  // a diferencia de `/superadmin/salud` (que degrada sección por sección
  // porque junta 3 lecturas independientes en una sola respuesta), aquí un
  // fallo real de lectura es simplemente un 500 (`app.onError` de app.ts),
  // igual que cualquier otra ruta de este backend.
  app.get("/superadmin/salud/crons", async (c) => {
    const callerId = c.get("userId");
    const heartbeats = await deps.saludRepo.listCronHeartbeatsForSuperadmin(callerId);
    const ahora = new Date();
    return c.json({ crons: conHorario(construirEstadoCrons(heartbeats, ahora), ahora), ahora: ahora.toISOString() });
  });

  app.get("/superadmin/salud/colas", async (c) => {
    const colas = await deps.saludRepo.getOutboxHealthForSuperadmin(c.get("userId"));
    return c.json({ colas });
  });

  // Mensajes sin entregar (`dead`). Sin payload: ni telefono, ni correo, ni texto; el motivo pasa por la redaccion comun.
  app.get("/superadmin/salud/mensajes-muertos", async (c) => {
    const ahora = new Date();
    let filas;
    try {
      filas = await deps.accionesRepo.listOutboxMensajesMuertosForSuperadmin(c.get("userId"), MAX_MUERTOS);
    } catch (err) {
      if (!isMigrationPendingError(err)) throw err;
      return c.json({ disponible: false, mensajes: [], hayMas: false });
    }
    return c.json({
      disponible: true,
      hayMas: filas.length >= MAX_MUERTOS,
      // La base sin la 0115 los manda del mas viejo al mas nuevo.
      mensajes: [...filas].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map((m) => ({
        id: m.id,
        organizacionId: m.organizationId,
        organizacion: m.organizationName,
        canal: m.channel,
        tipo: tipoDeMensaje(m.eventType),
        motivo: m.error === null ? null : redactarTexto(m.error).slice(0, 160),
        creadoEn: m.createdAt,
        incierto: envioIncierto(m.error),
        bloqueo: motivoNoReintentable(m, ahora),
      })),
    });
  });

  // Reintento de UN mensaje: exige `{ confirmado: true }` (el dialogo de la pantalla) y verificacion reciente (SENSITIVE_ROUTES). La bitacora es la propia
  // fila de `core.superadmin_action_intent` (quien, cuando, que mensaje y resultado). Solo lo devuelve a la cola: lo envia el cron, con lista de supresion.
  app.post("/superadmin/salud/mensajes-muertos/:id/reintentar", async (c) => {
    const callerId = c.get("userId");
    if (!(await rateLimit(`admin:reintentar-mensaje:${requestActor(c.req.raw, callerId)}`, 30, 5 * 60_000, { category: "admin" }))) {
      throw Errors.tooManyRequests("Demasiados reintentos en poco tiempo.");
    }
    const id = c.req.param("id");
    if (!UUID.test(id)) throw Errors.validation("id invalido.");
    const cuerpo = (await c.req.json().catch(() => null)) as { confirmado?: unknown } | null;
    if (cuerpo?.confirmado !== true) throw Errors.validation("Falta confirmar el reintento.");

    const mensaje = await deps.accionesRepo.getOutboxDeadMessageForSuperadmin(callerId, "restaurantes", id);
    if (!mensaje) throw Errors.notFound("Ese mensaje ya no está sin entregar.");
    const bloqueo = motivoNoReintentable(mensaje, new Date());
    if (bloqueo) throw Errors.conflict(`Este mensaje no se puede reintentar (${bloqueo}).`);

    const intent = await deps.accionesRepo.crearIntent(callerId, "reencolar_mensaje_muerto", { queue: "restaurantes", mensajeId: id }, `Reintentar mensaje sin entregar (${mensaje.channel}, ${mensaje.eventType})`, 5);
    const hecho = await deps.accionesRepo.confirmarIntent(callerId, intent.id);
    logEvent(c, "info", "superadmin_mensaje_reintentado", { actorUserId: callerId, organizationId: mensaje.organizationId, mensajeId: id, estado: hecho.estado });
    if (hecho.estado !== "executed") throw Errors.conflict("El mensaje cambió mientras lo revisabas. Actualiza la lista.");
    return c.json({ ok: true, id, accionId: hecho.id });
  });

  return app;
}
