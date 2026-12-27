// Widget publico de chat WhatsApp para DEMOS, SIN Meta (R-19): GET .../demo/:orgSlug/estado y
// POST .../demo/:orgSlug/mensaje. SIN login: igual que otras superficies públicas, este grupo se monta sin `authMiddleware` y abre su
// propia sesion de sistema (`userId: null`); su defensa es CORS por origen, topes de tasa (IP, sesion y organizacion =
// tope de costo), validacion estricta de entradas y que SOLO atiende organizaciones marcadas como demo
// (`restaurantes.demo_organization`, migracion 037): una organizacion real nunca responde por aqui.
//
// El visitante conversa con el MISMO agente real de WhatsApp (`deps.turnHandler`, el que usa el webhook, con el mismo
// gateway LLM, presupuesto y kill switch) mediante `runDemoWidgetTurn`, que reutiliza la plomeria del webhook con
// `deliverReply: false`: NADA se encola hacia Meta y este archivo ni siquiera importa el despachador de WhatsApp.
// Sin proveedor LLM el estado es "agente no disponible: requiere OPENROUTER_API_KEY": nunca hay respuestas por palabras
// clave (REGLA NO MAQUETAS).
//
// Compatibilidad con la base sin migrar: la lectura de la marca degrada con SAVEPOINT a "no es demo" (404/no disponible).
import { createHmac } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { emitirNotificacion } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { DEMO_SESSION_ID_RE, DEMO_WIDGET_LIMITS, DAY_SECONDS, DemoWidgetValidationError, consumeRateLimit, resolveDemoWidgetEstado, sanitizeWidgetMessage, runDemoWidgetTurn, sucursalPredeterminadaDemo } from "@atiende/domain-restaurantes";
import type { DemoWidgetEstado, RestaurantesRepository } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { originAllowed, readJsonCapped, requestActor } from "../../../http-security.ts";
import type { AppDeps } from "../../../deps.ts";
import { CupoPorClave } from "../../../cupo-por-clave.ts";
import { consumirTopesEnSesionDeSistema } from "./rate-limit-sistema.ts";
import { tramosDeSistema } from "./whatsapp-tramos.ts";

interface DemoMessageBody {
  readonly session_id?: unknown;
  readonly mensaje?: unknown;
  readonly sucursal?: unknown;
}

/** Turnos de demo a la vez en esta instancia: el publico anonimo nunca ocupa mas que una parte de las sesiones de base que comparten todas las cuentas. */
const TURNOS_DE_DEMO = { porClave: 2, total: 2, esperaMs: 8_000 } as const;

const noStore = (c: Context) => c.header("Cache-Control", "no-store");

export function restaurantesDemoWidgetRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const turnos = new CupoPorClave(TURNOS_DE_DEMO);

  /** La identidad de la conversacion se deriva con la llave del servidor: conocer o elegir el `session_id` no dice que conversacion ficticia le toca. */
  const sesionInterna = (sessionId: string): string => createHmac("sha256", deps.env.jwtSecret).update(`demo-widget:${sessionId}`).digest("hex");

  function assertOrigin(c: Context) {
    if (!originAllowed(c.req.header("origin") ?? null, deps.env.allowedOrigins)) throw Errors.forbidden("Origen no permitido");
  }

  async function resolveOrg(repo: RestaurantesRepository, orgSlug: string) {
    const org = await repo.findOrganizationBySlug(orgSlug);
    if (!org) throw Errors.notFound("Restaurante no encontrado.");
    return org;
  }

  /** El agente real esta disponible solo si el servidor tiene al menos un proveedor LLM configurado. */
  const agentAvailable = () => deps.llmGateway !== undefined;

  async function estadoDe(db: TenantDbSession, organizationId: string): Promise<DemoWidgetEstado> {
    return resolveDemoWidgetEstado(deps.demoRepo?.(db), organizationId, agentAvailable());
  }

  // GET /v1/restaurantes/demo/:orgSlug/estado -- ¿esta la demo disponible? + sucursales para elegir (solo si es demo).
  app.get("/v1/restaurantes/demo/:orgSlug/estado", async (c) => {
    noStore(c);
    // El tope por IP se cobra ANTES de buscar la organizacion y en su propia transaccion: una busqueda fallida tambien cuenta.
    if ((await consumirTopesEnSesionDeSistema(deps, [{ scope: "demo-widget-estado", actor: requestActor(c.req.raw, ""), maxRequests: 120, windowSeconds: 60 }])) !== null) throw Errors.tooManyRequests();
    return deps.engine.withAppSession({ userId: null }, async (db) => {
      const repo = deps.restaurantesRepo(db);
      const org = await resolveOrg(repo, c.req.param("orgSlug"));
      const estado = await estadoDe(db, org.id);
      // Misma respuesta que una organizacion inexistente: esta ruta publica no dice que restaurantes usan la plataforma.
      if (estado.motivo === "no_es_demo") throw Errors.notFound("Restaurante no encontrado.");
      const sucursales = (await repo.listBranchesForOrganizationAdmin(org.id)).filter((b) => b.status === "active").map((b) => ({ slug: b.slug, nombre: b.name }));
      return c.json({
        ...estado,
        restaurante: { slug: org.slug, nombre: org.name },
        sucursales,
        // T7 (fase 1) abre preseleccionada si esta activa; null = "Numero general" (comportamiento de siempre).
        sucursal_predeterminada: sucursalPredeterminadaDemo(sucursales),
        limites: { mensajes_por_sesion: DEMO_WIDGET_LIMITS.perSessionPerDay, caracteres_por_mensaje: DEMO_WIDGET_LIMITS.maxMessageChars },
      });
    });
  });

  // POST /v1/restaurantes/demo/:orgSlug/mensaje -- un mensaje del visitante; responde el agente real.
  app.post("/v1/restaurantes/demo/:orgSlug/mensaje", async (c) => {
    noStore(c);
    assertOrigin(c);
    const body = await readJsonCapped<DemoMessageBody>(c.req.raw, 4 * 1024);
    if (typeof body.session_id !== "string" || !DEMO_SESSION_ID_RE.test(body.session_id)) throw Errors.validation("session_id inválido.");
    const sessionId = sesionInterna(body.session_id);
    if (typeof body.mensaje !== "string") throw Errors.validation("El mensaje debe ser texto.");
    if (body.sucursal !== undefined && (typeof body.sucursal !== "string" || body.sucursal.length > 100)) throw Errors.validation("sucursal inválida.");

    let mensaje: string;
    try {
      mensaje = sanitizeWidgetMessage(body.mensaje);
    } catch (err) {
      if (err instanceof DemoWidgetValidationError) throw Errors.validation(err.message);
      throw err;
    }

    // Topes ANTES de gastar un solo token, de lo propio a lo compartido: IP (rafaga y dia) y sesion/dia (costo por visitante) y al final organizacion/dia
    // (costo total). Una peticion rechazada por su propio tope no le quita cupo a los demas visitantes.
    const ip = requestActor(c.req.raw, "");
    const agotado = await consumirTopesEnSesionDeSistema(deps, [
      { scope: "demo-widget-ip", actor: ip, maxRequests: DEMO_WIDGET_LIMITS.perIpPerMinute, windowSeconds: 60 },
      { scope: "demo-widget-ip-dia", actor: ip, maxRequests: DEMO_WIDGET_LIMITS.perIpPerDay, windowSeconds: DAY_SECONDS },
    ]);
    if (agotado !== null) throw Errors.tooManyRequests();

    // Sesion corta: resuelve la demo y cobra los topes. Se confirma antes de llamar al agente (el turno del modelo no retiene esta conexion ni el candado
    // de los contadores).
    const previo = await deps.engine.withAppSession({ userId: null }, async (db): Promise<{ readonly respuesta: Response } | { readonly organizationId: string; readonly propertyId: string | null; readonly phone: string }> => {
      const repo = deps.restaurantesRepo(db);
      const org = await resolveOrg(repo, c.req.param("orgSlug"));
      const estado = await estadoDe(db, org.id);
      if (estado.motivo === "no_es_demo") throw Errors.notFound("Restaurante no encontrado.");
      if (!estado.disponible) return { respuesta: c.json({ code: "demo_no_disponible", motivo: estado.motivo, message: estado.mensaje }, 503) };

      let propertyId: string | null = null;
      if (typeof body.sucursal === "string" && body.sucursal) {
        const branch = await repo.findBranch(org.id, { slug: body.sucursal });
        if (!branch || branch.status !== "active") throw Errors.validation("Sucursal no encontrada.");
        propertyId = branch.propertyId;
      }

      const bySession = await consumeRateLimit(repo, "demo-widget-session", sessionId, DEMO_WIDGET_LIMITS.perSessionPerDay, DAY_SECONDS);
      if (!bySession.allowed) return { respuesta: c.json({ code: "demo_sesion_tope", message: "Esta conversación alcanzó su tope de mensajes. Inicie una nueva conversación." }, 429) };
      const byOrg = await consumeRateLimit(repo, "demo-widget-org", org.id, DEMO_WIDGET_LIMITS.perOrganizationPerDay, DAY_SECONDS);
      if (!byOrg.allowed) {
        // Notificacion in-app al dueño (productor compartido, catalogo `restaurantes.demo.tope_diario_alcanzado`): una por dia, sin PII.
        // Best-effort: nunca cambia la respuesta 429 ni deja abortada la transaccion del request (SAVEPOINT dentro del productor).
        const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Merida", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        await emitirNotificacion(db, { evento: "restaurantes.demo.tope_diario_alcanzado", organizationId: org.id, clave: dia, parametros: { cantidad: DEMO_WIDGET_LIMITS.perOrganizationPerDay } });
        return { respuesta: c.json({ code: "demo_tope_alcanzado", message: "La demo alcanzó su tope de mensajes de hoy. Inténtelo mañana o avise al equipo." }, 429) };
      }
      return { organizationId: org.id, propertyId, phone: await deps.demoRepo!(db).telefonoDeSesion(org.id, sessionId) };
    });
    if ("respuesta" in previo) return previo.respuesta;

    return turnos.usar(previo.organizationId, TURNOS_DE_DEMO.esperaMs, async () => {
      const result = await runDemoWidgetTurn(
        { tramos: tramosDeSistema(deps), turnHandler: deps.turnHandler },
        { organizationId: previo.organizationId, sessionId, message: mensaje, propertyId: previo.propertyId, phone: previo.phone },
      );
      if (result.kind !== "reply") return c.json({ tipo: result.kind, respuesta: result.mensaje, escalado: false, pedido: null });
      const { orderId } = result;
      const pedido = orderId ? await deps.engine.withAppSession({ userId: null }, (db) => deps.restaurantesRepo(db).findOrderById(previo.organizationId, orderId)) : null;
      return c.json({
        tipo: "respuesta",
        respuesta: result.reply,
        escalado: result.escalated,
        pedido: pedido
          ? {
              id: pedido.id,
              total: pedido.total,
              estado: pedido.status,
              renglones: pedido.items.map((i) => ({ cantidad: i.quantity, nombre: i.name, importe: Math.round(i.price * i.quantity * 100) / 100 })),
            }
          : null,
      });
    });
  });

  return app;
}
