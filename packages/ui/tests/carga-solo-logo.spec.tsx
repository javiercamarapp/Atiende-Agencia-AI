// @vitest-environment jsdom
//
// La carga dentro de un botón: aparece a los 120 ms, se queda al menos 400 ms y nunca hay dos logos a la vez.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EstadoCargando } from "../src/components/EstadoCargando";
import { Button } from "../src/components/ui/button";
import { Skeleton } from "../src/components/ui/skeleton";
import { reiniciarCoordinadorCarga } from "../src/lib/carga-coordinador";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let raices: Array<{ root: Root; el: HTMLElement }> = [];
function montar(ui: ReactElement) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  act(() => root.render(ui));
  raices.push({ root, el });
  return { root, el };
}
const avanzar = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => raices.forEach((r) => r.root.unmount()));
  raices.forEach((r) => r.el.remove());
  raices = [];
  reiniciarCoordinadorCarga();
  vi.useRealTimers();
});

describe("carga con el logo", () => {
  it("Button loading: logo de linea decorativo, sin cambiar el nombre accesible, aria-busy y disabled", () => {
    const { el } = montar(createElement(Button, { loading: true }, "Guardar"));
    const b = el.querySelector("button")!;
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.disabled).toBe(true);
    expect(b.querySelector("svg.animate-spin")).toBeNull();
    const logo = b.querySelector('[data-carga-tamano="linea"]')!;
    expect(logo).not.toBeNull();
    expect(logo.getAttribute("aria-hidden")).toBe("true");
    expect(logo.tagName).toBe("SPAN");
    expect(b.querySelector('[role="status"]')).toBeNull();
    expect(b.textContent).toBe("Guardar");
  });

  it("Button: al terminar mantiene el logo la permanencia minima (400 ms) y luego vuelve el icono", () => {
    const icono = createElement("i", { "data-icono": "" });
    const ui = (loading: boolean) => createElement(Button, { loading, iconLeft: icono }, "Guardar");
    const { root, el } = montar(ui(true));
    avanzar(120); // el logo aparece a los 120 ms
    expect(el.querySelector('[data-carga-visible="true"]')).not.toBeNull();
    act(() => root.render(ui(false)));
    const b = el.querySelector("button")!;
    expect(b.disabled).toBe(false);
    expect(b.hasAttribute("aria-busy")).toBe(false);
    expect(b.querySelector("[data-carga-tamano]")).not.toBeNull(); // retenido
    expect(b.querySelector("[data-icono]")).toBeNull();
    avanzar(400);
    expect(b.querySelector("[data-carga-tamano]")).toBeNull();
    expect(b.querySelector("[data-icono]")).not.toBeNull();
  });

  it("una carga que termina antes de 120 ms nunca muestra el logo", () => {
    const { root, el } = montar(createElement(Button, { loading: true }, "Guardar"));
    avanzar(50);
    act(() => root.render(createElement(Button, { loading: false }, "Guardar")));
    expect(el.querySelector("[data-carga-tamano]")).toBeNull();
    avanzar(500);
    expect(el.querySelector('[data-carga-visible="true"]')).toBeNull();
  });

  it("Skeleton ya no dibuja el barrido: hueco transparente que conserva medidas y esta oculto a lectores", () => {
    const { el } = montar(createElement(Skeleton, { className: "h-4 w-1/2" }));
    const s = el.firstElementChild!;
    expect(s.className).not.toContain("ds-skeleton");
    expect(s.className).not.toContain("bg-canvas");
    expect(s.className).toContain("h-4");
    expect(s.getAttribute("aria-hidden")).toBe("true");
  });

  it("E23: varias cargas a la vez (region + boton) dibujan UN solo logo", () => {
    montar(
      createElement(
        "div",
        null,
        createElement(EstadoCargando, { variante: "tabla" }),
        createElement(EstadoCargando, { variante: "bloque" }),
        createElement(Button, { loading: true }, "Guardar"),
      ),
    );
    avanzar(120);
    expect(document.querySelectorAll('[data-carga-visible="true"]')).toHaveLength(1);
  });
});
