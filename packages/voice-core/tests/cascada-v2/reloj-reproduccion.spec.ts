// Reloj de reproduccion y «si» anticipado (E2E r6, VZ02 rep1): el resumen tuvo un hueco de ~10 s entre dos sintesis; la sesion calculaba el audio como contiguo, dio el total por
// oido y el «Sí, correcto» dicho ANTES del total registro el pedido.
import { describe, expect, it } from "vitest";
import { crearProveedorCascadaV2 } from "../../src/index.ts";
import type { AperturaLlamada } from "../../src/index.ts";
import { SttFalso, TtsFalso, llmFalso, manejadoresFalsos } from "./dobles.ts";
import type { GuionTts, TurnoLlm } from "./dobles.ts";

const APERTURA: AperturaLlamada = { instruccion: "Eres el agente.", voiceId: "Kore", herramientas: [], vocabulario: [] };
const REGLA = { confirmar: "confirmar_resumen", crear: "crear_pedido", cotizar: "cotizar_pedido" };
const paso = (texto: string, ...nombres: string[]): TurnoLlm => async (_p, dice) => {
  if (texto) dice(texto);
  return { texto, toolCalls: nombres.map((n) => ({ id: n, nombre: n, argsJson: "{}" })) };
};
const segundoDeAudio = (): Uint8Array => {
  const b = new Uint8Array(24_000 * 2);
  new DataView(b.buffer).setInt16(0, 8000, true);
  return b;
};

/** 1 s de audio por sintesis; la numero `hueco` tarda `huecoMs` en entregar el suyo. */
async function armar(guion: TurnoLlm[], o: { hueco?: number; huecoMs?: number } = {}) {
  const reloj = { t: 1_000_000 };
  let n = 0;
  const audio: GuionTts = async function* () {
    n += 1;
    if (n === o.hueco) reloj.t += o.huecoMs ?? 0;
    yield segundoDeAudio();
  };
  const llm = llmFalso(guion);
  const stt = new SttFalso();
  const registro: string[] = [];
  const m = manejadoresFalsos({
    ejecutarTool: async (l) => {
      registro.push(l.nombre);
      if (l.nombre === "cotizar_pedido") return { total: 328, quote_hash: "h".repeat(32) };
      if (l.nombre === "confirmar_resumen") return { confirmado: true };
      return { creado: true, order_id: "p1" };
    },
  });
  const prov = crearProveedorCascadaV2({ deepgramApiKey: null, llm, stt, tts: new TtsFalso(audio), ahora: () => reloj.t, confirmacionAntesDeCrear: REGLA });
  await prov.abrirSesion(APERTURA, m.h);
  return { reloj, llm, stt, registro, eventos: m.eventos, inactivo: () => prov.inactivo() };
}

describe("reloj de reproduccion con huecos entre sintesis", () => {
  it("un audio que llego tarde sigue sonando: el cliente que habla entonces SI interrumpe", async () => {
    const { reloj, stt, eventos, inactivo } = await armar([paso("Primera frase del agente. Segunda frase del agente.")], { hueco: 2, huecoMs: 10_000 });
    stt.eventos!.turnoFinal("hola");
    await inactivo();
    reloj.t += 500; // la segunda sintesis llego a los 10 s y dura 1 s: va por la mitad
    stt.eventos!.parcial("espera tantito");
    expect(eventos.filter((e) => e === "interrumpido")).toHaveLength(1);
  });
});

describe("«si» anticipado: una afirmacion empezada antes de que sonara el total no confirma", () => {
  const guion = [paso("", "cotizar_pedido"), paso("Le leo su pedido de seis tacos. El total es de 328 pesos. ¿Es correcto?"), paso("", "confirmar_resumen", "crear_pedido"), paso("Listo.")];

  it("el «si» empieza mientras suena la primera frase y se transcribe despues del total: no se confirma ni se crea", async () => {
    const { reloj, stt, registro, inactivo } = await armar([...guion]);
    stt.eventos!.turnoFinal("seis de bistec");
    await inactivo();
    reloj.t += 300; // aun no sono el total
    stt.eventos!.parcial("sí");
    reloj.t += 5_000; // el STT cierra el turno cuando el audio ya acabo
    stt.eventos!.turnoFinal("sí");
    await inactivo();
    expect(registro).not.toContain("crear_pedido");
  });

  it("el «si» empieza despues del total (aun sonando «¿es correcto?»): confirma y crea como siempre", async () => {
    const { reloj, stt, registro, inactivo } = await armar([...guion]);
    stt.eventos!.turnoFinal("seis de bistec");
    await inactivo();
    reloj.t += 20_000;
    stt.eventos!.parcial("sí");
    stt.eventos!.turnoFinal("sí");
    await inactivo();
    expect(registro).toEqual(["cotizar_pedido", "confirmar_resumen", "crear_pedido"]);
  });
});
