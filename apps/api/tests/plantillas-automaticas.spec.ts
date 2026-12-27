// Plantillas de WhatsApp que se dan de alta y se activan solas (migracion 0118): alta tras conectar, webhook de estado, tarea programada, avance del dueno y
// botones de la consola. Sin red: Meta y las funciones SQL son dobles (support/base-plantillas-falsa.ts).
import { createHmac } from "node:crypto";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { resetDefaultRateLimiterForTests } from "@atiende/core-ratelimit";
import { MetaGraphReadError, MetaTemplateError } from "@atiende/whatsapp-gateway";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { altaTrasConectar, avancePlantillas, ponerAlDia, procesarWebhookDeCuenta, registrarWaba, sincronizarPendientes } from "../src/mensajeria/alta-plantillas.ts";
import type { DepsPlantillas } from "../src/mensajeria/alta-plantillas.ts";
import { PLANTILLAS_META, cuerpoCreacionMeta } from "../src/mensajeria/plantillas-meta.ts";
import { superadminWhatsappMetaRoutes } from "../src/routes/superadmin-whatsapp-meta.ts";
import { isSensitiveRoute } from "../src/superadmin-seguridad/step-up.ts";
import { TEST_ENV } from "./fixtures.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";
import { BasePlantillasFalsa, MetaFalsa } from "./support/base-plantillas-falsa.ts";

const ORG = "00000000-0000-4000-8000-0000000000b1";
const ORG_B = "00000000-0000-4000-8000-0000000000b2";
const WABA = "102290129340398";
const WABA_PROPIA = "9876543210";
const TOTAL = PLANTILLAS_META.length;
const TOKEN = "token-plataforma-de-prueba";

let base: BasePlantillasFalsa;
let meta: MetaFalsa;
let deps: DepsPlantillas;
const credencial = { id: "cred-1", organizationId: ORG_B, wabaId: WABA_PROPIA, accessToken: "token-propio", phoneNumberIds: [] };
const conCredencial = () => ({ whatsappMeta: { resolutor: { todas: async () => [credencial] } } }) as unknown as Partial<DepsPlantillas>;
const registrar = (organizationId = ORG, wabaId = WABA) => registrarWaba(deps, { organizationId, wabaId, origen: "registro_integrado", coexistencia: false });
const todas = (estado: string) => Object.fromEntries(PLANTILLAS_META.map((p) => [p.nombre, estado]));

