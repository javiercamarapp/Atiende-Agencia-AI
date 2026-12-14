// Modo REAL de la prueba ciega de voz por la CASCADA (comparar modelos del LLM de texto): no arranca sin banderas, llave ni modelo; va a OpenRouter
// con retencion cero y solo los proveedores de la voz; suma el costo real y corta por tope. Aqui contra un servidor falso en loopback (sin red).
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { VOZ_PLATAFORMA } from "@atiende/voice-core";
import { ejecutarCascadaReal, opcionesCascadaRealDesdeEntorno, paramsCascadaEvals } from "../src/voz/simulador/real-cascada.ts";

describe("opciones del modo real de la cascada", () => {
  it("exige VOZ_CASCADA_REAL=1, OPENROUTER_API_KEY y VOZ_CASCADA_MODEL antes de cualquier red; por omision solo los proveedores ZDR de la voz", () => {
    expect(() => opcionesCascadaRealDesdeEntorno({})).toThrow(/VOZ_CASCADA_REAL=1/);
    expect(() => opcionesCascadaRealDesdeEntorno({ VOZ_CASCADA_REAL: "1" })).toThrow(/OPENROUTER_API_KEY/);
    expect(() => opcionesCascadaRealDesdeEntorno({ VOZ_CASCADA_REAL: "1", OPENROUTER_API_KEY: "k" })).toThrow(/VOZ_CASCADA_MODEL/);
    expect(() => opcionesCascadaRealDesdeEntorno({ VOZ_CASCADA_REAL: "1", OPENROUTER_API_KEY: "k", VOZ_CASCADA_MODEL: "m", VOZ_CASCADA_MAX_USD: "0" })).toThrow(/MAX_USD/);
    const o = opcionesCascadaRealDesdeEntorno({ VOZ_CASCADA_REAL: "1", OPENROUTER_API_KEY: "k", VOZ_CASCADA_MODEL: "m", VOZ_EVALS_GUIONES: "V01, V05" });
    expect(o).toMatchObject({ maxUsd: 1, model: "m", guiones: ["V01", "V05"], only: [...VOZ_PLATAFORMA.cascadaV2.llm.proveedoresZdr] });
    expect(opcionesCascadaRealDesdeEntorno({ VOZ_CASCADA_REAL: "1", OPENROUTER_API_KEY: "k", VOZ_CASCADA_MODEL: "m", VOZ_CASCADA_ONLY: "azure" }).only).toEqual(["azure"]);
  });

  it("sin temperatura y con esfuerzo bajo solo para OpenAI y Anthropic", () => {
    expect(paramsCascadaEvals("openai/gpt-6-luna")).toMatchObject({ temperature: "omit", reasoningEffort: "low" });
    expect(paramsCascadaEvals("anthropic/claude-haiku-5.5")).toMatchObject({ reasoningEffort: "low" });
    expect(paramsCascadaEvals("google/gemini-3.5-flash-lite")).not.toHaveProperty("reasoningEffort");
  });
});

describe("ejecutarCascadaReal contra un OpenRouter falso", () => {
  it("manda zdr + only de la voz, suma el costo real por guion y corta al llegar al tope", async () => {
    const bodies: { model: string; provider?: { zdr?: boolean; only?: string[] }; tools?: unknown[] }[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ model: "m", choices: [{ message: { content: "Con gusto, ¿qué le preparamos?" } }], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.02 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as { port: number }).port;
      const r = await ejecutarCascadaReal({ apiKey: "k", model: "openai/gpt-6-luna", maxUsd: 0.05, only: ["azure"], guiones: ["V01", "V02", "V03"], baseUrl: `http://127.0.0.1:${port}/api/v1/chat/completions` });
      expect(bodies.length).toBeGreaterThan(0);
      expect(bodies.every((b) => b.model === "openai/gpt-6-luna" && b.provider?.zdr === true && b.provider.only?.join() === "azure")).toBe(true);
      expect(bodies.some((b) => Array.isArray(b.tools) && b.tools.length > 0)).toBe(true);
      expect(r.gastoUsd).toBeCloseTo(0.02 * bodies.length, 10);
      expect(r.cortadoPorTope).toBe(true);
      expect(r.noCorridos.length).toBeGreaterThan(0);
      expect(r.latenciaMedianaMs).not.toBeNull();
      expect(r.resultados.reduce((a, x) => a + x.costoUsd, 0)).toBeLessThanOrEqual(r.gastoUsd + 1e-9);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
