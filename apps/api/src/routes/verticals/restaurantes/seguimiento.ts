// Enlace de seguimiento para el cliente (migracion 220).
//   GET    /v1/restaurantes/:propertyId/admin/mapas/pedidos/:orderId/seguimiento   { vigentes, venceAt } (equipo con alcance a la sucursal del pedido)
//   POST   ...                                                                     crea un enlace: { codigo, venceAt, vigentes } (el codigo sale UNA vez)
//   DELETE ...                                                                     desactiva todos los enlaces vigentes del pedido: { revocados }
//   POST   /v1/seguimiento  { codigo }                                             PUBLICA, sin sesion: lo que ve el cliente en /seguir/:codigo
// Nada se manda solo: el equipo copia el enlace y decide a quien se lo da.
//
// La lectura publica va por POST para que el codigo viaje en el cuerpo y no quede en la ruta de los registros de la API. Defensas: 192 bits al azar, topes
// por IP y por codigo antes de leer la base, y la MISMA respuesta 404 para mal formado, inexistente, vencido, revocado o pedido cerrado. no-store y
// no indexable. La base (seguimiento_publico) decide que se ve; `presentarSeguimiento` arma una lista cerrada de campos.
import { Hono } from "hono";
import type { Context } from "hono";
import { assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { MANAGER_ROLES, MapasRechazadoError, esCodigoSeguimiento, huellaSeguimiento, nuevoCodigoSeguimiento, presentarSeguimiento } from "@atiende/domain-restaurantes";
import type { LecturaMapas, MapasRepository } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped, requestActor } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { consumirTopesEnSesionDeSistema } from "./rate-limit-sistema.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_DISPONIBLE = "El enlace de seguimiento todavía no está disponible en esta base de datos (falta aplicar la migración 220).";
const NO_ESTA = "Este enlace de seguimiento no está disponible.";
/** La pagina consulta cada 15 s; varias personas detras de la misma red de celular comparten IP. */
export const TOPE_SEGUIMIENTO = { porIpMinuto: 120, porCodigoMinuto: 40 } as const;

const privada = (c: Context) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex, nofollow, noarchive");
};

export function restaurantesSeguimientoRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const equipo = "/v1/restaurantes/:propertyId/admin/mapas/pedidos/:orderId/seguimiento";
  app.use(equipo, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  async function delEquipo<T>(c: Context<CoreAuthHonoEnv>, fn: (repo: MapasRepository, organizationId: string, orderId: string) => Promise<LecturaMapas<T>>): Promise<LecturaMapas<T>> {
    assertVerticalRole(c, MANAGER_ROLES);
    privada(c);
    const orderId = c.req.param("orderId") ?? "";
    if (!UUID_RE.test(orderId)) throw Errors.validation("orderId debe ser un UUID.");
    if (!deps.mapasRepo) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    try {
      return await fn(deps.mapasRepo(c.get("db")), c.get("organizationId"), orderId);
    } catch (err) {
      if (!(err instanceof MapasRechazadoError)) throw err;
      if (err.motivo === "sin_acceso") throw Errors.forbidden("Sin acceso a la sucursal de este pedido.");
      if (err.motivo === "no_encontrado") throw Errors.notFound("Pedido no encontrado.");
      throw Errors.validation(err.message);
    }
  }

  app.get(equipo, async (c) => {
    const l = await delEquipo(c, (repo, org, id) => repo.estadoSeguimiento(org, id));
    return c.json(l.disponible ? { disponible: true, ...l.valor } : { disponible: false, motivo: NO_DISPONIBLE });
  });

  app.post(equipo, async (c) => {
    const codigo = nuevoCodigoSeguimiento();
    const l = await delEquipo(c, (repo, org, id) => repo.crearSeguimiento(org, id, huellaSeguimiento(codigo)));
    if (!l.disponible) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    if (l.valor.resultado === "no_aplica") throw Errors.conflict("Solo un pedido a domicilio que sigue abierto puede llevar enlace de seguimiento.");
    if (l.valor.resultado === "tope") throw Errors.conflict("Este pedido ya tiene 10 enlaces vigentes. Desactívalos para crear otro.");
    // Sin el codigo ni su huella en el registro.
    logEvent(c, "info", "restaurantes_seguimiento_creado", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), orderId: c.req.param("orderId") });
    return c.json({ codigo, venceAt: l.valor.venceAt, vigentes: l.valor.vigentes }, 201);
  });

  app.delete(equipo, async (c) => {
    const l = await delEquipo(c, (repo, org, id) => repo.revocarSeguimiento(org, id));
    if (!l.disponible) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    logEvent(c, "info", "restaurantes_seguimiento_revocado", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), orderId: c.req.param("orderId"), revocados: l.valor });
    return c.json({ revocados: l.valor });
  });

  app.post("/v1/seguimiento", async (c) => {
    privada(c);
    const ip = requestActor(c.req.raw);
    if ((await consumirTopesEnSesionDeSistema(deps, [{ scope: "seguimiento-ip", actor: ip, maxRequests: TOPE_SEGUIMIENTO.porIpMinuto, windowSeconds: 60 }])) !== null) throw Errors.tooManyRequests();
    const { codigo } = (await readJsonCapped<{ codigo?: unknown } | null>(c.req.raw, 256)) ?? {};
    if (!esCodigoSeguimiento(codigo)) throw Errors.notFound(NO_ESTA);
    const huella = huellaSeguimiento(codigo);
    if ((await consumirTopesEnSesionDeSistema(deps, [{ scope: "seguimiento-codigo", actor: huella, maxRequests: TOPE_SEGUIMIENTO.porCodigoMinuto, windowSeconds: 60 }])) !== null) throw Errors.tooManyRequests();
    const { mapasRepo } = deps;
    if (!mapasRepo) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    const l = await deps.engine.withAppSession({ userId: null }, (db) => mapasRepo(db).seguimientoPublico(huella));
    if (!l.disponible) throw Errors.serviceUnavailable("El seguimiento no está disponible por ahora.");
    if (!l.valor) throw Errors.notFound(NO_ESTA);
    return c.json(presentarSeguimiento(l.valor, Date.now()));
  });

  return app;
}
