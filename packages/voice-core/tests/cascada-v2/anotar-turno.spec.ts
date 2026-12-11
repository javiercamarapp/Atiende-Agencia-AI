// La vertical puede ANOTAR el turno del cliente (p. ej. el nombre que deletreo, ya armado en codigo): la nota viaja delante de lo que dijo el cliente.
import { describe, expect, it } from "vitest";
import { crearProveedorCascadaV2 } from "../../src/index.ts";
import type { AperturaLlamada } from "../../src/index.ts";
import { SttFalso, TtsFalso, llmFalso, manejadoresFalsos } from "./dobles.ts";

const APERTURA: AperturaLlamada = { instruccion: "Eres el agente.", voiceId: "Kore", herramientas: [], vocabulario: [] };

async function turno(anotar: ((texto: string) => string | null) | undefined) {
  const llm = llmFalso([async (_p, dice) => (dice("Claro."), { texto: "Claro.", toolCalls: [] })]);
  const stt = new SttFalso();
  const m = manejadoresFalsos();
  const prov = crearProveedorCascadaV2({ deepgramApiKey: null, llm, stt, tts: new TtsFalso(), ahora: () => 1_700_000_000_000 });
  await prov.abrirSesion(APERTURA, { ...m.h, ...(anotar ? { anotar } : {}) });
  stt.eventos!.turnoFinal("cu, u, i, erre, o, zeta");
  await prov.inactivo();
  const msgs = llm.peticiones[0]!.mensajes as unknown as { role: string; content?: string }[];
  return String(msgs.find((x) => x.role === "user")?.content);
}

describe("nota de la vertical sobre el turno del cliente", () => {
  it("la nota entra delante de lo que dijo el cliente", async () => {
    const c = await turno(() => "(Nota: el nombre es Quiroz)");
    expect(c).toContain("(Nota: el nombre es Quiroz)");
    expect(c.indexOf("Nota")).toBeLessThan(c.indexOf("cu, u, i"));
  });
  it("sin nota el mensaje no cambia", async () => {
    expect(await turno(() => null)).toBe("cu, u, i, erre, o, zeta");
    expect(await turno(undefined)).toBe("cu, u, i, erre, o, zeta");
  });
});
