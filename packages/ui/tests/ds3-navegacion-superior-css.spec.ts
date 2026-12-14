// ds3 / navegacion superior (rediseño estilo Skipper, 14-dic-2026): guard de `src/ds3/navegacion-superior.css` (postcss sobre la hoja real).
// Copia del guard de copiloto.css: bandera, sin colores literales ni !important, movimiento acotado, orden de importacion y medidas.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss, { type AtRule, type Container, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

const aqui = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(aqui, "../src/ds3/navegacion-superior.css"), "utf8");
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

describe("ds3/navegacion-superior.css: guard", () => {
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
    expect(entrada.indexOf("@atiende/ui/ds3-navegacion-superior.css")).toBeGreaterThan(entrada.indexOf("@atiende/ui/ds3-shell.css"));
    const paquete = JSON.parse(readFileSync(join(aqui, "../package.json"), "utf8")) as { exports: Record<string, string> };
    expect(paquete.exports["./ds3-navegacion-superior.css"]).toBe("./src/ds3/navegacion-superior.css");
  });
});

describe("ds3/navegacion-superior.css: medidas de la referencia (Skipper)", () => {
  it("modo superior: sin marco de tarjeta y el documento hace el scroll", () => {
    const m = "(min-width: 768px)";
    expect(valor('[data-disposicion="superior"] .ds3-shell-marco', "overflow", m)).toBe("visible");
    expect(valor('[data-disposicion="superior"] .ds3-shell-marco', "height", m)).toBe("auto");
    expect(valor('[data-disposicion="superior"] .ds3-shell-contenido', "overflow", m)).toBe("visible");
  });
  it("barra sticky en rejilla marca | pildora | acciones; botones de grupo de 34 en pildora; menu de 248 con radio 20", () => {
    expect(valor(".ds3-nav-sup.ds3-nav-sup", "position")).toBe("sticky");
    // Marca y acciones a su ancho; la pildora toma el resto y se desliza si no cabe (nunca se encima con Buscar).
    expect(valor(".ds3-nav-sup.ds3-nav-sup", "grid-template-columns")).toBe("auto minmax(0, 1fr) auto");
    expect(valor(".ds3-nav-pildora", "overflow-x")).toBe("auto");
    expect(valor(".ds3-nav-pildora", "min-width")).toBe("0");
    expect(valor(".ds3-grupo-btn", "flex")).toBe("none");
    // Las vistas previas montadas en el marco cubren la ventana por encima de la barra y el riel.
    const previa = '.ds3-shell[data-disposicion="superior"] .ds3-shell-marco > [role="dialog"][aria-modal="true"]';
    expect(valor(previa, "position", "(min-width: 768px)")).toBe("fixed");
    expect(valor(previa, "z-index", "(min-width: 768px)")).toBe("50");
    expect(valor(".ds3-grupo-btn", "height")).toBe("34px");
    expect(valor(".ds3-grupo-btn", "border-radius")).toBe("999px");
    expect(valor(".ds3-grupo-menu.ds3-grupo-menu", "min-width")).toBe("248px");
    expect(valor(".ds3-grupo-menu.ds3-grupo-menu", "border-radius")).toBe("20px");
    expect(valor(".ds3-grupo-btn[data-activo]", "background-color")).toBe("hsl(var(--primary-ink))");
  });
  it("riel marino de 60 a 22 px del borde, botones de 44, oculto en movil y con alto < 480; el contenido le deja 112", () => {
    expect(valor(".ds3-riel", "width")).toBe("60px");
    expect(valor(".ds3-riel", "left")).toBe("22px");
    expect(valor(".ds3-riel", "display")).toBe("none");
    expect(valor(".ds3-riel", "display", "(min-width: 768px) and (min-height: 480px)")).toBe("flex");
    expect(valor(".ds3-riel", "background-color")).toBe("hsl(var(--marino))");
    expect(valor(".ds3-riel-btn", "width")).toBe("44px");
    expect(valor("[data-con-riel] .ds3-shell-contenido", "padding-left", "(min-width: 768px) and (min-height: 480px)")).toBe("112px");
  });
});
