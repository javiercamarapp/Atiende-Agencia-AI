// Cliente HTTP de OrderHub con `fetch` INYECTADO: ninguna prueba toca la red.
import { describe, expect, it, vi } from "vitest";
import { enviarPedidoOrderHub, leerCatalogoOrderHub, urlCatalogoOrderHub, urlEnvioOrderHub } from "../src/softrestaurant/orderhub/cliente-http.ts";
import type { CuerpoXpedidos } from "../src/softrestaurant/orderhub/tipos.ts";

const TOKEN = "token-de-prueba-no-es-un-secreto";
const CUERPO = { keyXpedidos: "k", external_order_id: "ATI-1", orders: [], ordersCount: 1, dateSynch: 20260924061000 } as unknown as CuerpoXpedidos;
const POS_OK = JSON.stringify({ xpedidosKey: "k", ordersResponse: [{ id: 12345 }], totalOrdersOk: 1, totalOrdensFaile: 0 });

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fetchDe(...respuestas: (Response | Error | (() => Promise<Response>))[]) {
  const cola = [...respuestas];
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = cola.shift();
    if (!r) throw new Error("fetch de prueba: sin mas respuestas");
    if (r instanceof Error) throw r;
    return typeof r === "function" ? r() : r;
  });
}

const sinEspera = { esperar: async () => undefined };
const enviar = (f: ReturnType<typeof fetchDe>, extra: object = {}) =>
  enviarPedidoOrderHub({ fetch: f as unknown as typeof fetch, ...sinEspera, ...extra }, { branchCode: "MX00025", token: TOKEN, cuerpo: CUERPO });

