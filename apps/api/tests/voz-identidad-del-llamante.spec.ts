// Quien llama: el numero que reporta la linea solo identifica si la red lo certifico o si el cliente confirma un dato suyo. Mientras tanto se puede pedir, pero ninguna
// respuesta trae nombre, direcciones ni pedidos del titular de ese numero.
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { signVoiceCallToken, verifyVoiceCallToken, voiceCallTokenKey } from "../src/voice-call-token.ts";
import { hashVoiceSecret } from "../src/routes/verticals/restaurantes/voice-auth.ts";
import { buildTestDeps, jsonRequestInit } from "./fixtures.ts";

const RUTA = "/v1/restaurantes/los-taquitos-de-pm";
const SERVICIO = { "x-atiende-tool-secret": "vbs_sucursal", "x-atiende-internal-secret": "test-internal-secret" };
const TITULAR = "9993334444";

async function mundo() {
  const ctx = await buildTestDeps();
  const app = buildApp(ctx.deps);
  await ctx.restaurantesRepo.rotateVoiceBranchSecret(ctx.organizationId, ctx.propertyId, hashVoiceSecret("vbs_sucursal"), "rsal", 3600);
  const r = await app.request(
    `${RUTA}/orders`,
    jsonRequestInit({ branch_slug: "fco-montejo", customer_name: "Titular Real", customer_phone: TITULAR, customer_address: "Calle 23 número 123, Col. Montecristo, Mérida", canal: "domicilio", payment_method: "efectivo", items: [{ product_id: ctx.products.cocaCola, requested_quantity: 1 }], source: "voice" }, { "x-atiende-tool-secret": "test-voice-tool-secret" }),
  );
  expect(r.status).toBe(200);
  const alta = async (callId: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = SERVICIO, phone = TITULAR) => {
    const res = await app.request(`${RUTA}/voice/call-token`, jsonRequestInit({ call_id: callId, caller_phone: phone, branch_slug: "fco-montejo", ...extra }, headers));
    return { status: res.status, token: ((await res.json()) as { call_token: string }).call_token };
  };
  const post = async (path: string, body: unknown, token: string) => {
    const res = await app.request(`${RUTA}/${path}`, jsonRequestInit(body, { "x-atiende-call-token": token }));
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  return { ...ctx, app, alta, post };
}

describe("numero de la linea sin certificar", () => {
  it("la ficha y el historial no se cargan, y cotizar funciona igual", async () => {
    const m = await mundo();
    const { token } = await m.alta("c1");
    expect((await m.post("customers/lookup", {}, token)).json).toEqual({ isNew: true });
    expect((await m.post("customers/orders", {}, token)).json).toEqual({ pedidos: [], total_pedidos_anteriores: 0 });
    expect((await m.post("orders/quote", { branch_slug: "fco-montejo", items: [{ product_id: m.products.cocaCola, requested_quantity: 1 }], canal: "recoger" }, token)).status).toBe(200);
  });

  it("certificado por la red y afirmado por el servicio de voz: la ficha se abre; quien solo tiene el secreto de la sucursal no puede afirmarlo", async () => {
    const m = await mundo();
    expect((await m.post("customers/lookup", {}, (await m.alta("c1", { telefono_verificado: true })).token)).json).toMatchObject({ isNew: false, name: "Titular Real" });
    const sinServicio = await m.alta("c2", { telefono_verificado: true }, { "x-atiende-tool-secret": "vbs_sucursal" });
    expect((await m.post("customers/lookup", {}, sinServicio.token)).json).toEqual({ isNew: true });
    expect((await m.post("customers/verify", { dato: "Montecristo" }, sinServicio.token)).json).toEqual({ verificado: false });
  });

  it.each([["la colonia", "Montecristo"], ["la colonia con su palabra", "en la colonia Montecristo"]])("confirmar %s abre la ficha con un token nuevo de la MISMA llamada", async (_n, dato) => {
    const m = await mundo();
    const { token } = await m.alta("c1");
    const r = await m.post("customers/verify", { dato }, token);
    expect(r.json.verificado).toBe(true);
    const nuevo = r.json.call_token as string;
    const v = verifyVoiceCallToken(voiceCallTokenKey(m.deps.env.internalSecret), nuevo);
    const antes = verifyVoiceCallToken(voiceCallTokenKey(m.deps.env.internalSecret), token);
    expect(v.ok && antes.ok && [v.claims.call, v.claims.ph, v.claims.exp, v.claims.nv]).toEqual(antes.ok && ["c1", TITULAR, antes.claims.exp, undefined]);
    expect((await m.post("customers/lookup", {}, nuevo)).json).toMatchObject({ name: "Titular Real" });
  });

  it.each([["otra colonia", "Altabrisa"], ["palabras que tiene cualquier direccion", "calle, número, col, Mérida"], ["una lista de colonias", "Altabrisa Montecristo Cholul"], ["pocas cifras", "23"], ["un pedazo del nombre", "Monte"], ["el nombre del titular", "Titular Real"]])("%s no confirma nada", async (_n, dato) => {
    const m = await mundo();
    const { token } = await m.alta("c1");
    expect((await m.post("customers/verify", { dato }, token)).json).toEqual({ verificado: false });
  });

  it("los intentos se acaban: tras tres fallos el dato correcto ya no abre la ficha en esa llamada, y volver a marcar tiene tope por telefono", async () => {
    const m = await mundo();
    const { token } = await m.alta("c1");
    for (const dato of ["Altabrisa", "Cholul", "Temozón"]) await m.post("customers/verify", { dato }, token);
    expect((await m.post("customers/verify", { dato: "Montecristo" }, token)).json).toEqual({ verificado: false });
    for (const c of ["c2", "c3"]) {
      const { token: t } = await m.alta(c);
      for (const dato of ["Altabrisa", "Cholul", "Temozón"]) await m.post("customers/verify", { dato }, t);
    }
    expect((await m.post("customers/verify", { dato: "Montecristo" }, (await m.alta("c4")).token)).json).toEqual({ verificado: false });
  });

  it("la respuesta no distingue un numero sin registrar de un dato equivocado, y un telefono dictado nunca se confirma", async () => {
    const m = await mundo();
    const desconocido = await m.post("customers/verify", { dato: "Montecristo" }, (await m.alta("c1", {}, SERVICIO, "9990001111")).token);
    const equivocado = await m.post("customers/verify", { dato: "Altabrisa" }, (await m.alta("c2")).token);
    expect(desconocido).toEqual(equivocado);
    expect((await m.post("customers/verify", { dato: "Montecristo" }, (await m.alta("c3", { telefono_declarado: true })).token)).json).toEqual({ verificado: false });
  });

  it("customers/verify exige token de llamada y un dato valido; la marca va firmada", async () => {
    const m = await mundo();
    expect((await m.app.request(`${RUTA}/customers/verify`, jsonRequestInit({ dato: "Montecristo" }, { "x-atiende-tool-secret": "test-voice-tool-secret" }))).status).toBe(401);
    const { token } = await m.alta("c1");
    expect((await m.post("customers/verify", { dato: "" }, token)).status).toBe(400);
    expect((await m.post("customers/verify", { dato: "x".repeat(200) }, token)).status).toBe(400);
    const key = voiceCallTokenKey("k");
    expect(verifyVoiceCallToken(key, signVoiceCallToken(key, { org: "o", prop: "p", call: "c", ph: TITULAR, nv: "no" as unknown as boolean, iat: 1, exp: 9e9 })).ok).toBe(false);
    expect((await m.alta("c9", { telefono_verificado: "si" })).status).toBe(400);
  });
});
