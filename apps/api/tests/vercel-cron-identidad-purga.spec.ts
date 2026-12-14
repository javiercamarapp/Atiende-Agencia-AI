// Contrato de vercel.json para los crons: sin duplicados, todos bajo /internal/ (cubiertos por el
// rewrite a la API) y ninguno apunta a una vertical retirada (la purga de identidad de hoteles se fue
// con la vertical; sus tablas siguen en la base).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const vercel = JSON.parse(readFileSync(path.resolve(here, "..", "..", "..", "vercel.json"), "utf8")) as {
  crons?: Array<{ path: string; schedule: string }>;
  rewrites?: Array<{ source: string; destination: string }>;
};

describe("vercel.json -- crons", () => {
  it("ningun path de cron esta duplicado y todos viven bajo /internal/ (cubierto por el rewrite a la API)", () => {
    const paths = (vercel.crons ?? []).map((c) => c.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) expect(p.startsWith("/internal/")).toBe(true);
    expect(vercel.rewrites?.some((r) => r.source === "/internal/:path*" && r.destination === "/api")).toBe(true);
  });

  it("ningun cron apunta a una vertical retirada", () => {
    const retiradas = /^\/internal\/(hoteles|rentas|citas|despachos|licitaciones)\//;
    expect((vercel.crons ?? []).map((c) => c.path).filter((p) => retiradas.test(p))).toEqual([]);
  });
});
