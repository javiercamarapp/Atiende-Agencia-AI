// Bateria de las fallas mas comunes en aplicaciones hechas con IA, contra las rutas reales de la API (dobles en memoria). Cada caso intenta el abuso y
// afirma que no se logra. RLS, permisos SQL y carreras reales se prueban aparte contra Postgres (scripts/verify-*).
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryOperacionPanelRepository } from "@atiende/domain-restaurantes";
import { RUTAS_OPERACION } from "@atiende/domain-restaurantes/operacion";
import { buildApp } from "../src/app.ts";
import { validarCapturaRegistro } from "../src/routes/registro-restaurantes.ts";
import { jsonRequestInit } from "./fixtures.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";
import type { RestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const TACO = "00000000-0000-4000-8000-00000000aa01";
let ctx: RestaurantesKpiTestContext;
let app: ReturnType<typeof buildApp>;

beforeEach(async () => {
  ctx = await buildRestaurantesKpiTestContext(buildApp);
  const panel = new InMemoryOperacionPanelRepository(ctx.restaurantesRepo);
  app = buildApp({ ...ctx.deps, operacionPanelRepo: () => panel });
  ctx.restaurantesRepo.seedProduct({ id: TACO, organizationId: ctx.organizationId, categoryId: null, name: "Refresco", description: null, searchKeywords: [], price: 30 });
  ctx.restaurantesRepo.seedBranchProduct({ propertyId: ctx.propertyIdA, productId: TACO, price: 30, isAvailable: true });
});

const capturar = async (x: Record<string, unknown>) => {
  const cuerpo = {
    propertyId: ctx.propertyIdA, canalCaptura: "mostrador", canal: "recoger", cliente: { telefono: "+529995550123", nombre: "Ana" }, items: [{ productId: TACO, cantidad: 2 }],
    pago: { forma: "efectivo" }, consentimientoWhatsapp: { otorgado: false, via: "mostrador" }, ...x,
  };
  return app.request(RUTAS_OPERACION.capturarPedido.patron.replace(":propertyId", ctx.propertyIdA), authedJson(ctx.staff.owner.token, cuerpo, "POST", { "idempotency-key": randomUUID() }));
};

describe("fallas comunes: ninguna se logra", () => {
  it("1. administración sin sesión: 401; con sesión de restaurante, la consola de la plataforma tampoco abre", async () => {
    for (const ruta of ["/superadmin/organizaciones", "/superadmin/salud", `/v1/restaurantes/${ctx.propertyIdA}/admin/orders`, `/v1/restaurantes/${ctx.propertyIdA}/admin/customers`, "/billing/uso"]) {
      expect((await app.request(ruta)).status, ruta).toBe(401);
    }
    for (const ruta of ["/superadmin/organizaciones", "/superadmin/salud"]) expect([403, 404], ruta).toContain((await app.request(ruta, authedGet(ctx.staff.owner.token))).status);
  });

  it("2. cambiar el id no enseña el pedido, los clientes ni la sucursal de otro restaurante", async () => {
    const ajeno = makeOrder({ organizationId: ctx.otherOrganizationId, propertyId: ctx.otherPropertyId, customerName: "Cliente ajeno" });
    ctx.restaurantesRepo.seedOrder(ajeno);
    const propia = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/orders/${ajeno.id}`, authedGet(ctx.staff.owner.token));
    expect(propia.status).toBe(404);
    expect(await propia.text()).not.toContain("Cliente ajeno");
    for (const que of ["orders", `orders/${ajeno.id}`, "customers"]) expect((await app.request(`/v1/restaurantes/${ctx.otherPropertyId}/admin/${que}`, authedGet(ctx.staff.owner.token))).status, que).toBe(403);
  });

  it("4. el precio y el total que mande el navegador no cuentan: cobra el menú", async () => {
    const r = await capturar({ total: 1, items: [{ productId: TACO, cantidad: 2, price: 0.5, precio: 0.5 }] });
    if (r.status === 201) expect(((await r.json()) as { pedido: { total: number } }).pedido.total).toBe(60);
    else expect(r.status).toBe(400);
    expect((await capturar({ totalEsperado: 1 })).status).toBeGreaterThanOrEqual(400);
    expect(ctx.restaurantesRepo.pedidosEnMemoria().every((o) => o.total === 60)).toBe(true);
  });

  it("5. cantidades negativas, cero, con decimales o enormes se rechazan y no crean pedido", async () => {
    for (const cantidad of [-1, 0, 1.5, 100000, "2", null]) expect((await capturar({ items: [{ productId: TACO, cantidad }] })).status, String(cantidad)).toBe(400);
    expect(ctx.restaurantesRepo.pedidosEnMemoria()).toHaveLength(0);
  });

  it("6. un aviso de pago o de WhatsApp sin firma válida no se acepta", async () => {
    for (const ruta of ["/billing/webhook", "/v1/restaurantes/whatsapp/webhook"]) {
      const r = await app.request(ruta, jsonRequestInit({ type: "checkout.session.completed", object: "whatsapp_business_account" }, { "stripe-signature": "t=1,v1=falsa", "x-hub-signature-256": "sha256=falsa" }));
      expect([400, 401, 403, 503], ruta).toContain(r.status);
    }
  });

  it("7. un cupón de un solo uso canjeado veinte veces a la vez cuenta una", async () => {
    const p = await ctx.restaurantesRepo.createPromotion(ctx.organizationId, { code: "UNICO", name: "Único", type: "percentage", value: 10, maxUses: 1 } as never);
    const r = await Promise.all(Array.from({ length: 20 }, () => ctx.restaurantesRepo.incrementPromotionUses(ctx.organizationId, p.id)));
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(await ctx.restaurantesRepo.incrementPromotionUses(ctx.organizationId, p.id)).toBe(false);
  });

  it("8. rol, plan o permisos en el registro o al editar no se toman en cuenta", async () => {
    const extra = { role: "admin", platformRole: "superadmin", is_admin: true, isSuperadmin: true, plan: "pro", credits: 9999 };
    const limpio = validarCapturaRegistro({ metodo: "correo", correo: "a@taqueria-lupita.mx", nombreNegocio: "Taquería Lupita", nombreSucursal: "Centro", nombreCompleto: "Lupita Pérez", aceptaTerminos: true, aceptaAviso: true, ...extra } as never);
    expect(Object.keys(limpio).filter((k) => k in extra)).toEqual([]);
    const antes = await ctx.deps.coreRepo.findMembershipsByUserId(ctx.staff.staffSucursalA.id);
    await app.request("/auth/account", authedJson(ctx.staff.staffSucursalA.token, { fullName: "Otro", ...extra }, "PATCH"));
    const cambio = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/staff/${ctx.staff.staffSucursalA.id}/rol`, authedJson(ctx.staff.staffSucursalA.token, { verticalRole: "owner" }, "PATCH"));
    expect(cambio.status).toBeGreaterThanOrEqual(400);
    expect(await ctx.deps.coreRepo.findMembershipsByUserId(ctx.staff.staffSucursalA.id)).toEqual(antes);
  });

  it("9. veinte intentos de contraseña: se frenan, aunque cambien de dirección, y la respuesta no dice si el correo existe", { timeout: 30_000 }, async () => {
    const intentar = (email: string, ip: string) => app.request("/auth/login", jsonRequestInit({ email, password: "incorrecta" }, { "x-forwarded-for": ip }));
    const probar = async (email: string) => {
      const r: number[] = [];
      for (let i = 0; i < 20; i += 1) r.push((await intentar(email, "198.51.100.7")).status);
      return r;
    };
    const existe = await probar(ctx.staff.owner.email);
    const fantasma = await probar("no-existe@x.mx");
    expect(existe).toEqual(fantasma);
    expect(existe.at(-1)).toBe(429);
    // Rotando de direccion, la cuenta se pausa a las 50 fallas (tope alto a proposito: nadie debe poder dejar fuera a un dueño con pocos intentos).
    let ultima = 0;
    for (let i = 0; i < 51; i += 1) ultima = (await intentar(ctx.staff.admin.email, `203.0.113.${i + 1}`)).status;
    expect(ultima).toBe(429);
  });
});