beforeEach(() => {
  resetDefaultRateLimiterForTests();
  base = new BasePlantillasFalsa();
  meta = new MetaFalsa();
  deps = { engine: base.motor(), env: { ...TEST_ENV, whatsappAccessToken: TOKEN }, plantillasMeta: meta } as DepsPlantillas;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("alta", () => {
  it("manda solo las que faltan, con el cuerpo del catalogo, y toma el estado de las que ya estaban; repetir no crea nada", async () => {
    await registrar();
    meta.poner(WABA, "pedido_en_camino", "APPROVED");
    expect(await ponerAlDia(deps, { wabaId: WABA, token: TOKEN, crear: () => true })).toEqual({ enviadas: TOTAL - 1, noAceptadas: 0, pendientes: 0 });
    expect(meta.altas).toHaveLength(TOTAL - 1);
    expect(meta.altas[0]!.cuerpo).toEqual(cuerpoCreacionMeta(PLANTILLAS_META[0]!));
    expect(base.estados(WABA)).toEqual({ ...todas("PENDING"), pedido_en_camino: "APPROVED" });
    await ponerAlDia(deps, { wabaId: WABA, token: TOKEN, crear: () => true });
    expect(meta.altas).toHaveLength(TOTAL - 1);
  });

  it("una que Meta no acepta queda con su motivo y avisa; las demas siguen", async () => {
    await registrar();
    meta.alCrear = (n) => {
      if (n === "reactivacion_promo") throw new MetaTemplateError("rechazada", "x", { graphCode: 100, graphSubcode: 2388299 });
    };
    expect(await ponerAlDia(deps, { wabaId: WABA, token: TOKEN, crear: () => true })).toEqual({ enviadas: TOTAL - 1, noAceptadas: 1, pendientes: 0 });
    expect(base.wabas.get(WABA)!.plantillas.get("reactivacion_promo")).toEqual({ estado: "ERROR", motivo: "META_2388299" });
    expect(base.avisos.map((a) => [a.evento, a.organizationId])).toEqual([["restaurantes.whatsapp.plantilla_detenida", ORG], ["superadmin.whatsapp.plantilla_detenida", null]]);
    expect(base.avisos[1]!.enlace).toBe(`/superadmin/organizaciones/${ORG}/whatsapp`);
  });

  it("el limite de Meta detiene la pasada, no avisa a nadie y la tarea programada la termina", async () => {
    await registrar();
    let n = 0;
    meta.alCrear = () => {
      n += 1;
      if (n > 6) throw new MetaTemplateError("limite", "x", { graphCode: 80007 });
    };
    const r = await ponerAlDia(deps, { wabaId: WABA, token: TOKEN, crear: () => true });
    expect(r).toEqual({ enviadas: 6, noAceptadas: 0, pendientes: TOTAL - 6 });
    expect(meta.altas).toHaveLength(8);
    expect(base.avisos).toEqual([]);
    meta.alCrear = null;
    expect(await sincronizarPendientes(deps)).toEqual({ disponible: true, consultadas: 1, fallidas: 0 });
    expect(base.estados(WABA)).toEqual(todas("PENDING"));
  });

  it("tras conectar nunca lanza: Meta caida, cuenta de otra organizacion, base sin migrar o error de base", async () => {
    const alta = (organizationId = ORG) => altaTrasConectar(deps, { organizationId, wabaId: WABA, coexistencia: true }, async (p) => void (await p));
    meta.alListar = () => {
      throw new MetaGraphReadError("x", { graphCode: 190 });
    };
    expect(await alta()).toBe("en_revision");
    expect(base.wabas.get(WABA)).toMatchObject({ coexistencia: true, origen: "registro_integrado" });
    expect(base.estados(WABA)).toEqual(todas("POR_ENVIAR"));
    expect(await alta(ORG_B)).toBe("no_disponible");
    for (const code of ["42883", "XX000"]) {
      base.falla = code;
      expect(await alta()).toBe("no_disponible");
    }
  });
});

describe("webhook de la cuenta", () => {
  const cambio = (event: string, nombre = "pedido_en_camino", wabaId = WABA, reason = "NONE") => ({ entry: [{ id: wabaId, changes: [{ field: "message_template_status_update", value: { event, message_template_name: nombre, message_template_language: "es-MX", reason } }] }] });
  const plataforma = { tipo: "plataforma", excluidos: new Set<string>() } as const;
  const propia = { tipo: "credencial", credencialId: "cred-1", organizationId: ORG_B, numeros: new Set<string>() } as const;

  it("APPROVED la activa sola; REJECTED la apaga y avisa al dueno y al superadmin; repetirlo no vuelve a avisar", async () => {
    await registrar();
    await procesarWebhookDeCuenta(deps, cambio("APPROVED"), plataforma);
    expect(await avancePlantillas(deps, ORG)).toEqual({ conectada: true, total: TOTAL, aprobados: 1, enRevision: TOTAL - 1, conProblema: 0 });
    expect(base.avisos).toEqual([]);
    await procesarWebhookDeCuenta(deps, cambio("REJECTED", "pedido_en_camino", WABA, "INVALID_FORMAT"), plataforma);
    await procesarWebhookDeCuenta(deps, cambio("REJECTED", "pedido_en_camino", WABA, "INVALID_FORMAT"), plataforma);
    expect(await avancePlantillas(deps, ORG)).toEqual({ conectada: true, total: TOTAL, aprobados: 0, enRevision: TOTAL - 1, conProblema: 1 });
    expect(base.avisos.map((a) => a.evento)).toEqual(["restaurantes.whatsapp.plantilla_detenida", "superadmin.whatsapp.plantilla_detenida"]);
  });

  it("cada app habla solo por su cuenta; una plantilla ajena al catalogo no cambia nada", async () => {
    deps = { ...deps, ...conCredencial() };
    await registrar();
    await registrar(ORG_B, WABA_PROPIA);
    await procesarWebhookDeCuenta(deps, cambio("APPROVED", "pedido_en_camino", WABA_PROPIA), plataforma);
    await procesarWebhookDeCuenta(deps, cambio("APPROVED", "pedido_en_camino", WABA), propia);
    await procesarWebhookDeCuenta(deps, cambio("APPROVED", "otra"), plataforma);
    expect([...Object.values(base.estados(WABA)), ...Object.values(base.estados(WABA_PROPIA))]).not.toContain("APPROVED");
    await procesarWebhookDeCuenta(deps, cambio("APPROVED", "pedido_en_camino", WABA_PROPIA), propia);
    expect(base.estados(WABA_PROPIA).pedido_en_camino).toBe("APPROVED");
  });

  it("cuenta desconectada: avisa una vez y deja de consultarse", async () => {
    await registrar();
    const fuera = { entry: [{ id: "2949482758682047", changes: [{ field: "account_update", value: { event: "PARTNER_REMOVED", waba_info: { waba_id: WABA } } }] }] };
    await procesarWebhookDeCuenta(deps, fuera, plataforma);
    await procesarWebhookDeCuenta(deps, fuera, plataforma);
    expect(base.avisos.map((a) => a.evento)).toEqual(["restaurantes.whatsapp.cuenta_desconectada"]);
    expect(await sincronizarPendientes(deps)).toMatchObject({ consultadas: 0 });
  });

  it("por HTTP: exige la firma de Meta, aplica el cambio, acusa contra la base sin migrar y pide reintento ante un error real", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp({ ...ctx.deps, engine: base.motor(ctx.deps.engine), plantillasMeta: meta });
    await registrar();
    const mandar = (secreto: string) => {
      const body = JSON.stringify(cambio("APPROVED"));
      return app.request("/v1/restaurantes/whatsapp/webhook", { method: "POST", body, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secreto).update(body).digest("hex")}` } });
    };
    expect((await mandar("otro-secreto")).status).toBe(401);
    expect(base.estados(WABA).pedido_en_camino).toBe("POR_ENVIAR");
    expect((await mandar(ctx.deps.env.whatsappAppSecret)).status).toBe(200);
    expect(base.estados(WABA).pedido_en_camino).toBe("APPROVED");
    base.falla = "42883";
    expect((await mandar(ctx.deps.env.whatsappAppSecret)).status).toBe(200);
    base.falla = "XX000";
    expect((await mandar(ctx.deps.env.whatsappAppSecret)).status).toBe(503);
  });
});

describe("tarea programada", () => {
  it("solo consulta cuentas con algo pendiente y una que falla no detiene a la otra", async () => {
    await registrar();
    await registrar(ORG_B, "700002");
    await registrar(ORG_B, "700003");
    for (const p of PLANTILLAS_META) meta.poner("700003", p.nombre, "APPROVED");
    await ponerAlDia(deps, { wabaId: "700003", token: TOKEN, crear: () => false });
    meta.lecturas = 0;
    meta.alListar = (w) => {
      if (w === WABA) throw new MetaGraphReadError("x", { httpStatus: 500 });
    };
    expect(await sincronizarPendientes(deps)).toEqual({ disponible: true, consultadas: 1, fallidas: 1 });
    expect(meta.lecturas).toBe(2);
    expect(base.estados("700002")).toEqual(todas("PENDING"));
  });

  it("no da de alta plantillas que nadie pidio mandar", async () => {
    await registrar();
    base.wabas.get(WABA)!.plantillas.set("pedido_en_camino", { estado: "ERROR", motivo: "META_100" });
    await sincronizarPendientes(deps);
    expect(meta.altas.map((a) => a.cuerpo.name)).not.toContain("pedido_en_camino");
    expect(meta.altas).toHaveLength(TOTAL - 1);
  });

  it("GET /internal/whatsapp/plantillas: 401 sin secreto; sin la 0118 responde 200 not_available", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    base.falla = "42883";
    const app = buildApp({ ...ctx.deps, engine: base.motor(ctx.deps.engine), plantillasMeta: meta });
    expect((await app.request("/internal/whatsapp/plantillas")).status).toBe(401);
    const r = await app.request("/internal/whatsapp/plantillas", { headers: { authorization: `Bearer ${ctx.deps.env.internalSecret}` } });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, status: "not_available", consultadas: 0, fallidas: 0 });
    expect(meta.lecturas).toBe(0);
  });
});

describe("conectar el numero", () => {
  const ENV_ES = { whatsappEmbeddedSignup: true, metaAppId: "1234567890", whatsappEsConfigId: "555666777", whatsappSystemUserId: "998877", whatsappAccessToken: TOKEN };
  async function montar(numeros: object[]) {
    const llamadas: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const ruta = new URL(url).pathname;
      llamadas.push(`${init?.method} ${ruta}`);
      const body = ruta.endsWith("/oauth/access_token") ? { access_token: "EAAB" + "z".repeat(40) } : ruta.endsWith("/phone_numbers") ? { data: numeros } : { success: true };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp({ ...ctx.deps, engine: base.motor(ctx.deps.engine), plantillasMeta: meta, env: { ...ctx.deps.env, ...ENV_ES } });
    const raiz = `/v1/restaurantes/${ctx.propertyIdA}/admin/config`;
    return { ctx, app, llamadas, sucursal: `${raiz}/sucursales/${ctx.propertyIdA}/whatsapp/embedded-signup`, cuenta: `${raiz}/whatsapp/embedded-signup`, avance: `${raiz}/whatsapp/plantillas` };
  }
  const CUERPO = { code: "AQBcodigo-de-meta-123", wabaId: WABA, phoneNumberId: "555000111" };
  const NUMERO = { id: "555000111", display_phone_number: "+52 999 123 4567", verified_name: "Demo" };

  it("al terminar manda los mensajes a revision y el dueno ve el avance; si Meta los rechaza todos, el numero queda conectado igual", async () => {
    const t = await montar([NUMERO]);
    const r = await t.app.request(t.sucursal, authedJson(t.ctx.staff.owner.token, CUERPO));
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ coexistencia: false, mensajes: "en_revision", pin: expect.stringMatching(/^\d{6}$/) as unknown });
    expect(meta.altas).toHaveLength(TOTAL);
    expect(meta.altas.every((a) => a.token === TOKEN && a.wabaId === WABA)).toBe(true);
    expect(await (await t.app.request(t.avance, authedGet(t.ctx.staff.owner.token))).json()).toEqual({ conectada: true, total: TOTAL, aprobados: 0, enRevision: TOTAL, conProblema: 0 });
    expect((await t.app.request(t.avance, authedGet(t.ctx.staff.staffSucursalA.token))).status).toBe(403);

    base = new BasePlantillasFalsa();
    meta = new MetaFalsa();
    meta.alCrear = () => {
      throw new MetaTemplateError("rechazada", "x", { graphCode: 100 });
    };
    const t2 = await montar([NUMERO]);
    expect((await t2.app.request(t2.sucursal, authedJson(t2.ctx.staff.owner.token, CUERPO))).status).toBe(201);
    expect(base.estados(WABA)).toEqual(todas("ERROR"));
  });

  it("numero de la app del celular (coexistencia): sin phone_number_id, sin PIN y sin registrarlo", async () => {
    const t = await montar([{ ...NUMERO, is_on_biz_app: true }]);
    const r = await t.app.request(t.sucursal, authedJson(t.ctx.staff.owner.token, { ...CUERPO, phoneNumberId: null, appDelCelular: true }));
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ phoneNumberId: "555000111", coexistencia: true, pin: null });
    expect(t.llamadas.some((l) => l.endsWith("/register"))).toBe(false);
    expect(base.wabas.get(WABA)!.coexistencia).toBe(true);
  });

  it("un numero para toda la cuenta: se conecta desde Configuracion; si la cuenta es por sucursal responde 409", async () => {
    const t = await montar([NUMERO]);
    const token = t.ctx.staff.owner.token;
    expect(await (await t.app.request(t.cuenta, authedGet(token))).json()).toMatchObject({ disponible: false, numeroPorSucursal: true, appId: null });
    expect((await t.app.request(t.cuenta, authedJson(token, CUERPO))).status).toBe(409);
    expect(t.llamadas).toEqual([]);
    await t.ctx.restaurantesRepo.upsertWhatsAppAgentConfig(t.ctx.organizationId, null, { perfil: "generico", agentName: null, businessName: "Grupo", toneStyle: null, deliveryTimeText: null } as never);
    expect(await (await t.app.request(t.cuenta, authedGet(token))).json()).toMatchObject({ disponible: true, numeroPorSucursal: false, appId: "1234567890" });
    expect((await t.app.request(t.cuenta, authedJson(t.ctx.staff.staffSucursalA.token, CUERPO))).status).toBe(403);
    expect((await t.app.request(t.cuenta, authedJson(token, CUERPO))).status).toBe(201);
    expect((await t.ctx.restaurantesRepo.getWhatsappChannelConfig(t.ctx.organizationId)).phoneNumberId).toBe("555000111");
  });
});

describe("consola del superadmin", () => {
  const raiz = `/superadmin/organizaciones/${ORG}/whatsapp-meta/plantillas`;
  function consola(extra: Partial<DepsPlantillas> = {}) {
    const app = new Hono<CoreAuthHonoEnv>();
    app.use("*", async (c, next) => {
      c.set("userId", "00000000-0000-4000-8000-0000000000aa");
      await next();
    });
    app.onError((err, c) => (err instanceof ApiError ? c.json({ error: err.message }, err.status as 400) : c.json({ error: "interno" }, 500)));
    app.route("/", superadminWhatsappMetaRoutes({ ...deps, ...extra } as unknown as AppDeps));
    return (ruta: string, method = "POST") => app.request(`${raiz}${ruta}`, { method });
  }

  it("ambos botones piden verificacion como las demas escrituras", () => {
    for (const a of ["enviar", "actualizar"]) expect(isSensitiveRoute("POST", `${raiz}/${a}`)).toBe(true);
    expect(isSensitiveRoute("GET", raiz)).toBe(false);
  });

  it("enviar manda las que faltan; actualizar solo lee; ambos dejan rastro y la lectura trae el motivo", async () => {
    const pedir = consola();
    expect((await pedir("/enviar")).status).toBe(409);
    await registrar();
    expect((await (await pedir("/actualizar")).json()) as object).toEqual({ cuentas: [{ wabaId: WABA, lectura: "ok", enviadas: 0, noAceptadas: 0, pendientes: 0 }] });
    expect(meta.altas).toHaveLength(0);
    expect(await (await pedir("/enviar")).json()).toEqual({ cuentas: [{ wabaId: WABA, lectura: "ok", enviadas: TOTAL, noAceptadas: 0, pendientes: 0 }] });
    meta.poner(WABA, "pedido_en_camino", "REJECTED", "INVALID_FORMAT");
    await pedir("/actualizar");
    expect(base.estados(WABA).pedido_en_camino).toBe("REJECTED");
    expect(base.acciones.map((a) => a[2])).toEqual(["plantillas_enviadas", "plantillas_actualizadas", "plantillas_enviadas", "plantillas_actualizadas"]);
    const texto = await (await pedir("", "GET")).text();
    expect(texto).not.toContain(TOKEN);
    const vista = JSON.parse(texto) as { estado: string; plantillas: Array<{ nombre: string; enMeta: unknown[] }> };
    expect(vista.estado).toBe("leida");
    expect(vista.plantillas.find((p) => p.nombre === "pedido_en_camino")!.enMeta).toEqual([{ wabaId: WABA, estado: "REJECTED", motivo: "INVALID_FORMAT" }]);
  });

  it("app propia: usa su token y registra la cuenta; actualizar antes de mandar lo dice; sin la 0118 responde 503", async () => {
    const app = consola({ whatsappMeta: { resolutor: { todas: async () => [{ ...credencial, organizationId: ORG }] } } as unknown as AppDeps["whatsappMeta"] });
    expect((await app("/actualizar")).status).toBe(409);
    expect((await app("/enviar")).status).toBe(200);
    expect(meta.altas.every((a) => a.token === "token-propio")).toBe(true);
    expect(base.wabas.get(WABA_PROPIA)!.origen).toBe("credencial");
    base.falla = "42883";
    expect((await app("/enviar")).status).toBe(503);
  });
});
