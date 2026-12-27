// Una sesion con el proveedor que termina de abrir cuando la llamada ya acabo se cierra sola (cada una cuesta y manda latidos), y una tarjeta dictada en varios
// fragmentos no queda en la transcripcion.
import { describe, expect, it, vi } from "vitest";
import { ControladorLlamada, crearEjecutorTools, redactarFragmentos, ttsConRespaldo } from "../src/index.ts";
import type { ManejadoresSesion, RegistroToolsVoz, SesionTts, VozSesionLlamada } from "../src/index.ts";

const REGLAS = { herramientaObjetivo: "crear_pedido", resultadoObjetivo: "pedido_creado", herramientaEscalar: "escalar_a_humano" } as const;
const REGISTRO: RegistroToolsVoz = { definiciones: () => [], herramientasInciertas: [], mensajeIncierto: "i" };
const INICIO = { habilitado: true, gastoMesMicroUsd: 0, topeMensualMicroUsd: null };
// Numero de prueba publico, partido en tiempo de ejecucion.
const PAN = ["4242", "4242", "4242", "4242"];

function controlador(abrir: (h: ManejadoresSesion) => Promise<VozSesionLlamada>) {
  return new ControladorLlamada({
    callId: "c",
    reglas: REGLAS,
    construirEscalacion: () => ({ nombre: "escalar_a_humano", args: {} }),
    propertyId: "p",
    organizationId: "o",
    abrirSesion: (_a, h) => abrir(h),
    ejecutor: crearEjecutorTools({ registro: REGISTRO, timeoutMs: 100, transporte: async () => ({ resultado: {}, entidadId: null }) }),
    instruccion: "x",
    voiceId: "v",
    reproducir: () => undefined,
    dormir: async () => undefined,
  });
}
const sesionFalsa = () => {
  const cerrar = vi.fn(async () => undefined);
  return { cerrar, sesion: { enviarTexto: () => undefined, interrumpir: () => undefined, cerrar } as VozSesionLlamada };
};

describe("la sesion no se queda sin quien la cierre", () => {
  it("si el cliente colgo antes de iniciar no se abre", async () => {
    const abrir = vi.fn(async () => sesionFalsa().sesion);
    const c = controlador(abrir);
    await c.clienteCuelga();
    expect(await c.iniciar(INICIO)).toEqual({ iniciada: false });
    expect(abrir).not.toHaveBeenCalled();
    await expect(c.terminada).resolves.toBeDefined();
  });

  it("si cuelga mientras abre, la sesion se cierra al terminar de abrir", async () => {
    const f = sesionFalsa();
    let listo!: (s: VozSesionLlamada) => void;
    const c = controlador(() => new Promise((r) => (listo = r)));
    const inicio = c.iniciar(INICIO);
    await c.clienteCuelga();
    listo(f.sesion);
    expect(await inicio).toEqual({ iniciada: false });
    expect(f.cerrar).toHaveBeenCalledTimes(1);
  });

  it("en una llamada normal se cierra una vez, al final", async () => {
    const f = sesionFalsa();
    const c = controlador(async () => f.sesion);
    expect(await c.iniciar(INICIO)).toEqual({ iniciada: true });
    expect(f.cerrar).not.toHaveBeenCalled();
    await c.clienteCuelga();
    expect(f.cerrar).toHaveBeenCalledTimes(1);
  });

  it("el respaldo del TTS que abre tarde tambien se cierra", async () => {
    let listo!: (s: SesionTts) => void;
    const cerrar = vi.fn(async () => undefined);
    const roto = { abrir: async () => ({ sintetizar: (): AsyncIterable<Uint8Array> => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("caido")) }) }), cerrar: async () => undefined }) as unknown as SesionTts };
    const lento = { abrir: () => new Promise<SesionTts>((r) => (listo = r)) };
    const tts = await ttsConRespaldo(roto, lento, "voz").abrir({ voz: "v", hzSalida: 24_000 });
    const sonido = (async () => {
      for await (const _ of tts.sintetizar("hola", new AbortController().signal)) void _;
    })();
    await vi.waitFor(() => expect(listo).toBeDefined());
    await tts.cerrar();
    listo({ sintetizar: async function* () {}, cerrar } as unknown as SesionTts);
    await expect(sonido).rejects.toThrow();
    expect(cerrar).toHaveBeenCalledTimes(1);
  });
});

describe("tarjeta dictada en partes", () => {
  it("redactarFragmentos solo toca los digitos que juntos forman una tarjeta o un codigo", () => {
    const r = redactarFragmentos([`mi tarjeta es ${PAN[0]}`, `${PAN[1]} ${PAN[2]}`, `${PAN[3]} y el código de seguridad`, "123 gracias"]);
    expect(r.join(" ")).not.toMatch(/\d{3}/);
    expect(r[0]).toContain("mi tarjeta es");
    expect(r[3]).toContain("gracias");
    const normal = ["mi teléfono es 999", "123 4567", "y son 2 tacos"];
    expect(redactarFragmentos(normal)).toEqual(normal);
  });

  it("la transcripcion de la llamada no conserva el numero, y el tramo abierto todavia no se da por estable", async () => {
    let h!: ManejadoresSesion;
    const c = controlador(async (m) => ((h = m), sesionFalsa().sesion));
    await c.iniciar(INICIO);
    for (const grupo of PAN.slice(0, -1)) h.usuarioDijo?.(grupo);
    await c.vacio();
    expect(c.turnosEstables()).toBe(0);
    h.usuarioDijo?.(PAN.at(-1)!);
    await c.vacio();
    expect(JSON.stringify(c.transcripcion)).not.toContain(PAN[0]);
    h.agenteDijo("De acuerdo.");
    await c.vacio();
    expect(c.turnosEstables()).toBe(c.transcripcion.length);
  });
});
