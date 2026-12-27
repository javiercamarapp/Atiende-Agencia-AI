// Un administrador o encargado limitado a una sucursal solo gobierna lo suyo: personal, celulares de acceso, datos del repartidor, politicas y expedientes
// de toda la organizacion quedan para quien tiene acceso a todas. Tambien: el telefono que el mostrador ve enmascarado no se deduce buscando ni en las notas.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashPassword, InMemoryCoreRepository, InMemoryLoginChoferRepository, InMemoryPlataformaPrivacidadRepository, InMemoryTenancyEngine } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { accionDeCambio } from "../src/routes/verticals/restaurantes/admin-orders.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext, makeOrder } from "./restaurantes-admin-kpis-fixtures.ts";
import { numerosEnMeta } from "./support/numeros-meta.ts";

async function contexto() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const core = ctx.deps.coreRepo as unknown as InMemoryCoreRepository;
  const engine = ctx.deps.engine as InMemoryTenancyEngine;
  const choferes = new InMemoryLoginChoferRepository(core);
  const deps: AppDeps = { ...ctx.deps, env: { ...ctx.deps.env, loginChoferWhatsapp: true }, loginChoferRepo: () => choferes };
  async function repartidor(nombre: string, propertyIds: readonly string[] | null) {
    const id = randomUUID();
    core.addStaff({ id, email: `${nombre}@correo.mx`, fullName: nombre, passwordHash: await hashPassword("x-largo-largo"), createdVia: "seed", emailVerifiedAt: null });
    core.addMembership({ userId: id, organizationId: ctx.organizationId, platformRole: "member", verticalRole: "repartidor", propertyIds });
    return id;
  }
  return { ...ctx, app: buildApp(deps), deps, core, engine, choferes, repartidor, base: `/v1/restaurantes/${ctx.propertyIdA}/admin` };
}

describe("celular de acceso del repartidor", () => {
  it("quien está limitado a una sucursal solo registra, ve y quita el de repartidores de sus sucursales", async () => {
    const t = await contexto();
    const propio = await t.repartidor("propio", [t.propertyIdA]);
    const ajeno = await t.repartidor("ajeno", [t.propertyIdB]);
    const compartido = await t.repartidor("compartido", [t.propertyIdA, t.propertyIdB]);
    const ruta = (id: string) => `${t.base}/staff/miembros/${id}/telefono-acceso`;
    for (const quien of [t.staff.staffSucursalA, t.staff.adminSucursalA]) {
      for (const id of [ajeno, compartido, t.staff.repartidor.id]) {
        expect((await t.app.request(ruta(id), authedJson(quien.token, { telefono: "9997770001" }, "PUT"))).status).toBe(404);
        expect((await t.app.request(ruta(id), authedJson(quien.token, undefined, "DELETE"))).status).toBe(404);
      }
    }
    expect((await t.app.request(ruta(propio), authedJson(t.staff.staffSucursalA.token, { telefono: "9997770002" }, "PUT"))).status).toBe(200);
    expect((await t.app.request(ruta(ajeno), authedJson(t.staff.owner.token, { telefono: "9997770003" }, "PUT"))).status).toBe(200);
    // Intentar quitarlo no lo quitó.
    expect((await t.choferes.resolver("+529997770003"))?.userId).toBe(ajeno);
    const lista = async (token: string) => ((await (await t.app.request(`${t.base}/staff/telefonos-acceso`, authedGet(token))).json()) as { telefonos: { userId: string }[] }).telefonos.map((x) => x.userId);
    expect(await lista(t.staff.staffSucursalA.token)).toEqual([propio]);
    expect((await lista(t.staff.owner.token)).sort()).toEqual([propio, ajeno].sort());
  });
});

