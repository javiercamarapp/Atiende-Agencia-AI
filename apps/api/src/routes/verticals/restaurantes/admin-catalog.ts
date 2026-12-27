// Fase 5 restaurantes — back-office CORE: CRUD real de categorías/productos (ver
// diseño §1.1). `product-search.ts` (Fase 1-2) es SOLO lectura para el agente de
// voz/WhatsApp — este archivo agrega la escritura real que le faltaba al dominio:
// alta/edición de un producto y su categoría, y activar/desactivar su
// disponibilidad EN UNA SUCURSAL (branch_products, la fuente real de precio/
// disponibilidad que ya consulta searchProducts/quoteOrder — ver product-search.ts
// y postgres-repository.ts). Mismo patrón de montaje/roles que admin-kpis.ts
// (Fase 3): `:propertyId` + `requirePropertyMembership` + `assertAccion(c, ...)` dentro de
// cada handler (matriz por accion de roles.ts, PL-23: ver el menu y marcar agotado = owner/admin/staff; cambiar
// precios y editar el catalogo = owner/admin).
//
// El catálogo (categorías/productos) es organization-wide, no por-sucursal — un
// producto se crea UNA vez para toda la organización y luego se activa/con precio
// propio en cada sucursal donde se vende (mismo modelo que `restaurantes.products`
// + `restaurantes.branch_products`, ver migrations/001). `:propertyId` en el path
// solo sirve para resolver `organizationId` real vía `requirePropertyMembership` —
// igual que en admin-kpis.ts — y para el sub-recurso de disponibilidad por
// sucursal (`/branch-availability`), que sí es por-property.
import { Hono } from "hono";
import { authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { RUTA_FOTO_PRODUCTO, requiresAdultConfirmation, requiresTortillaChoice, puedeEjecutar, sinAcentos } from "@atiende/domain-restaurantes";
import type { Category, Product } from "@atiende/domain-restaurantes";
import { assertAccion } from "./permisos-accion.ts";
import { assertAdminGeneral } from "./admin-scope.ts";
import { montarFotosProducto } from "./fotos-producto.ts";
import { motorPorTramos } from "@atiende/db";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function requireNonEmptyString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw Errors.validation(`${field}: se esperaba un texto no vacío de hasta ${maxLength} caracteres.`);
  }
  return value.trim();
}

function requireSlug(value: unknown, field = "slug"): string {
  const slug = requireNonEmptyString(value, field, 100);
  if (!SLUG_PATTERN.test(slug)) {
    throw Errors.validation(`${field}: solo minúsculas, dígitos y guiones (ej. "tacos-al-pastor").`);
  }
  return slug;
}

function optionalNullableString(value: unknown, field: string, maxLength: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string" || value.length > maxLength) {
    throw Errors.validation(`${field}: se esperaba un texto de hasta ${maxLength} caracteres.`);
  }
  return value;
}

/** Foto del platillo: la que sirve esta API (223), una https o ninguna. Nunca otro esquema: la interfaz la usa como `src`. */
function optionalImageUrl(value: unknown): string | null | undefined {
  const url = optionalNullableString(value, "imageUrl", 2000);
  if (typeof url === "string" && !/^https:\/\/[^\s]+$/.test(url) && !(url.startsWith(RUTA_FOTO_PRODUCTO) && /^[0-9a-f-]{36}$/i.test(url.slice(RUTA_FOTO_PRODUCTO.length)))) {
    throw Errors.validation("imageUrl: se esperaba una dirección https.");
  }
  return url;
}

function requirePrice(value: unknown, field = "price"): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw Errors.validation(`${field}: se esperaba un número >= 0.`);
  }
  return Math.round(value * 100) / 100;
}

function optionalDisplayOrder(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000) {
    throw Errors.validation("displayOrder: se esperaba un entero >= 0.");
  }
  return value;
}

/** Alias o palabras clave de búsqueda (`products.search_keywords`): se guardan en minúsculas, sin acentos, con espacios
 * colapsados y SIN duplicados (la búsqueda del agente compara sobre `sinAcentos`, así que guardar "Flautas" y "flautas"
 * sería el mismo alias dos veces). Un texto vacío tras limpiar se descarta; uno con símbolos raros se rechaza. `[]` limpia los alias. */
const ALIAS_PATTERN = /^[a-z0-9][a-z0-9 .-]*$/;

