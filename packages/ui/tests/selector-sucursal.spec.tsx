// @vitest-environment jsdom
//
// Selector de sucursal activa (componente comun de las verticales): "hundido gris" como la zona inferior del Sidebar, con la lista del
// sistema (Radix Select de `ui/select`). Mantiene el contrato de siempre: `id` en el disparador (combobox) con su `<label for>`, el cambio llega
// a `onCambia`, y con una sola opcion queda de solo lectura con la misma forma.
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SelectorSucursal } from "../src/components/SelectorSucursal";
import { limpiarDom, montar, type Montado } from "./copiloto-utils";

let montado: Montado | undefined;

beforeAll(() => {
  // jsdom no trae las APIs de puntero/medida que Radix usa al abrir la lista.
  const p = Element.prototype as unknown as Record<string, unknown>;
  p["hasPointerCapture"] ??= () => false;
  p["setPointerCapture"] ??= () => {};
  p["releasePointerCapture"] ??= () => {};
  p["scrollIntoView"] ??= () => {};
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  montado?.unmount();
  montado = undefined;
  limpiarDom();
});

const DOS = [
  { valor: "p1", etiqueta: "Prolongación Montejo" },
  { valor: "p2", etiqueta: "Sucursal Norte con un nombre larguísimo que no cabe en la columna del Sidebar" },
];

function teclear(el: Element, key: string) {
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

async function abrir(disparador: HTMLElement) {
  await act(async () => {
    disparador.focus();
    teclear(disparador, "Enter");
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("SelectorSucursal", () => {
  it("con varias opciones: combobox con su etiqueta, nombre mostrado y titulo; elegir otra llega al callback", async () => {
    const onCambia = vi.fn();
    montado = montar(<SelectorSucursal id="sel-1" etiqueta="Sucursal activa" opciones={DOS} valor="p1" onCambia={onCambia} />);
    const disparador = montado.container.querySelector<HTMLElement>("button#sel-1")!;
    expect(disparador.getAttribute("role")).toBe("combobox");
    expect(disparador.title).toBe("Prolongación Montejo");
    expect(disparador.textContent).toContain("Prolongación Montejo");
    expect(montado.container.querySelector('label[for="sel-1"]')?.textContent).toBe("Sucursal activa");

    await abrir(disparador);
    const opciones = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(opciones.map((o) => o.dataset["valor"])).toEqual(["p1", "p2"]);
    expect(opciones[0]!.getAttribute("data-state")).toBe("checked");
    const segunda = opciones[1]!;
    await act(async () => {
      segunda.focus();
      teclear(segunda, "Enter");
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(onCambia).toHaveBeenCalledWith("p2");
  });
});
