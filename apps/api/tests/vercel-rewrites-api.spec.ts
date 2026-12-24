// Toda familia de rutas del API debe llegar a la función en Vercel. Sin su reescritura cae en index.html y la pantalla recibe HTML en vez de
// JSON (así dejaron de funcionar Notificaciones y Plan y uso en producción).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const raiz = resolve(__dirname, "../../..");
const { rewrites } = JSON.parse(readFileSync(join(raiz, "vercel.json"), "utf8")) as { rewrites: { source: string; destination: string; has?: unknown }[] };
function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? archivos(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("vercel.json rewrites", () => {
  it("cada familia de rutas del API tiene su reescritura a /api", () => {
    const familias = new Set<string>();
    for (const f of archivos(join(raiz, "apps/api/src"))) for (const m of readFileSync(f, "utf8").matchAll(/app\.(?:get|post|put|patch|delete)\(\s*["`]\/([a-z0-9-]+)/g)) familias.add(m[1]!);
    expect(familias.size).toBeGreaterThan(4);
    const cubiertas = rewrites.filter((r) => r.destination === "/api" && !r.has).map((r) => r.source.split("/")[1]);
    expect([...familias].filter((x) => !cubiertas.includes(x))).toEqual([]);
  });

  it("las páginas de regreso del pago siguen siendo de la aplicación", () => {
    const orden = rewrites.map((r) => r.source);
    for (const p of ["/billing/success", "/billing/cancel"]) {
      expect(rewrites.find((r) => r.source === p)?.destination).toBe("/index.html");
      expect(orden.indexOf(p)).toBeLessThan(orden.indexOf("/billing/:path*"));
    }
  });
});
