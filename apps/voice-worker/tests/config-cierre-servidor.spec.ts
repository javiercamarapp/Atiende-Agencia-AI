// Bandera del cierre del pedido por el servidor (`VOZ_CIERRE_SERVIDOR`): encendida por omision; `0` la apaga en el worker sin redesplegar la API.
// Encendida, el worker (1) deja que la cascada v2 lea el resumen del servidor y cierre tras el «si», y (2) declara al modelo los datos del cliente en cotizar_pedido
// (nombre y direccion), que es lo que el servidor necesita guardar para crear el pedido sin el modelo.
import { describe, expect, it } from "vitest";
import { crearEjecutorTools } from "@atiende/domain-restaurantes";
import { crearEscaleraPlataforma } from "@atiende/voice-core";
import type { AperturaLlamada, ManejadoresSesion, PuertoLlmVoz } from "@atiende/voice-core";
import { cargarConfig } from "../src/config.ts";

const ORG = "00000000-0000-4000-8000-000000000001";
const SUC = "00000000-0000-4000-8000-0000000000a1";
const ENV_BASE = {
  LIVEKIT_URL: "wss://ejemplo.livekit.invalid",
  LIVEKIT_API_KEY: "llave-livekit",
  LIVEKIT_API_SECRET: "secreto-livekit",
  ATIENDE_API_URL: "https://api.ejemplo.invalid/",
  INTERNAL_SECRET: "secreto-interno",
  OPENROUTER_API_KEY: "llave-openrouter",
  VOICE_DNIS_MAP: JSON.stringify({ "+52 999 111 0001": { orgSlug: "los-taquitos-de-pm", organizationId: ORG, propertyId: SUC, branchSlug: "fco-montejo", secretoEnv: "VOICE_SECRET_FCO" } }),
  VOICE_SECRET_FCO: "secreto-sucursal",
};

describe("VOZ_CIERRE_SERVIDOR", () => {
  it("encendida por omision; 0 / false / no / off la apagan; cualquier otro valor la deja encendida", () => {
    expect(cargarConfig(ENV_BASE).cierreServidor).toBe(true);
    for (const v of ["0", "false", "no", "off", " OFF "]) expect(cargarConfig({ ...ENV_BASE, VOZ_CIERRE_SERVIDOR: v }).cierreServidor, v).toBe(false);
    for (const v of ["1", "true", "si", ""]) expect(cargarConfig({ ...ENV_BASE, VOZ_CIERRE_SERVIDOR: v }).cierreServidor, v).toBe(true);
  });
});

describe("herramientas que el worker declara al modelo", () => {
  const transporte = async () => ({ resultado: { ok: true }, orderId: null });
  const camposDeCotizar = (cierreServidor?: boolean) =>
    Object.keys(crearEjecutorTools({ transporte, timeoutMs: 1_000, ...(cierreServidor === undefined ? {} : { cierreServidor }) }).definiciones().find((t) => t.name === "cotizar_pedido")!.parameters.properties);

  it("con el cierre del servidor, cotizar_pedido acepta nombre y direccion; sin el (o por omision del ejecutor), no", () => {
    expect(camposDeCotizar(true)).toEqual(expect.arrayContaining(["customer_name", "customer_address"]));
    expect(camposDeCotizar(false)).not.toContain("customer_name");
    expect(camposDeCotizar()).not.toContain("customer_name");
  });
});

describe("la escalera pasa la bandera a la cascada v2", () => {
  const APERTURA: AperturaLlamada = { instruccion: "Agente.", voiceId: "Kore", herramientas: [], vocabulario: [] };
  const REGLA = { confirmar: "confirmar_resumen", crear: "crear_pedido", cotizar: "cotizar_pedido" };
  const HABLADO = "Le confirmo su pedido: 2 Coca-Cola. El total es de 106 pesos. ¿Es correcto?";

  async function turnoDeCotizacion(cierreServidor: boolean | undefined): Promise<number> {
    let peticiones = 0;
    const llm: PuertoLlmVoz = {
      completar: async (p) => {
        peticiones += 1;
        if (peticiones === 1) return { texto: "", toolCalls: [{ id: "q", nombre: "cotizar_pedido", argsJson: JSON.stringify({ payment_method: "efectivo" }) }], costoMicroUsd: 0 };
        p.onTextDelta?.("Son ciento seis pesos. ¿Es correcto?");
        return { texto: "Son ciento seis pesos. ¿Es correcto?", toolCalls: [], costoMicroUsd: 0 };
      },
    };
    let termino!: () => void;
    const fin = new Promise<void>((r) => {
      termino = r;
    });
    const h: ManejadoresSesion = {
      agenteDijo: () => undefined,
      agenteTermino: () => termino(),
      interrumpido: () => undefined,
      ejecutarTool: async () => ({ quote: { total: 106 }, quote_hash: "a".repeat(32), resumen_hablado: HABLADO }),
      caido: () => undefined,
    };
    // STT y TTS falsos por los puertos de la cascada v2 (sin red): la escalera solo debe pasar la bandera.
    const sockets: { onopen: ((e: unknown) => void) | null; onmessage: ((e: { data: unknown }) => void) | null; onclose: unknown; onerror: unknown; url: string; send: (d: unknown) => void; close: () => void }[] = [];
    const escalera = crearEscaleraPlataforma({
      geminiApiKey: null,
      openrouterApiKey: "k",
      deepgramApiKey: "dg",
      cascadaV2Habilitada: true,
      llm: null,
      llmV2: llm,
      confirmacionAntesDeCrear: REGLA,
      ...(cierreServidor === undefined ? {} : { cierreServidor }),
      crearSocketDeepgram: (url) => {
        const s = {
          url,
          onopen: null as ((e: unknown) => void) | null,
          onmessage: null as ((e: { data: unknown }) => void) | null,
          onclose: null,
          onerror: null,
          send: (d: unknown) => {
            // TTS falso: a cada Flush responde un trozo de audio y `Flushed`.
            if (typeof d === "string" && url.includes("/v1/speak") && (JSON.parse(d) as { type?: string }).type === "Flush") {
              queueMicrotask(() => {
                s.onmessage?.({ data: new Uint8Array([1, 0, 1, 0]).buffer });
                s.onmessage?.({ data: JSON.stringify({ type: "Flushed" }) });
              });
            }
          },
          close: () => undefined,
        };
        sockets.push(s);
        queueMicrotask(() => s.onopen?.({}));
        return s as never;
      },
    });
    const sesion = await escalera.abrirSesion(APERTURA, h);
    const stt = sockets.find((s) => s.url.includes("/v1/listen"))!;
    stt.onmessage?.({ data: JSON.stringify({ type: "Results", is_final: true, speech_final: true, channel: { alternatives: [{ transcript: "dos cocas para recoger, en efectivo" }] } }) });
    await fin;
    await sesion.cerrar();
    return peticiones;
  }

  it("por omision y con true: el resumen del servidor se lee sin segunda peticion al modelo; con false el modelo lo lee (dos peticiones)", async () => {
    expect(await turnoDeCotizacion(undefined)).toBe(1);
    expect(await turnoDeCotizacion(true)).toBe(1);
    expect(await turnoDeCotizacion(false)).toBe(2);
  });
});
