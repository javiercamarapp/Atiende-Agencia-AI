// Tarjetas y codigos dictados en una llamada: se revisa todo lo que ha dicho una persona, no cada mensaje. Numeros de prueba publicos de las redes de tarjetas.
import { describe, expect, it, vi } from "vitest";
import { ControladorLlamada, crearEscaleraLlamada, crearEjecutorTools, primerFragmentoAbierto, redactarConversacion, redactarFragmentos } from "../src/index.ts";
import type { ManejadoresSesion, VozSesionLlamada } from "../src/index.ts";
import { mensajesSinTarjetas } from "../src/llamada/cascada-v2/sesion.ts";

const G = ["4111", "1111", "1111", "1111"] as const;

describe("redactarFragmentos sobre todo lo dicho", () => {
  it.each([
    ["con muletillas entre grupos", ["mi tarjeta es 4111", "sí, 1111", "luego 1111", "y termina en 1111"]],
    ["con otra frase en medio", ["4111 1111", "¿me escucha bien? es que hay ruido", "1111 1111"]],
    ["cifra por cifra, con letra", ["cuatro uno uno uno uno uno uno uno", "uno uno uno uno uno uno uno uno"]],
    ["de dos en dos, con letra", ["cuarenta y uno once once once", "once once once once"]],
    ["cortada a la mitad de un grupo", ["41", "11 11", "11 1111 1111"]],
    ["American Express", ["3782", "822463", "10005"]],
  ])("quita la tarjeta %s", (_n, dicho) => {
    const r = redactarFragmentos(dicho).join(" ");
    expect(r).not.toMatch(/\d/);
    expect(r).not.toMatch(/\b(?:cuatro|uno|once|cuarenta)\b/);
  });

  it("quita el codigo de seguridad con numero, con letra, en otro mensaje o tras la fecha", () => {
    expect(redactarFragmentos(["el código de atrás es", "123"])[1]).toBe("[REDACTADO]");
    expect(redactarFragmentos(["y el cvv es uno dos tres"])[0]).toBe("y el cvv es [REDACTADO]");
    expect(redactarFragmentos([G.join(" "), "vence 12/27", "y atrás dice 123"])[2]).toBe("y atrás dice [REDACTADO]");
  });

  it("no toca telefonos, direcciones, cantidades ni codigos de acceso", () => {
    const normal = ["mi teléfono es 55 1234 5678, 20 tacos", "calle 23 número 123 por 20 y 22", "el código de la privada es 1234", "pago con 500", "dos de pastor, uno de bistec"];
    expect(redactarFragmentos(normal, { retenerFinal: true })).toEqual(normal);
    for (const t of ["529991234567", "52 999 123 4567", "9991234567"]) expect(redactarFragmentos([t], { retenerFinal: true })).toEqual([t]);
  });

  it("una tarjeta a medio dictar se retiene, y lo que la completa tampoco queda", () => {
    const [retenido] = redactarFragmentos(["4111 1111 1111"], { retenerFinal: true });
    expect(retenido).toBe("[NÚMERO INCOMPLETO]");
    expect(redactarFragmentos([retenido!, "1111 gracias"])[1]).toBe("[TARJETA REDACTADA] gracias");
    expect(redactarFragmentos([retenido!, "mejor efectivo, 2 tacos a la calle 1234"])[1]).toContain("2 tacos");
  });

  it("que hable el agente en medio no parte el numero, y cada quien se revisa por separado", () => {
    const r = redactarConversacion([
      { rol: "cliente", texto: `${G[0]} ${G[1]}` },
      { rol: "agente", texto: "No puedo tomar tarjetas por teléfono, son 250 pesos." },
      { rol: "cliente", texto: `${G[2]} ${G[3]}` },
    ]);
    expect(r[0]).not.toContain("4111");
    expect(r[2]).not.toMatch(/\d/);
    expect(r[1]).toContain("250");
  });

  it("primerFragmentoAbierto señala desde donde lo dicho todavia podria cambiar", () => {
    expect(primerFragmentoAbierto(["hola", "4111 1111", "ajá"])).toBe(1);
    expect(primerFragmentoAbierto(["hola", "buenas"])).toBe(2);
  });
});

function llamada(): { c: ControladorLlamada; h: () => ManejadoresSesion; enviado: string[] } {
  let h!: ManejadoresSesion;
  const enviado: string[] = [];
  const sesion: VozSesionLlamada = { enviarTexto: (t) => void enviado.push(t), interrumpir: () => undefined, cerrar: async () => undefined };
  const c = new ControladorLlamada({
    callId: "c-1",
    reglas: { objetivo: null, herramientaEscalar: "escalar" } as never,
    construirEscalacion: () => ({ nombre: "escalar", args: {} }),
    propertyId: "p",
    organizationId: "o",
    abrirSesion: async (_a, m) => ((h = m), sesion),
    ejecutor: { definiciones: () => [], ejecutar: async () => ({ resultado: {}, ok: true, timeout: false, entidadId: null, latenciaMs: 0 }) },
    instruccion: "x",
    voiceId: "v",
    reproducir: () => undefined,
  });
  return { c, h: () => h, enviado };
}

