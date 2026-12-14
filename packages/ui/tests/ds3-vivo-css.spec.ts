// ds3 / vivo (rediseño estilo Skipper, 14-dic-2026): guard de `src/ds3/vivo.css` (postcss sobre la hoja real). Misma base que el de
// copiloto.css; los bucles infinitos (latido de «en vivo») pueden durar mas de 400 ms, lo finito no.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss, { type AtRule, type Container, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

const aqui = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(aqui, "../src/ds3/vivo.css"), "utf8");
const raiz = postcss.parse(css);
const BANDERA = 'html[data-diseno="ds3"]';

interface Bloque {
  selector: string;
  media: string;
  decl: Record<string, string>;
}
function medias(nodo: Container | undefined): string {
  const partes: string[] = [];
  for (let p = nodo; p && p.type !== "root"; p = p.parent as Container | undefined) {
    if (p.type === "atrule" && (p as AtRule).name === "media") partes.unshift((p as AtRule).params);
  }
  return partes.join(" and ");
}
function enKeyframes(r: Rule): boolean {
  for (let p = r.parent as Container | undefined; p && p.type !== "root"; p = p.parent as Container | undefined) {
    if (p.type === "atrule" && /keyframes$/.test((p as AtRule).name)) return true;
  }
  return false;
}
const bloques: Bloque[] = [];
raiz.walkRules((r: Rule) => {
  if (enKeyframes(r)) return;
  const decl: Record<string, string> = {};
  r.walkDecls((d) => {
    if (d.parent === r) decl[d.prop] = d.value.trim();
  });
  bloques.push({ selector: r.selector, media: medias(r.parent as Container), decl });
});
const valor = (fragmento: string, prop: string, media = "") =>
  bloques.find((b) => b.selector.includes(fragmento) && b.media === media && prop in b.decl)?.decl[prop];

describe("ds3/vivo.css: guard", () => {
  it("tiene reglas y TODA regla cuelga de la bandera", () => {
    expect(bloques.length).toBeGreaterThan(20);
    const fuera = bloques.flatMap((b) => b.selector.split(",").map((s) => s.trim())).filter((s) => !s.startsWith(BANDERA));
    expect(fuera).toEqual([]);
  });

  it("sin colores literales (solo tokens) ni !important", () => {
    const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(sinComentarios).not.toMatch(/\b(rgba?|hsla?)\(\s*(?!var\()[0-9]/);
    const imp: string[] = [];
    raiz.walkDecls((d) => {
      if (d.important) imp.push(d.prop);
    });
    expect(imp).toEqual([]);
  });

  it("toda animacion vive bajo prefers-reduced-motion: no-preference y lo finito dura <= 400 ms (solo los bucles infinitos duran mas)", () => {
    const fuera: string[] = [];
    const largas: string[] = [];
    raiz.walkDecls((d) => {
      if (!/^(transition|animation)(-duration|-delay)?$/.test(d.prop)) return;
      const regla = d.parent as Rule;
      if (d.prop.startsWith("animation") && d.value !== "none" && !medias(regla.parent as Container).includes("prefers-reduced-motion: no-preference")) fuera.push(regla.selector);
      if (/\binfinite\b/.test(d.value)) return;
      for (const m of d.value.matchAll(/(\d+(?:\.\d+)?)(ms|s)\b/g)) {
        const n = m[2] === "s" ? parseFloat(m[1]!) * 1000 : parseFloat(m[1]!);
        if (n > 400) largas.push(`${regla.selector}: ${d.value}`);
      }
    });
    expect(fuera).toEqual([]);
    expect(largas).toEqual([]);
  });

  it("sin `inset: 0` (la regla de restaurantes contra capas a pantalla completa a mano)", () => {
    expect(css).not.toMatch(/\binset:\s*0\b/);
  });

  it("el entrypoint de apps/web la importa despues de la hoja del shell, y el paquete la exporta", () => {
    const entrada = readFileSync(join(aqui, "../../../apps/web/src/index.css"), "utf8");
    expect(entrada.indexOf("@atiende/ui/ds3-vivo.css")).toBeGreaterThan(entrada.indexOf("@atiende/ui/ds3-shell.css"));
    const paquete = JSON.parse(readFileSync(join(aqui, "../package.json"), "utf8")) as { exports: Record<string, string> };
    expect(paquete.exports["./ds3-vivo.css"]).toBe("./src/ds3/vivo.css");
  });
});

describe("ds3/vivo.css: piezas", () => {
  it("el latido de «en vivo» es un keyframe propio (no animate-pulse) y el de las particulas dura 380 ms", () => {
    expect(css).toMatch(/@keyframes ds3-latir/);
    expect(css).not.toMatch(/animate-pulse|animate-spin/);
    expect(css).toMatch(/ds3-particula 380ms/);
  });
  it("barra en vivo: una linea en escritorio y dos columnas sin scroll en movil (ninguna cifra cortada); cifras de 32 px", () => {
    expect(valor(".ds3-envivo-cifras", "display")).toBe("flex");
    expect(valor(".ds3-envivo-cifras", "grid-template-columns", "(max-width: 767.98px)")).toBe("repeat(2, minmax(0, 1fr))");
    expect(valor(".ds3-envivo-cifras", "overflow-x", "(max-width: 767.98px)")).toBe("visible");
    expect(valor(".ds3-envivo-cifra", "height")).toBe("32px");
  });
  it("mapa: alto por variante (m 320, l 420, xl 560) y controles de 36 (44 con dedo)", () => {
    expect(valor(".ds3-mapa-caja", "height")).toBe("420px");
    expect(valor('[data-alto="m"] .ds3-mapa-caja', "height")).toBe("320px");
    expect(valor('[data-alto="xl"] .ds3-mapa-caja', "height")).toBe("560px");
    expect(valor(".ds3-mapa", "--mapa-c")).toBe("36px");
    expect(valor(".ds3-mapa", "--mapa-c", "(pointer: coarse)")).toBe("44px");
  });
});
