// El scrub corre sobre TODO lo que se registra, tambien texto que llega de fuera (rutas, mensajes de error): su costo tiene que crecer
// linealmente con el largo del texto, y el recorte por `maxLargo` debe ocurrir antes de redactar sin dejar pasar un dato a medias.
import { describe, expect, it } from "vitest";
import { OPCIONES_LOGS, PATRONES_SCRUB, redactarDatosDePago, scrubTexto } from "../src/index.ts";

const LARGO = 60_000;
const relleno = (s: string): string => s.repeat(Math.ceil(LARGO / s.length));

describe("costo lineal", () => {
  const entradas = ["token", "token-", "-token_secret", "a.", "a-", "a+b.", "eyJaaaaaa-", "basic ", "(1.", "1 ", "a@a", "a@a.", ".", "cvv", " ", "secret ", "x".repeat(50) + "-"].map(relleno);
  it("ningun patron tarda mas de un segundo con 60 mil caracteres repetidos", () => {
    for (const e of [...entradas, `cvv${relleno(" ")}x`, `token${relleno(" ")}x`]) {
      const t = performance.now();
      for (const [p, r] of PATRONES_SCRUB) typeof r === "string" ? e.replace(p, r) : e.replace(p, r);
      redactarDatosDePago(e);
      expect(performance.now() - t, e.slice(0, 12)).toBeLessThan(1_000);
    }
  });
});

describe("recorte antes de redactar", () => {
  it("un texto enorme queda en el tope, con marca de recorte", () => {
    const s = scrubTexto(`inicio ${relleno("palabra ")}`, OPCIONES_LOGS);
    expect(s.length).toBe(OPCIONES_LOGS.maxLargo);
    expect(s.endsWith("…")).toBe(true);
  });
  it("un secreto que cruza el tope se redacta igual", () => {
    const llave = ["sk", "live", "ABCDEFGHIJKLMNOP1234".repeat(4)].join("_");
    const s = scrubTexto(`${"p ".repeat(35)}${llave} ${relleno("cola ")}`, { maxLargo: 90 });
    expect(s).not.toContain("ABCDEFG");
    expect(s).toContain("[redactado]");
  });
  it("claves con prefijo largo siguen redactando su valor", () => {
    expect(scrubTexto(`${"PREFIJO_MUY_LARGO_".repeat(5)}TOKEN=valorprivado fin`)).not.toContain("valorprivado");
  });
});
