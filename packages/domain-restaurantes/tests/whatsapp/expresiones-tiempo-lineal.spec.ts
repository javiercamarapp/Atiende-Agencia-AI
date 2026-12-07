// CodeQL (PR #856, «Polynomial regular expression used on uncontrolled data», 2 altas): dos expresiones que corren sobre texto del cliente tardaban un tiempo
// cuadrático con una entrada larga hecha a propósito: el recorte de puntos finales de candidatosDeColonia y el «me faltaron $ 50 pesos» de pideDineroDeVuelta.
// Un mensaje así detenía el turno (disponibilidad). El comportamiento con mensajes normales no cambia.
import { describe, expect, it } from "vitest";
import { candidatosDeColonia } from "../../src/agent-tools/registry.ts";
import { pideDineroDeVuelta } from "../../src/whatsapp/guards.ts";

const LARGO = 40_000;
const ms = (fn: () => unknown): number => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};

describe("expresiones sobre texto del cliente: tiempo lineal", () => {
  it("candidatosDeColonia con una tira larga de puntos", () => {
    expect(ms(() => candidatosDeColonia(`${".".repeat(LARGO)}a`))).toBeLessThan(500);
    expect(ms(() => candidatosDeColonia(`Cordemex${".".repeat(LARGO)}a, casa blanca`))).toBeLessThan(500);
  });
  it("pideDineroDeVuelta con una tira larga de espacios tras «falto»", () => {
    expect(ms(() => pideDineroDeVuelta(`que me devuelvan, me falto${" ".repeat(LARGO)}x`))).toBeLessThan(500);
    expect(ms(() => pideDineroDeVuelta(`que me devuelvan, me faltaron${" ".repeat(LARGO)}$${" ".repeat(LARGO)}x`))).toBeLessThan(500);
  });
  it("el comportamiento no cambia", () => {
    expect(candidatosDeColonia("Calle 15 #88 x 6 y 8, Cordemex... Es casa blanca")).toContain("Cordemex");
    expect(candidatosDeColonia("calle 9 #120 x 2 y 4 col. cordemex.")).toContain("cordemex");
    for (const m of ["me faltaron 50 pesos, devuélvanmelos", "me faltaron $50 pesos, devuélvanmelos", "me faltaron $ 50 pesos, devuélvanmelos", "me faltó   $  80 varos, que me los regresen"]) expect(pideDineroDeVuelta(m), m).toBe(false);
    expect(pideDineroDeVuelta("faltó la mitad del pedido, quiero un reembolso")).toBe(true);
  });
});
