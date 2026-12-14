// Paginas «ops» del rediseno (migracion 116): Indicadores de operacion (`/reportes/operacion`), Solicitudes (`/reportes/solicitudes`) y Disponibilidad
// por sucursal (`/menu/disponibilidad`). Rutas de solo lectura salvo las metas; la edicion de la matriz usa los endpoints existentes del catalogo
// (`products/:id/branch-availability`, `autopiloto/agotado`), que ya validan permisos y dejan bitacora. La autoridad final son las funciones definer de
// la 116 (rol + alcance por sucursal, nunca otra organizacion); aqui se filtra antes por rol para responder 403 claros.
import { Hono } from "hono";
import type { Context } from "hono";
import { assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import {
  MANAGER_ROLES, OWNER_ROLES, ReportesOpsRechazadoError, STAFF_INVITE_ROLES, TIPOS_SOLICITUD, calcularIndicadores, errorDePeriodo, periodoAnterior, restarDias,
  validarMetasOperacion,
} from "@atiende/domain-restaurantes";
import type { MetasOperacion, ReportesOpsRepository, TipoSolicitud } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { assertAdminGeneral, parseBranchId, resolveEffectivePropertyIds } from "./admin-scope.ts";

const NO_DISPONIBLE = "No disponible aún: falta aplicar la actualización de base de datos 116 (indicadores, solicitudes y disponibilidad).";
const DIAS_POR_OMISION = 7;
const SOLICITUDES_LIMITE_OMISION = 200;
const SOLICITUDES_LIMITE_MAX = 500;

function repoOps(deps: AppDeps, c: Context<CoreAuthHonoEnv>): ReportesOpsRepository {
  if (!deps.reportesOpsRepo) throw Errors.serviceUnavailable("Los indicadores y reportes de operación no están disponibles en este despliegue.");
  return deps.reportesOpsRepo(c.get("db"));
}

async function conRechazos<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ReportesOpsRechazadoError) {
      throw err.motivo === "sin_acceso" ? Errors.forbidden("No tienes acceso a esa organización o sucursal.") : Errors.validation(err.message);
    }
    throw err;
  }
}

/** Hoy (YYYY-MM-DD) en la zona dada; zona invalida -> la de la plataforma. */
export function hoyEnZona(zona: string, ahora: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
  }
}

function texto(n: number | null): string {
  return n === null ? "sin meta" : `${n}%`;
}
function textoMetas(m: MetasOperacion): string {
  return `cancelación: ${texto(m.metaCancelacionPct)}; quejas: ${texto(m.metaQuejaPct)}; demoras: ${texto(m.metaDemoraPct)}`;
}

function fechaOpcional(raw: string | undefined, campo: string): string | null {
  if (raw === undefined || raw === "") return null;
  if (errorDePeriodo(raw, raw) !== null) throw Errors.validation(`${campo} debe ser una fecha YYYY-MM-DD.`);
  return raw;
}

