// El cliente deletrea su nombre y el modelo no arma bien las letras (E2E de voz: tras «de, zeta, u, ele» se leia otra palabra y la llamada se perdia en correcciones).
// El nombre se arma en CODIGO a partir de lo que oyo el STT. Los nombres de estas pruebas son inventados a proposito: la regla es general.
import { describe, expect, it } from "vitest";
import { aplicarDeletreo, extraerDeletreo } from "../src/voz/deletreo-voz.ts";

describe("extraerDeletreo (letras dichas en español)", () => {
  it.each([
    ["Quiroz: cu, u, i, erre, o, zeta.", ["Quiroz"]],
    ["ele, o, ye, o, ele, a", ["Loyola"]],
    ["Se escribe i griega, a, ñ, e, zeta", ["Yañez"]],
    ["be de burro, a, ele, de de dedo, i, ve de vaca, i, a", ["Baldivia"]],
    ["be grande, e, ene, i, te, e, zeta", ["Benitez"]],
    ["V I L L A", ["Villa"]],
    ["B-E-R-N-A-L", ["Bernal"]],
    ["hache, u, e, erre, te, a", ["Huerta"]],
    ["uve doble, a, ele, de, o", ["Waldo"]],
    ["eme, o, ene, doble ele, o", ["Monllo"]],
  ])("%s", (texto, esperado) => {
    expect(extraerDeletreo(texto)).toEqual(esperado);
  });

  it("el mismo apellido deletreado dos veces seguidas («Q U I, cu u i») no se duplica", () => {
    expect(extraerDeletreo("L U N A, ele u ene a.")).toEqual(["Luna"]);
  });

  it("si el agente pidio deletrear, bastan grupos con una sola letra inequivoca", () => {
    expect(extraerDeletreo("Ana: a, ene, a; ele, e, i, te, e, te.", true)).toEqual(["Ana", "Leitet"]);
  });

  it.each([
    "Quiero tres tacos de pastor y una coca para recoger",
    "A ver, de ese de la o no, no",
    "Sí, de a tres y de a dos",
    "Paso en cuarenta minutos y pago en efectivo",
    "No, nada más, gracias",
    "Mejor ponme seis, de maíz",
    "",
  ])("una frase normal no es un deletreo: «%s»", (texto) => {
    expect(extraerDeletreo(texto)).toEqual([]);
  });
});

describe("aplicarDeletreo", () => {
  it("cambia solo la palabra que corresponde y conserva las demas", () => {
    expect(aplicarDeletreo("Marta Quirot", ["Quiroz"])).toBe("Marta Quiroz");
    expect(aplicarDeletreo("Marta Quirozendo", ["Quiroz"])).toBe("Marta Quiroz");
  });
  it("conserva el acento de la palabra que ya coincide", () => {
    expect(aplicarDeletreo("Marta Benítez", ["Benitez"])).toBe("Marta Benítez");
  });
  it("con el nombre y el apellido deletreados manda el deletreo completo", () => {
    expect(aplicarDeletreo("Ana Lite", ["Ana", "Leitet"])).toBe("Ana Leitet");
  });
  it("un deletreo corrido (nombre y apellido sin pausa) se parte en las dos palabras", () => {
    expect(aplicarDeletreo("Marta Quirot", ["Martaquiroz"])).toBe("Marta Quiroz");
  });
  it("solo habia nombre de pila y deletrea el apellido: se agrega", () => {
    expect(aplicarDeletreo("Marta", ["Quiroz"])).toBe("Marta Quiroz");
  });
  it("sin nombre previo queda lo deletreado", () => {
    expect(aplicarDeletreo(null, ["Quiroz"])).toBe("Quiroz");
  });
});
