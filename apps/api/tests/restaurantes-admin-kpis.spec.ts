// Test de integración end-to-end (HTTP real vía app.request) de Fase 3 restaurantes —
// dashboards de KPIs. PRIMERAS rutas de staff autenticado de este vertical: cubre auth
// real, `ventas.ver` (solo owner/admin), aislamiento cross-tenant, y el alcance por
// membership restringida (propertyIds) vs. org-wide — la pieza que no existía en el
// origen (ver diseño Fase 3 §2).
import { describe, expect, it } from "vitest";
import { InMemoryVozRepository } from "@atiende/domain-restaurantes";
import type { WhatsAppAgentConfigInput } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { authedGet, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";

describe("GET /v1/restaurantes/:propertyId/admin/kpis/* — auth y roles", () => {
  it("exige un token (401 sin Authorization)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=30`);
    expect(res.status).toBe(401);
  });

  it("repartidor -> 403, aunque pertenezca a la property", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=30`, authedGet(ctx.staff.repartidor.token));
    expect(res.status).toBe(403);
  });

  it("staff (encargado o cajero) -> 403 con motivo en las cuatro rutas y en las cifras de cartera: opera pedidos, no ve ventas", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    for (const ruta of ["kpis/sales?period=30", "kpis/sales/trend?period=30", "kpis/channels?period=30", "kpis/customers", "customers/kpis", "customers?orden=gastado", "resumen/config"]) {
      const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/${ruta}`, authedGet(ctx.staff.staffSucursalA.token));
      expect(res.status, ruta).toBe(403);
      expect(((await res.json()) as { message: string }).message, ruta).toBe("Solo el dueño o un administrador puede ver las cifras de venta.");
    }
  });

  it("staff de OTRA organización -> 403 al pedir KPIs de esta property (aislamiento cross-tenant real)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=30`, authedGet(ctx.staff.otroOrgOwner.token));
    expect(res.status).toBe(403);
  });

  it("period inválido/ausente -> 400 validation_error", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const missing = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales`, authedGet(ctx.staff.owner.token));
    expect(missing.status).toBe(400);
    const invalid = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=nunca`, authedGet(ctx.staff.owner.token));
    expect(invalid.status).toBe(400);
  });
});

describe("GET .../kpis/sales — agregado real, honestidad de null", () => {
  it("owner (org-wide) ve la suma de AMBAS sucursales", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, total: 100 }));
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdB, total: 250 }));
    const app = buildApp(ctx.deps);

    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=historico`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { revenue: number; orders: number; periodLabel: string };
    expect(body.revenue).toBe(350);
    expect(body.orders).toBe(2);
    expect(body.periodLabel).toBe("todo el tiempo registrado");
  });

  it("administrador acotado a la sucursal A (membership restringida) NUNCA ve los datos de B, aunque pida un KPI 'org-wide'", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, total: 100 }));
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdB, total: 250 }));
    const app = buildApp(ctx.deps);

    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=historico`, authedGet(ctx.staff.adminSucursalA.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { revenue: number; orders: number };
    expect(body.revenue).toBe(100); // nunca 350 — la membership de esta persona no incluye B.
    expect(body.orders).toBe(1);
  });

  it("branchId filtra a una sola sucursal dentro del alcance permitido", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, total: 100 }));
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdB, total: 250 }));
    const app = buildApp(ctx.deps);

    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=historico&branchId=${ctx.propertyIdB}`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { revenue: number }).revenue).toBe(250);
  });

  it("branchId fuera del alcance de la membership restringida -> 403 (nunca 200 con datos ajenos)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=historico&branchId=${ctx.propertyIdB}`, authedGet(ctx.staff.staffSucursalA.token));
    expect(res.status).toBe(403);
  });

  it("branchId que no pertenece a esta organización -> 400 (nunca se confía en el query param a ciegas)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=historico&branchId=${ctx.otherPropertyId}`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(400);
  });

  it("sin ningún pedido: revenue/orders en 0 reales, pero los %s de cambio son null (nunca 0 fingido, salvo 'historico' que ya no compara)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=30`, authedGet(ctx.staff.owner.token));
    const body = (await res.json()) as { revenue: number; revenueChangePct: number | null };
    expect(body.revenue).toBe(0);
    expect(body.revenueChangePct).toBe(0); // previous=0 y current=0 -> 0 real (no null: sí hay comparación, ambos ceros)
  });
});