describe("listas de personal", () => {
  it("un administrador de sucursal ve a quien puede gestionar y a sí mismo; el dueño ve a todos", async () => {
    const t = await contexto();
    const ajeno = await t.repartidor("ajeno", [t.propertyIdB]);
    const ids = async (token: string) => ((await (await t.app.request(`${t.base}/staff/miembros`, authedGet(token))).json()) as { miembros: { id: string }[] }).miembros.map((m) => m.id);
    const visibles = await ids(t.staff.adminSucursalA.token);
    expect(visibles.sort()).toEqual([t.staff.adminSucursalA.id, t.staff.staffSucursalA.id].sort());
    expect(await ids(t.staff.owner.token)).toEqual(expect.arrayContaining([ajeno, t.staff.owner.id, t.staff.repartidor.id]));
  });

  it("la lista para despachar trae solo repartidores que trabajan en la sucursal y, para el mostrador, el correo enmascarado", async () => {
    const t = await contexto();
    await t.repartidor("ajeno", [t.propertyIdB]);
    const compartido = await t.repartidor("compartido", [t.propertyIdA, t.propertyIdB]);
    const lista = async (token: string) => ((await (await t.app.request(`${t.base}/staff/repartidores`, authedGet(token))).json()) as { repartidores: { id: string; email: string }[] }).repartidores;
    const mostrador = await lista(t.staff.staffSucursalA.token);
    expect(mostrador.map((r) => r.id).sort()).toEqual([compartido, t.staff.repartidor.id].sort());
    expect(mostrador.find((r) => r.id === compartido)?.email).toBe("c***@correo.mx");
    expect((await lista(t.staff.owner.token)).find((r) => r.id === compartido)?.email).toBe("compartido@correo.mx");
  });

  it("invitar tiene tope por persona: cada invitación es un correo a un tercero", async () => {
    const t = await contexto();
    let ultimo = 0;
    for (let i = 0; i < 31; i++) ultimo = (await t.app.request(`${t.base}/staff/invitaciones`, authedJson(t.staff.owner.token, { email: `p${i}@correo.mx`, verticalRole: "staff" }))).status;
    expect(ultimo).toBe(429);
  });
});

describe("decisiones de toda la organización", () => {
  it("política de reincidencia, expediente ARCO, borrado y privacidad: 403 con acceso limitado", async () => {
    const t = await contexto();
    const cliente = randomUUID();
    const token = t.staff.adminSucursalA.token;
    const casos: [string, RequestInit][] = [
      [`${t.base}/customers/policy`, authedJson(token, { umbralNoRecogidos: 0, ventanaDias: 90 }, "PUT")],
      [`${t.base}/customers/${cliente}/arco-export`, authedGet(token)],
      [`${t.base}/customers/${cliente}/borrar-memoria`, authedJson(token, {})],
      [`${t.base}/privacidad/configuracion`, authedJson(token, {}, "PUT")],
    ];
    for (const [ruta, init] of casos) expect((await t.app.request(ruta, init)).status, ruta).toBe(403);
    expect((await t.app.request(`${t.base}/customers/policy`, authedJson(t.staff.admin.token, { umbralNoRecogidos: 3, ventanaDias: 90 }, "PUT"))).status).toBe(200);
  });

  it("privacidad de plataforma: con acceso limitado se consulta pero no se cambia; una organización suspendida no entra", async () => {
    const t = await contexto();
    const repo = new InMemoryPlataformaPrivacidadRepository({ migrado: true });
    for (const p of [t.staff.adminSucursalA, t.staff.admin]) repo.seedOrgAdmin(t.organizationId, p.id);
    const app = buildApp({ ...t.deps, privacidadPlataformaRepo: () => repo });
    const colocar = (p: { id: string; token: string }) => {
      repo.as(p.id);
      return app.request("/v1/privacidad/bloqueos", authedJson(p.token, { motivo: "Requerimiento de una autoridad" }));
    };
    repo.as(t.staff.adminSucursalA.id);
    expect((await app.request("/v1/privacidad/resumen", authedGet(t.staff.adminSucursalA.token))).status).toBe(200);
    expect((await colocar(t.staff.adminSucursalA)).status).toBe(403);
    expect((await colocar(t.staff.admin)).status).toBe(201);
    t.engine.seedOrganizationStatus(t.organizationId, "suspended");
    expect((await app.request("/v1/privacidad/resumen", authedGet(t.staff.admin.token))).status).toBe(403);
  });
});

