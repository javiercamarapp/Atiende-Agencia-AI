// `VOZ_STT_FIN_AFIRMACION_MS`: apagado por omision (no se ha medido); con un entero entre 300 y 3000 se enciende.
import { describe, expect, it } from "vitest";
import { leerFinAfirmacionMs } from "../src/config.ts";

describe("VOZ_STT_FIN_AFIRMACION_MS", () => {
  it("vacio = apagado; valido = ms; fuera de rango o basura = null (con motivo)", () => {
    expect(leerFinAfirmacionMs(undefined)).toEqual({ ms: null, valido: true });
    expect(leerFinAfirmacionMs(" 1200 ")).toEqual({ ms: 1200, valido: true });
    for (const v of ["0", "100", "9000", "abc", "1.5"]) expect(leerFinAfirmacionMs(v)).toEqual({ ms: null, valido: false });
  });
});
