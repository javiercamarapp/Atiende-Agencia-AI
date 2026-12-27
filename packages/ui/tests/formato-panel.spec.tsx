import { afterEach, describe, expect, it } from "vitest";
import { conPct, horaReloj } from "../src/lib/formato-preset";
import { fijarIdiomaActivo } from "../src/i18n/activo.ts";

afterEach(() => fijarIdiomaActivo("es"));

describe("formato único del panel", () => {
  it("el porcentaje va separado en español y pegado en inglés", () => {
    expect(conPct(8)).toBe("8 %");
    fijarIdiomaActivo("en");
    expect(conPct("12.5")).toBe("12.5%");
  });

  it("la hora de reloj va en 12 horas, sin minutos cuando es en punto", () => {
    expect([0, 12, 13, 24, "09:00", "13:30"].map(horaReloj)).toEqual(["12 a.m.", "12 p.m.", "1 p.m.", "12 a.m.", "9 a.m.", "1:30 p.m."]);
    fijarIdiomaActivo("en");
    expect(horaReloj("18:05")).toBe("6:05 PM");
  });

  it("lo que no es una hora se deja como llegó", () => {
    expect(["", "por definir", "31:00"].map(horaReloj)).toEqual(["", "por definir", "31:00"]);
  });
});
