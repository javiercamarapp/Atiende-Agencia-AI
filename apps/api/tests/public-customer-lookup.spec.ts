import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { buildTestDeps, jsonRequestInit } from "./fixtures.ts";

const ORG = "/v1/restaurantes/los-taquitos-de-pm";
/** Alta de una llamada cuyo numero certifico la red: es lo unico con lo que buscar_cliente abre la ficha. */
async function tokenDe(app: ReturnType<typeof buildApp>, phone: string): Promise<Record<string, string>> {
  const r = await app.request(`${ORG}/voice/call-token`, jsonRequestInit({ call_id: `c-${phone}`, caller_phone: phone, branch_slug: "fco-montejo", telefono_verificado: true }, { "x-atiende-tool-secret": "test-voice-tool-secret" }));
  return { "x-atiende-call-token": ((await r.json()) as { call_token: string }).call_token };
}

describe("POST /v1/restaurantes/:orgSlug/customers/lookup — Server Tool de voz", () => {
  it("401 sin el header x-atiende-tool-secret", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request("/v1/restaurantes/los-taquitos-de-pm/customers/lookup", jsonRequestInit({ phone: "9991234567" }));
    expect(res.status).toBe(401);
  });

  it("isNew:true para un teléfono nunca visto, con el token de la llamada", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request(
      "/v1/restaurantes/los-taquitos-de-pm/customers/lookup",
      jsonRequestInit({}, await tokenDe(app, "9991234567")),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ isNew: true });
  });

  it("reconoce a un cliente real que ya pidió, con su tier/frequentItems/agentNotes", async () => {
    const { deps, products } = await buildTestDeps();
    const app = buildApp(deps);
    await app.request(
      "/v1/restaurantes/los-taquitos-de-pm/orders",
      jsonRequestInit({ branch_slug: "fco-montejo", customer_name: "Reconocido", customer_phone: "9993334444", canal: "recoger", payment_method: "efectivo", items: [{ product_id: products.cocaCola, requested_quantity: 1 }], source: "voice" }, { "x-atiende-tool-secret": "test-voice-tool-secret" }),
    );

    const res = await app.request(
      "/v1/restaurantes/los-taquitos-de-pm/customers/lookup",
      jsonRequestInit({}, await tokenDe(app, "9993334444")),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isNew: boolean; name: string };
    expect(body.isNew).toBe(false);
    expect(body.name).toBe("Reconocido");
  });

  it("401 con el secreto global y un teléfono en el cuerpo: sin token no se consulta la ficha de nadie", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const res = await app.request(
      "/v1/restaurantes/los-taquitos-de-pm/customers/lookup",
      jsonRequestInit({ phone: "9993334444" }, { "x-atiende-tool-secret": "test-voice-tool-secret" }),
    );
    expect(res.status).toBe(401);
  });
});
