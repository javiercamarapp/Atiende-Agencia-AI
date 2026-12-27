// El enlace que se comparte y el ícono del teléfono: archivos reales, del formato y la medida que dicen las etiquetas.
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { URL_PANEL } from "../../../packages/core-email/src/index.ts";

const web = resolve(__dirname, "..");
const html = readFileSync(resolve(web, "index.html"), "utf8");
const meta = (nombre: string) => new RegExp(`<meta (?:property|name)="${nombre}" content="([^"]*)"`).exec(html)?.[1];
/** Ancho y alto de un PNG (cabecera IHDR); null si no es PNG. */
function medidaPng(ruta: string): readonly [number, number] | null {
  const b = readFileSync(ruta);
  return b.subarray(1, 4).toString("latin1") === "PNG" ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null;
}

describe("enlace compartido e íconos", () => {
  it.each(["og:image", "twitter:image"])("%s es un PNG de 1200x630 con dirección completa del panel", (etiqueta) => {
    const url = meta(etiqueta)!;
    expect(url.startsWith(`${URL_PANEL}/`)).toBe(true);
    const archivo = resolve(web, "public", url.slice(URL_PANEL.length + 1));
    expect(medidaPng(archivo)).toEqual([1200, 630]);
    expect(statSync(archivo).size).toBeLessThan(300 * 1024);
  });

  it("el ícono de iPhone es un PNG de 180", () => {
    const href = /rel="apple-touch-icon"[^>]*href="\/([^"]+)"/.exec(html)![1]!;
    expect(medidaPng(resolve(web, "public", href))).toEqual([180, 180]);
  });

  it("cada PNG del manifiesto existe con la medida que declara y uno es enmascarable", () => {
    const iconos = (JSON.parse(readFileSync(resolve(web, "public/manifest.json"), "utf8")) as { icons: { src: string; sizes: string; type: string; purpose: string }[] }).icons;
    for (const i of iconos.filter((x) => x.type === "image/png")) expect(medidaPng(resolve(web, "public", i.src.slice(1)))?.join("x")).toBe(i.sizes);
    expect(iconos.some((i) => i.purpose === "maskable")).toBe(true);
  });
});
