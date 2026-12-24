// Guard barato de las pruebas de navegador: `page.waitForTimeout(ms)` adivina cuanto tarda algo (se queda corto en CI o alarga la suite
// en balde). En apps/web/e2e no queda ninguno: se espera por condicion (aserciones web-first, expect.poll, waitForResponse,
// waitForFunction o los helpers de e2e/helpers/esperas.ts).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LLAMADA = /\bwaitForTimeout\s*\(/g;

function archivos(dir: string): string[] {
  return readdirSync(path.join(web, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" ? [] : archivos(rel);
    return /\.(ts|tsx|js|mjs)$/.test(e.name) ? [rel] : [];
  });
}

function conteo(dir: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const rel of archivos(dir)) {
    const n = (readFileSync(path.join(web, rel), "utf8").match(LLAMADA) ?? []).length;
    if (n > 0) out[rel] = n;
  }
  return out;
}

describe("pruebas de navegador sin waitForTimeout", () => {
  it("apps/web/e2e no tiene ningun waitForTimeout (espera por condicion)", () => {
    expect(conteo("e2e")).toEqual({});
  });

  it("el detector reconoce la llamada y no un comentario que la nombra sin parentesis", () => {
    expect("await page.waitForTimeout(300);".match(LLAMADA)).toHaveLength(1);
    expect("await page.waitForTimeout (300);".match(LLAMADA)).toHaveLength(1);
    expect("// en lugar de `page.waitForTimeout`".match(LLAMADA)).toBeNull();
  });
});
