// Logo de Atiende: tres tonos de azul por omisión y variante `tinta` de un solo color.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AtiendeMark, AtiendeWordmark } from "../src/components/AtiendeLogo";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const fuente = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/components/AtiendeLogo.tsx"),
  "utf8",
);

describe("AtiendeLogo", () => {
  it("por omision lleva los tres tonos de azul", () => {
    const s = html(createElement(AtiendeMark));
    expect(s).toContain("#7DD3FC");
    expect(s).toContain("#38BDF8");
    expect(s).toContain("#1D4ED8");
    expect(s).not.toContain("data-atiende-logo");
    const w = html(createElement(AtiendeWordmark));
    expect(w).toContain("text-marca-atiende");
    expect(w).not.toContain("data-atiende-wordmark");
  });

  it("animado reutiliza las clases de movimiento existentes", () => {
    expect(html(createElement(AtiendeMark, { variante: "tinta", animado: true }))).toContain("atiende-glifo-animado");
  });

  it("el codigo nuevo no mete style={{}} ni text-[Npx]", () => {
    expect(fuente).not.toMatch(/style=\{\{/);
    expect(fuente).not.toMatch(/text-\[\d+px\]/);
  });
});
