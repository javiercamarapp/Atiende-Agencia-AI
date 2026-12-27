// La cascada v2 dentro de la escalera de la plataforma: orden de los escalones, configuracion congelada y cableado con credenciales. WebSocket y LLM FALSOS.
import { describe, expect, it } from "vitest";
import { ESCALERA_VOZ, ESCALONES_CON_COSTO, eventosCostoLlamada, VOZ_PLATAFORMA, costoEstimadoMicroUsd, crearEscalonesPlataforma, crearEscaleraPlataforma, precioPorMinutoMicroUsd } from "../../src/index.ts";
import type { AperturaLlamada } from "../../src/index.ts";
import { fabricaSockets, llmFalso, manejadoresFalsos, escribe } from "./dobles.ts";

const APERTURA: AperturaLlamada = { instruccion: "Agente.", voiceId: "aura-2-olivia-es", herramientas: [], vocabulario: ["cochinita"] };

describe("escalera de plataforma con cascada v2", () => {
  it("el orden por omision es Gemini Live -> cascada v2; la cascada v1 se retiro y solo queda para leer costos ya registrados", () => {
    expect(ESCALERA_VOZ).toEqual(["gemini-3.8-live", "cascada-v2"]);
    expect(ESCALONES_CON_COSTO).toEqual(["gemini-3.8-live", "cascada-v2", "cascada-openrouter"]);
    expect(crearEscalonesPlataforma({ geminiApiKey: null, openrouterApiKey: null }).map((e) => e.id)).toEqual(["gemini-3.8-live", "cascada-v2"]);
  });

  it("con DEEPGRAM_API_KEY y el LLM en streaming abre la cascada v2: STT es-419 y TTS con la voz de la sucursal, ambos con la llave en la cabecera", async () => {
    const f = fabricaSockets();
    const escalera = crearEscaleraPlataforma({ geminiApiKey: null, openrouterApiKey: "k", deepgramApiKey: "dg-llave", cascadaV2Habilitada: true, llmV2: llmFalso([escribe(["Hola."])]), crearSocketDeepgram: f.crear });
    await escalera.abrirSesion(APERTURA, manejadoresFalsos().h);
    expect(escalera.escalonActual()).toBe("cascada-v2");
    expect(escalera.fallidos()).toEqual(["gemini-3.8-live"]);
    const urls = f.sockets.map((s) => new URL(s.url));
    expect(urls.map((u) => u.pathname).sort()).toEqual(["/v1/listen", "/v1/speak"]);
    expect(urls.find((u) => u.pathname === "/v1/speak")!.searchParams.get("model")).toBe("aura-2-olivia-es");
    expect(urls.find((u) => u.pathname === "/v1/listen")!.searchParams.getAll("keyterm")).toEqual(["cochinita"]);
    for (const s of f.sockets) expect(s.headers).toEqual({ Authorization: "Token dg-llave" });
  });

  it("sin DEEPGRAM_API_KEY, o sin el LLM en streaming, no atiende ningun escalon: nada sale hacia un proveedor sin retencion cero (la llamada pasa a una persona o buzon)", async () => {
    for (const deps of [
      { deepgramApiKey: null, cascadaV2Habilitada: true, llmV2: llmFalso([]) },
      { deepgramApiKey: "dg-llave", cascadaV2Habilitada: true, llmV2: null },
      // INTERRUPTOR apagado (por omision): aunque exista la llave y el LLM, el escalon no abre.
      { deepgramApiKey: "dg-llave", llmV2: llmFalso([]) },
      { deepgramApiKey: "dg-llave", cascadaV2Habilitada: false, llmV2: llmFalso([]) },
    ]) {
      const f = fabricaSockets();
      let peticiones = 0;
      const fetchFn = (async () => ((peticiones += 1), new Response("{}"))) as typeof fetch;
      const escalera = crearEscaleraPlataforma({ geminiApiKey: null, openrouterApiKey: "k", crearSocketDeepgram: f.crear, fetchFn, ...deps });
      await expect(escalera.abrirSesion(APERTURA, manejadoresFalsos().h)).rejects.toThrow();
      expect(escalera.escalonActual()).toBeNull();
      expect(peticiones).toBe(0);
      expect(escalera.fallidos()).toEqual(["gemini-3.8-live", "cascada-v2"]);
      expect(f.sockets).toEqual([]); // nunca se intento abrir un socket sin llave
    }
  });
});

