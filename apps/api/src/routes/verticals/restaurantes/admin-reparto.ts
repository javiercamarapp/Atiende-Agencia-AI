// Reparto fase 1 (migracion 119), sin WhatsApp al grupo:
//   GET    .../admin/reparto/config                        umbrales vigentes (equipo; valores por omision si no hay fila)
//   PUT    .../admin/reparto/config                        owner/admin con alcance a TODA la organizacion
//   GET    .../admin/reparto/repartidores-externos         lista de la organizacion (equipo)
//   POST   .../admin/reparto/repartidores-externos         alta o cambio { id?, nombre, telefono, proveedor?, activo } (owner/admin de toda la organizacion)
//   GET    .../admin/reparto/pedidos/:orderId              mensaje para el grupo + asignacion vigente
//   POST   .../admin/reparto/pedidos/:orderId/asignar      { repartidorExternoId } o { nombre, telefono } (la base exige despachar en la sucursal)
//   DELETE .../admin/reparto/pedidos/:orderId/asignacion   libera al repartidor (bitacora en la base)
//   GET    .../admin/reparto/metricas?dias=7               tiempo a asignacion y a salida por pedido y promedios
//   GET    .../admin/reparto/vigilancia                    estado del agente (sin canal = «sin canal conectado», sin alarma)
// Roles: equipo = MANAGER_ROLES (owner/admin/staff); la base vuelve a decidir (RLS y funciones de la 119) y deja bitacora. Sin la 119: lecturas con
// `disponible: false`, escrituras 503. Sin PII en logs.
import { Hono } from "hono";
import { authMiddleware, assertVerticalRole, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import {
  MANAGER_ROLES,
  RepartoNoDisponibleError,
  RepartoNoEncontradoError,
  RepartoParametrosError,
  RepartoSinAccesoError,
  RepartoYaAsignadoError,
  STAFF_INVITE_ROLES,
  asignarRepartidorExterno,
  guardarConfigReparto,
  guardarRepartidorExterno,
  leerConfigReparto,
  leerMetricasReparto,
  leerRepartoPedido,
  leerVigilanciaAgente,
  liberarRepartidorExterno,
  listarRepartidoresExternos,
  validarConfigReparto,
} from "@atiende/domain-restaurantes";
import type { ConfigRepartoInput } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { assertAdminGeneral } from "./admin-scope.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TELEFONO_RE = /^\+?[0-9]{7,15}$/;

function traducir(err: unknown): never {
  if (err instanceof RepartoNoDisponibleError) throw Errors.serviceUnavailable(err.message);
  if (err instanceof RepartoSinAccesoError) throw Errors.forbidden(err.message);
  if (err instanceof RepartoNoEncontradoError) throw Errors.notFound(err.message);
  if (err instanceof RepartoYaAsignadoError) throw Errors.conflict(err.message);
  if (err instanceof RepartoParametrosError) throw Errors.validation(err.message);
  throw err;
}

function orderIdDe(raw: string | undefined): string {
  if (!raw || !UUID_RE.test(raw)) throw Errors.validation("orderId inválido.");
  return raw;
}

function telefonoLimpio(v: unknown): string {
  const t = typeof v === "string" ? v.replace(/[^0-9+]/g, "") : "";
  if (!TELEFONO_RE.test(t)) throw Errors.validation("telefono: se esperaban de 7 a 15 dígitos.");
  return t;
}

function nombreLimpio(v: unknown): string {
  const n = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (n.length < 1 || n.length > 80) throw Errors.validation("nombre: se esperaba de 1 a 80 caracteres.");
  return n;
}

export function restaurantesAdminRepartoRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const base = "/v1/restaurantes/:propertyId/admin/reparto";
  app.use(`${base}/*`, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  app.get(`${base}/config`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const r = await leerConfigReparto(c.get("db"), c.get("organizationId"));
    return c.json({ disponible: r.disponible, ...r.config });
  });

  app.put(`${base}/config`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    await assertAdminGeneral(deps, c);
    const organizationId = c.get("organizationId");
    const raw = await readJsonCapped<Record<string, unknown>>(c.req.raw, 2 * 1024);
    const error = validarConfigReparto(raw);
    if (error) throw Errors.validation(error);
    const cfg: ConfigRepartoInput = {
      mensajeDatosCompletos: raw["mensajeDatosCompletos"] as boolean,
      desempateSegundos: raw["desempateSegundos"] as number,
      sinRepartidorMin: raw["sinRepartidorMin"] as number,
      noSalioMin: raw["noSalioMin"] as number,
      vigilanciaActiva: raw["vigilanciaActiva"] as boolean,
      agenteSinRespuestaMin: raw["agenteSinRespuestaMin"] as number,
      sinPedidosMin: raw["sinPedidosMin"] as number,
      escalarTrasMin: raw["escalarTrasMin"] as number | null,
      escalarTrasIntentos: raw["escalarTrasIntentos"] as number | null,
    };
    try {
      await guardarConfigReparto(c.get("db"), organizationId, cfg);
    } catch (err) {
      return traducir(err);
    }
    logEvent(c, "info", "restaurantes_reparto_config_guardada", { actorUserId: c.get("userId"), organizationId });
    const r = await leerConfigReparto(c.get("db"), organizationId);
    return c.json({ disponible: r.disponible, ...r.config });
  });

  app.get(`${base}/repartidores-externos`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const r = await listarRepartidoresExternos(c.get("db"), c.get("organizationId"));
    return c.json(r);
  });

  app.post(`${base}/repartidores-externos`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    await assertAdminGeneral(deps, c);
    const organizationId = c.get("organizationId");
    const raw = await readJsonCapped<Record<string, unknown>>(c.req.raw, 2 * 1024);
    const id = raw["id"] === undefined || raw["id"] === null ? null : String(raw["id"]);
    if (id !== null && !UUID_RE.test(id)) throw Errors.validation("id inválido.");
    if (typeof raw["activo"] !== "boolean") throw Errors.validation("activo: se esperaba un booleano.");
    const proveedor = typeof raw["proveedor"] === "string" && raw["proveedor"].trim() ? raw["proveedor"].trim() : null;
    if (proveedor !== null && proveedor.length > 60) throw Errors.validation("proveedor: hasta 60 caracteres.");
    let guardado: string;
    try {
      guardado = await guardarRepartidorExterno(c.get("db"), organizationId, { id, nombre: nombreLimpio(raw["nombre"]), telefono: telefonoLimpio(raw["telefono"]), proveedor, activo: raw["activo"] });
    } catch (err) {
      return traducir(err);
    }
    logEvent(c, "info", "restaurantes_reparto_externo_guardado", { actorUserId: c.get("userId"), organizationId, alta: id === null });
    return c.json({ id: guardado }, id === null ? 201 : 200);
  });

  app.get(`${base}/pedidos/:orderId`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    try {
      const r = await leerRepartoPedido(c.get("db"), { organizationId: c.get("organizationId"), propertyId: c.req.param("propertyId"), orderId: orderIdDe(c.req.param("orderId")) });
      return c.json(r);
    } catch (err) {
      return traducir(err);
    }
  });

  app.post(`${base}/pedidos/:orderId/asignar`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const organizationId = c.get("organizationId");
    const ids = { organizationId, propertyId: c.req.param("propertyId"), orderId: orderIdDe(c.req.param("orderId")) };
    const raw = await readJsonCapped<Record<string, unknown>>(c.req.raw, 1024);
    const externo = raw["repartidorExternoId"];
    let repartidor: { readonly repartidorExternoId: string } | { readonly nombre: string; readonly telefono: string };
    if (externo !== undefined && externo !== null) {
      if (typeof externo !== "string" || !UUID_RE.test(externo)) throw Errors.validation("repartidorExternoId inválido.");
      repartidor = { repartidorExternoId: externo };
    } else {
      repartidor = { nombre: nombreLimpio(raw["nombre"]), telefono: telefonoLimpio(raw["telefono"]) };
    }
    try {
      const r = await asignarRepartidorExterno(c.get("db"), ids, repartidor);
      logEvent(c, "info", "restaurantes_reparto_asignado", { actorUserId: c.get("userId"), organizationId, orderId: ids.orderId, resultado: r.resultado });
      return c.json(r);
    } catch (err) {
      return traducir(err);
    }
  });

  app.delete(`${base}/pedidos/:orderId/asignacion`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const organizationId = c.get("organizationId");
    const ids = { organizationId, propertyId: c.req.param("propertyId"), orderId: orderIdDe(c.req.param("orderId")) };
    try {
      const liberado = await liberarRepartidorExterno(c.get("db"), ids);
      logEvent(c, "info", "restaurantes_reparto_liberado", { actorUserId: c.get("userId"), organizationId, orderId: ids.orderId, liberado });
      return c.json({ liberado });
    } catch (err) {
      return traducir(err);
    }
  });

  app.get(`${base}/metricas`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const dias = Number(c.req.query("dias") ?? "7");
    if (!Number.isInteger(dias) || dias < 1 || dias > 31) throw Errors.validation("dias: se esperaba un entero entre 1 y 31.");
    const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
    const r = await leerMetricasReparto(c.get("db"), { organizationId: c.get("organizationId"), propertyId: c.req.param("propertyId"), desde });
    return c.json({ ...r, dias });
  });

  app.get(`${base}/vigilancia`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    try {
      return c.json(await leerVigilanciaAgente(c.get("db"), c.get("organizationId")));
    } catch (err) {
      return traducir(err);
    }
  });

  return app;
}
