// Cobros y conciliacion (N4, migracion 117), solo owner/admin (`cfo.ver` para leer, `cfo.importar_sr` para importar):
//   GET  /v1/restaurantes/:propertyId/admin/cobros?desde&hasta&alcance=sucursal|cuenta     cobros por dia, sucursal y metodo + cierre, SoftRestaurant y plataformas
//   GET  /v1/restaurantes/:propertyId/admin/cobros/liquidaciones                         lotes importados (los 50 mas recientes)
//   POST /v1/restaurantes/:propertyId/admin/cobros/liquidaciones/vista-previa            lee el CSV y muestra organizacion y sucursal destino; NO escribe
//   POST /v1/restaurantes/:propertyId/admin/cobros/liquidaciones                         importa (idempotente por huella del contenido)
// Las liquidaciones de Uber Eats, Rappi y DiDi se importan A MANO (no hay integracion por API). El CSV se lee aqui y solo viajan a la base los
// campos mapeados (fecha, codigo de pedido y montos): ningun dato personal del cliente de la plataforma. La organizacion destino es la de la
// sesion; el cuerpo trae su slug y si no coincide se rechaza (403): un archivo nunca cae en otra cuenta. La base vuelve a validar todo (definer + RLS).
// Base sin la 117: lecturas 200 `disponible: false`, escrituras 503. 22023 -> 400, 42501 -> 403.
import { createHash } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { CobrosRechazadoError, PLATAFORMAS, armarResumenCobros, leerCsv, mapearLiquidacion, sugerirMapeo, CAMPOS_LIQUIDACION } from "@atiende/domain-restaurantes";
import type { CobrosRepository, MapeoLiquidacion, Plataforma } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { assertAccion } from "./permisos-accion.ts";
import { resolveEffectivePropertyIds } from "./admin-scope.ts";

const NO_DISPONIBLE = "Cobros y conciliación todavía no están disponibles en esta base de datos (falta aplicar la migración 117).";
const SIN_ACCESO = "No tienes acceso a esta sucursal.";
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Un CSV de liquidacion de un mes completo pesa unos cientos de KB; el tope deja margen sin abrir la puerta a cuerpos enormes. */
export const COBROS_CUERPO_MAX_BYTES = 3 * 1024 * 1024;
const RANGO_POR_OMISION_DIAS = 7;

function repoCobros(deps: AppDeps, c: Context<CoreAuthHonoEnv>): CobrosRepository {
  if (!deps.cobrosRepo) throw Errors.serviceUnavailable("Cobros y conciliación no están disponibles en este despliegue.");
  return deps.cobrosRepo(c.get("db"));
}

async function protegido<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof CobrosRechazadoError) throw err.motivo === "sin_acceso" ? Errors.forbidden(SIN_ACCESO) : Errors.validation(err.message);
    throw err;
  }
}