describe("telefono enmascarado", () => {
  const buscar = async (t: Awaited<ReturnType<typeof contexto>>, token: string, q: string) =>
    ((await (await t.app.request(`${t.base}/orders?q=${encodeURIComponent(q)}`, authedGet(token))).json()) as { orders: { id: string; notes: string | null }[] }).orders;

  it("en un pedido terminado el mostrador solo encuentra por los últimos 4 dígitos o el número completo", async () => {
    const t = await contexto();
    const cerrado = makeOrder({ organizationId: t.organizationId, propertyId: t.propertyIdA, customerPhone: "9981234567", status: "completado", notes: "Teléfono alterno: 9987654321." });
    const vivo = makeOrder({ organizationId: t.organizationId, propertyId: t.propertyIdA, customerPhone: "9981239999", status: "preparando", notes: "Teléfono alterno: 9987654321." });
    t.restaurantesRepo.seedOrder(cerrado);
    t.restaurantesRepo.seedOrder(vivo);
    const token = t.staff.staffSucursalA.token;
    for (const parcial of ["34567", "3456", "99812345"]) expect((await buscar(t, token, parcial)).map((o) => o.id), parcial).not.toContain(cerrado.id);
    expect((await buscar(t, token, "4567")).map((o) => o.id)).toEqual([cerrado.id]);
    expect((await buscar(t, token, "998 123 4567")).map((o) => o.id)).toEqual([cerrado.id]);
    expect((await buscar(t, token, "998123")).map((o) => o.id)).toEqual([vivo.id]);
    expect((await buscar(t, t.staff.owner.token, "34567")).map((o) => o.id)).toEqual([cerrado.id]);
    // El alterno de las notas sigue la misma regla.
    expect((await buscar(t, token, "4567"))[0]!.notes).toBe("Teléfono alterno: ******4321.");
    expect((await buscar(t, token, "9999"))[0]!.notes).toContain("9987654321");
  });

  it("la cartera de clientes tampoco deja reconstruir el número", async () => {
    const t = await contexto();
    await t.restaurantesRepo.upsertCustomer(t.organizationId, "9981234567", "Rosa");
    const clientes = async (token: string, q: string) => ((await (await t.app.request(`${t.base}/customers?search=${encodeURIComponent(q)}`, authedGet(token))).json()) as { customers: unknown[]; nextCursor: string | null });
    const mostrador = t.staff.staffSucursalA.token;
    for (const parcial of ["7", "34567", "3456", "998123"]) expect(await clientes(mostrador, parcial), parcial).toMatchObject({ customers: [], nextCursor: null });
    for (const permitido of ["4567", "9981234567", "Rosa"]) expect((await clientes(mostrador, permitido)).customers, permitido).toHaveLength(1);
    expect((await clientes(t.staff.owner.token, "34567")).customers).toHaveLength(1);
  });
});

describe("estados del pedido y perfil de cajero", () => {
  it("anular la venta pide poder cancelar; mover una entrega ya cerrada pide poder despachar", () => {
    const de = (status: Parameters<typeof accionDeCambio>[0]["status"], deliveredAt?: string) => ({ status, deliveredAt });
    expect(accionDeCambio(de("listo_para_recoger"), "no_recogido")).toBe("cancelar");
    expect(accionDeCambio(de("pending"), "cancelado")).toBe("cancelar");
    expect(accionDeCambio(de("entregado", "2026-12-27T10:00:00Z"), "problema")).toBe("despachar");
    expect(accionDeCambio(de("problema", "2026-12-27T10:00:00Z"), "preparando")).toBe("despachar");
    expect(accionDeCambio(de("pending"), "preparando")).toBeNull();
    expect(accionDeCambio(de("en_camino"), "problema")).toBeNull();
    expect(accionDeCambio(de("problema"), "preparando")).toBeNull();
  });
});

