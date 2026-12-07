// POS Xetux por «OrderHub · Xpedidos» -- rutas de STAFF para configurar una sucursal, importar el catalogo del POS, revisar el
// mapeo producto -> id del POS y ver la bitacora de envios. El envio en si NO vive aqui: es otro proveedor de la salida de comandas
// existente (softrestaurant-wiring.ts / softrestaurant-dispatch.ts).
//
//   GET  /v1/restaurantes/:propertyId/admin/pos/orderhub/sucursales/:branchId
//        -> owner/admin. Configuracion SIN secreto (nunca el token; de la llave de Xpedidos solo su terminacion).
//   PUT  .../sucursales/:branchId   { branchCode, keyXpedidos?, token?, payformIds: { efectivo, tarjeta }, activa }
//        -> owner/admin. `token`/`keyXpedidos` ausentes = conservar los guardados. El token se cifra antes de tocar la base.
//           Activar sin configuracion completa: 409. Bitacora de auditoria (sin el secreto).
//   POST .../sucursales/:branchId/catalogo/importar
//        -> owner/admin. Lee getItemsCatalog con el token de la sucursal, empareja por nombre exacto y deja lo demas `por_revisar`.
//   GET  .../sucursales/:branchId/mapa            -> owner/admin/staff con acceso a la sucursal.
//   PUT  .../sucursales/:branchId/mapa   { filas: [{ productId, variante?, posItemId|null, posNombre? }] }  -> owner/admin (revision manual).
//   GET  .../sucursales/:branchId/envios?orderId=&limit=   -> owner/admin/staff. Bitacora de envios (estado, HTTP, logId, id del POS).
//
// Sin POS_CREDENTIALS_KEY (`deps.posOrderHub` ausente): 503 «no disponible aun». Base sin la migracion 108: lecturas con
// `disponible: false` y escrituras 503; nunca un 500.
import { Hono } from "hono";
import type { Context } from "hono";
import { authMiddleware, assertVerticalRole, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { MANAGER_ROLES, STAFF_INVITE_ROLES, UUID_PATTERN } from "@atiende/domain-restaurantes";
import { emparejarCatalogoPos, type EntradaMapaOrderHub } from "@atiende/domain-restaurantes/softrestaurant";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import type { PosOrderHubDeps } from "../../../pos-orderhub/index.ts";
import { resolveEffectivePropertyIds } from "./admin-scope.ts";

const BRANCH_CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const KEY_XPEDIDOS_RE = /^[A-Za-z0-9_-]{1,100}$/;
const TOKEN_RE = /^[\x21-\x7e]{8,4096}$/;
const VARIANTE_RE = /^[a-z0-9:_-]{0,40}$/;
const FILAS_MAX = 500;
const LISTA_RESPUESTA_MAX = 500;
const MIGRACION_FALTANTE = "Esta funcion requiere la migracion 108 de restaurantes, aun no aplicada en esta base.";
const SIN_LLAVE = "OrderHub no disponible aun: requiere configurar POS_CREDENTIALS_KEY en la API.";

function sqlstate(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

function enteroPositivoONull(v: unknown, campo: string): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0 || v > 2_147_483_647) throw Errors.validation(`${campo}: se esperaba un entero positivo.`);
  return v;
}

export function restaurantesAdminPosOrderHubRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const prefix = "/v1/restaurantes/:propertyId/admin/pos/orderhub";
  const base = `${prefix}/sucursales/:branchId`;
  app.use(`${prefix}/*`, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  function exigir(): PosOrderHubDeps {
    if (!deps.posOrderHub) throw Errors.serviceUnavailable(SIN_LLAVE);
    return deps.posOrderHub;
  }

  async function sucursal(c: Context<CoreAuthHonoEnv>) {
    const organizationId = c.get("organizationId");
    const branchId = c.req.param("branchId") ?? "";
    if (!UUID_PATTERN.test(branchId)) throw Errors.validation("branchId: se esperaba un UUID.");
    const scope = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    if (scope !== null && !scope.includes(branchId)) throw Errors.forbidden("No tienes acceso a esta sucursal.");
    const repo = deps.restaurantesRepo(c.get("db"));
    const branch = await repo.findBranchById(organizationId, branchId);
    if (!branch) throw Errors.notFound("Sucursal no encontrada.");
    return { organizationId, branchId: branch.propertyId, repo };
  }

  app.get(base, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const oh = exigir();
    const { organizationId, branchId } = await sucursal(c);
    const r = await oh.storeFor(c.get("db")).leerSucursal(organizationId, branchId);
    c.header("Cache-Control", "no-store");
    return c.json(r.disponible ? { disponible: true, config: r.config } : { disponible: false, config: null });
  });

  app.put(base, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const oh = exigir();
    const { organizationId, branchId, repo } = await sucursal(c);
    const raw = (await readJsonCapped(c.req.raw)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") throw Errors.validation("Se esperaba un objeto JSON.");
    if (typeof raw.branchCode !== "string" || !BRANCH_CODE_RE.test(raw.branchCode)) throw Errors.validation("branchCode: letras, digitos, guion o guion bajo (1 a 40).");
    if (raw.keyXpedidos !== undefined && raw.keyXpedidos !== null && (typeof raw.keyXpedidos !== "string" || !KEY_XPEDIDOS_RE.test(raw.keyXpedidos))) throw Errors.validation("keyXpedidos: formato invalido.");
    if (raw.token !== undefined && raw.token !== null && (typeof raw.token !== "string" || !TOKEN_RE.test(raw.token))) throw Errors.validation("token: formato invalido (8 a 4096 caracteres, sin espacios).");
    if (typeof raw.activa !== "boolean") throw Errors.validation("activa: se esperaba true o false.");
    const payform = (raw.payformIds ?? {}) as Record<string, unknown>;
    if (typeof payform !== "object" || payform === null) throw Errors.validation("payformIds: se esperaba { efectivo, tarjeta }.");
    const payformEfectivo = enteroPositivoONull(payform.efectivo, "payformIds.efectivo");
    const payformTarjeta = enteroPositivoONull(payform.tarjeta, "payformIds.tarjeta");
    const token = typeof raw.token === "string" ? raw.token : null;

    const store = oh.storeFor(c.get("db"));
    const antes = await store.leerSucursal(organizationId, branchId);
    if (!antes.disponible) throw Errors.serviceUnavailable(MIGRACION_FALTANTE);
    let guardado;
    try {
      guardado = await store.guardarSucursal(organizationId, branchId, {
        branchCode: raw.branchCode,
        keyXpedidos: typeof raw.keyXpedidos === "string" ? raw.keyXpedidos : null,
        tokenCifrado: token ? oh.cifrarToken(token, organizationId, branchId) : null,
        payformEfectivo,
        payformTarjeta,
        activa: raw.activa,
      });
    } catch (err) {
      if (sqlstate(err) === "23514") throw Errors.conflict("No se puede activar: faltan el token, el branch_code, la llave de Xpedidos o los ids de forma de pago.");
      if (sqlstate(err) === "42501") throw Errors.forbidden("Solo el dueño o un administrador con acceso a la sucursal puede configurar el POS.");
      throw err;
    }
    if (!guardado.disponible) throw Errors.serviceUnavailable(MIGRACION_FALTANTE);

    logEvent(c, "info", "restaurantes_pos_orderhub_config", { actorUserId: c.get("userId"), organizationId, branchId, activa: raw.activa, tokenRotado: token !== null });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "pos_orderhub.config",
      entityType: "configuracion",
      entityId: branchId,
      campo: "pos_orderhub",
      antes: antes.config ? `activa=${antes.config.activa} branch_code=${antes.config.branchCode ?? "-"}` : null,
      // Nunca el token ni la llave: solo si se rotaron.
      despues: `activa=${raw.activa} branch_code=${raw.branchCode} token=${token ? "rotado" : "sin_cambio"}`,
    });
    c.header("Cache-Control", "no-store");
    return c.json({ disponible: true, config: guardado.config });
  });

  app.post(`${base}/catalogo/importar`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const oh = exigir();
    const { organizationId, branchId, repo } = await sucursal(c);
    const catalogo = await oh.leerCatalogo(branchId);
    if (!catalogo.ok) {
      if (catalogo.motivo === "sin_configuracion") throw Errors.conflict("Primero guarda el branch_code, la llave de Xpedidos y el token de la sucursal.");
      logEvent(c, "error", "restaurantes_pos_orderhub_catalogo_fallido", { organizationId, branchId, motivo: catalogo.motivo, ...(catalogo.motivo === "no_disponible" ? { causa: catalogo.causa } : {}) });
      if (catalogo.motivo === "formato_desconocido") {
        return c.json({ code: "catalogo_formato_desconocido", message: "El catalogo del POS llego con un formato que aun no se reconoce.", llaves: catalogo.llaves }, 502);
      }
      return c.json({ code: "catalogo_no_disponible", message: "No se pudo leer el catalogo del POS.", causa: catalogo.causa }, 502);
    }
    const productos = await repo.listProducts(organizationId);
    const r = emparejarCatalogoPos(productos.map((p) => ({ id: p.id, name: p.name })), catalogo.items);
    const filas: EntradaMapaOrderHub[] = [
      ...r.emparejados.map((e) => ({ productId: e.productId, posItemId: e.posItemId, posNombre: e.posNombre })),
      ...r.porRevisar.map((productId) => ({ productId, posItemId: null })),
    ];
    let escritas = 0;
    if (filas.length > 0) {
      const g = await oh.storeFor(c.get("db")).guardarMapa(organizationId, branchId, filas, "importado");
      if (!g.disponible) throw Errors.serviceUnavailable(MIGRACION_FALTANTE);
      escritas = g.escritas;
    }
    const nombres = new Map(productos.map((p) => [p.id, p.name]));
    logEvent(c, "info", "restaurantes_pos_orderhub_catalogo_importado", { actorUserId: c.get("userId"), organizationId, branchId, emparejados: r.emparejados.length, porRevisar: r.porRevisar.length });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "pos_orderhub.catalogo_importado",
      entityType: "configuracion",
      entityId: branchId,
      campo: "pos_orderhub.mapa",
      antes: null,
      despues: `emparejados=${r.emparejados.length} por_revisar=${r.porRevisar.length}`,
    });
    return c.json({
      itemsEnPos: catalogo.items.length,
      adicionalesEnPos: catalogo.items.filter((i) => i.tipo === "adicional").length,
      emparejados: r.emparejados.length,
      escritas,
      porRevisar: r.porRevisar.slice(0, LISTA_RESPUESTA_MAX).map((productId) => ({ productId, nombre: nombres.get(productId) ?? "" })),
      posSinPareja: r.posSinPareja.slice(0, LISTA_RESPUESTA_MAX).map((i) => ({ id: i.id, nombre: i.nombre })),
    });
  });

  app.get(`${base}/mapa`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const oh = exigir();
    const { organizationId, branchId } = await sucursal(c);
    const r = await oh.storeFor(c.get("db")).listarMapa(organizationId, branchId);
    return c.json(r.disponible ? { disponible: true, filas: r.filas } : { disponible: false, filas: [] });
  });

  app.put(`${base}/mapa`, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const oh = exigir();
    const { organizationId, branchId, repo } = await sucursal(c);
    const raw = (await readJsonCapped(c.req.raw)) as { filas?: unknown } | null;
    if (!raw || !Array.isArray(raw.filas) || raw.filas.length === 0 || raw.filas.length > FILAS_MAX) throw Errors.validation(`filas: se esperaba un arreglo de 1 a ${FILAS_MAX} elementos.`);
    const propios = new Set((await repo.listProducts(organizationId)).map((p) => p.id));
    const filas: EntradaMapaOrderHub[] = raw.filas.map((f, i) => {
      const o = (f ?? {}) as Record<string, unknown>;
      if (typeof o.productId !== "string" || !UUID_PATTERN.test(o.productId) || !propios.has(o.productId)) throw Errors.validation(`filas[${i}].productId: no es un producto de esta organizacion.`);
      const variante = o.variante === undefined || o.variante === null ? "" : o.variante;
      if (typeof variante !== "string" || !VARIANTE_RE.test(variante)) throw Errors.validation(`filas[${i}].variante: formato invalido.`);
      if (o.posNombre !== undefined && o.posNombre !== null && (typeof o.posNombre !== "string" || o.posNombre.length > 200)) throw Errors.validation(`filas[${i}].posNombre: texto de hasta 200 caracteres.`);
      return { productId: o.productId, variante, posItemId: enteroPositivoONull(o.posItemId, `filas[${i}].posItemId`), posNombre: typeof o.posNombre === "string" ? o.posNombre : null };
    });
    let g;
    try {
      g = await oh.storeFor(c.get("db")).guardarMapa(organizationId, branchId, filas, "manual");
    } catch (err) {
      if (sqlstate(err) === "42501") throw Errors.forbidden("Solo el dueño o un administrador con acceso a la sucursal puede cambiar el mapeo del POS.");
      throw err;
    }
    if (!g.disponible) throw Errors.serviceUnavailable(MIGRACION_FALTANTE);
    logEvent(c, "info", "restaurantes_pos_orderhub_mapa_manual", { actorUserId: c.get("userId"), organizationId, branchId, filas: filas.length });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "pos_orderhub.mapa_manual",
      entityType: "configuracion",
      entityId: branchId,
      campo: "pos_orderhub.mapa",
      antes: null,
      despues: `filas=${filas.length}`,
    });
    return c.json({ escritas: g.escritas });
  });

  app.get(`${base}/envios`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const oh = exigir();
    const { organizationId, branchId } = await sucursal(c);
    const orderId = c.req.query("orderId");
    if (orderId !== undefined && !UUID_PATTERN.test(orderId)) throw Errors.validation("orderId: se esperaba un UUID.");
    const crudo = c.req.query("limit");
    const limite = crudo === undefined || crudo === "" ? 50 : /^\d{1,3}$/.test(crudo) ? Math.min(200, Math.max(1, Number.parseInt(crudo, 10))) : 50;
    const r = await oh.storeFor(c.get("db")).listarEnvios(organizationId, branchId, { ...(orderId ? { orderId } : {}), limite });
    return c.json(r.disponible ? { disponible: true, envios: r.filas } : { disponible: false, envios: [] });
  });

  return app;
}
