// Fase 5 restaurantes — back-office CORE: ficha de sucursal (ver diseño §1.2).
// Alcance por membership (no solo por organización), mismo criterio que
// admin-kpis.ts: un staff con `propertyIds` restringido nunca ve/edita una
// sucursal fuera de su alcance, aunque la ruta cuelgue de OTRA `:propertyId` de la
// misma organización que sí le pertenece.
//
// Deliberadamente NO expone "crear sucursal" ni "activar/desactivar sucursal": esos
// dos requieren escribir `core.property` (nombre/status), tabla compartida por
// TODAS las verticales cuyo GRANT de escritura hoy es exclusivo de `service_role`
// (ver migrations/007_admin_backoffice_grants_and_policies.sql, comentario de
// cabecera, para el detalle completo de por qué eso queda fuera de esta fase).
// (El alta y la activación tienen su propia ruta y sus funciones SQL: routes/alta-sucursal.ts.)
// `POST .../sucursales/:branchId/copiar-menu` da de alta en la sucursal los productos de otra de la misma organización.
// `PATCH .../sucursales/:branchId` edita SOLO lo que vive en
// `restaurantes.branch_detail` (teléfono/dirección/coordenadas/slug/orden).
import { Hono } from "hono";
import type { Context } from "hono";
import { authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import type { Branch } from "@atiende/domain-restaurantes";
import { assertAccion } from "./permisos-accion.ts";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { resolveEffectivePropertyIds } from "./admin-scope.ts";

function serializeBranch(b: Branch) {
  return { propertyId: b.propertyId, name: b.name, slug: b.slug, status: b.status, phone: b.phone, address: b.address, lat: b.lat, lng: b.lng };
}

function resumenSucursal(b: Branch, campos: readonly ("phone" | "address" | "lat" | "lng" | "slug")[]): string {
  return campos.map((k) => `${k}=${b[k] ?? "-"}`).join(" ").slice(0, 500);
}

interface BranchDetailBody {
  readonly phone?: unknown;
  readonly address?: unknown;
  readonly lat?: unknown;
  readonly lng?: unknown;
  readonly slug?: unknown;
  readonly displayOrder?: unknown;
}

function optionalNullableString(value: unknown, field: string, maxLength: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string" || value.length > maxLength) {
    throw Errors.validation(`${field}: se esperaba un texto de hasta ${maxLength} caracteres.`);
  }
  return value;
}

function optionalNullableCoordinate(value: unknown, field: "lat" | "lng"): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  // Latitud en [-90, 90] y longitud en [-180, 180]: antes la latitud aceptaba hasta 180, un punto que no existe.
  const limite = field === "lat" ? 90 : 180;
  if (typeof value !== "number" || !Number.isFinite(value) || value < -limite || value > limite) {
    throw Errors.validation(`${field}: se esperaba una coordenada numérica entre -${limite} y ${limite}, o null.`);
  }
  return value;
}

function optionalSlug(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 100) {
    throw Errors.validation("slug: solo minúsculas, dígitos y guiones.");
  }
  return value;
}

function optionalDisplayOrder(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000) {
    throw Errors.validation("displayOrder: se esperaba un entero >= 0.");
  }
  return value;
}

async function assertBranchInScope(deps: AppDeps, c: Context<CoreAuthHonoEnv>, organizationId: string, branchId: string): Promise<void> {
  const scope = await resolveEffectivePropertyIds(deps, c, organizationId, null);
  if (scope !== null && !scope.includes(branchId)) {
    throw Errors.forbidden("No tienes acceso a esta sucursal.");
  }
}

export function restaurantesAdminBranchesRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.use("/v1/restaurantes/:propertyId/admin/sucursales", authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use("/v1/restaurantes/:propertyId/admin/sucursales/*", authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  app.get("/v1/restaurantes/:propertyId/admin/sucursales", async (c) => {
    assertAccion(c, "sucursal.ver");
    const organizationId = c.get("organizationId");
    const repo = deps.restaurantesRepo(c.get("db"));
    const scope = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    const all = await repo.listBranchesForOrganizationAdmin(organizationId);
    const visible = scope === null ? all : all.filter((b) => scope.includes(b.propertyId));
    return c.json({ branches: visible.map(serializeBranch) });
  });

  app.get("/v1/restaurantes/:propertyId/admin/sucursales/:branchId", async (c) => {
    assertAccion(c, "sucursal.ver");
    const organizationId = c.get("organizationId");
    const branchId = c.req.param("branchId");
    await assertBranchInScope(deps, c, organizationId, branchId);
    const repo = deps.restaurantesRepo(c.get("db"));
    const branch = await repo.findBranchById(organizationId, branchId);
    if (!branch) throw Errors.notFound("Sucursal no encontrada.");
    return c.json({ branch: serializeBranch(branch) });
  });

  app.patch("/v1/restaurantes/:propertyId/admin/sucursales/:branchId", async (c) => {
    assertAccion(c, "sucursal.editar");
    const organizationId = c.get("organizationId");
    const branchId = c.req.param("branchId");
    await assertBranchInScope(deps, c, organizationId, branchId);
    const repo = deps.restaurantesRepo(c.get("db"));

    const raw = await readJsonCapped<BranchDetailBody>(c.req.raw, 8 * 1024);
    const patch = {
      phone: optionalNullableString(raw.phone, "phone", 40),
      address: optionalNullableString(raw.address, "address", 500),
      lat: optionalNullableCoordinate(raw.lat, "lat"),
      lng: optionalNullableCoordinate(raw.lng, "lng"),
      slug: optionalSlug(raw.slug),
      displayOrder: optionalDisplayOrder(raw.displayOrder),
    };
    // Un solo eje no ubica nada y la asignación por distancia lo descartaría: lat y lng se mandan juntas (ambas con valor o ambas null).
    if ((patch.lat === undefined) !== (patch.lng === undefined)) {
      throw Errors.validation("lat/lng: mándalas juntas.");
    }
    if (patch.lat !== undefined && patch.lng !== undefined && (patch.lat === null) !== (patch.lng === null)) {
      throw Errors.validation("lat/lng: mándalas las dos con valor o las dos en null.");
    }
    const antes = await repo.findBranchById(organizationId, branchId);
    const updated = await repo.updateBranchDetail(organizationId, branchId, patch);
    if (!updated) throw Errors.notFound("Sucursal no encontrada.");
    // PL-23 -- el cambio de datos de la sucursal queda en la bitacora con antes/despues de los campos que el body pidio cambiar
    // (best-effort con SAVEPOINT, ver `registrarAuditoria`).
    const campos = (["phone", "address", "lat", "lng", "slug"] as const).filter((k) => patch[k] !== undefined);
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "sucursal.actualizada",
      entityType: "configuracion",
      entityId: branchId,
      campo: (patch.displayOrder !== undefined ? [...campos, "displayOrder"] : campos).join(",").slice(0, 200) || null,
      antes: antes ? resumenSucursal(antes, campos) : null,
      despues: resumenSucursal(updated, campos),
    });
    logEvent(c, "info", "restaurantes_admin_sucursal_actualizada", { actorUserId: c.get("userId"), organizationId, branchId });
    return c.json({ branch: serializeBranch(updated) });
  });

  // Copiar el menú de otra sucursal (precio y disponibilidad). Es de owner/admin, como cualquier precio; nunca pisa lo que el destino ya tiene.
  app.post("/v1/restaurantes/:propertyId/admin/sucursales/:branchId/copiar-menu", async (c) => {
    assertAccion(c, "catalogo.precio");
    const organizationId = c.get("organizationId");
    const branchId = c.req.param("branchId");
    const { desde } = await readJsonCapped<{ readonly desde?: unknown }>(c.req.raw, 1024);
    if (typeof desde !== "string" || desde.length === 0 || desde.length > 100) throw Errors.validation("desde: indica de qué sucursal copiar el menú.");
    if (desde === branchId) throw Errors.validation("Elige una sucursal distinta.");
    await assertBranchInScope(deps, c, organizationId, branchId);
    await assertBranchInScope(deps, c, organizationId, desde);
    const repo = deps.restaurantesRepo(c.get("db"));
    const sucursales = await repo.listBranchesForOrganizationAdmin(organizationId);
    const origen = sucursales.find((b) => b.propertyId === desde);
    const destino = sucursales.find((b) => b.propertyId === branchId);
    if (!origen || !destino) throw Errors.notFound("Sucursal no encontrada.");
    const copiados = await repo.copiarMenuDeSucursal(organizationId, desde, branchId);
    if (copiados > 0) {
      await repo.registrarAuditoria({
        organizationId,
        actorUserId: c.get("userId"),
        action: "producto.menu_copiado_de_sucursal",
        entityType: "producto",
        entityId: branchId,
        campo: "menu",
        antes: null,
        despues: `${copiados} productos de ${origen.name} a ${destino.name}`.slice(0, 500),
      });
    }
    logEvent(c, "info", "restaurantes_admin_menu_copiado", { actorUserId: c.get("userId"), organizationId, origenId: desde, branchId, copiados });
    return c.json({ copiados });
  });

  return app;
}
