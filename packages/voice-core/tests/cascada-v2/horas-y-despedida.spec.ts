// Medicion E2E r5 (VZ02 c1 rep2): con el pedido ya creado el modelo escribio la hora de reloj («a las 2:01») y el TTS dijo «a las 2.1 minuto»; y al «Gracias, ahí paso.»
// del cliente sono un acuse de trabajo («Entendido, lo reviso.») antes de la despedida. Las dos cosas se resuelven en la sesion, sin depender del modelo.
import { describe, expect, it } from "vitest";
import { crearProveedorCascadaV2, esDespedidaCliente, horasParaVoz } from "../../src/index.ts";
import type { AperturaLlamada } from "../../src/index.ts";
import { SttFalso, TtsFalso, llmFalso, manejadoresFalsos } from "./dobles.ts";

describe("horasParaVoz: la hora de reloj que escribe el modelo se sintetiza en palabras", () => {
  it("con am/pm en cualquiera de sus formas", () => {
    expect(horasParaVoz("Su pedido queda para las 2:01 pm.")).toBe("Su pedido queda para las dos cero uno de la tarde.");
    expect(horasParaVoz("Pase a las 8:30 p. m. por favor")).toBe("Pase a las ocho y media de la noche por favor");
    expect(horasParaVoz("a la 1:15 p.m.")).toBe("a la una y cuarto de la tarde");
    expect(horasParaVoz("abrimos a las 9:00 a.m.")).toBe("abrimos a las nueve de la mañana");
  });
  it("sin am/pm: solo la hora en palabras; en 24 horas se pasa a 12 con su parte del dia", () => {
    expect(horasParaVoz("para recoger a las 2:01")).toBe("para recoger a las dos cero uno");
    expect(horasParaVoz("a las 14:45")).toBe("a las dos cuarenta y cinco de la tarde");
    expect(horasParaVoz("a las 12:40")).toBe("a las doce cuarenta");
  });
  it("no toca importes, cantidades ni textos sin hora", () => {
    const t = "Son 3 tacos y el total es de 179 pesos. ¿Es correcto?";
    expect(horasParaVoz(t)).toBe(t);
    expect(horasParaVoz("marcador 25:61")).toBe("marcador 25:61");
  });
});

describe("esDespedidaCliente", () => {
  it("agradecimientos y despedidas sin contenido de pedido", () => {
    for (const t of ["Gracias, ahí paso.", "Muchas gracias, hasta luego.", "No, nada más, muchas gracias.", "Es todo, gracias", "Adiós, buena tarde"]) expect(esDespedidaCliente(t), t).toBe(true);
  });
  it("con contenido de pedido o una pregunta NO es despedida", () => {
    for (const t of ["Gracias, y agrégueme una horchata", "Gracias, ¿a qué hora cierran?", "Tres tacos de pastor", "Paso en cuarenta minutos", "sí"]) expect(esDespedidaCliente(t), t).toBe(false);
  });
});

describe("en la sesion", () => {
  const APERTURA: AperturaLlamada = { instruccion: "Eres el agente.", voiceId: "Kore", herramientas: [], vocabulario: [] };
  it("lo que se manda al TTS lleva la hora en palabras", async () => {
    const stt = new SttFalso();
    const tts = new TtsFalso();
    const prov = crearProveedorCascadaV2({ deepgramApiKey: null, llm: llmFalso([async (_p, dice) => { dice("Su pedido queda para las 2:01 pm."); return { texto: "Su pedido queda para las 2:01 pm.", toolCalls: [] }; }]), stt, tts });
    await prov.abrirSesion(APERTURA, manejadoresFalsos().h);
    stt.eventos!.turnoFinal("¿a qué hora paso?");
    await prov.inactivo();
    expect(tts.frases.join(" ")).toContain("para las dos cero uno de la tarde");
    expect(tts.frases.join(" ")).not.toContain("2:01");
  });
});
