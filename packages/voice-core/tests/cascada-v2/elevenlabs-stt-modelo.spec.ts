// Modelo y estrategia de commit del STT de ElevenLabs, seleccionables sin tocar el valor de produccion (`conSttElevenLabs`).
import { describe, expect, it } from "vitest";
import { VOZ_PLATAFORMA, conSttElevenLabs, urlSttElevenLabs } from "../../src/index.ts";

const OPC = { hzEntrada: 16_000, vocabulario: [] as string[] };
const params = (url: string) => new URL(url).searchParams;

describe("STT de ElevenLabs: modelo y commit", () => {
  it("por omision: scribe_v2_realtime con commit por VAD (lo de produccion, sin cambios)", () => {
    const q = params(urlSttElevenLabs(VOZ_PLATAFORMA.cascadaV2.elevenlabs.stt, OPC));
    expect(q.get("model_id")).toBe("scribe_v2_realtime");
    expect(q.get("commit_strategy")).toBe("vad");
    expect(conSttElevenLabs(VOZ_PLATAFORMA, "scribe_v2_realtime")).toBe(VOZ_PLATAFORMA);
  });
  it("scribe_v3_live: prediccion de fin de turno, con el silencio del VAD como respaldo", () => {
    const c = conSttElevenLabs(VOZ_PLATAFORMA, "scribe_v3_live");
    const q = params(urlSttElevenLabs(c.cascadaV2.elevenlabs.stt, OPC));
    expect(q.get("model_id")).toBe("scribe_v3_live");
    expect(q.get("commit_strategy")).toBe("turn_prediction");
    expect(q.get("vad_silence_threshold_secs")).toBe(String(VOZ_PLATAFORMA.cascadaV2.elevenlabs.stt.vadSilencioS));
    // No toca la configuracion compartida de la plataforma.
    expect(VOZ_PLATAFORMA.cascadaV2.elevenlabs.stt.modelo).toBe("scribe_v2_realtime");
  });
  it("scribe_v3_live_vad: el modelo nuevo con el commit de siempre (separa el efecto del modelo del de la prediccion)", () => {
    const q = params(urlSttElevenLabs(conSttElevenLabs(VOZ_PLATAFORMA, "scribe_v3_live_vad").cascadaV2.elevenlabs.stt, OPC));
    expect(q.get("model_id")).toBe("scribe_v3_live");
    expect(q.get("commit_strategy")).toBe("vad");
  });
});