export function restaurantesReportesOpsRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const base = "/v1/restaurantes/:propertyId/admin";
  for (const ruta of [`${base}/kpis/operacion`, `${base}/kpis/operacion/metas`, `${base}/solicitudes`, `${base}/catalogo/matriz`]) {
    app.use(ruta, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  }

  // Indicadores de operacion del periodo contra el periodo anterior de igual duracion. Owner/admin; el admin acotado ve solo sus sucursales.
  app.get(`${base}/kpis/operacion`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const repo = repoOps(deps, c);
    const organizationId = c.get("organizationId");
    const branchId = parseBranchId(c.req.query("branchId"));
    const propertyIds = await resolveEffectivePropertyIds(deps, c, organizationId, branchId);

    let desde = c.req.query("desde") ?? "";
    let hasta = c.req.query("hasta") ?? "";
    if (desde === "" || hasta === "") {
      if (desde !== "" || hasta !== "") throw Errors.validation("Envía desde y hasta juntos, o ninguno (últimos 7 días).");
      const { zonaHoraria } = await deps.restaurantesRepo(c.get("db")).findBranchZonaHoraria(branchId ?? c.req.param("propertyId") ?? "");
      hasta = hoyEnZona(zonaHoraria ?? "America/Mexico_City");
      desde = restarDias(hasta, DIAS_POR_OMISION - 1);
    }
    const motivo = errorDePeriodo(desde, hasta);
    if (motivo) throw Errors.validation(motivo);
    const anterior = periodoAnterior(desde, hasta);

    const actual = await conRechazos(() => repo.indicadores(organizationId, propertyIds, desde, hasta));
    if (!actual.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE });
    const previo = await conRechazos(() => repo.indicadores(organizationId, propertyIds, anterior.desde, anterior.hasta));
    const metas = await repo.leerMetas(organizationId);
    const resultado = calcularIndicadores(actual.valor, previo.disponible ? previo.valor : actual.valor, metas.disponible ? metas.valor : null);
    return c.json({
      disponible: true,
      periodo: { desde, hasta },
      anterior,
      zonaHoraria: actual.valor.zonaHoraria,
      ...resultado,
      metas: metas.disponible ? metas.valor : null,
      puedeEditarMetas: metas.disponible && c.get("verticalRole") === "owner",
    });
  });

  // Metas de toda la organizacion: solo el dueno. Deja bitacora con antes/despues.
  app.put(`${base}/kpis/operacion/metas`, async (c) => {
    assertVerticalRole(c, OWNER_ROLES);
    await assertAdminGeneral(deps, c);
    const repo = repoOps(deps, c);
    const cuerpo = await readJsonCapped<unknown>(c.req.raw, 1024);
    let metas: MetasOperacion;
    try {
      metas = validarMetasOperacion(cuerpo);
    } catch (err) {
      throw Errors.validation(err instanceof Error ? err.message : "Metas inválidas.");
    }
    const organizationId = c.get("organizationId");
    const actorUserId = c.get("userId");
    const antes = await repo.leerMetas(organizationId);
    const guardado = await conRechazos(() => repo.guardarMetas(organizationId, actorUserId, metas));
    if (!guardado.disponible) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    logEvent(c, "info", "restaurantes_admin_metas_operacion_actualizadas", { actorUserId, organizationId });
    await deps.restaurantesRepo(c.get("db")).registrarAuditoria({
      organizationId,
      actorUserId,
      action: "configuracion.metas_operacion_actualizadas",
      entityType: "configuracion",
      entityId: organizationId,
      campo: "metas_operacion",
      antes: antes.disponible ? textoMetas(antes.valor) : null,
      despues: textoMetas(guardado.valor),
    });
    return c.json({ metas: guardado.valor });
  });

  // Solicitudes: importaciones, cierres y exportaciones de toda la organizacion. Owner/admin de alcance general.
  app.get(`${base}/solicitudes`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    await assertAdminGeneral(deps, c);
    const repo = repoOps(deps, c);
    const tipoRaw = c.req.query("tipo");
    let tipo: TipoSolicitud | null = null;
    if (tipoRaw !== undefined && tipoRaw !== "") {
      if (!(TIPOS_SOLICITUD as readonly string[]).includes(tipoRaw)) throw Errors.validation(`tipo: se esperaba uno de ${TIPOS_SOLICITUD.join("|")}.`);
      tipo = tipoRaw as TipoSolicitud;
    }
    const desde = fechaOpcional(c.req.query("desde"), "desde");
    const hasta = fechaOpcional(c.req.query("hasta"), "hasta");
    if (desde && hasta && desde > hasta) throw Errors.validation("desde no puede ser posterior a hasta.");
    const limiteRaw = c.req.query("limite");
    const limite = limiteRaw === undefined || limiteRaw === "" ? SOLICITUDES_LIMITE_OMISION : Number(limiteRaw);
    if (!Number.isInteger(limite) || limite < 1 || limite > SOLICITUDES_LIMITE_MAX) throw Errors.validation(`limite debe ser un entero entre 1 y ${SOLICITUDES_LIMITE_MAX}.`);
    const lectura = await conRechazos(() => repo.solicitudes(c.get("organizationId"), { tipo, desde, hasta, limite }));
    if (!lectura.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE, items: [] });
    return c.json({ disponible: true, items: lectura.valor, limite });
  });

  // Matriz producto x sucursal de la organizacion. Owner/admin/staff de alcance general; solo owner/admin la editan (en la pantalla).
  app.get(`${base}/catalogo/matriz`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    await assertAdminGeneral(deps, c);
    const repo = repoOps(deps, c);
    const lectura = await conRechazos(() => repo.matriz(c.get("organizationId")));
    if (!lectura.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE });
    const rol = c.get("verticalRole");
    return c.json({ disponible: true, ...lectura.valor, puedeEditar: rol === "owner" || rol === "admin" });
  });

  return app;
}
