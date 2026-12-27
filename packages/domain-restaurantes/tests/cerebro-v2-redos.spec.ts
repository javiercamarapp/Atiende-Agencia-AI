// CodeQL js/polynomial-redos (#718, alertas 119/127/128): salud.ts (limpieza de la nota sin negaciones y corte de cláusulas «me cae mal») y prompt-v2.ts
// (recorte R7 del pedido grande). Arreglo sin cambiar comportamiento: misma salida que la versión anterior en un corpus normal y una entrada patológica de
// 50k caracteres termina en menos de 50 ms.
import { describe, expect, it } from "vitest";
import { sinClausulasCaeMal, textoDeclaradoSinNegaciones } from "../src/whatsapp/cerebro-v2/salud.ts";
import { adaptarPromptPmV2 } from "../src/whatsapp/cerebro-v2/prompt-v2.ts";
import { PM_CONFIG_POR_OMISION, buildSystemPrompt } from "../src/whatsapp/llm-turn-handler.ts";
import { hayResidualConContenido } from "../src/whatsapp/cerebro-v2/residual.ts";
import { esPeticionDeCancelar } from "../src/whatsapp/cerebro-v2/cancelacion.ts";
import { pareceSoloNombre } from "../src/whatsapp/contadores-agente.ts";

const ms = (f: () => unknown) => {
  f();
  const t = performance.now();
  f();
  return performance.now() - t;
};

// Versión anterior (referencia de comportamiento) del corte de cláusulas.
const PREFERENCIA = (c: string) => sinClausulasCaeMal(c) === "";
const anterior = (texto: string) =>
  String(texto ?? "").split(/[,;.!?\n]+|\s+(?:y|e|pero)\s+/i).map((c) => c.trim()).filter((c) => c && !PREFERENCIA(c)).join(", ");

const CORPUS = [
  "me cae mal el cerdo y a mi hijo la nuez lo pone malito",
  "Me cae mal el cerdo pero  sin cebolla porfa",
  "dos tacos de pastor, sin cebolla\ny una coca",
  "soy alérgica al cacahuate Y a la nuez",
  "no tengo alergias, mis papás sí: al camarón",
  "el pollo e   hígado me caen pesados; quiero 3 gringas",
  "",
];

describe("redos: entradas patológicas de 50k caracteres en menos de 50 ms", () => {
  it("sinClausulasCaeMal (separadores « y » / « pero » con espacios repetidos)", () => {
    for (const p of [" ".repeat(50_000), `a${" ".repeat(50_000)}x`, `${" y".repeat(25_000)}`, `\t`.repeat(50_000)]) expect(ms(() => sinClausulasCaeMal(p))).toBeLessThan(50);
  });
  it("textoDeclaradoSinNegaciones (limpieza de espacios antes de un signo)", () => {
    for (const p of [`no soy alérgico${" ".repeat(50_000)}x`, `no tengo alergia${" ".repeat(25_000)},${" ".repeat(25_000)}.`]) expect(ms(() => textoDeclaradoSinNegaciones(p))).toBeLessThan(50);
  });
  it("adaptarPromptPmV2 (recorte R7 con « Pedido grande (» repetido)", () => {
    const p = " Pedido grande (".repeat(Math.ceil(50_000 / 16));
    expect(ms(() => adaptarPromptPmV2(p))).toBeLessThan(50);
  });
});

