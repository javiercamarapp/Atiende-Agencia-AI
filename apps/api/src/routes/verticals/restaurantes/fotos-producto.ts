// Foto real de cada platillo (migracion 223).
//   GET  .../admin/products/fotos              { subida, fotos: { [productId]: url } }   ver el catalogo
//   POST .../admin/products/:productId/foto    { contenidoBase64 } -> { imageUrl }       editar el catalogo, con alcance de toda la cuenta
//   GET  /v1/restaurantes/fotos-producto/:id   los bytes, publicos: el menu lo es         (quitar la foto = PATCH del producto con imageUrl null)
// El navegador manda la foto ya recortada y sin metadatos; aqui se vuelve a comprobar por sus bytes (tipo real, peso, medidas) y la base lo repite.
import type { Hono } from "hono";
import { Hono as HonoApp } from "hono";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { rateLimit } from "@atiende/core-ratelimit";
import { FOTO_LADO_MAX, FOTO_LADO_MIN, FOTO_MAX_BYTES, validarFoto } from "@atiende/domain-restaurantes";
import type { MotivoFoto } from "@atiende/domain-restaurantes";
import type { AppDeps } from "../../../deps.ts";
import { ApiError } from "@atiende/core-auth";
import { Errors } from "../../../errors.ts";
import { rateLimitSinSesion } from "../../../limite-sin-sesion.ts";
import { readJsonCapped, requestActor } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import { assertAdminGeneral } from "./admin-scope.ts";
import { assertAccion } from "./permisos-accion.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** base64 infla 4/3; el margen cubre el JSON que lo envuelve. */
const MAX_CUERPO = Math.ceil((FOTO_MAX_BYTES * 4) / 3) + 1024;
/** Un menu entero de una sentada (varias fotos a la vez) cabe; un ciclo sin fin, no. */
const LIMITE_SUBIDA = { max: 400, windowMs: 10 * 60_000 } as const;
const LIMITE_LECTURA = { max: 1200, windowMs: 60_000 } as const;

const MOTIVO: Readonly<Record<MotivoFoto, string>> = {
  vacia: "La foto llegó vacía.",
  pesada: "La foto pesa demasiado.",
  tipo: "El archivo no es una foto PNG, JPG o WebP.",
  medidas: `La foto debe medir entre ${FOTO_LADO_MIN} y ${FOTO_LADO_MAX} puntos por lado.`,
  no_cuadrada: "La foto debe ser cuadrada.",
  metadatos: "La foto trae datos ocultos del teléfono. Vuelve a elegirla desde el panel.",
  animada: "La foto no puede tener movimiento.",
};

const noDisponible = () => new ApiError(503, "no_disponible", "Subir fotos no está disponible aún: lo activa Atiende en tu cuenta.");

/** Rutas del panel: se montan en la app del catalogo, que ya trae sesion y membresia para `/admin/products/*`. */
export function montarFotosProducto(app: Hono<CoreAuthHonoEnv>, deps: AppDeps): void {
  app.get("/v1/restaurantes/:propertyId/admin/products/fotos", async (c) => {
    assertAccion(c, "catalogo.ver");
    const productos = await deps.restaurantesRepo(c.get("db")).listProducts(c.get("organizationId"));
    const subida = deps.fotosProductoRepo ? await deps.fotosProductoRepo(c.get("db")).listo() : false;
    return c.json({ subida, fotos: Object.fromEntries(productos.flatMap((p) => (p.imageUrl ? [[p.id, p.imageUrl]] : []))) });
  });

  app.post("/v1/restaurantes/:propertyId/admin/products/:productId/foto", async (c) => {
    assertAccion(c, "catalogo.precio");
    await assertAdminGeneral(deps, c);
    if (!deps.fotosProductoRepo) throw noDisponible();
    const organizationId = c.get("organizationId");
    const productId = c.req.param("productId");
    if (!(await rateLimitSinSesion(c, `restaurantes:foto-producto:${c.get("userId")}`, LIMITE_SUBIDA.max, LIMITE_SUBIDA.windowMs, { category: "admin" }).catch(() => false))) {
      throw Errors.tooManyRequests("Subiste muchas fotos en poco tiempo. Espera unos minutos y sigue.");
    }
    const { contenidoBase64 } = await readJsonCapped<{ contenidoBase64?: unknown }>(c.req.raw, MAX_CUERPO);
    if (typeof contenidoBase64 !== "string" || contenidoBase64.length % 4 !== 0 || !BASE64_RE.test(contenidoBase64)) throw Errors.validation("contenidoBase64: se esperaba la foto en base64.");
    const bytes = new Uint8Array(Buffer.from(contenidoBase64, "base64"));
    const v = validarFoto(bytes);
    if (!v.ok) throw Errors.validation(MOTIVO[v.motivo]);

    const repo = deps.restaurantesRepo(c.get("db"));
    const antes = UUID_RE.test(productId) ? await repo.findProduct(organizationId, productId) : null;
    if (!antes) throw Errors.notFound("Producto no encontrado.");
    const r = await deps.fotosProductoRepo(c.get("db")).guardar(organizationId, productId, { tipo: v.tipo, lado: v.lado, bytes });
    if (!r.disponible) throw noDisponible();
    if (r.url === null) {
      if (r.rechazo === "sin_acceso") throw Errors.forbidden();
      if (r.rechazo === "no_encontrado") throw Errors.notFound("Producto no encontrado.");
      throw Errors.conflict("Ya no caben más fotos: este platillo cambió de foto demasiadas veces o la cuenta llegó a su tope. Pide ayuda a Atiende.");
    }
    logEvent(c, "info", "restaurantes_admin_producto_foto", { actorUserId: c.get("userId"), organizationId, productId, bytes: bytes.length });
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "producto.foto_actualizada",
      entityType: "producto",
      entityId: productId,
      campo: "imageUrl",
      antes: antes.imageUrl ? "con foto" : "sin foto",
      despues: `${antes.name}: foto nueva`,
    });
    return c.json({ imageUrl: r.url });
  });
}

export function restaurantesFotosPublicasRoutes(deps: AppDeps): HonoApp {
  const app = new HonoApp();
  app.get("/v1/restaurantes/fotos-producto/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID_RE.test(id) || !deps.fotosProductoRepo) throw Errors.notFound();
    if (!(await rateLimit(`restaurantes:foto-publica:${requestActor(c.req.raw)}`, LIMITE_LECTURA.max, LIMITE_LECTURA.windowMs).catch(() => true))) throw Errors.tooManyRequests();
    const repo = deps.fotosProductoRepo;
    const foto = await deps.engine.withAppSession({ userId: null }, (db) => repo(db).leer(id));
    if (!foto) throw Errors.notFound();
    // Cada foto nueva trae otra direccion: se puede guardar un dia entero sin enseñar una vieja.
    c.header("content-type", foto.tipo);
    c.header("cache-control", "public, max-age=86400, s-maxage=86400");
    c.header("x-content-type-options", "nosniff");
    c.header("content-security-policy", "default-src 'none'; sandbox");
    c.header("cross-origin-resource-policy", "cross-origin");
    return c.body(foto.bytes as unknown as ArrayBuffer);
  });
  return app;
}
