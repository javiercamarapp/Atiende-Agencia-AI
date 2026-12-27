// Invitaciones del equipo: qué demuestra el token, quién puede gestionarlas y cuándo dejan de valer.
import { describe, expect, it } from "vitest";
import { hashInviteToken } from "@atiende/core-auth";
import { hashPassword, verifyPassword } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";
import type { RestaurantesKpiStaff } from "./restaurantes-admin-kpis-fixtures.ts";
import { jsonRequestInit } from "./fixtures.ts";
import { tokenDelCorreo } from "./support/token-invitacion.ts";

const CLAVE = "correcto-caballo-batería";
const NUEVO = "persona.nueva@ejemplo.test";

async function setup() {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const app = buildApp(ctx.deps);
  const core = ctx.deps.coreRepo as InMemoryCoreRepository;
  const base = `/v1/restaurantes/${ctx.propertyIdA}/admin/staff`;
  const json = async <T = Record<string, unknown>>(res: Response | Promise<Response>) => (await (await res).json()) as T;
  let n = 0;
  /** Invitación sembrada directamente, para poder tener varias del mismo correo o de otra época. */
  const sembrar = async (i: { email: string; rol: "owner" | "admin" | "staff" | "repartidor"; por: string; sucursales?: readonly string[] | null }) => {
    const token = `token-sembrado-${++n}`;
    const plataforma = i.rol === "owner" || i.rol === "admin" ? i.rol : "member";
    const fila = await core.createStaffInvite({ email: i.email, organizationId: ctx.organizationId, platformRole: plataforma, verticalRole: i.rol, propertyIds: i.sucursales ?? null, tokenHash: hashInviteToken(token), invitedBy: i.por, expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    return { id: fila.id, token };
  };
  return {
    ...ctx, app, core, base, json, sembrar,
    invitar: (quien: RestaurantesKpiStaff, email: string, verticalRole: string) => app.request(`${base}/invitaciones`, authedJson(quien.token, { email, verticalRole })),
    aceptar: (cuerpo: object, sesion?: string) => app.request("/auth/accept-invite", sesion ? authedJson(sesion, cuerpo) : jsonRequestInit(cuerpo)),
    consultar: (token: string) => app.request("/auth/accept-invite/consultar", jsonRequestInit({ token })),
    membresia: async (userId: string) => (await core.findMembershipsByUserId(userId)).find((m) => m.organizationId === ctx.organizationId),
    pendientes: async () => (await core.listPendingStaffInvites(ctx.organizationId)).map((i) => i.id),
  };
}

describe("el token solo viaja en el correo", () => {
  it("ni crear, ni listar, ni reenviar lo devuelven a quien invita", async () => {
    const t = await setup();
    const creada = await (await t.invitar(t.staff.owner, NUEVO, "staff")).text();
    const primero = tokenDelCorreo(t.restaurantesRepo, NUEVO);
    const { id } = JSON.parse(creada) as { id: string };
    const lista = await (await t.app.request(`${t.base}/invitaciones`, authedGet(t.staff.owner.token))).text();
    const reenviada = await t.app.request(`${t.base}/invitaciones/${id}/reenviar`, authedJson(t.staff.owner.token, {}));
    expect(reenviada.status).toBe(200);
    const segundo = tokenDelCorreo(t.restaurantesRepo, NUEVO);
    expect(segundo).not.toBe(primero);
    for (const texto of [creada, lista, await reenviada.text()]) {
      expect(texto).not.toContain("inviteToken");
      expect(texto).not.toContain(primero);
      expect(texto).not.toContain(segundo);
      expect(texto).not.toContain(hashInviteToken(primero));
    }
  });

  it("reenviar deja sin efecto el enlace anterior y el nuevo sí crea la cuenta", async () => {
    const t = await setup();
    const { id } = await t.json<{ id: string }>(t.invitar(t.staff.owner, NUEVO, "staff"));
    const primero = tokenDelCorreo(t.restaurantesRepo, NUEVO);
    await t.app.request(`${t.base}/invitaciones/${id}/reenviar`, authedJson(t.staff.owner.token, {}));
    expect((await t.aceptar({ token: primero, fullName: "Persona", password: CLAVE })).status).toBe(400);
    expect((await t.aceptar({ token: tokenDelCorreo(t.restaurantesRepo, NUEVO), fullName: "Persona", password: CLAVE })).status).toBe(200);
  });

  it("la respuesta dice si el correo puede salir: sin proveedor configurado, correoEncolado=false", async () => {
    const t = await setup();
    expect(await t.json(t.invitar(t.staff.owner, NUEVO, "staff"))).toMatchObject({ correoEncolado: false });
    const conCorreo = buildApp({ ...t.deps, env: { ...t.deps.env, resend: { ...t.deps.env.resend, apiKey: "re_prueba" } } });
    expect(await t.json(conCorreo.request(`${t.base}/invitaciones`, authedJson(t.staff.owner.token, { email: "otra@ejemplo.test", verticalRole: "staff" })))).toMatchObject({ correoEncolado: true });
  });

  it("no hay dos invitaciones vivas para el mismo correo: la segunda es 409", async () => {
    const t = await setup();
    expect((await t.invitar(t.staff.owner, NUEVO, "admin")).status).toBe(201);
    expect((await t.invitar(t.staff.admin, NUEVO.toUpperCase(), "repartidor")).status).toBe(409);
    expect(await t.pendientes()).toHaveLength(1);
  });
});

describe("invitación para una cuenta que ya existe", () => {
  it("sin sesión: 409, sin tokens, sin membresía, y la contraseña de la cuenta queda intacta", async () => {
    const t = await setup();
    const persona = t.staff.otroOrgOwner;
    expect((await t.invitar(t.staff.owner, persona.email, "repartidor")).status).toBe(201);
    const token = tokenDelCorreo(t.restaurantesRepo, persona.email);
    const res = await t.aceptar({ token, fullName: "Otra persona", password: "otra-clave-larga" });
    expect(res.status).toBe(409);
    const cuerpo = await t.json(res);
    expect(cuerpo).toMatchObject({ code: "staff_invite_requiere_sesion" });
    expect(cuerpo).not.toHaveProperty("token");
    expect(cuerpo).not.toHaveProperty("refreshToken");
    expect(await t.membresia(persona.id)).toBeUndefined();
    const cuenta = await t.core.findStaffById(persona.id);
    expect(await verifyPassword(persona.password, cuenta!.passwordHash!)).toBe(true);
    expect(cuenta!.fullName).toBe("owner-otro");
    expect(await t.pendientes()).toHaveLength(1);
  });

  it("con la sesión de OTRA cuenta: 403 y nadie gana acceso; con una sesión inválida: 401", async () => {
    const t = await setup();
    const persona = t.staff.otroOrgOwner;
    const { token } = await t.sembrar({ email: persona.email, rol: "admin", por: t.staff.owner.id });
    const ajena = await t.aceptar({ token, fullName: "X", password: CLAVE }, t.staff.owner.token);
    expect(ajena.status).toBe(403);
    expect(await t.json(ajena)).toMatchObject({ code: "staff_invite_otra_cuenta" });
    expect((await t.aceptar({ token, fullName: "X", password: CLAVE }, "no-es-un-jwt")).status).toBe(401);
    expect(await t.membresia(persona.id)).toBeUndefined();
  });

  it("con un token de acceso anterior a cerrar todas las sesiones: 401, sin membresía ni sesión nueva", async () => {
    const t = await setup();
    const persona = t.staff.otroOrgOwner;
    const { token } = await t.sembrar({ email: persona.email, rol: "staff", por: t.staff.owner.id });
    await new Promise((r) => setTimeout(r, 1_100)); // el JWT cuenta en segundos
    await t.core.revokeAllRefreshTokens(persona.id);
    expect((await t.aceptar({ token }, persona.token)).status).toBe(401);
    expect(await t.membresia(persona.id)).toBeUndefined();
  });

  it("con SU sesión: se agrega la membresía y la sesión nueva trae las dos organizaciones", async () => {
    const t = await setup();
    const persona = t.staff.otroOrgOwner;
    const { token } = await t.sembrar({ email: persona.email, rol: "staff", por: t.staff.owner.id });
    const res = await t.aceptar({ token }, persona.token);
    expect(res.status).toBe(200);
    const sesion = await t.json<{ email: string; organizations: ReadonlyArray<{ id: string; rol: string }> }>(res);
    expect(sesion.email).toBe(persona.email);
    expect(new Map(sesion.organizations.map((o) => [o.id, o.rol]))).toEqual(new Map([[t.organizationId, "staff"], [t.otherOrganizationId, "owner"]]));
  });

  it("consultar dice qué pedir sin revelar el correo completo; un token inexistente es 400", async () => {
    const t = await setup();
    const existente = await t.sembrar({ email: t.staff.otroOrgOwner.email, rol: "staff", por: t.staff.owner.id });
    const nueva = await t.sembrar({ email: NUEVO, rol: "staff", por: t.staff.owner.id });
    expect(await t.json(t.consultar(existente.token))).toEqual({ cuenta: "existente", correo: expect.stringMatching(/^o\*\*\*@/u), organizacion: "Los Taquitos de PM", rol: "staff", sucursales: null });
    expect(await t.json(t.consultar(nueva.token))).toEqual({ cuenta: "nueva", correo: "p***@ejemplo.test", organizacion: "Los Taquitos de PM", rol: "staff", sucursales: null });
    expect((await t.consultar("inexistente")).status).toBe(400);
    expect(await t.pendientes()).toHaveLength(2);
  });
});

describe("aceptar no cambia el acceso de quien ya es parte del equipo", () => {
  it("una invitación de menor rango no degrada al dueño ni deja el negocio sin dueño", async () => {
    const t = await setup();
    const { token } = await t.sembrar({ email: t.staff.owner.email, rol: "repartidor", por: t.staff.admin.id, sucursales: [t.propertyIdA] });
    expect((await t.aceptar({ token, fullName: "X", password: CLAVE })).status).toBe(409);
    const propia = await t.aceptar({ token }, t.staff.owner.token);
    expect(propia.status).toBe(409);
    expect(await t.json(propia)).toMatchObject({ code: "staff_invite_ya_miembro" });
    expect(await t.membresia(t.staff.owner.id)).toMatchObject({ platformRole: "owner", verticalRole: "owner", propertyIds: null });
  });
});

describe("dar de baja o degradar invalida invitaciones", () => {
  it("baja de un administrador: caen las que creó y las dirigidas a su correo; las demás siguen", async () => {
    const t = await setup();
    const creada = await t.sembrar({ email: NUEVO, rol: "admin", por: t.staff.admin.id });
    const dirigida = await t.sembrar({ email: t.staff.admin.email, rol: "admin", por: t.staff.owner.id });
    const ajena = await t.sembrar({ email: "tercera@ejemplo.test", rol: "staff", por: t.staff.owner.id });
    expect((await t.app.request(`${t.base}/miembros/${t.staff.admin.id}`, authedJson(t.staff.owner.token, undefined, "DELETE"))).status).toBe(200);
    expect(await t.pendientes()).toEqual([ajena.id]);
    expect((await t.aceptar({ token: creada.token, fullName: "Persona", password: CLAVE })).status).toBe(400);
    expect((await t.aceptar({ token: dirigida.token }, t.staff.admin.token)).status).toBe(400);
    expect(await t.core.findStaffByEmail(NUEVO)).toBeNull();
    expect(await t.membresia(t.staff.admin.id)).toBeUndefined();
  });

  it("degradar a personal de sucursal: caen todas las suyas; de dueño a administrador: solo las de rango dueño", async () => {
    const t = await setup();
    await t.sembrar({ email: NUEVO, rol: "staff", por: t.staff.admin.id });
    expect((await t.app.request(`${t.base}/miembros/${t.staff.admin.id}`, authedJson(t.staff.owner.token, { verticalRole: "staff" }, "PATCH"))).status).toBe(200);
    expect(await t.pendientes()).toEqual([]);

    const otra = "00000000-0000-4000-8000-000000000001";
    t.core.addStaff({ id: otra, email: "socia@ejemplo.test", fullName: "Socia", passwordHash: await hashPassword(CLAVE), createdVia: "seed", emailVerifiedAt: null });
    t.core.addMembership({ userId: otra, organizationId: t.organizationId, platformRole: "owner", verticalRole: "owner", propertyIds: null });
    await t.sembrar({ email: "a@ejemplo.test", rol: "owner", por: otra });
    const sigue = await t.sembrar({ email: "b@ejemplo.test", rol: "staff", por: otra });
    expect((await t.app.request(`${t.base}/miembros/${otra}`, authedJson(t.staff.owner.token, { verticalRole: "admin" }, "PATCH"))).status).toBe(200);
    expect(await t.pendientes()).toEqual([sigue.id]);
  });
});

describe("alcance de un administrador de sucursal y de rango", () => {
  it("solo ve, reenvía y revoca invitaciones de sus sucursales", async () => {
    const t = await setup();
    const quien = t.staff.adminSucursalA.token;
    const propia = await t.sembrar({ email: "a@ejemplo.test", rol: "staff", por: t.staff.owner.id, sucursales: [t.propertyIdA] });
    const deOtra = await t.sembrar({ email: "b@ejemplo.test", rol: "staff", por: t.staff.owner.id, sucursales: [t.propertyIdB] });
    const deAmbas = await t.sembrar({ email: "c@ejemplo.test", rol: "staff", por: t.staff.owner.id, sucursales: [t.propertyIdA, t.propertyIdB] });
    const dueno = await t.sembrar({ email: "d@ejemplo.test", rol: "owner", por: t.staff.owner.id });
    const { invitations } = await t.json<{ invitations: ReadonlyArray<{ id: string }> }>(t.app.request(`${t.base}/invitaciones`, authedGet(quien)));
    expect(invitations.map((i) => i.id)).toEqual([propia.id]);
    for (const ajena of [deOtra, deAmbas, dueno]) {
      expect((await t.app.request(`${t.base}/invitaciones/${ajena.id}`, authedJson(quien, undefined, "DELETE"))).status).toBe(404);
      expect((await t.app.request(`${t.base}/invitaciones/${ajena.id}/reenviar`, authedJson(quien, {}))).status).toBe(404);
    }
    expect(await t.pendientes()).toHaveLength(4);
    expect((await t.app.request(`${t.base}/invitaciones/${propia.id}`, authedJson(quien, undefined, "DELETE"))).status).toBe(200);
  });

  it("un administrador general ve la invitación de un dueño, pero no puede revocarla ni reenviarla", async () => {
    const t = await setup();
    const dueno = await t.sembrar({ email: "d@ejemplo.test", rol: "owner", por: t.staff.owner.id });
    const { invitations } = await t.json<{ invitations: ReadonlyArray<{ id: string; puedeGestionar: boolean }> }>(t.app.request(`${t.base}/invitaciones`, authedGet(t.staff.admin.token)));
    expect(invitations).toEqual([expect.objectContaining({ id: dueno.id, puedeGestionar: false })]);
    expect((await t.app.request(`${t.base}/invitaciones/${dueno.id}`, authedJson(t.staff.admin.token, undefined, "DELETE"))).status).toBe(403);
    expect((await t.app.request(`${t.base}/invitaciones/${dueno.id}/reenviar`, authedJson(t.staff.admin.token, {}))).status).toBe(403);
    expect(await t.pendientes()).toEqual([dueno.id]);
  });

  it("un administrador de sucursal no da de baja ni cambia el rol de quien trabaja fuera de ella", async () => {
    const t = await setup();
    const quien = t.staff.adminSucursalA.token;
    for (const persona of [t.staff.admin, t.staff.repartidor]) {
      expect((await t.app.request(`${t.base}/miembros/${persona.id}`, authedJson(quien, undefined, "DELETE"))).status).toBe(403);
      expect((await t.app.request(`${t.base}/miembros/${persona.id}`, authedJson(quien, { verticalRole: "staff" }, "PATCH"))).status).toBe(403);
    }
    expect((await t.app.request(`${t.base}/miembros/${t.staff.staffSucursalA.id}`, authedJson(quien, undefined, "DELETE"))).status).toBe(200);
  });
});

describe("tope de intentos por IP", () => {
  it("aceptar invitación: cambiar de token en cada intento no evita el 429", async () => {
    const t = await setup();
    const estados: number[] = [];
    for (let i = 0; i < 61; i += 1) estados.push((await t.aceptar({ token: `inventado-${i}`, fullName: "X", password: CLAVE })).status);
    expect(estados.slice(0, 60).every((s) => s === 400)).toBe(true);
    expect(estados[60]).toBe(429);
  });
});
