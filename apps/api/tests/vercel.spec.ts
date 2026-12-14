// Smoke test del handler REAL exportado para Vercel (apps/api/src/vercel.ts) —
// ejercita el adaptador `hono/vercel` de punta a punta: construye deps de producción
// (con un DATABASE_URL falso — `pg.Pool` nunca abre el socket hasta el primer
// `.connect()`/query real, así que esto no intenta una conexión de red) y llama al
// `default export` exactamente como Vercel lo invoca: `(req: Request) => Response`.
import { beforeAll, describe, expect, it } from "vitest";

const REQUIRED_ENV = {
  JWT_SECRET: "test-jwt-secret",
  VOICE_TOOL_SECRET: "test-voice-tool-secret",
  WHATSAPP_VERIFY_TOKEN: "test-verify-token",
  WHATSAPP_APP_SECRET: "test-whatsapp-app-secret",
  INTERNAL_SECRET: "test-internal-secret",
  // Cadena sintácticamente válida pero que nunca se disca de verdad en este test —
  // ver comentario de arriba.
  DATABASE_URL: "postgres://user:pass@localhost:5432/postgres",
} as const;

beforeAll(() => {
  for (const [key, value] of Object.entries(REQUIRED_ENV)) process.env[key] = value;
});

describe("apps/api/src/vercel.ts — handler exportado para Vercel", () => {
  // Bug real encontrado en el primer deploy de producción: un default export que es
  // una función SUELTA (`export default function handler(req) {...}`) lo interpreta
  // el runtime de Node.js de Vercel con la firma vieja `(req, res) => void`
  // (Express/http clásico) en vez de Web-fetch estándar -- el `Response` real que
  // devuelve la función se ignora en silencio y la invocación nunca responde hasta
  // agotar el timeout (`Vercel Runtime Timeout Error`), sin ningún error visible en
  // build ni en los tests que solo invocan `handler(req)` directo (por eso este test
  // existe: valida la FORMA del export, no solo que responda cuando se llama
  // directo). El patrón correcto es exportar un objeto con método `fetch`.
  it("el default export es un objeto con método `fetch`, NUNCA una función suelta (bug real de invocación silenciosa en Vercel)", async () => {
    const { default: handler } = await import("../src/vercel.ts");
    expect(typeof handler).toBe("object");
    expect(typeof handler.fetch).toBe("function");
  });

  // /health ya NO es un `{ok:true}` fijo: sondea la BD (`select 1`). Con el
  // DATABASE_URL falso de arriba la BD no responde, así que lo que valida este
  // smoke es la firma Fetch Y que degrada a 503 en vez de mentir con 200.
  it("responde /health con la firma Fetch estándar (Request -> Response) y degrada a 503 con la BD inalcanzable", async () => {
    const { default: handler } = await import("../src/vercel.ts");
    const res = await handler.fetch(new Request("https://example.com/health"));
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ ok: false, status: "degradado", crons: "sin_medir" });
  });

  it("coreRepo/engine están conectados a un motor de Postgres real (ManagedPostgresEngine) — no en memoria", async () => {
    const { buildProductionDeps } = await import("../src/production/deps.ts");
    const deps = buildProductionDeps();
    expect(deps.coreRepo.constructor.name).toBe("ProductionCoreRepository");
    expect(typeof deps.engine.withAppSession).toBe("function");
  });

  // `restaurantesRepo` es una fábrica real `(db) => new PostgresRestaurantesRepository(db)` (nunca el Proxy de
  // `notProductionReady`), aunque el `TenantDbSession` que se le pase aquí sea uno de mentira (`{}`).
  it("restaurantesRepo es una fábrica real de PostgresRestaurantesRepository -- no es notProductionReady", async () => {
    const { buildProductionDeps } = await import("../src/production/deps.ts");
    const deps = buildProductionDeps();
    const fakeDb = {} as Parameters<typeof deps.restaurantesRepo>[0];
    expect(deps.restaurantesRepo(fakeDb).constructor.name).toBe("PostgresRestaurantesRepository");
  });

  // Sin ninguna API key de proveedor LLM configurada (ver REQUIRED_ENV de arriba) el turnHandler sigue siendo el
  // placeholder explícito: fail-closed, nunca un gateway que finge funcionar sin credenciales reales.
  it("turnHandler SIGUE notProductionReady sin ninguna API key de proveedor LLM configurada", async () => {
    const { buildProductionDeps } = await import("../src/production/deps.ts");
    const deps = buildProductionDeps();
    expect(deps.llmGateway).toBeUndefined();
    expect(() => deps.turnHandler.handleInboundMessage({} as never)).toThrow(/sin adaptador de producción todavía/);
  });

  it("un request HTTP real que golpea restaurantesRepo con un DATABASE_URL de mentira falla 500 (intento real de conexión, ya no un error de 'no implementado')", async () => {
    const { default: handler } = await import("../src/vercel.ts");
    const body = JSON.stringify({ phone: "9991234567" });
    const res = await handler.fetch(
      new Request("https://example.com/v1/restaurantes/los-taquitos/customers/lookup", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(new TextEncoder().encode(body).byteLength),
          "x-atiende-tool-secret": REQUIRED_ENV.VOICE_TOOL_SECRET,
        },
        body,
      }),
    );
    expect(res.status).toBe(500);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("internal_error");
  });
});
