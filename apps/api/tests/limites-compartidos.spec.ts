// Topes de entrada en la base cuando no hay Redis: solo viaja la huella, y sin la migracion 0122 la entrada sigue con la memoria de la instancia.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DistributedRateLimiter, usarAlmacenCompartido } from "@atiende/core-ratelimit";
import type { TenancyEngine } from "@atiende/core-tenancy";
import { registrarLimitesCompartidos } from "../src/production/limites-compartidos.ts";

afterEach(() => {
  usarAlmacenCompartido(null);
  vi.restoreAllMocks();
});

function motor(responder: (params: unknown[]) => unknown[]) {
  const vistos: unknown[][] = [];
  const engine = { withAppSession: async (_c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({ query: async (_sql: string, params: unknown[]) => (vistos.push(params), { rows: responder(params) }) }) } as unknown as TenancyEngine;
  return { engine, vistos };
}
const limitador = () => new DistributedRateLimiter({ redisUrl: "", redisToken: "" });
const pedir = async (l: DistributedRateLimiter, max = 5) => (await l.check("auth:login:10.0.0.1:ana@correo.mx", max, 60_000, { category: "auth:login" })).allowed;

describe("registrarLimitesCompartidos", () => {
  it("el conteo de la base manda y no lleva ni la IP ni el correo", async () => {
    const m = motor(() => [{ n: 6, ms_desde_ultimo: "0" }]);
    registrarLimitesCompartidos(m.engine, {});
    expect(await pedir(limitador())).toBe(false);
    expect(m.vistos[0]![0]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(m.vistos)).not.toMatch(/ana@|10\.0/);
  });

  it("base sin migrar: sigue la memoria, y no se vuelve a intentar hasta pasado un minuto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let ahora = 0;
    const m = motor(() => {
      throw Object.assign(new Error("no existe"), { code: "42883" });
    });
    registrarLimitesCompartidos(m.engine, {}, () => ahora);
    const l = limitador();
    expect([await pedir(l, 2), await pedir(l, 2), await pedir(l, 2)]).toEqual([true, true, false]);
    expect(m.vistos).toHaveLength(1);
    ahora = 61_000;
    await pedir(limitador());
    expect(m.vistos).toHaveLength(2);
  });

  it("con Redis configurado no registra nada", async () => {
    const m = motor(() => [{ n: 99, ms_desde_ultimo: 0 }]);
    registrarLimitesCompartidos(m.engine, { UPSTASH_REDIS_REST_URL: "https://x", UPSTASH_REDIS_REST_TOKEN: "t" });
    expect(await pedir(limitador())).toBe(true);
    expect(m.vistos).toHaveLength(0);
  });
});