describe("la llamada", () => {
  it("la transcripcion queda limpia aunque el agente interrumpa entre grupos, y no se da por estable antes de tiempo", async () => {
    const { c, h } = llamada();
    await c.iniciar({ habilitado: true, gastoMesMicroUsd: null, topeMensualMicroUsd: null, horaLocal: 12 } as never);
    h().usuarioDijo?.(`${G[0]} ${G[1]}`);
    h().agenteDijo("¿Me lo repite?");
    await c.vacio();
    expect(c.turnosEstables()).toBe(0);
    h().usuarioDijo?.(`${G[2]} ${G[3]}`);
    await c.vacio();
    expect(JSON.stringify(c.transcripcion)).not.toMatch(/\d{4}/);
  });

  it("al colgar con una tarjeta a medio dictar, tampoco se guarda", async () => {
    const { c, h } = llamada();
    await c.iniciar({ habilitado: true, gastoMesMicroUsd: null, topeMensualMicroUsd: null, horaLocal: 12 } as never);
    h().usuarioDijo?.(`${G[0]} ${G[1]} ${G[2]}`);
    await c.vacio();
    await c.clienteCuelga();
    expect(c.transcripcion.at(-1)?.texto).toBe("[NÚMERO INCOMPLETO]");
  });

  it("al cambiar de escalon, el resumen no lleva el numero repartido", async () => {
    const aperturas: string[] = [];
    const manejadores: ManejadoresSesion[] = [];
    const escalon = (id: "gemini-3.8-live" | "cascada-v2") => ({
      id,
      abrirSesion: async (a: { instruccion: string }, m: ManejadoresSesion) => {
        aperturas.push(a.instruccion);
        manejadores.push(m);
        return { enviarTexto: () => undefined, interrumpir: () => undefined, cerrar: async () => undefined };
      },
    });
    const e = crearEscaleraLlamada([escalon("gemini-3.8-live"), escalon("cascada-v2")] as never);
    const m = { agenteDijo: vi.fn(), agenteTermino: vi.fn(), interrumpido: vi.fn(), ejecutarTool: vi.fn(), caido: vi.fn() } as unknown as ManejadoresSesion;
    await e.abrirSesion({ instruccion: "x", voiceId: "v", herramientas: [] }, m);
    manejadores[0]!.usuarioDijo?.(`${G[0]} ${G[1]}`);
    manejadores[0]!.agenteDijo("Permítame.");
    manejadores[0]!.usuarioDijo?.(`${G[2]} ${G[3]}`);
    manejadores[0]!.caido("ws_1011", null);
    await e.abrirSesion({ instruccion: "x", voiceId: "v", herramientas: [] }, m);
    expect(aperturas[1]).toContain("Cliente: ");
    expect(aperturas[1]).not.toMatch(/\d{4}/);
  });
});

describe("lo que recibe el modelo y las herramientas", () => {
  it("cascada v2: el modelo no recibe la tarjeta completa ni a medio dictar, y las reglas y herramientas quedan igual", () => {
    const regla = "# REGLAS\nMáximo 4 salsas.\n\n# LO QUE DIJO EL CLIENTE\n";
    const vista = mensajesSinTarjetas([
      { role: "user", content: `${G[0]} ${G[1]}` },
      { role: "assistant", content: "¿Mande?" },
      { role: "tool", toolCallId: "t", content: '{"id":"4111111111111111"}' },
      { role: "user", content: `${regla}${G[2]} ${G[3]}` },
    ]);
    expect(vista[0]!.content).not.toMatch(/\d/);
    expect(vista[3]!.content.startsWith(regla)).toBe(true);
    expect(vista[3]!.content.slice(regla.length)).not.toMatch(/\d/);
    expect(vista[2]!.content).toContain("4111111111111111");
    expect(mensajesSinTarjetas([{ role: "user", content: G.slice(0, 3).join(" ") }])[0]!.content).toBe("[NÚMERO INCOMPLETO]");
  });

  it("una nota escrita por el modelo no lleva la tarjeta; huellas e ids no cambian", async () => {
    const vistos: unknown[] = [];
    const e = crearEjecutorTools({
      registro: { definiciones: () => [{ name: "crear_pedido", description: "", parameters: { type: "object", properties: {} } }] as never, herramientasInciertas: [], mensajeIncierto: "" },
      timeoutMs: 1000,
      transporte: async (_n, args) => (vistos.push(args), { resultado: {}, entidadId: null }),
    });
    const huella = "4111 1111 1111 1111".replace(/ /g, "a").padEnd(64, "0");
    await e.ejecutar("crear_pedido", { notes: `cobrar a ${G.join(" ")}`, quote_hash: huella, items: [{ id: "11111111-1111-4111-8111-111111111111" }] });
    expect(vistos[0]).toEqual({ notes: "cobrar a [TARJETA REDACTADA]", quote_hash: huella, items: [{ id: "11111111-1111-4111-8111-111111111111" }] });
  });
});