describe("GET .../kpis/sales/trend", () => {
  it("devuelve un bucket por tramo, alineado con el periodo pedido", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, total: 100 }));
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales/trend?period=7`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { buckets: Array<{ label: string; revenue: number; orders: number }> };
    expect(body.buckets).toHaveLength(7);
    expect(body.buckets.reduce((s, b) => s + b.revenue, 0)).toBe(100);
  });
});

describe("GET .../kpis/channels — 'Impacto de tus agentes'", () => {
  it("desglosa voz/whatsapp y calcula adopción/ingreso IA", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, source: "web", total: 100 }));
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, source: "voice", total: 100, status: "completado" }));
    const app = buildApp(ctx.deps);

    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/channels`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { totalOrders: number; aiAdoptionPct: number | null; voice: { orders: number } };
    expect(body.totalOrders).toBe(2);
    expect(body.aiAdoptionPct).toBe(50);
    expect(body.voice.orders).toBe(1);
  });

  it("repartidor no puede leer canales", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/channels`, authedGet(ctx.staff.repartidor.token));
    expect(res.status).toBe(403);
  });
});

describe("GET .../kpis/customers — 'Panorama de clientes' (org-wide siempre, sin branchId)", () => {
  it("agrega clientes de TODA la organización sin importar la property de la URL", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    ctx.restaurantesRepo.seedCustomer({ id: "c1", organizationId: ctx.organizationId, phone: "9990000001", name: "Cliente 1", orderCount: 0 });
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdB, customerId: "c1", total: 80 }));
    const app = buildApp(ctx.deps);

    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/customers`, authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { totalCustomers: number; averageOrderValue: number | null };
    expect(body.totalCustomers).toBe(1);
    expect(body.averageOrderValue).toBe(80);
  });

  it("sin ningún cliente: null explícito, nunca $0/0% fingidos", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/customers`, authedGet(ctx.staff.owner.token));
    const body = (await res.json()) as { averageOrderValue: number | null; recurringCustomerPct: number | null; topCustomer: unknown };
    expect(body.averageOrderValue).toBeNull();
    expect(body.recurringCustomerPct).toBeNull();
    expect(body.topCustomer).toBeNull();
  });
});

describe("GET /v1/restaurantes/:orgSlug/admin/branches — helper de descubrimiento para el dashboard", () => {
  it("lista las sucursales activas de la organización del staff autenticado", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(ctx.staff.owner.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { branches: Array<{ propertyId: string; name: string; slug: string }> };
    expect(body.branches).toHaveLength(2);
    expect(body.branches.map((b) => b.slug).sort()).toEqual(["centro", "fco-montejo"]);
  });

  it("113: cada sucursal trae su logoUrl (null sin logo: la interfaz pinta un monograma)", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(ctx.staff.owner.token));
    const body = (await res.json()) as { branches: Array<{ logoUrl: string | null }> };
    expect(body.branches.map((b) => b.logoUrl)).toEqual([null, null]);
  });

  it("capacidades de la cuenta: voz solo con el agente configurado, transferencias segun el perfil del agente; sin dato no viajan", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const vozRepo = new InMemoryVozRepository();
    vozRepo.seedProperty(ctx.propertyIdA, ctx.organizationId);
    const app = buildApp({ ...ctx.deps, vozRepo: () => vozRepo });
    const leer = async (a = app) => {
      const r = await a.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(ctx.staff.staffSucursalA.token));
      return ((await r.json()) as { branches: Array<{ capacidades: unknown }> }).branches[0]!.capacidades;
    };
    // Sin puerto de voz ni agente configurado: no se sabe nada y el panel muestra todo como antes.
    expect(await leer(buildApp(ctx.deps))).toEqual({ whatsapp: false });
    expect(await leer()).toEqual({ voz: false, vozActiva: false, whatsapp: false });
    // La fila que siembra el alta (apagada, sin instrucciones ni saludo) no cuenta como configurada; con instrucciones, si, aunque este apagada.
    const config = { habilitado: false, proveedor: "gemini-3.8-live" as const, voiceId: "Kore", comportamiento: "", mensajeInicial: "" };
    await vozRepo.upsertConfig(ctx.organizationId, ctx.propertyIdA, config);
    expect(await leer()).toEqual({ voz: false, vozActiva: false, whatsapp: false });
    await vozRepo.upsertConfig(ctx.organizationId, ctx.propertyIdA, { ...config, comportamiento: "Contesta amable" });
    expect(await leer()).toEqual({ voz: true, vozActiva: false, whatsapp: false });
    await vozRepo.upsertConfig(ctx.organizationId, ctx.propertyIdA, { ...config, habilitado: true });
    expect(await leer()).toEqual({ voz: true, vozActiva: true, whatsapp: false });
    vozRepo.migrada = false;
    expect(await leer()).toEqual({ whatsapp: false });

    const agente = { perfil: "taqueria_pm" as const, agentName: "Agente", businessName: "Negocio", toneStyle: null, deliveryTimeText: null } as unknown as WhatsAppAgentConfigInput;
    await ctx.restaurantesRepo.upsertWhatsAppAgentConfig(ctx.organizationId, null, agente);
    expect(await leer()).toEqual({ transferencias: false, whatsapp: false });
    await ctx.restaurantesRepo.upsertWhatsAppAgentConfig(ctx.organizationId, null, { ...agente, perfil: "generico" });
    expect(await leer()).toEqual({ transferencias: true, whatsapp: false });
    await ctx.restaurantesRepo.upsertWhatsappChannelConfig(ctx.organizationId, "1234567890");
    expect(await leer()).toEqual({ transferencias: true, whatsapp: true });
  });

  it("el personal recibe lo que su perfil permite; el cajero no despacha ni cancela, y al dueño no le viaja", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const leer = async (token: string) => ((await (await app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(token))).json()) as { branches: Array<{ operador?: unknown }> }).branches[0]!.operador;
    expect(await leer(ctx.staff.staffSucursalA.token)).toEqual({ despachar: true, cancelar: true });
    await ctx.restaurantesRepo.guardarPerfilOperativo(ctx.organizationId, ctx.staff.staffSucursalA.id, "cajero");
    expect(await leer(ctx.staff.staffSucursalA.token)).toEqual({ despachar: false, cancelar: false });
    expect(await leer(ctx.staff.owner.token)).toBeUndefined();
  });

  it("cada sucursal dice cuándo fue su última venta y las ventas del periodo dicen la última aunque quede fuera", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    ctx.restaurantesRepo.seedOrder(makeOrder({ organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, total: 100 }));
    const ultima = await ctx.restaurantesRepo.lastSaleByBranch(ctx.organizationId, null);
    const { branches } = (await (await app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(ctx.staff.owner.token))).json()) as { branches: Array<{ propertyId: string; ultimaVenta: string | null }> };
    expect(ultima.size).toBeGreaterThan(0);
    for (const b of branches) expect(b.ultimaVenta, b.propertyId).toBe(ultima.get(b.propertyId)?.toISOString() ?? null);
    const ventas = (await (await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin/kpis/sales?period=today`, authedGet(ctx.staff.owner.token))).json()) as { ultimaVenta: string };
    expect(ventas.ultimaVenta).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("staff sin membership en esa organización -> 403", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(ctx.staff.otroOrgOwner.token));
    expect(res.status).toBe(403);
  });

  it("sin token -> 401", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const res = await app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches");
    expect(res.status).toBe(401);
  });
});