describe("enviarPedidoOrderHub", () => {
  it("hace POST al host fijo con branch_code en la URL, Bearer y JSON; no sigue redirecciones", async () => {
    const f = fetchDe(json(200, { success: true, logId: "log-1", posStatus: 200, posResponse: POS_OK, attempts: 1 }));
    const r = await enviar(f);
    expect(r).toEqual({ tipo: "aceptado", http: 200, logId: "log-1", posId: "12345", intentos: 1 });
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe("https://orderhub.xetuxbi.com/api/public/xpedidos/send?branch_code=MX00025");
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    const headers = new Headers(init!.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init!.body))).toEqual(CUERPO);
  });

  it("200 sin exito real en el POS (totalOrdersOk 0 o totalOrdensFaile > 0) NO es aceptado", async () => {
    const fallo = JSON.stringify({ ordersResponse: [], totalOrdersOk: 0, totalOrdensFaile: 1 });
    expect(await enviar(fetchDe(json(200, { success: true, logId: "log-2", posResponse: fallo })))).toMatchObject({ tipo: "rechazado", http: 200, motivo: "otro", logId: "log-2" });
    expect(await enviar(fetchDe(json(200, { success: true, logId: "log-3", posResponse: "no es json" })))).toMatchObject({ tipo: "rechazado", http: 200, logId: "log-3" });
    expect(await enviar(fetchDe(json(200, { success: false, logId: "log-4", posResponse: POS_OK })))).toMatchObject({ tipo: "rechazado", http: 200 });
  });

  it("409 con duplicate:true es «ya enviado», no un error; si el original no fue exitoso se avisa", async () => {
    const dup = { success: false, message: "ya fue recibido", duplicate: true, branch: "MX00025", originalStatus: "success" };
    expect(await enviar(fetchDe(json(409, dup)))).toEqual({ tipo: "duplicado", http: 409, estadoOriginal: "success" });
    expect(await enviar(fetchDe(json(409, { ...dup, originalStatus: "error" })))).toEqual({ tipo: "duplicado", http: 409, estadoOriginal: "error" });
  });

  it("409 sin duplicate (sucursal inactiva o llave de otra sucursal) es rechazo de configuracion", async () => {
    expect(await enviar(fetchDe(json(409, { success: false, message: "Sucursal inactiva" })))).toMatchObject({ tipo: "rechazado", http: 409, motivo: "sucursal_invalida" });
  });

  it("422 trae los ids que faltan en el catalogo del POS y no se reintenta", async () => {
    const f = fetchDe(json(422, { success: false, message: "Productos no encontrados: 1001", missingProductIds: [1001], missingAdditionalIds: [2001] }));
    const r = await enviar(f);
    expect(r).toMatchObject({ tipo: "rechazado", http: 422, motivo: "producto_inexistente", idsFaltantes: { productos: [1001], adicionales: [2001] } });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("400, 401, 404 y 413 son rechazos sin reintento", async () => {
    for (const [status, motivo] of [[400, "entrada_invalida"], [401, "otro"], [404, "sucursal_invalida"], [413, "entrada_invalida"]] as const) {
      const f = fetchDe(json(status, { success: false, message: "x" }));
      expect(await enviar(f)).toMatchObject({ tipo: "rechazado", http: status, motivo });
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("504 se reintenta con espera y el reintento exitoso cuenta", async () => {
    const esperar = vi.fn(async () => undefined);
    const f = fetchDe(json(504, { success: false }), json(200, { success: true, logId: "log-5", posResponse: POS_OK }));
    const r = await enviar(f, { esperar, esperaMs: 250 });
    expect(r).toMatchObject({ tipo: "aceptado", intentos: 2 });
    expect(esperar).toHaveBeenCalledWith(250);
  });

  it("504 persistente y fallas de red terminan en no_disponible tras agotar los reintentos", async () => {
    const f504 = fetchDe(json(504, {}), json(504, {}));
    expect(await enviar(f504)).toEqual({ tipo: "no_disponible", causa: "http_5xx", http: 504, intentos: 2 });
    const red = fetchDe(new TypeError("fetch failed"), new TypeError("fetch failed"));
    expect(await enviar(red)).toEqual({ tipo: "no_disponible", causa: "red", http: null, intentos: 2 });
  });

  it("otros 5xx no se reintentan dentro del cliente (los reintenta la cola con su espera)", async () => {
    const f = fetchDe(json(502, {}));
    expect(await enviar(f)).toEqual({ tipo: "no_disponible", causa: "http_5xx", http: 502, intentos: 1 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("corta por tiempo limite y lo reporta como timeout", async () => {
    const colgado = () => new Promise<Response>(() => undefined);
    const f = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))));
    void colgado;
    const r = await enviarPedidoOrderHub({ fetch: f as unknown as typeof fetch, ...sinEspera, timeoutMs: 20, reintentos: 0 }, { branchCode: "MX00025", token: TOKEN, cuerpo: CUERPO });
    expect(r).toEqual({ tipo: "no_disponible", causa: "timeout", http: null, intentos: 1 });
  });

  it("nunca devuelve el token en el detalle aunque el servidor lo repita", async () => {
    const r = await enviar(fetchDe(json(401, { success: false, message: `token invalido: ${TOKEN}` })));
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("rechaza un branch_code que no es un codigo simple, sin llamar a la red", async () => {
    const f = fetchDe();
    const r = await enviarPedidoOrderHub({ fetch: f as unknown as typeof fetch, ...sinEspera }, { branchCode: "MX00025&x=1/../", token: TOKEN, cuerpo: CUERPO });
    expect(r).toMatchObject({ tipo: "rechazado", motivo: "sucursal_invalida" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("destinos fijos", () => {
  it("las URL solo pueden apuntar a los dos hosts de Xetux por https", () => {
    expect(urlEnvioOrderHub("MX00025").toString()).toBe("https://orderhub.xetuxbi.com/api/public/xpedidos/send?branch_code=MX00025");
    expect(urlCatalogoOrderHub("MX00025").toString()).toBe("https://apiservices.xetuxcloud.com/api/runtime/getItemsCatalog?branch_code=MX00025");
    expect(() => urlEnvioOrderHub("a b")).toThrow();
    expect(() => urlCatalogoOrderHub("x@evil.example")).toThrow();
  });
});

describe("leerCatalogoOrderHub", () => {
  it("GET con Bearer al host del catalogo y devuelve el JSON", async () => {
    const f = fetchDe(json(200, [{ id: 1, name: "Taco" }]));
    const r = await leerCatalogoOrderHub({ fetch: f as unknown as typeof fetch, ...sinEspera }, { branchCode: "MX00025", token: TOKEN });
    expect(r).toEqual({ ok: true, json: [{ id: 1, name: "Taco" }] });
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe("https://apiservices.xetuxcloud.com/api/runtime/getItemsCatalog?branch_code=MX00025");
    expect(init).toMatchObject({ method: "GET", redirect: "error" });
    expect(new Headers(init!.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("un 401 o una falla de red se reportan sin lanzar y sin el token", async () => {
    expect(await leerCatalogoOrderHub({ fetch: fetchDe(json(401, {})) as unknown as typeof fetch, ...sinEspera }, { branchCode: "MX00025", token: TOKEN })).toEqual({ ok: false, http: 401, causa: "http_401" });
    expect(await leerCatalogoOrderHub({ fetch: fetchDe(new TypeError(`boom ${TOKEN}`)) as unknown as typeof fetch, ...sinEspera, reintentos: 0 }, { branchCode: "MX00025", token: TOKEN })).toEqual({ ok: false, http: null, causa: "red" });
  });
});