describe("repartidor", () => {
  it("las notas llegan sin teléfonos completos; «Llamar» entrega también el alterno", async () => {
    const t = await contexto();
    const pedido = makeOrder({ organizationId: t.organizationId, propertyId: t.propertyIdA, status: "en_camino", customerPhone: "9981234567", assignedRepartidorId: t.staff.repartidor.id, notes: "Teléfono alterno: 9987654321. Portón azul https://maps.google.com/?q=21.0190123456,-89.6190123456" });
    t.restaurantesRepo.seedOrder(pedido);
    const ruta = `/v1/restaurantes/${t.propertyIdA}/repartidor/orders`;
    const lista = await (await t.app.request(ruta, authedGet(t.staff.repartidor.token))).text();
    expect(lista).not.toContain("9987654321");
    expect(lista).toContain("21.0190123456,-89.6190123456");
    const llamar = (await (await t.app.request(`${ruta}/${pedido.id}/llamar`, authedJson(t.staff.repartidor.token, {}))).json()) as { telefono: string; telefonoAlterno?: string };
    expect(llamar.telefono).toContain("9981234567");
    expect(llamar.telefonoAlterno).toContain("9987654321");
  });

  it("no reabre como incidencia una entrega que ya cerró; dentro del minuto sí", async () => {
    const t = await contexto();
    const pedido = (haceMs: number) => makeOrder({ organizationId: t.organizationId, propertyId: t.propertyIdA, status: "entregado", assignedRepartidorId: t.staff.repartidor.id, deliveredAt: new Date(Date.now() - haceMs).toISOString() });
    const viejo = pedido(5 * 60_000);
    const reciente = pedido(5_000);
    t.restaurantesRepo.seedOrder(viejo);
    t.restaurantesRepo.seedOrder(reciente);
    const reportar = (id: string) => t.app.request(`/v1/restaurantes/${t.propertyIdA}/repartidor/orders/${id}/status`, authedJson(t.staff.repartidor.token, { status: "problema", incidentNote: "Faltó un refresco" }, "PATCH"));
    expect((await reportar(viejo.id)).status).toBe(409);
    expect((await reportar(reciente.id)).status).toBe(200);
  });
});

describe("lectura inicial de sucursales", () => {
  it("el repartidor no recibe la hora de la última venta y una organización suspendida no recibe nada", async () => {
    const t = await contexto();
    t.restaurantesRepo.seedOrder(makeOrder({ organizationId: t.organizationId, propertyId: t.propertyIdA }));
    const ventas = async (token: string) => ((await (await t.app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(token))).json()) as { branches: { ultimaVenta: string | null }[] }).branches.map((b) => b.ultimaVenta);
    expect((await ventas(t.staff.repartidor.token)).every((v) => v === null)).toBe(true);
    expect((await ventas(t.staff.owner.token)).some((v) => v !== null)).toBe(true);
    t.restaurantesRepo.seedOrganization({ id: t.organizationId, slug: "los-taquitos-de-pm", name: "Los Taquitos de PM", status: "suspended" });
    const res = await t.app.request("/v1/restaurantes/los-taquitos-de-pm/admin/branches", authedGet(t.staff.owner.token));
    expect(res.status).toBe(403);
  });
});

describe("número de WhatsApp", () => {
  it("el número compartido de la cuenta no se amarra a una sucursal, ni se toma uno con credencial de otra organización", async () => {
    const t = await contexto();
    await t.restaurantesRepo.upsertWhatsappChannelConfig(t.organizationId, "111112222233333");
    const app = buildApp({ ...t.deps, ...numerosEnMeta(t.deps, { [t.organizationId]: ["444445555566666", "999998888877777"] }, { "999998888877777": t.otherOrganizationId }) });
    const sucursal = `${t.base}/config/sucursales/${t.propertyIdA}/whatsapp`;
    expect((await app.request(sucursal, authedJson(t.staff.adminSucursalA.token, { phoneNumberId: "111112222233333" }, "PUT"))).status).toBe(409);
    expect((await app.request(sucursal, authedJson(t.staff.owner.token, { phoneNumberId: "999998888877777" }, "PUT"))).status).toBe(409);
    expect((await app.request(`${t.base}/config/whatsapp`, authedJson(t.staff.owner.token, { phoneNumberId: "999998888877777" }, "PUT"))).status).toBe(409);
    expect((await app.request(sucursal, authedJson(t.staff.owner.token, { phoneNumberId: "444445555566666" }, "PUT"))).status).toBe(200);
    // Uno que Meta no lista en la cuenta de esta organización no se guarda en la sucursal.
    expect((await app.request(sucursal, authedJson(t.staff.owner.token, { phoneNumberId: "777778888899999" }, "PUT"))).status).toBe(409);
    expect((await t.restaurantesRepo.listWhatsappBranchChannels(t.organizationId)).map((n) => n.phoneNumberId)).toEqual(["444445555566666"]);
  });
});
