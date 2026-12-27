// Alta de plantillas en una WABA sin red (fetch falso): cuerpo exacto, token solo en la cabecera, «ya existe» como exito, clasificacion de errores y
// redaccion. Y lectura de los webhooks de la cuenta (estado de plantilla y desconexion) con los ejemplos de la documentacion de Meta.
import { describe, expect, it } from "vitest";
import { MetaTemplateClient, MetaTemplateError } from "../src/providers/meta-template-client.ts";
import { extractMetaDisconnectedWabas, extractMetaTemplateUpdates } from "../src/template-status.ts";

const TOKEN = "EAAB" + "x".repeat(40);
const WABA = "102290129340398";
const CUERPO = { name: "pedido_en_camino", language: "es_MX", category: "UTILITY", components: [] };

function cliente(status: number, body: unknown) {
  const llamadas: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    llamadas.push({ url, init });
    if (status === 0) throw new Error(`socket cerrado ${TOKEN}`);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { llamadas, c: new MetaTemplateClient({ accessToken: TOKEN, apiVersion: "v27.0", fetchImpl, baseUrl: "https://graph.test" }) };
}
const error = (code: number, extra: object = {}) => ({ error: { message: `(#${code}) fallo ${TOKEN}`, code, ...extra } });

describe("MetaTemplateClient.crear", () => {
  it("POST /{WABA}/message_templates con el cuerpo tal cual y el token solo en Authorization", async () => {
    const { c, llamadas } = cliente(200, { id: "1", status: "PENDING", category: "UTILITY" });
    expect(await c.crear(WABA, CUERPO)).toEqual({ yaExistia: false, estado: "PENDING" });
    expect(llamadas[0]!.url).toBe(`https://graph.test/v27.0/${WABA}/message_templates`);
    expect(llamadas[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(llamadas[0]!.init.body))).toEqual(CUERPO);
    expect(new Headers(llamadas[0]!.init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("«ya existe» cuenta como exito, con subcodigo o solo con el texto", async () => {
    expect(await cliente(400, error(100, { error_subcode: 2388024 })).c.crear(WABA, CUERPO)).toEqual({ yaExistia: true, estado: null });
    expect(await cliente(400, error(100, { error_user_title: "Content in this language already exists" })).c.crear(WABA, CUERPO)).toEqual({ yaExistia: true, estado: null });
  });

  it.each([
    [429, error(4), "limite"],
    [400, error(80007), "limite"],
    [401, error(190), "permiso"],
    [403, error(200), "permiso"],
    [500, error(2), "transitorio"],
    [400, error(100, { error_subcode: 2388299 }), "rechazada"],
    [0, null, "transitorio"],
  ] as const)("HTTP %s se clasifica y nunca muestra el token", async (status, body, tipo) => {
    const err = (await cliente(status, body).c.crear(WABA, CUERPO).catch((e: unknown) => e)) as MetaTemplateError;
    expect(err).toBeInstanceOf(MetaTemplateError);
    expect(err.tipo).toBe(tipo);
    expect(err.message).not.toContain(TOKEN);
  });

  it("un waba_id con otra forma no sale a la red", async () => {
    const { c, llamadas } = cliente(200, {});
    await expect(c.crear("../me", CUERPO)).rejects.toBeInstanceOf(MetaTemplateError);
    expect(llamadas).toHaveLength(0);
  });
});

describe("webhooks de la cuenta", () => {
  const conPlantilla = (value: object, id: unknown = WABA) => ({ object: "whatsapp_business_account", entry: [{ id, time: 1, changes: [{ field: "message_template_status_update", value }] }] });
  const valor = { event: "APPROVED", message_template_id: 1, message_template_name: "pedido_en_camino", message_template_language: "es-MX", reason: "NONE" };

  it("aprobada, rechazada con motivo y reactivada", () => {
    expect(extractMetaTemplateUpdates(conPlantilla(valor))).toEqual([{ wabaId: WABA, nombre: "pedido_en_camino", idioma: "es_MX", estado: "APPROVED", motivo: null }]);
    expect(extractMetaTemplateUpdates(conPlantilla({ ...valor, event: "REJECTED", reason: "INVALID_FORMAT" }))[0]).toMatchObject({ estado: "REJECTED", motivo: "INVALID_FORMAT" });
    expect(extractMetaTemplateUpdates(conPlantilla({ ...valor, event: "REINSTATED" }))[0]).toMatchObject({ estado: "APPROVED" });
  });

  it("los avisos que no cambian el uso, otros campos y formas raras no producen nada", () => {
    for (const event of ["FLAGGED", "LOCKED", "constructor", 7]) expect(extractMetaTemplateUpdates(conPlantilla({ ...valor, event }))).toEqual([]);
    expect(extractMetaTemplateUpdates(conPlantilla(valor, "x"))).toEqual([]);
    for (const raro of [null, "x", { entry: 1 }, { entry: [null, { changes: [null, { field: "message_template_status_update" }] }] }]) expect(extractMetaTemplateUpdates(raro)).toEqual([]);
    expect(extractMetaTemplateUpdates(conPlantilla({ ...valor, reason: "texto libre de Meta" }))[0]!.motivo).toBeNull();
  });

  it("desconexion: PARTNER_REMOVED trae la WABA en waba_info y ACCOUNT_OFFBOARDED en entry.id", () => {
    const cuenta = (id: string, value: object) => ({ entry: [{ id, changes: [{ field: "account_update", value }] }] });
    expect(extractMetaDisconnectedWabas(cuenta("2949482758682047", { event: "PARTNER_REMOVED", waba_info: { waba_id: WABA } }))).toEqual([WABA]);
    expect(extractMetaDisconnectedWabas(cuenta(WABA, { event: "ACCOUNT_OFFBOARDED" }))).toEqual([WABA]);
    expect(extractMetaDisconnectedWabas(cuenta(WABA, { event: "PARTNER_ADDED", waba_info: { waba_id: WABA } }))).toEqual([]);
  });
});
