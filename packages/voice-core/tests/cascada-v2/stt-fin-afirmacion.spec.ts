// En ruido el VAD del servidor no encuentra silencio y un «si» al resumen espera los 3 s de `finTurnoMaxMs` (E2E r6: respuesta p50 7.4 s con platica). Con
// `finTurnoAfirmacionMs` (apagado por omision: falta medirlo) un parcial que es SOLO una afirmacion y deja de cambiar fuerza el commit antes.
import { describe, expect, it } from "vitest";
import { VOZ_PLATAFORMA, conFinTurnoAfirmacion, crearSttElevenLabs } from "../../src/index.ts";
import type { ConfigPlataformaVoz, EventosStt } from "../../src/index.ts";
import { fabricaSockets, turnoMicrotareas } from "./dobles.ts";

async function abrir(config: ConfigPlataformaVoz) {
  const f = fabricaSockets();
  const pendientes: number[] = [];
  const temporizador = { poner: (_fn: () => void, ms: number): unknown => pendientes.push(ms), quitar: (id: unknown) => void (pendientes[(id as number) - 1] = -1) };
  const e: EventosStt = { hablaIniciada: () => undefined, parcial: () => undefined, turnoFinal: () => undefined, caido: () => undefined };
  const abriendo = crearSttElevenLabs({ apiKey: "k", config: config.cascadaV2.elevenlabs.stt, crearSocket: f.crear, temporizador, keepAliveMs: 999_999 }).abrir({ hzEntrada: 16_000 }, e);
  await turnoMicrotareas();
  f.sockets[0]!.texto({ message_type: "session_started" });
  await abriendo;
  const esperaDe = (parcial: string) => {
    f.sockets[0]!.texto({ message_type: "partial_transcript", text: parcial });
    return pendientes.filter((ms) => ms !== -1 && ms !== 999_999).at(-1);
  };
  return { esperaDe };
}
const MAX = VOZ_PLATAFORMA.cascadaV2.elevenlabs.stt.finTurnoMaxMs;

describe("cierre del turno de una afirmacion estable", () => {
  it("apagado por omision: un «si» parcial espera lo mismo que cualquier otro", async () => {
    expect(conFinTurnoAfirmacion(VOZ_PLATAFORMA, null)).toBe(VOZ_PLATAFORMA);
    expect((await abrir(VOZ_PLATAFORMA)).esperaDe("sí, correcto")).toBe(MAX);
  });
  it("encendido: la afirmacion pura espera menos; cualquier otra frase espera lo de siempre", async () => {
    const t = await abrir(conFinTurnoAfirmacion(VOZ_PLATAFORMA, 1_200));
    expect(t.esperaDe("sí, correcto")).toBe(1_200);
    expect(t.esperaDe("sí, correcto, nada más que es Jorge")).toBe(MAX);
    expect(t.esperaDe("quiero tres tacos")).toBe(MAX);
  });
});