function fechaLocal(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** desde/hasta AAAA-MM-DD (por omision los ultimos 7 dias), hasta >= desde y a lo mucho 400 dias. Exportada para pruebas. */
export function leerRango(desdeRaw: string | undefined, hastaRaw: string | undefined, ahoraMs: number): { desde: string; hasta: string } {
  const hasta = hastaRaw && hastaRaw !== "" ? hastaRaw : fechaLocal(ahoraMs);
  const desde = desdeRaw && desdeRaw !== "" ? desdeRaw : fechaLocal(Date.parse(`${hasta}T00:00:00Z`) - (RANGO_POR_OMISION_DIAS - 1) * 86400000);
  for (const [campo, v] of [["desde", desde], ["hasta", hasta]] as const) {
    if (!FECHA_RE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw Errors.validation(`${campo} debe ser una fecha AAAA-MM-DD.`);
  }
  const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000 + 1;
  if (dias < 1) throw Errors.validation("desde debe ser anterior o igual a hasta.");
  if (dias > 400) throw Errors.validation("El rango máximo es de 400 días.");
  return { desde, hasta };
}

interface CuerpoLiquidacion {
  readonly orgSlug: string;
  readonly propertyId: string;
  readonly plataforma: Plataforma;
  readonly archivoNombre: string;
  readonly contenido: string;
  readonly mapeo: MapeoLiquidacion | null;
}

const CAMPOS_CUERPO = new Set(["orgSlug", "propertyId", "plataforma", "archivoNombre", "contenido", "mapeo"]);

/** Valida el cuerpo de vista previa / importacion. Exportada para pruebas. */
export function leerCuerpoLiquidacion(raw: unknown): CuerpoLiquidacion {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Errors.validation("Se esperaba un objeto { orgSlug, propertyId, plataforma, archivoNombre, contenido }.");
  const b = raw as Record<string, unknown>;
  const extra = Object.keys(b).find((k) => !CAMPOS_CUERPO.has(k));
  if (extra) throw Errors.validation(`Campo no admitido: ${extra}.`);
  if (typeof b.orgSlug !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(b.orgSlug)) throw Errors.validation("orgSlug inválido.");
  if (typeof b.propertyId !== "string" || !UUID_RE.test(b.propertyId)) throw Errors.validation("propertyId debe ser un UUID.");
  if (typeof b.plataforma !== "string" || !(PLATAFORMAS as readonly string[]).includes(b.plataforma)) throw Errors.validation("plataforma debe ser uber_eats, rappi o didi.");
  if (typeof b.archivoNombre !== "string" || b.archivoNombre.length < 1 || b.archivoNombre.length > 120 || [...b.archivoNombre].some((ch) => ch === '/' || ch === '\\' || ch.charCodeAt(0) < 32)) {
    throw Errors.validation("archivoNombre inválido (1 a 120 caracteres, sin ruta).");
  }
  if (typeof b.contenido !== "string" || b.contenido.trim() === "") throw Errors.validation("El archivo está vacío.");
  let mapeo: MapeoLiquidacion | null = null;
  if (b.mapeo !== undefined && b.mapeo !== null) {
    if (typeof b.mapeo !== "object" || Array.isArray(b.mapeo)) throw Errors.validation("mapeo debe ser un objeto campo -> columna.");
    const m: MapeoLiquidacion = {};
    for (const [k, v] of Object.entries(b.mapeo as Record<string, unknown>)) {
      if (!(CAMPOS_LIQUIDACION as readonly string[]).includes(k)) throw Errors.validation(`Campo de mapeo no admitido: ${k}.`);
      if (v === null || v === "") continue;
      if (typeof v !== "string" || v.length > 200) throw Errors.validation(`La columna de ${k} es inválida.`);
      m[k as keyof MapeoLiquidacion] = v;
    }
    mapeo = m;
  }
  return { orgSlug: b.orgSlug, propertyId: b.propertyId, plataforma: b.plataforma as Plataforma, archivoNombre: b.archivoNombre, contenido: b.contenido, mapeo };
}

export function restaurantesAdminCobrosRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const base = "/v1/restaurantes/:propertyId/admin/cobros";
  for (const path of [base, `${base}/liquidaciones`, `${base}/liquidaciones/vista-previa`]) {
    app.use(path, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  }

  /** Sucursales que este actor puede ver, con nombre (para la tabla y el destino de la importacion). */
  async function sucursalesPermitidas(c: Context<CoreAuthHonoEnv>) {
    const organizationId = c.get("organizationId");
    const alcance = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    const ramas = await deps.restaurantesRepo(c.get("db")).listBranchesForOrganizationAdmin(organizationId);
    return { alcance, ramas: ramas.filter((b) => alcance === null || alcance.includes(b.propertyId)).map((b) => ({ propertyId: b.propertyId, nombre: b.name })) };
  }

  app.get(base, async (c) => {
    assertAccion(c, "cfo.ver");
    const rango = leerRango(c.req.query("desde"), c.req.query("hasta"), Date.now());
    const alcanceRaw = c.req.query("alcance") ?? "sucursal";
    if (alcanceRaw !== "sucursal" && alcanceRaw !== "cuenta") throw Errors.validation("alcance debe ser sucursal o cuenta.");
    const { alcance, ramas } = await sucursalesPermitidas(c);
    const ids = alcanceRaw === "sucursal" ? [c.req.param("propertyId")] : alcance;
    const lectura = await protegido(() => repoCobros(deps, c).leer(c.get("organizationId"), ids, rango.desde, rango.hasta));
    if (!lectura.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE, desde: rango.desde, hasta: rango.hasta });
    return c.json({ disponible: true, alcance: alcanceRaw, sucursales: ramas, ...armarResumenCobros(lectura.valor, rango.desde, rango.hasta) });
  });

  app.get(`${base}/liquidaciones`, async (c) => {
    assertAccion(c, "cfo.ver");
    const { alcance } = await sucursalesPermitidas(c);
    const lotes = await protegido(() => repoCobros(deps, c).listarLotes(c.get("organizationId"), alcance, 50));
    if (!lotes.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE });
    return c.json({ disponible: true, lotes: lotes.valor });
  });

  /** Destino (organizacion de la sesion + sucursal del alcance) y lectura del CSV, comun a vista previa e importacion. */
  async function preparar(c: Context<CoreAuthHonoEnv>) {
    const cuerpo = leerCuerpoLiquidacion(await readJsonCapped<unknown>(c.req.raw, COBROS_CUERPO_MAX_BYTES));
    const organizationId = c.get("organizationId");
    const org = await deps.restaurantesRepo(c.get("db")).findOrganizationBySlug(cuerpo.orgSlug);
    if (!org || org.id !== organizationId) throw Errors.forbidden("El archivo solo se puede importar en la organización de tu sesión.");
    const { ramas } = await sucursalesPermitidas(c);
    const sucursal = ramas.find((r) => r.propertyId === cuerpo.propertyId);
    if (!sucursal) throw Errors.forbidden(SIN_ACCESO);
    const tabla = leerCsv(cuerpo.contenido);
    const mapeo = cuerpo.mapeo ?? sugerirMapeo(tabla.encabezados);
    const resultado = mapearLiquidacion(tabla, mapeo);
    return { cuerpo, organizacion: { id: org.id, nombre: org.name, slug: org.slug }, sucursal, tabla, mapeo, resultado };
  }

  const huellaDe = (propertyId: string, plataforma: string, renglones: unknown): string =>
    createHash("sha256").update(JSON.stringify({ propertyId, plataforma, renglones })).digest("hex");

  app.post(`${base}/liquidaciones/vista-previa`, async (c) => {
    assertAccion(c, "cfo.importar_sr");
    const p = await preparar(c);
    const comun = { organizacion: p.organizacion, sucursal: p.sucursal, plataforma: p.cuerpo.plataforma, encabezados: p.tabla.encabezados, mapeo: p.mapeo, escribio: false };
    if (!p.resultado.ok) return c.json({ ok: false, motivo: p.resultado.motivo, mensaje: p.resultado.mensaje, ...comun }, 422);
    const r = p.resultado;
    return c.json({
      ok: true,
      ...comun,
      aceptados: r.renglones.length,
      rechazados: r.rechazados,
      errores: r.errores,
      periodoDesde: r.periodoDesde,
      periodoHasta: r.periodoHasta,
      totales: r.totales,
      muestra: r.renglones.slice(0, 10),
      huella: huellaDe(p.sucursal.propertyId, p.cuerpo.plataforma, r.renglones),
    });
  });

  app.post(`${base}/liquidaciones`, async (c) => {
    assertAccion(c, "cfo.importar_sr");
    const p = await preparar(c);
    if (!p.resultado.ok) return c.json({ ok: false, motivo: p.resultado.motivo, mensaje: p.resultado.mensaje, escribio: false }, 422);
    const r = p.resultado;
    if (r.renglones.length === 0) return c.json({ ok: false, motivo: "sin_renglones_validos", mensaje: "Ningún renglón del archivo es válido; no se importó nada.", errores: r.errores, escribio: false }, 422);
    const huella = huellaDe(p.sucursal.propertyId, p.cuerpo.plataforma, r.renglones);
    const lote = await protegido(() =>
      repoCobros(deps, c).importar({
        organizationId: p.organizacion.id,
        propertyId: p.sucursal.propertyId,
        plataforma: p.cuerpo.plataforma,
        archivoNombre: p.cuerpo.archivoNombre,
        huella,
        renglones: r.renglones,
      }),
    );
    if (!lote) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    logEvent(c, "info", "restaurantes_cobros_liquidacion_importada", {
      actorUserId: c.get("userId"),
      organizationId: p.organizacion.id,
      propertyId: p.sucursal.propertyId,
      plataforma: p.cuerpo.plataforma,
      creado: lote.creado,
      filas: lote.filas,
      rechazados: r.rechazados,
    });
    return c.json({ ok: true, ...lote, rechazados: r.rechazados, errores: r.errores, organizacion: p.organizacion, sucursal: p.sucursal }, lote.creado ? 201 : 200);
  });

  return app;
}
