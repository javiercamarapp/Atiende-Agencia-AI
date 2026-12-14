// Costo de envio por distancia (migracion 115) desde el panel:
//   - Tarifa por sucursal (configuracion de la sucursal, «Envío a domicilio»): base, km incluidos, precio por km adicional, recargo por lluvia y
//     km maximo. Leer y escribir es de owner/admin (accion `sucursal.editar`, PL-23), igual que la policy de branch_detail de la 065, que es la
//     autoridad: un rol que no la pasa actualiza 0 filas y aqui recibe 403. Sin tarifa (todo null) la sucursal no cobra envio.
//   - Interruptor «Lluvia» de la sucursal (Operacion › En vivo): owner/admin/staff con alcance a la sucursal (MANAGER_ROLES; la base exige lo
//     mismo en restaurantes.lluvia_cambiar). Cada cambio deja quien y cuando, entra a la bitacora y avisa al equipo (notificacion in-app).
//
// Alcance: un staff/admin acotado a una sucursal nunca toca otra aunque la ruta cuelgue de su `:propertyId` (`resolveEffectivePropertyIds`).
// Base sin migrar: las lecturas responden `disponible: false` (vacio honesto) y las escrituras 503, nunca 500.
import { Hono } from "hono";
import type { Context } from "hono";
import { authMiddleware, assertVerticalRole, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { MANAGER_ROLES, RestaurantesConfigUnavailableError, tabuladorEnvio, tarifaEnvioValida } from "@atiende/domain-restaurantes";
import type { TarifaEnvio } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { assertAccion } from "./permisos-accion.ts";
import { resolveEffectivePropertyIds } from "./admin-scope.ts";

const MAX_MONTO = 100_000;
const MAX_KM = 1_000;

interface TarifaBody {
  readonly tarifa?: unknown;
}

interface LluviaBody {
  readonly lloviendo?: unknown;
}

function numero(value: unknown, campo: string, max: number, opcional: boolean): number | null {
  if ((value === null || value === undefined || value === "") && opcional) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    throw Errors.validation(`${campo}: debe ser un número entre 0 y ${max}.`);
  }
  return Math.round(value * 100) / 100;
}

/** `null` = quitar la tarifa (la sucursal deja de cobrar envio). Valida cada campo y la tarifa completa (mismo criterio que el CHECK de la 115). */
export function parseTarifaEnvio(raw: unknown): TarifaEnvio | null {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw Errors.validation("tarifa: se esperaba un objeto o null.");
  const r = raw as Record<string, unknown>;
  const tarifa: TarifaEnvio = {
    base: numero(r.base, "base", MAX_MONTO, false)!,
    kmIncluidos: numero(r.kmIncluidos, "kmIncluidos", MAX_KM, false)!,
    precioKmAdicional: numero(r.precioKmAdicional, "precioKmAdicional", MAX_MONTO, false)!,
    recargoLluvia: numero(r.recargoLluvia, "recargoLluvia", MAX_MONTO, true),
    kmMaximo: numero(r.kmMaximo, "kmMaximo", MAX_KM, true),
  };
  if (tarifa.kmMaximo !== null && tarifa.kmMaximo <= 0) throw Errors.validation("kmMaximo: debe ser mayor que 0, o vacío para no tener tope.");
  if (tarifa.kmMaximo !== null && tarifa.kmMaximo < tarifa.kmIncluidos) throw Errors.validation("kmMaximo: no puede ser menor que los km incluidos.");
  if (!tarifaEnvioValida(tarifa)) throw Errors.validation("tarifa: valores inválidos.");
  return tarifa;
}

function asUnavailable(err: unknown): never {
  if (err instanceof RestaurantesConfigUnavailableError) throw Errors.serviceUnavailable("El costo de envío no está disponible aún: requiere la migración 115 en la base.");
  throw err;
}

export function restaurantesAdminEnvioRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  const tarifaPath = "/v1/restaurantes/:propertyId/admin/config/sucursales/:branchId/envio";
  const lluviaPath = "/v1/restaurantes/:propertyId/operacion/lluvia";
  for (const path of [tarifaPath, lluviaPath]) {
    app.use(path, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  }

  /** La sucursal debe existir en ESTA organizacion y estar dentro del alcance del usuario. */
  async function resolveBranch(c: Context<CoreAuthHonoEnv>, branchId: string) {
    const organizationId = c.get("organizationId");
    const scope = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    if (scope !== null && !scope.includes(branchId)) throw Errors.forbidden("No tienes acceso a esta sucursal.");
    const repo = deps.restaurantesRepo(c.get("db"));
    const branch = await repo.findBranchById(organizationId, branchId);
    if (!branch) throw Errors.notFound("Sucursal no encontrada.");
    return { organizationId, branch, repo };
  }

  // ---- tarifa por sucursal (owner/admin) ----
  app.get(tarifaPath, async (c) => {
    assertAccion(c, "sucursal.editar");
    const { organizationId, branch, repo } = await resolveBranch(c, c.req.param("branchId") ?? "");
    const config = repo.findConfigEnvio ? await repo.findConfigEnvio(organizationId, branch.propertyId) : null;
    if (!config) return c.json({ disponible: false, tarifa: null, tabulador: [] });
    return c.json({ disponible: true, tarifa: config.tarifa, tabulador: config.tarifa ? tabuladorEnvio(config.tarifa) : [] });
  });

  app.put(tarifaPath, async (c) => {
    assertAccion(c, "sucursal.editar");
    const { organizationId, branch, repo } = await resolveBranch(c, c.req.param("branchId") ?? "");
    const raw = await readJsonCapped<TarifaBody>(c.req.raw, 4 * 1024);
    if (!("tarifa" in (raw ?? {}))) throw Errors.validation("tarifa: requerida (un objeto, o null para quitarla).");
    const tarifa = parseTarifaEnvio(raw.tarifa);
    if (!repo.findConfigEnvio || !repo.guardarTarifaEnvio) return asUnavailable(new RestaurantesConfigUnavailableError());
    const anterior = await repo.findConfigEnvio(organizationId, branch.propertyId);
    let guardada: boolean;
    try {
      guardada = await repo.guardarTarifaEnvio(organizationId, branch.propertyId, tarifa);
    } catch (err) {
      return asUnavailable(err);
    }
    if (!guardada) throw Errors.forbidden("Solo el dueño o un administrador de esta sucursal puede cambiar la tarifa de envío.");
    logEvent(c, "info", "restaurantes_admin_tarifa_envio_actualizada", { actorUserId: c.get("userId"), organizationId, branchId: branch.propertyId, conTarifa: tarifa !== null });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "configuracion.tarifa_envio_actualizada",
      entityType: "configuracion",
      entityId: branch.propertyId,
      campo: "tarifa_envio",
      antes: JSON.stringify(anterior?.tarifa ?? null),
      despues: JSON.stringify(tarifa),
    });
    return c.json({ disponible: true, tarifa, tabulador: tarifa ? tabuladorEnvio(tarifa) : [] });
  });

  // ---- interruptor de lluvia de la sucursal (owner/admin/staff) ----
  app.get(lluviaPath, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const { organizationId, branch, repo } = await resolveBranch(c, c.req.param("propertyId") ?? "");
    const config = repo.findConfigEnvio ? await repo.findConfigEnvio(organizationId, branch.propertyId) : null;
    if (!config) return c.json({ disponible: false, lloviendo: false, cambiadaAt: null, recargoLluvia: null, conTarifa: false });
    return c.json({ disponible: true, lloviendo: config.lloviendo, cambiadaAt: config.lluviaCambiadaAt, recargoLluvia: config.tarifa?.recargoLluvia ?? null, conTarifa: config.tarifa !== null });
  });

  app.put(lluviaPath, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const { organizationId, branch, repo } = await resolveBranch(c, c.req.param("propertyId") ?? "");
    const raw = await readJsonCapped<LluviaBody>(c.req.raw, 1024);
    if (typeof raw?.lloviendo !== "boolean") throw Errors.validation("lloviendo: debe ser true o false.");
    if (!repo.cambiarLluvia) return asUnavailable(new RestaurantesConfigUnavailableError());
    const anterior = repo.findConfigEnvio ? await repo.findConfigEnvio(organizationId, branch.propertyId) : null;
    let estado;
    try {
      estado = await repo.cambiarLluvia(organizationId, branch.propertyId, raw.lloviendo);
    } catch (err) {
      return asUnavailable(err);
    }
    logEvent(c, "info", "restaurantes_operacion_lluvia_cambiada", { actorUserId: c.get("userId"), organizationId, branchId: branch.propertyId, lloviendo: estado.lloviendo });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "operacion.lluvia_cambiada",
      entityType: "configuracion",
      entityId: branch.propertyId,
      campo: "lluvia",
      antes: JSON.stringify(anterior ? anterior.lloviendo : null),
      despues: JSON.stringify(estado.lloviendo),
    });
    return c.json({ disponible: true, lloviendo: estado.lloviendo, cambiadaAt: estado.cambiadaAt, recargoLluvia: anterior?.tarifa?.recargoLluvia ?? null, conTarifa: (anterior?.tarifa ?? null) !== null });
  });

  return app;
}
