// @vitest-environment jsdom
//
// Selector de sucursal activa (componente comun de las verticales): "hundido gris" como la zona inferior del Sidebar, con lista propia
// (flotante en escritorio, hoja en el teléfono). Mantiene el contrato de siempre: `id` en el disparador (combobox) con su `<label for>`, el cambio llega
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

  it("cada renglón lleva su logo o monograma y su línea de apoyo; «Todo el grupo» lleva ícono; Escape devuelve el foco", async () => {
    montado = montar(
      <SelectorSucursal
        id="sel-2"
        etiqueta="Sucursal activa"
        valor="p1"
        onCambia={() => undefined}
        opciones={[
          { valor: "grupo", etiqueta: "Todo el grupo", grupo: true },
          { valor: "p1", etiqueta: "Birria", logoUrl: "https://cdn.test/b.png", detalle: "Última venta hace 12 min" },
          { valor: "p2", etiqueta: "Asador", logoUrl: null, detalle: null },
        ]}
      />,
    );
    const boton = montado.container.querySelector<HTMLElement>("button#sel-2")!;
    await abrir(boton);
    const filas = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(filas.map((f) => f.textContent)).toEqual(["Todo el grupo", "BirriaÚltima venta hace 12 min", "AAsador"]);
    expect(filas[1]!.querySelector("img")!.getAttribute("src")).toBe("https://cdn.test/b.png");
    expect(document.activeElement).toBe(filas[1]);
    await act(async () => {
      teclear(filas[1]!, "ArrowDown");
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(filas[2]);
    await act(async () => {
      teclear(filas[2]!, "Escape");
      await new Promise((r) => setTimeout(r, 30));
    });
    // El cierre devuelve el foco un turno después de desmontar la lista.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(document.activeElement).toBe(boton);
  });

  it("con más de seis se puede buscar, sin importar acentos", async () => {
    montado = montar(<SelectorSucursal id="sel-3" etiqueta="Sucursal activa" valor="s0" onCambia={() => undefined} opciones={["Altabrisa", "Centro", "Itzimná", "Caucel", "Norte", "Oriente", "Montejo"].map((etiqueta, i) => ({ valor: `s${i}`, etiqueta }))} />);
    await abrir(montado.container.querySelector<HTMLElement>("button#sel-3")!);
    const campo = document.body.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(document.activeElement).toBe(campo);
    const escribir = (v: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, v);
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await escribir("itzimna");
    expect([...document.body.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Itzimná"]);
    await escribir("zzz");
    expect(document.body.textContent).toContain("Ninguna sucursal con ese nombre.");
  });
});
