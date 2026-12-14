// Ronda 95 (llamada V01 de la prueba ciega con Gemini Live): el modelo llamo crear_pedido con «tarjeta» sin que el cliente dijera como paga. La guarda de la llamada aplica la
// misma regla que WhatsApp (C3 PED-22) sobre lo transcrito; el controlador le pasa la conversacion y los intentos previos.
import { describe, expect, it } from "vitest";
import { crearEjecutorTools as crearEjecutorCore } from "@atiende/voice-core";
import type { ContextoEjecucionTool } from "@atiende/voice-core";
import { PAGO_NO_DICHO_POR_EL_CLIENTE } from "../src/agent-tools/registry.ts";
import { guardiaPagoDichoEnLlamada, REGISTRO_TOOLS_PM } from "../src/voz/llamada/ejecutor-tools.ts";

const hilo = (...t: string[]) => t.map((content, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content }));
const crear = { branch_slug: "fco-montejo", canal: "recoger", payment_method: "tarjeta", items: [] };

describe("guarda de la llamada: el pago lo dice el cliente", () => {
  it("crear_pedido con un pago que el cliente no dijo se rechaza con el texto del servidor", () => {
    const r = guardiaPagoDichoEnLlamada("crear_pedido", crear, { turno: 3, conversacion: hilo("quiero seis tacos de bistec", "Son trescientos veintiocho pesos. ¿Es correcto?", "sí, está bien"), intentosPrevios: 0 });
    expect(r?.error).toBe(PAGO_NO_DICHO_POR_EL_CLIENTE);
  });
  it("dicho por el cliente, otro intento, otra herramienta o sin transcripcion: no actua", () => {
    expect(guardiaPagoDichoEnLlamada("crear_pedido", crear, { turno: 3, conversacion: hilo("quiero seis tacos", "¿Efectivo o tarjeta?", "con tarjeta"), intentosPrevios: 0 })).toBeNull();
    expect(guardiaPagoDichoEnLlamada("crear_pedido", crear, { turno: 4, conversacion: hilo("quiero seis tacos", "¿Es correcto?", "sí"), intentosPrevios: 1 })).toBeNull();
    expect(guardiaPagoDichoEnLlamada("cotizar_pedido", crear, { turno: 3, conversacion: hilo("quiero seis tacos"), intentosPrevios: 0 })).toBeNull();
    expect(guardiaPagoDichoEnLlamada("crear_pedido", crear, { turno: 3 })).toBeNull();
    expect(guardiaPagoDichoEnLlamada("crear_pedido", crear, undefined)).toBeNull();
  });
  it("el ejecutor de la llamada no manda al servidor un crear_pedido rechazado por la guarda", async () => {
    let llamadas = 0;
    const ejecutor = crearEjecutorCore({ registro: REGISTRO_TOOLS_PM, timeoutMs: 1000, transporte: async () => ((llamadas += 1), { resultado: { ok: true }, entidadId: "o1" }) });
    const contexto: ContextoEjecucionTool = { turno: 3, conversacion: hilo("quiero seis tacos", "¿Es correcto?", "sí"), intentosPrevios: 0 };
    const r = await ejecutor.ejecutar("crear_pedido", crear, contexto);
    expect(r.ok).toBe(false);
    expect(r.resultado).toMatchObject({ error: PAGO_NO_DICHO_POR_EL_CLIENTE, bloqueada_por_flujo: true });
    expect(llamadas).toBe(0);
    const despues = await ejecutor.ejecutar("crear_pedido", crear, { ...contexto, intentosPrevios: 1 });
    expect(despues.ok).toBe(true);
    expect(llamadas).toBe(1);
  });
});
