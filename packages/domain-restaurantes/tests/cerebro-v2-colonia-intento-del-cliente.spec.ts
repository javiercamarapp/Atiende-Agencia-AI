// Cerebro v2, contador de «colonia no reconocida» (a las 2 seguidas el servidor escala zona_no_reconocida y cede la conversación):
//  (a) contaba llamadas del MODELO a buscar_sucursal_cercana, no intentos del CLIENTE: una búsqueda sin colonia (el cliente solo dijo «a domicilio») ya sumaba 1 y el
//      siguiente mensaje sin colonia reconocible escalaba, sin que el cliente hubiera podido dar su dirección;
//  (b) una dirección completa SIN comas («calle 9 numero 120 entre 2 y 4 colonia X casa amarilla…») no se reconocía: la colonia candidata arrastraba la referencia de la casa.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nuevoViaje, TEL_CLIENTE } from "./qa-viaje/arnes-viaje.ts";
import { candidatosDeColonia, executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { intentoDeColoniaDelCliente } from "../src/whatsapp/contadores-agente.ts";

const T0 = new Date("2026-10-13T19:00:00-06:00");

describe("(b) la colonia dentro de una dirección sin comas", () => {
  it("candidatosDeColonia corta la referencia de la casa", () => {
    expect(candidatosDeColonia("es la calle 30 numero 455 entre 21 y 23 colonia itzimna casa verde con reja negra")).toContain("itzimna");
    expect(candidatosDeColonia("calle 30 455 por 21 y 23 itzimna casa verde con reja negra")).toContain("itzimna");
    expect(candidatosDeColonia("calle 50 #170 x 47 y 49 francisco de montejo casa 12")).toContain("francisco de montejo");
    // Lo de antes no cambia.
    expect(candidatosDeColonia("calle 9 #120 x 2 y 4 cordemex, casa amarilla con toldo verde")).toContain("cordemex");
    expect(candidatosDeColonia("Itzimná")).toEqual([]);
  });

  it("con cerebro v2, buscar_sucursal_cercana reconoce la colonia de una dirección sin comas", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const ctx = { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL_CLIENTE, entryPropertyId: v.t7, cerebroV2: true };
    const sola = await executeAgentToolSafely(v.world.repo, ctx, "buscar_sucursal_cercana", { colonia: "cordemex" });
    const completa = await executeAgentToolSafely(v.world.repo, ctx, "buscar_sucursal_cercana", { colonia: "si es la calle 30 numero 455 entre 21 y 23 colonia cordemex casa verde con reja negra" });
    expect((sola.result as { estado?: string }).estado).not.toBe("no_reconocida");
    expect((completa.result as { estado?: string }).estado).toBe((sola.result as { estado?: string }).estado);
  });
});

describe("(a) solo cuenta un intento del cliente", () => {
  it("intentoDeColoniaDelCliente: la colonia buscada tiene que venir en lo que el cliente acaba de escribir", () => {
    expect(intentoDeColoniaDelCliente("Xyzzylandia", "a domicilio en Xyzzylandia")).toBe(true);
    expect(intentoDeColoniaDelCliente("García Ginerés", "es en garcia gineres")).toBe(true);
    expect(intentoDeColoniaDelCliente("calle 30 #455, Qwertyville", "vivo en la 30 no 455 de qwertyville")).toBe(true);
    expect(intentoDeColoniaDelCliente("", "a domicilio por favor")).toBe(false);
    expect(intentoDeColoniaDelCliente(undefined, "a domicilio por favor")).toBe(false);
    expect(intentoDeColoniaDelCliente("Centro", "a domicilio por favor")).toBe(false);
    expect(intentoDeColoniaDelCliente("domicilio", "a domicilio por favor")).toBe(false);
  });

  describe("contador", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
    });
    afterEach(() => vi.useRealTimers());

    it("una búsqueda sin colonia (el cliente solo dijo «a domicilio») no cuenta: la primera colonia no reconocida no escala", async () => {
      const v = await nuevoViaje({ cerebroV2: true });
      v.guion([{ tools: [{ name: "buscar_sucursal_cercana", args: { colonia: "" } }] }, { texto: "Claro. ¿Me comparte la calle, el número y la colonia?" }]);
      await v.escribe("a domicilio por favor");
      v.guion([{ tools: [{ name: "buscar_sucursal_cercana", args: { colonia: "Qwertyville" } }] }, { texto: "No ubico esa colonia, ¿me da otra referencia?" }]);
      const r = await v.escribe("es en Qwertyville");
      expect(v.callbacks.some((c) => String(c.reason).includes("zona_no_reconocida"))).toBe(false);
      expect(r.reply).toContain("otra referencia");
    });

    it("dos colonias que el cliente sí escribió y no se reconocen siguen escalando (control)", async () => {
      const v = await nuevoViaje({ cerebroV2: true });
      v.guion([{ tools: [{ name: "buscar_sucursal_cercana", args: { colonia: "Xyzzylandia" } }] }, { texto: "No ubico esa colonia, ¿me da otra referencia?" }]);
      await v.escribe("a domicilio en Xyzzylandia");
      v.guion([{ tools: [{ name: "buscar_sucursal_cercana", args: { colonia: "Qwertyville" } }] }, { texto: "Tampoco la ubico." }]);
      await v.escribe("es en Qwertyville");
      expect(v.callbacks.some((c) => String(c.reason).includes("zona_no_reconocida"))).toBe(true);
    });
  });
});