function optionalSearchKeywords(value: unknown): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 30 || value.some((v) => typeof v !== "string" || v.length > 60)) {
    throw Errors.validation("searchKeywords: se esperaba un arreglo de hasta 30 textos cortos.");
  }
  const limpios: string[] = [];
  for (const raw of value as readonly string[]) {
    const alias = sinAcentos(raw).trim().replace(/\s+/g, " ");
    if (alias.length === 0) continue;
    if (!ALIAS_PATTERN.test(alias)) {
      throw Errors.validation(`searchKeywords: "${raw}" solo puede llevar letras, números, espacios, punto o guion.`);
    }
    if (!limpios.includes(alias)) limpios.push(alias);
  }
  return limpios;
}

function serializeCategory(c: Category) {
  return { id: c.id, name: c.name, slug: c.slug, displayOrder: c.displayOrder };
}

function serializeProduct(p: Product) {
  return {
    id: p.id,
    categoryId: p.categoryId,
    categoryName: p.categoryName,
    name: p.name,
    description: p.description,
    price: p.price,
    imageUrl: p.imageUrl,
    isPopular: p.isPopular,
    isAvailable: p.isAvailable,
    displayOrder: p.displayOrder,
    searchKeywords: p.searchKeywords,
  };
}

interface CategoryBody {
  readonly name?: unknown;
  readonly slug?: unknown;
  readonly displayOrder?: unknown;
}

/** Booleano ESTRICTO: "false" (string) o 0 no se coercionan a true (QA-restaurantes-R1-features-04). */
function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw Errors.validation(`${field}: se esperaba true o false.`);
  return value;
}

interface ProductBody {
  readonly categoryId?: unknown;
  readonly name?: unknown;
  readonly description?: unknown;
  readonly price?: unknown;
  readonly imageUrl?: unknown;
  readonly isPopular?: unknown;
  readonly isAvailable?: unknown;
  readonly displayOrder?: unknown;
  readonly searchKeywords?: unknown;
}

interface BranchAvailabilityBody {
  readonly price?: unknown;
  readonly isAvailable?: unknown;
}

function optionalCategoryId(raw: unknown, seen: boolean): string | null | undefined {
  if (!seen) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 100) {
    throw Errors.validation("categoryId: se esperaba un id de categoría o null.");
  }
  return raw;
}

export function restaurantesAdminCatalogRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.use("/v1/restaurantes/:propertyId/admin/categories/*", authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use("/v1/restaurantes/:propertyId/admin/categories", authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  app.use("/v1/restaurantes/:propertyId/admin/products/*", authMiddleware(deps.env), dbSession(motorPorTramos(deps.engine)), requirePropertyMembership("propertyId"));
  app.use("/v1/restaurantes/:propertyId/admin/products", authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  app.get("/v1/restaurantes/:propertyId/admin/categories", async (c) => {
    assertAccion(c, "catalogo.ver");
    const repo = deps.restaurantesRepo(c.get("db"));
    const categories = await repo.listCategories(c.get("organizationId"));
    return c.json({ categories: categories.map(serializeCategory) });
  });

  app.post("/v1/restaurantes/:propertyId/admin/categories", async (c) => {
    assertAccion(c, "catalogo.precio");
    await assertAdminGeneral(deps, c);
    const repo = deps.restaurantesRepo(c.get("db"));
    const raw = await readJsonCapped<CategoryBody>(c.req.raw, 8 * 1024);
    const name = requireNonEmptyString(raw.name, "name", 120);
    const slug = requireSlug(raw.slug);
    const displayOrder = optionalDisplayOrder(raw.displayOrder);
    const created = await repo.createCategory(c.get("organizationId"), { name, slug, ...(displayOrder !== undefined ? { displayOrder } : {}) });
    logEvent(c, "info", "restaurantes_admin_categoria_creada", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), categoryId: created.id });
    await repo.registrarAuditoria({
      organizationId: c.get("organizationId"),
      actorUserId: c.get("userId"),
      action: "categoria.creada",
      entityType: "producto",
      entityId: created.id,
      campo: "name,slug",
      antes: null,
      despues: `${created.name} (${created.slug})`,
    });
    return c.json({ category: serializeCategory(created) }, 201);
  });

  app.patch("/v1/restaurantes/:propertyId/admin/categories/:categoryId", async (c) => {
    assertAccion(c, "catalogo.precio");
    await assertAdminGeneral(deps, c);
    const repo = deps.restaurantesRepo(c.get("db"));
    const raw = await readJsonCapped<CategoryBody>(c.req.raw, 8 * 1024);
    const patch = {
      name: raw.name !== undefined ? requireNonEmptyString(raw.name, "name", 120) : undefined,
      slug: raw.slug !== undefined ? requireSlug(raw.slug) : undefined,
      displayOrder: optionalDisplayOrder(raw.displayOrder),
    };
    const antes = (await repo.listCategories(c.get("organizationId"))).find((cat) => cat.id === c.req.param("categoryId"));
    const updated = await repo.updateCategory(c.get("organizationId"), c.req.param("categoryId"), patch);
    if (!updated) throw Errors.notFound("Categoría no encontrada.");
    await repo.registrarAuditoria({
      organizationId: c.get("organizationId"),
      actorUserId: c.get("userId"),
      action: "categoria.actualizada",
      entityType: "producto",
      entityId: updated.id,
      campo: "name,slug,displayOrder",
      antes: antes ? `${antes.name} (${antes.slug})` : null,
      despues: `${updated.name} (${updated.slug})`,
    });
    logEvent(c, "info", "restaurantes_admin_categoria_actualizada", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), categoryId: updated.id });
    return c.json({ category: serializeCategory(updated) });
  });

  app.get("/v1/restaurantes/:propertyId/admin/products", async (c) => {
    assertAccion(c, "catalogo.ver");
    const repo = deps.restaurantesRepo(c.get("db"));
    const propertyId = c.req.param("propertyId");
    const products = await repo.listProducts(c.get("organizationId"));
    // Se anexa el estado real EN ESTA sucursal (precio/disponibilidad de
    // branch_products) a cada producto del catálogo — `null` cuando el producto
    // nunca se dio de alta ahí, nunca se asume un precio/disponibilidad implícitos.
    const enSucursal = new Map((await repo.listBranchProductStates(propertyId)).map((e) => [e.productId, e]));
    const withBranchState = products.map((p) => ({ ...serializeProduct(p), eligeTortilla: requiresTortillaChoice(p.name, p.description), conAlcohol: requiresAdultConfirmation(p.name, p.categoryName), branch: enSucursal.get(p.id) ?? null }));
    return c.json({ products: withBranchState });
  });

  app.post("/v1/restaurantes/:propertyId/admin/products", async (c) => {
    assertAccion(c, "catalogo.precio");
    await assertAdminGeneral(deps, c);
    const repo = deps.restaurantesRepo(c.get("db"));
    const raw = await readJsonCapped<ProductBody>(c.req.raw, 16 * 1024);
    const name = requireNonEmptyString(raw.name, "name", 160);
    const price = requirePrice(raw.price);
    const description = optionalNullableString(raw.description, "description", 2000);
    const imageUrl = optionalImageUrl(raw.imageUrl);
    const categoryId = optionalCategoryId(raw.categoryId, raw.categoryId !== undefined);
    const isPopular = raw.isPopular === undefined ? undefined : requireBoolean(raw.isPopular, "isPopular");
    const isAvailable = raw.isAvailable === undefined ? undefined : requireBoolean(raw.isAvailable, "isAvailable");
    const displayOrder = optionalDisplayOrder(raw.displayOrder);
    const searchKeywords = optionalSearchKeywords(raw.searchKeywords);

    const created = await repo.createProduct(c.get("organizationId"), {
      name,
      price,
      ...(description !== undefined ? { description } : {}),
      ...(imageUrl !== undefined ? { imageUrl } : {}),
      ...(categoryId !== undefined ? { categoryId } : {}),
      ...(isPopular !== undefined ? { isPopular } : {}),
      ...(isAvailable !== undefined ? { isAvailable } : {}),
      ...(displayOrder !== undefined ? { displayOrder } : {}),
      ...(searchKeywords !== undefined ? { searchKeywords } : {}),
    });
    logEvent(c, "info", "restaurantes_admin_producto_creado", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), productId: created.id });
    await repo.registrarAuditoria({
      organizationId: c.get("organizationId"),
      actorUserId: c.get("userId"),
      action: "producto.creado",
      entityType: "producto",
      entityId: created.id,
      campo: "name,price",
      antes: null,
      despues: `${created.name} (precio base ${created.price})`,
    });
    return c.json({ product: { ...serializeProduct(created), branch: null } }, 201);
  });

  app.patch("/v1/restaurantes/:propertyId/admin/products/:productId", async (c) => {
    assertAccion(c, "catalogo.precio");
    await assertAdminGeneral(deps, c);
    const repo = deps.restaurantesRepo(c.get("db"));
    const organizationId = c.get("organizationId");
    const productId = c.req.param("productId");
    const raw = await readJsonCapped<ProductBody>(c.req.raw, 16 * 1024);

    // FASE 3 (producto) — bitácora de auditoría: "antes" real del catálogo, para
    // poder resumir qué precio/disponibilidad cambió (ver
    // packages/domain-restaurantes/migrations/019_restaurantes_audit_log.sql).
    // Nunca bloquea el PATCH si el producto no existe -- `updateProduct` de abajo
    // sigue siendo la fuente real del 404.
    const antes = await repo.findProduct(organizationId, productId);

    const patch = {
      name: raw.name !== undefined ? requireNonEmptyString(raw.name, "name", 160) : undefined,
      price: raw.price !== undefined ? requirePrice(raw.price) : undefined,
      description: optionalNullableString(raw.description, "description", 2000),
      imageUrl: optionalImageUrl(raw.imageUrl),
      categoryId: optionalCategoryId(raw.categoryId, raw.categoryId !== undefined),
      isPopular: raw.isPopular === undefined ? undefined : requireBoolean(raw.isPopular, "isPopular"),
      isAvailable: raw.isAvailable === undefined ? undefined : requireBoolean(raw.isAvailable, "isAvailable"),
      displayOrder: optionalDisplayOrder(raw.displayOrder),
      searchKeywords: optionalSearchKeywords(raw.searchKeywords),
    };
    const updated = await repo.updateProduct(organizationId, productId, patch);
    if (!updated) throw Errors.notFound("Producto no encontrado.");
    logEvent(c, "info", "restaurantes_admin_producto_actualizado", { actorUserId: c.get("userId"), organizationId, productId: updated.id });

    // FASE 3 (producto) — solo registra cuando el body de verdad pidió cambiar
    // precio o disponibilidad (alcance explícito de esta fase: "cambios de
    // precio/disponibilidad de productos y menú") -- nunca por editar solo
    // nombre/descripción/imagen. Best-effort real (nunca lanza, nunca revierte
    // el PATCH ya aplicado, ver `registrarAuditoria`).
    if (patch.price !== undefined && antes) {
      await repo.registrarAuditoria({
        organizationId,
        actorUserId: c.get("userId"),
        action: "producto.precio_actualizado",
        entityType: "producto",
        entityId: updated.id,
        campo: "price",
        antes: String(antes.price),
        despues: String(updated.price),
      });
    }
    if (patch.isAvailable !== undefined && antes) {
      await repo.registrarAuditoria({
        organizationId,
        actorUserId: c.get("userId"),
        action: "producto.disponibilidad_actualizada",
        entityType: "producto",
        entityId: updated.id,
        campo: "isAvailable",
        antes: String(antes.isAvailable),
        despues: String(updated.isAvailable),
      });
    }

    if (patch.imageUrl !== undefined && antes && antes.imageUrl !== updated.imageUrl) {
      await repo.registrarAuditoria({
        organizationId,
        actorUserId: c.get("userId"),
        action: updated.imageUrl === null ? "producto.foto_quitada" : "producto.foto_actualizada",
        entityType: "producto",
        entityId: updated.id,
        campo: "imageUrl",
        antes: antes.imageUrl === null ? "sin foto" : "con foto",
        despues: updated.imageUrl === null ? `${updated.name}: sin foto` : `${updated.name}: foto nueva`,
      });
    }

    const propertyId = c.req.param("propertyId");
    return c.json({ product: { ...serializeProduct(updated), branch: await repo.getBranchProductState(propertyId, updated.id) } });
  });

  // Alta/edición de precio+disponibilidad EN ESTA sucursal — la única forma real de
  // que un producto aparezca (o deje de aparecer) en búsqueda/cotización real (ver
  // product-search.ts::listAvailableProductsForBranch). Confirma primero que el
  // producto pertenece a esta organización — nunca se activa a ciegas un id ajeno.
  app.patch("/v1/restaurantes/:propertyId/admin/products/:productId/branch-availability", async (c) => {
    const repo = deps.restaurantesRepo(c.get("db"));
    const organizationId = c.get("organizationId");
    const propertyId = c.req.param("propertyId");
    const productId = c.req.param("productId");
    const raw = await readJsonCapped<BranchAvailabilityBody>(c.req.raw, 4 * 1024);

    // PL-23 -- permiso por accion segun lo que el body PIDE cambiar: marcar agotado/disponible es de owner/admin/staff
    // (`catalogo.disponibilidad`); mandar un precio (o dar de alta el producto en la sucursal) es de owner/admin
    // (`catalogo.precio`). Un staff que manda `price` recibe 403 aunque el valor sea el mismo: el cliente del panel solo
    // manda `isAvailable` en el interruptor de disponibilidad.
    const cambiaPrecio = raw.price !== undefined;
    assertAccion(c, cambiaPrecio ? "catalogo.precio" : "catalogo.disponibilidad");

    const product = await repo.findProduct(organizationId, productId);
    if (!product) throw Errors.notFound("Producto no encontrado.");

    const existing = await repo.getBranchProductState(propertyId, productId);

    if (!puedeEjecutar(c.get("verticalRole"), "catalogo.precio")) {
      // Camino del staff: SOLO `is_available` de una fila que ya existe (nunca alta, nunca precio).
      if (raw.isAvailable === undefined) throw Errors.validation("isAvailable: indica si el producto está disponible o agotado.");
      const isAvailable = requireBoolean(raw.isAvailable, "isAvailable");
      if (!existing) throw Errors.conflict("Este producto todavía no está dado de alta en esta sucursal: pide a un administrador que lo active.");
      const state = await repo.setBranchProductAvailability(propertyId, productId, isAvailable);
      if (!state) throw Errors.conflict("Este producto todavía no está dado de alta en esta sucursal: pide a un administrador que lo active.");
      logEvent(c, "info", "restaurantes_admin_producto_disponibilidad_sucursal_actualizada", { actorUserId: c.get("userId"), organizationId, propertyId, productId, isAvailable });
      await repo.registrarAuditoria({
        organizationId,
        actorUserId: c.get("userId"),
        action: "producto.disponibilidad_sucursal_actualizada",
        entityType: "producto",
        entityId: productId,
        campo: "isAvailable",
        antes: `isAvailable=${existing.isAvailable} (sucursal ${propertyId})`,
        despues: `isAvailable=${isAvailable} (sucursal ${propertyId})`,
      });
      return c.json({ branch: state });
    }

    const price = raw.price !== undefined ? requirePrice(raw.price) : (existing?.price ?? product.price);
    const isAvailable = raw.isAvailable !== undefined ? requireBoolean(raw.isAvailable, "isAvailable") : (existing?.isAvailable ?? true);

    let state = await repo.upsertBranchProductState(propertyId, productId, price, isAvailable);
    // «Dejar de venderlo» a propósito: si estaba agotado «solo por hoy» (autopiloto, migración 050), el cron `agotados_reponer` lo
    // volvería a poner a la venta al siguiente día de negocio. Apagarlo ya apagado no dispara el trigger de la base, así que se cancela
    // la reposición programada de forma explícita. Contra una base sin la 050 es un no-op.
    if (raw.isAvailable !== undefined && !isAvailable && existing?.agotadoHasta) {
      await repo.limpiarAgotadoHasta(propertyId, productId);
      state = (await repo.getBranchProductState(propertyId, productId)) ?? state;
    }
    logEvent(c, "info", "restaurantes_admin_producto_disponibilidad_sucursal_actualizada", { actorUserId: c.get("userId"), organizationId, propertyId, productId, price, isAvailable });

    // FASE 3 (producto) — precio/disponibilidad EN ESTA sucursal es justo la
    // fuente real que product-search.ts/quoteOrder consultan (ver comentario de
    // cabecera de esta ruta) -- se registra siempre que esta ruta escribe, con el
    // `propertyId` afectado en el resumen (esta acción es por-sucursal, a
    // diferencia del catálogo organization-wide de arriba).
    await repo.registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "producto.disponibilidad_sucursal_actualizada",
      entityType: "producto",
      entityId: productId,
      campo: "price,isAvailable",
      antes: existing ? `price=${existing.price} isAvailable=${existing.isAvailable} (sucursal ${propertyId})` : `sin registro previo (sucursal ${propertyId})`,
      despues: `price=${price} isAvailable=${isAvailable} (sucursal ${propertyId})`,
    });

    return c.json({ branch: state });
  });

  montarFotosProducto(app, deps);
  return app;
}
