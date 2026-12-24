// Pago por transferencia del agente de WhatsApp (migracion 108; perfiles distintos de taqueria_pm).
//   GET  /v1/restaurantes/:propertyId/admin/whatsapp/datos-transferencia   datos de la cuenta y de esta sucursal (roles de gestion)
//   PUT  /v1/restaurantes/:propertyId/admin/whatsapp/datos-transferencia   { alcance: "cuenta" | "sucursal", texto: string | null } (solo el dueño de toda la organizacion)
//   POST /v1/restaurantes/:propertyId/admin/orders/:orderId/pago-transferencia/verificar   una persona del equipo marca el pago verificado (roles de gestion)
//   POST /v1/restaurantes/:propertyId/admin/orders/:orderId/pago-transferencia/no-llego    una persona del equipo marca que el dinero no llego (migracion 196)
// La base es la autoridad (funciones definer con 42501); esta capa es defensa en profundidad. El texto de los datos nunca va a logs ni a la
// bitacora (solo «configurado» / «vacío»). Base SIN la 108: la lectura responde `disponible: false` y las escrituras 503 honesto.
import { Hono } from "hono";
import type { Context } from "hono";
import { assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { MANAGER_ROLES, OWNER_ROLES, OrderValidationError, PagoTransferenciaNoAplicaError, PagoTransferenciaSinAccesoError } from "@atiende/domain-restaurantes";
import type { LecturaDatosTransferencia } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { assertAdminGeneral, resolveEffectivePropertyIds } from "./admin-scope.ts";

const NO_DISPONIBLE = "El pago por transferencia todavía no está disponible en esta base de datos (falta aplicar la migración 108).";
const NO_LLEGO_NO_DISPONIBLE = "Marcar que una transferencia no llegó todavía no está disponible en esta base de datos (falta aplicar la migración 196).";
export const DATOS_TRANSFERENCIA_MAX = 1000;

type Alcance = "cuenta" | "sucursal";

function leerCuerpo(raw: unknown): { alcance: Alcance; texto: string | null } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Errors.validation("Se esperaba un objeto { alcance, texto }.");
  const claves = Object.keys(raw);
  if (claves.some((k) => k !== "alcance" && k !== "texto") || !claves.includes("alcance") || !claves.includes("texto")) throw Errors.validation("Solo se admiten los campos alcance y texto.");
  const { alcance, texto } = raw as { alcance?: unknown; texto?: unknown };
  if (alcance !== "cuenta" && alcance !== "sucursal") throw Errors.validation("alcance debe ser cuenta o sucursal.");
  if (texto !== null && typeof texto !== "string") throw Errors.validation("texto debe ser un texto o null (null o vacío lo borra).");
  const limpio = typeof texto === "string" ? texto.trim() : "";
  if (limpio.length > DATOS_TRANSFERENCIA_MAX) throw Errors.validation(`texto: máximo ${DATOS_TRANSFERENCIA_MAX} caracteres.`);
  return { alcance, texto: limpio || null };
}

function serializar(cuenta: LecturaDatosTransferencia, sucursal: LecturaDatosTransferencia) {
  return {
    disponible: cuenta.disponible && sucursal.disponible,
    cuenta: { configurado: cuenta.texto !== null, texto: cuenta.texto },
    sucursal: { configurado: sucursal.texto !== null, texto: sucursal.texto },
  };
}

export function restaurantesPagoTransferenciaRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const datosPath = "/v1/restaurantes/:propertyId/admin/whatsapp/datos-transferencia";
  const verificarPath = "/v1/restaurantes/:propertyId/admin/orders/:orderId/pago-transferencia/verificar";
  const noLlegoPath = "/v1/restaurantes/:propertyId/admin/orders/:orderId/pago-transferencia/no-llego";
  app.use(datosPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use(verificarPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use(noLlegoPath, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  const leerAmbos = async (repo: ReturnType<AppDeps["restaurantesRepo"]>, organizationId: string, propertyId: string) => {
    if (!repo.leerDatosTransferencia) return serializar({ disponible: false, texto: null }, { disponible: false, texto: null });
    try {
      return serializar(await repo.leerDatosTransferencia(organizationId, null), await repo.leerDatosTransferencia(organizationId, propertyId));
    } catch (err) {
      if (err instanceof PagoTransferenciaSinAccesoError) throw Errors.forbidden("No tienes acceso a los datos para transferir.");
      throw err;
    }
  };

  app.get(datosPath, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const repo = deps.restaurantesRepo(c.get("db"));
    return c.json(await leerAmbos(repo, c.get("organizationId"), c.req.param("propertyId")));
  });

  app.put(datosPath, async (c) => {
    // Datos bancarios del negocio: solo el dueño, y con alcance de toda la organizacion (la base exige lo mismo).
    assertVerticalRole(c, OWNER_ROLES);
    await assertAdminGeneral(deps, c);
    const organizationId = c.get("organizationId");
    const propertyId = c.req.param("propertyId");
    const actorUserId = c.get("userId");
    const { alcance, texto } = leerCuerpo(await readJsonCapped<unknown>(c.req.raw, 4 * 1024));
    const repo = deps.restaurantesRepo(c.get("db"));
    if (!repo.leerDatosTransferencia || !repo.guardarDatosTransferencia) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    const destino = alcance === "cuenta" ? null : propertyId;
    let antes: LecturaDatosTransferencia;
    let guardado: LecturaDatosTransferencia;
    try {
      antes = await repo.leerDatosTransferencia(organizationId, destino);
      guardado = await repo.guardarDatosTransferencia(organizationId, destino, texto);
    } catch (err) {
      if (err instanceof PagoTransferenciaSinAccesoError) throw Errors.forbidden("Solo el dueño de toda la organización guarda los datos para transferir.");
      if (err instanceof OrderValidationError) throw Errors.validation(err.message);
      throw err;
    }
    if (!guardado.disponible) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    // Nunca el texto: solo si quedo configurado.
    logEvent(c, "info", "restaurantes_admin_datos_transferencia_actualizados", { actorUserId, organizationId, alcance, configurado: guardado.texto !== null });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId,
      action: "configuracion.datos_transferencia_actualizados",
      entityType: "configuracion",
      entityId: destino ?? organizationId,
      campo: `datos_transferencia_${alcance}`,
      antes: antes.texto !== null ? "configurado" : "vacío",
      despues: guardado.texto !== null ? "configurado" : "vacío",
    });
    return c.json(await leerAmbos(repo, organizationId, propertyId));
  });

  /** Pedido del alcance de la persona + la escritura en la base (que repite las mismas reglas) + bitacora con el estado anterior. */
  const cambiarEstado = async (c: Context<CoreAuthHonoEnv>, estado: "verificado" | "no_llego") => {
    assertVerticalRole(c, MANAGER_ROLES);
    const organizationId = c.get("organizationId");
    const actorUserId = c.get("userId");
    const orderId = c.req.param("orderId") ?? "";
    const repo = deps.restaurantesRepo(c.get("db"));
    const order = await repo.findOrderById(organizationId, orderId);
    if (!order) throw Errors.notFound("Pedido no encontrado.");
    const scope = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    if (scope !== null && !scope.includes(order.propertyId)) throw Errors.forbidden("No tienes acceso a este pedido.");
    const noDisponible = estado === "verificado" ? NO_DISPONIBLE : NO_LLEGO_NO_DISPONIBLE;
    const escribir = estado === "verificado" ? repo.verificarPagoTransferencia?.bind(repo) : repo.marcarTransferenciaNoLlego?.bind(repo);
    if (!escribir) throw Errors.serviceUnavailable(noDisponible);
    let r: Awaited<ReturnType<typeof escribir>>;
    try {
      r = await escribir(organizationId, orderId);
    } catch (err) {
      if (err instanceof PagoTransferenciaNoAplicaError) throw Errors.conflict("Este pedido no se pagó por transferencia.");
      if (err instanceof PagoTransferenciaSinAccesoError) throw Errors.forbidden("No tienes acceso a este pedido.");
      throw err;
    }
    if (!r.disponible) throw Errors.serviceUnavailable(noDisponible);
    logEvent(c, "info", `restaurantes_admin_pago_transferencia_${estado}`, { actorUserId, organizationId, orderId, anterior: r.anterior });
    if (r.anterior !== estado) {
      await repo.registrarAuditoria({
        organizationId,
        actorUserId,
        action: estado === "verificado" ? "pedido.pago_transferencia_verificado" : "pedido.pago_transferencia_no_llego",
        entityType: "pedido",
        entityId: orderId,
        campo: "pago_transferencia_estado",
        antes: r.anterior,
        despues: estado,
      });
    }
    return c.json({ estado, anterior: r.anterior });
  };
  app.post(verificarPath, (c) => cambiarEstado(c, "verificado"));
  app.post(noLlegoPath, (c) => cambiarEstado(c, "no_llego"));

  return app;
}
