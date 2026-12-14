// @vitest-environment jsdom
//
// R17 (ningun texto visible < 11 px): el token 2xs bajo ds3 mide 11.5 px y las graficas SVG se dibujan 1:1 con el ancho medido.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAnchoMedido } from "../src/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const aqui = dirname(fileURLToPath(import.meta.url));

describe("token 2xs bajo ds3", () => {
  it("mide al menos 11 px (raiz de 16 px)", () => {
    const css = readFileSync(join(aqui, "../src/index.css"), "utf8");
    const inicio = css.indexOf('html[data-diseno="ds3"] {');
    const bloque = css.slice(inicio, css.indexOf("\n  }", inicio));
    const m = /--text-2xs:\s*([\d.]+)rem/.exec(bloque);
    expect(m).not.toBeNull();
    expect(Number(m![1]) * 16).toBeGreaterThanOrEqual(11);
  });
});

describe("useAnchoMedido", () => {
  let host: HTMLDivElement;
  let root: Root;
  let avisar: ((w: number) => void) | null = null;
  const original = globalThis.ResizeObserver;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        avisar = (w) => cb([{ contentRect: { width: w } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    globalThis.ResizeObserver = original;
    avisar = null;
  });

  function Prueba() {
    const [ref, ancho] = useAnchoMedido<HTMLDivElement>(560);
    return (
      <div ref={ref} data-testid="caja">
        {ancho}
      </div>
    );
  }

  it("arranca en el ancho inicial y sigue al ancho real, con un minimo", () => {
    act(() => root.render(<Prueba />));
    expect(host.textContent).toBe("560");
    act(() => avisar!(326.6));
    expect(host.textContent).toBe("327");
    act(() => avisar!(90));
    expect(host.textContent).toBe("240");
    act(() => avisar!(0));
    expect(host.textContent).toBe("240");
  });
});
