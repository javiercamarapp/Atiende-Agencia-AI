// Color de la vertical en index.css (--vertical-restaurantes), leido tal cual (no una tabla copiada a mano). Atiende solo opera
// restaurantes (21-dic-2026): los tokens de las verticales retiradas ya no existen. Afirma (1) que existe en claro y en oscuro y
// (2) contraste no textual >= 3:1 (WCAG 1.4.11) contra --card y --canvas en los dos temas.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contraste, parseHsl } from "../src/lib/contraste.ts";

const aqui = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(aqui, "../src/index.css"), "utf8");

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function tokens(selector: string): Record<string, string> {
  const re = new RegExp(`(?:^|\\n)\\s*${escapar(selector)}\\s*\\{([^}]*)\\}`, "g");
  const salida: Record<string, string> = {};
  for (const m of css.matchAll(re)) {
    for (const decl of (m[1] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) salida[decl[1]!] = decl[2]!.trim();
  }
  return salida;
}

const VERTICALES = ["restaurantes"] as const;
const claro = tokens(":root");
const oscuro = { ...claro, ...tokens(".dark") };

describe("paleta por vertical (Cerebro)", () => {
  for (const [tema, t] of [["claro", claro], ["oscuro", oscuro]] as const) {
    it(`${tema}: el token existe y llega a 3:1 sobre --card y --canvas`, () => {
      for (const v of VERTICALES) {
        const valor = t[`--vertical-${v}`];
        expect(valor, `--vertical-${v} (${tema})`).toBeDefined();
        const hsl = parseHsl(valor!);
        expect(contraste(hsl, parseHsl(t["--card"]!)), `${v} sobre card (${tema})`).toBeGreaterThanOrEqual(3);
        expect(contraste(hsl, parseHsl(t["--canvas"]!)), `${v} sobre canvas (${tema})`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

it("las verticales retiradas ya no tienen token", () => {
  for (const v of ["hoteles", "rentas", "licitaciones", "despachos", "citas"]) expect(css).not.toContain(`--vertical-${v}:`);
});
