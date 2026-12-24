// Tokens del diseño azul: toda variable que usa el preset de Tailwind existe en index.css y los pares de texto cumplen AA.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import preset from "../src/tailwind-preset.ts";
import { contraste, parseHsl } from "../src/lib/contraste.ts";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/index.css"), "utf8");
const raiz = Object.fromEntries([...css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)].reverse().map((m) => [m[1]!, m[2]!.trim()]));

/** Sigue los alias `var(--x)` hasta el triplete. */
function valor(nombre: string): string {
  const v = raiz[nombre];
  const alias = v?.match(/^var\((--[\w-]+)\)$/);
  return alias ? valor(alias[1]!) : (v ?? "");
}
const razon = (a: string, b: string) => contraste(parseHsl(valor(a)), parseHsl(valor(b)));

describe("tokens del diseño azul", () => {
  it("el preset no apunta a variables que no existen", () => {
    const usadas = new Set([...JSON.stringify(preset).matchAll(/var\((--[\w-]+)(\s*,)?/g)].filter((m) => !m[2]).map((m) => m[1]!));
    const faltan = [...usadas].filter((v) => !(v in raiz) && !v.startsWith("--radix") && !v.startsWith("--tw"));
    expect(faltan).toEqual([]);
  });

  it.each([
    ["--foreground", "--background"],
    ["--foreground", "--card"],
    ["--muted-foreground", "--background"],
    ["--muted-foreground", "--card"],
    ["--primary-foreground", "--primary"],
    ["--primary", "--card"],
    ["--destructive", "--card"],
    ["--success-ink", "--success-tint"],
    ["--warning-ink", "--warning-tint"],
    ["--destructive", "--destructive-tint"],
  ])("%s sobre %s cumple 4.5:1", (texto, fondo) => {
    expect(razon(texto, fondo)).toBeGreaterThanOrEqual(4.5);
  });

  it("solo hay tema claro", () => {
    expect(css).not.toMatch(/\.dark\s*\{/);
    expect(css).not.toContain("data-diseno");
  });
});
