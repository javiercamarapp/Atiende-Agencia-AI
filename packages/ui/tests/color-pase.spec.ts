// Color: los textos cumplen AA y los pares que se comparan se distinguen también con daltonismo (simulación de Machado 2009, severidad 1).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/index.css"), "utf8");
const hex = (n: string) => css.match(new RegExp(`--${n}:\\s*(#[0-9a-f]{6})`))![1]!;
type Rgb = readonly [number, number, number];
const lineal = (h: string): Rgb => [1, 3, 5].map((i) => {
  const c = parseInt(h.slice(i, i + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}) as unknown as Rgb;
const lum = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const razon = (a: string, b: string) => {
  const [x, y] = [lum(lineal(hex(a))), lum(lineal(hex(b)))].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
const VISION: Readonly<Record<string, readonly Rgb[]>> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const lab = (c: Rgb): Rgb => {
  const [r, g, b] = c.map((v) => Math.min(1, Math.max(0, v))) as unknown as Rgb;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(lum([r, g, b]));
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const distancia = (a: string, b: string, m: readonly Rgb[]) => {
  const ve = (n: string) => {
    const c = lineal(hex(n));
    return lab(m.map((f) => f[0] * c[0] + f[1] * c[1] + f[2] * c[2]) as unknown as Rgb);
  };
  const [p, s] = [ve(a), ve(b)];
  return Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]);
};

describe("color de «El pase»", () => {
  it.each([
    ["ink", "panel"], ["txt", "panel"], ["txt", "bg"], ["muted-c", "panel"], ["muted-c", "bg"], ["muted-c", "chip-gris-bg"], ["ink2", "chip-gris-bg"], ["ink", "btn-soft"],
    ["ok", "ok-bg"], ["warn", "warn-bg"], ["bad", "bad-bg"], ["bad", "panel"], ["on-oscuro-2", "oscuro-1"], ["on-oscuro-2", "oscuro"], ["on-oscuro", "oscuro-1"],
  ])("texto %s sobre %s cumple 4.5:1", (a, b) => {
    expect(razon(a, b)).toBeGreaterThanOrEqual(4.5);
  });

  it("lo que se dibuja se separa del fondo: acento, contorno y marcas cumplen 3:1", () => {
    for (const n of ["serie-1", "serie-borde", "muted-c", "ink"]) expect(razon(n, "panel"), n).toBeGreaterThanOrEqual(3);
  });

  it.each(Object.keys(VISION))("con visión %s se distinguen el acento de los tonos claros y los estados del azul", (v) => {
    for (const [a, b] of [["serie-1", "serie-2"], ["serie-1", "serie-4"], ["bad", "serie-1"], ["warn", "serie-1"], ["ok", "serie-1"]] as const) expect(distancia(a, b, VISION[v]!), `${a}/${b}`).toBeGreaterThan(20);
  });
});