describe("configuracion de la cascada v2", () => {
  it("el cerebro por omision sigue siendo Sonnet 5.5 con esfuerzo bajo; el de dos niveles de PM (Luna + Flash-Lite + respaldo Haiku a 2.5 s) es opt-in", () => {
    expect(VOZ_PLATAFORMA.cascadaV2.llm).toMatchObject({ modelo: "anthropic/claude-sonnet-5.5", modeloFacil: "anthropic/claude-haiku-5.5", esfuerzo: "low" });
    expect(VOZ_PLATAFORMA.cascadaV2.llm.dosNiveles).toMatchObject({ modelo: "openai/gpt-6-luna", modeloRapido: "google/gemini-3.5-flash-lite", modeloRespaldo: "anthropic/claude-haiku-5.5", plazoPrimerTokenMs: 2_500 });
    expect(VOZ_PLATAFORMA.cascadaV2.llm.frasesEspera.length).toBeGreaterThan(0);
    expect(VOZ_PLATAFORMA.cascadaV2.llm.topeSalidaTokens).toBeGreaterThan(0);
    expect(VOZ_PLATAFORMA.cascadaV2.llm.topeSalidaTokens).toBeGreaterThanOrEqual(1_500); // piso como el gateway: con 400 el benchmark midio 5.3 % de respuestas cortadas
  });
  it("STT Nova-3 es-419 con endpointing de conversacion; TTS Aura-2 mexicana a la tasa de salida de la sala (sin remuestreo)", () => {
    expect(VOZ_PLATAFORMA.cascadaV2.deepgram).toMatchObject({ modelo: "nova-3", idioma: "es-419", hzEntrada: 16_000 });
    expect(VOZ_PLATAFORMA.cascadaV2.deepgram.endpointingMs).toBeGreaterThanOrEqual(300);
    expect(VOZ_PLATAFORMA.cascadaV2.deepgram.endpointingMs).toBeLessThanOrEqual(500);
    expect(VOZ_PLATAFORMA.cascadaV2.deepgramAura2).toMatchObject({ voz: "aura-2-estrella-es", hzSalida: 24_000 });
  });
  it("retencion cero: el cerebro de voz solo admite proveedores ZDR (Vertex, Bedrock y Azure, que es el unico ZDR de GPT-6 Luna)", () => {
    expect(VOZ_PLATAFORMA.cascadaV2.llm.proveedoresZdr).toEqual(["google-vertex", "amazon-bedrock", "azure"]);
    expect(Object.isFrozen(VOZ_PLATAFORMA.cascadaV2.llm.proveedoresZdr)).toBe(true);
  });
  it("el piso por minuto del escalon existe y la configuracion sigue congelada", () => {
    expect(precioPorMinutoMicroUsd("cascada-v2")).toBe(VOZ_PLATAFORMA.cascadaV2.precioMicroUsdPorMinuto);
    expect(costoEstimadoMicroUsd("cascada-v2", 60)).toBe(VOZ_PLATAFORMA.cascadaV2.precioMicroUsdPorMinuto);
    expect(costoEstimadoMicroUsd("cascada-v2", 0)).toBe(0);
    expect(Object.isFrozen(VOZ_PLATAFORMA.cascadaV2.llm)).toBe(true);
    expect(Object.isFrozen(VOZ_PLATAFORMA.cascadaV2.deepgram)).toBe(true);
    expect(Object.isFrozen(VOZ_PLATAFORMA.cascadaV2.deepgramAura2)).toBe(true);
  });
});

describe("piso por minuto propio de la cascada v2", () => {
  it("un tramo de cascada-v2 sin desglose se estima con SU piso (no con el de cascada-openrouter, 14 000 micro-USD/min)", () => {
    const base = { vertical: "restaurantes", llamadaId: "l1", organizationId: "o", propertyId: "p", ocurridoEn: "2026-10-14T12:00:00.000Z" };
    const v2 = eventosCostoLlamada({ ...base, tramos: [{ escalon: "cascada-v2", duracionS: 60, costoReportadoMicroUsd: 0 }] });
    const or = eventosCostoLlamada({ ...base, tramos: [{ escalon: "cascada-openrouter", duracionS: 60, costoReportadoMicroUsd: 0 }] });
    expect(v2.map((e) => [e.proveedor, e.costoMicroUsd])).toEqual([["cascada-v2", VOZ_PLATAFORMA.cascadaV2.precioMicroUsdPorMinuto]]);
    expect(or[0]!.costoMicroUsd).toBe(14_000);
    expect(VOZ_PLATAFORMA.cascadaV2.precioMicroUsdPorMinuto).not.toBe(14_000);
  });
});