describe("redos: pareceSoloNombre (contadores-agente.ts, puntuación final «[.!]+$»)", () => {
  // Versión anterior (referencia de comportamiento) del recorte de la puntuación final.
  const anteriorSoloNombre = (texto: string) => {
    const t = String(texto ?? "").trim().replace(/^(?:soy|me llamo|mi nombre es|a nombre de)\s+/i, "").replace(/[.!]+$/, "");
    if (!t || /\d/.test(t)) return false;
    const palabras = t.split(/\s+/);
    if (palabras.length < 1 || palabras.length > 5) return false;
    if (!palabras.every((p) => /^[\p{L}'´-]+$/u.test(p))) return false;
    return !palabras.some((p) => /^(?:en|col|colonia|fracc|fraccionamiento|calle|av|avenida|privada|cerca|frente|junto|por|del?|la|el|los|las|no|si|sí|es|esta|está|que|centro|norte|sur|oriente|poniente)$/i.test(p));
  };
  it("50k signos «!» seguidos de una letra terminan en menos de 50 ms", () => {
    for (const p of [`${"!".repeat(50_000)}x`, `Gerardo ${".!".repeat(25_000)}x`, `${".".repeat(50_000)} Uc`]) expect(ms(() => pareceSoloNombre(p))).toBeLessThan(50);
  });
  it("da lo mismo que la versión anterior", () => {
    for (const c of ["Gerardo Uc", "Gerardo Uc.", "Gerardo Uc!!!", "soy María José Pech Canul.", "a nombre de Olga Itzá!", "...", "!", "", "  ", "Gerardo. Uc", "Gerardo Uc .", "Gerardo Uc. ", "en Pacabtún.", "Calle 24 #198, Itzimná", "no sé la colonia, es cerca del Oxxo", "O'Brien-Pech!.!", "me llamo  Ana.!", "Ana!x", "uno dos tres cuatro cinco seis."]) {
      expect(pareceSoloNombre(c), c).toBe(anteriorSoloNombre(c));
    }
  });
});

describe("redos: mismo comportamiento que antes", () => {
  it("sinClausulasCaeMal da lo mismo que la versión anterior en el corpus", () => {
    // `anterior` usa la función nueva solo para decidir si una cláusula es preferencia (el filtro no cambió).
    for (const t of CORPUS) expect(sinClausulasCaeMal(t)).toBe(anterior(t));
  });
  it("el recorte R7 sigue quitando el párrafo de pedido grande del prompt real y nada más", () => {
    const base = buildSystemPrompt(PM_CONFIG_POR_OMISION, [], { isNew: true }, new Date("2026-10-06T13:00:00-06:00"), null, "", "", false, true);
    const v2 = adaptarPromptPmV2(base);
    expect(v2).not.toContain("NO llame escalar_a_humano con motivo pedido_grande");
    expect(v2).toContain("Una cantidad exagerada");
    // 3810 desde que H8 dice «la demora de un pedido ya registrado» en lugar de «tiempos de entrega fuera de lo normal» (un carácter menos); el recorte R7 no cambió.
    expect(base.length - v2.length).toBe(3810);
  });
  it("textoDeclaradoSinNegaciones conserva la cita sin la negación", () => {
    expect(textoDeclaradoSinNegaciones("No tengo alergia al cacahuate , pero sí al camarón")).toBe(textoDeclaradoSinNegaciones("No tengo alergia al cacahuate, pero sí al camarón"));
  });
});

describe("redos: palabras repetidas en un mensaje de cliente", () => {
  const residual = (t: string, riesgo: string) => hayResidualConContenido([riesgo, t], new Set([riesgo]), () => false, (c) => c === riesgo);
  it("la lista de productos se revisa palabra por palabra", () => {
    for (const p of ["pastor ", "pollo res ", "la coca "]) expect(ms(() => residual(`la ${p.repeat(400)}zz`, "asco"))).toBeLessThan(50);
    expect(residual("la coca y los tacos de pastor porfa", "asco")).toBe(false);
    expect(residual("una coca", "asco")).toBe(true);
    expect(residual("la direccion es calle 24", "asco")).toBe(true);
  });
  it("la cortesía al final de una cancelación se acepta con o sin comas, y repetida no cuesta más", () => {
    const pide = (t: string) => esPeticionDeCancelar(t);
    for (const t of ["no quiero el pedido", "no quiero el pedido, gracias", "no quiero el pedido gracias por favor", "no quiero el pedido!! ya comi, gracias.", "no quiero el pedido . , porfa"]) expect(pide(t), t).toBe(true);
    for (const p of ["gracias ", "porfa, ", " ", "ya comi "]) expect(ms(() => pide(`no quiero el pedido ${p.repeat(180)}zz`))).toBeLessThan(50);
  });
});
