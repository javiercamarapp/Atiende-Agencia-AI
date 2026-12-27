// @vitest-environment jsdom
// Piezas de `plan/` de la consola: el dibujo dice lo mismo que el dato y nada se dibuja sin él.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArbolInterruptores } from "../src/plan/ArbolInterruptores";
import { medirTarea, TareaEsperada } from "../src/plan/TareaEsperada";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let caja: HTMLElement;
const pintar = (ui: ReactElement) => act(() => raiz.render(ui));
beforeEach(() => {
  caja = document.body.appendChild(document.createElement("div"));
  raiz = createRoot(caja);
});
afterEach(() => {
  act(() => raiz.unmount());
  caja.remove();
});

describe("TareaEsperada", () => {
  const textos = { textoUltima: "Corrió: 11:35", textoEsperada: "Debía correr: 11:50; no llegó", textoSiguiente: "Le toca: 12:05", textoAhora: "Ahora: 12:04" };
  it("reparte los momentos en la misma escala", () => {
    expect(medirTarea({ ultima: "2026-12-27T10:00:00Z", esperada: "2026-12-27T10:30:00Z", siguiente: null, ahora: "2026-12-27T11:00:00Z" })).toEqual({ ultima: 0, esperada: 50, ahora: 100 });
    expect(medirTarea({ ultima: null, ahora: 5 })).toBeNull();
    expect(medirTarea({ ultima: "ayer", ahora: 5 })).toBeNull();
  });
  it("nunca ha corrido: solo el texto, sin pista", () => {
    pintar(<TareaEsperada ultima={null} ahora={0} {...textos} textoUltima="Nunca ha corrido" />);
    expect(caja.textContent).toContain("Nunca ha corrido");
    expect(caja.querySelector("[style]")).toBeNull();
  });
  it("con atraso no dice cuándo le toca: manda la hora que no llegó", () => {
    pintar(<TareaEsperada ultima="2026-12-27T10:00:00Z" esperada="2026-12-27T10:30:00Z" siguiente="2026-12-27T11:05:00Z" ahora="2026-12-27T11:00:00Z" {...textos} />);
    expect(caja.querySelector('[data-testid="tarea-atraso"]')).not.toBeNull();
    expect(caja.textContent).not.toContain("Le toca");
  });
});

describe("ArbolInterruptores", () => {
  const textos = { activo: "Activo", detenido: "Detenido", porElGeneral: "Detenido por el general", detener: "Detener", reactivar: "Reactivar" };
  const hijos = [{ id: "a", nombre: "Agente", detenido: false }, { id: "b", nombre: "Copiloto", detenido: true, motivo: "Revisión" }];
  const marcados = () => [...caja.querySelectorAll("li[data-marcado]")].map((l) => l.querySelector("p")!.textContent);
  const enfocar = (n: string) => act(() => caja.querySelector<HTMLElement>(`button[aria-label="${n}"]`)!.focus());

  it("enfocar el general marca toda la rama; enfocar uno, solo el suyo", () => {
    pintar(<ArbolInterruptores general={{ id: "g", nombre: "Toda la IA", detenido: false }} hijos={hijos} textos={textos} alcance="Detiene los 2" alCambiar={vi.fn()} />);
    enfocar("Detener: Toda la IA");
    expect(marcados()).toEqual(["Agente", "Copiloto"]);
    enfocar("Detener: Agente");
    expect(marcados()).toEqual(["Agente"]);
  });
  it("con el general detenido cada hijo lo dice, y el que tenía su propio motivo lo conserva", () => {
    const alCambiar = vi.fn();
    pintar(<ArbolInterruptores general={{ id: "g", nombre: "Toda la IA", detenido: true, motivo: "Caída" }} hijos={hijos} textos={textos} alcance="Detiene los 2" alCambiar={alCambiar} />);
    const [a, b] = [...caja.querySelectorAll("li")].map((l) => l.textContent);
    expect(a).toContain("Detenido por el general");
    expect(b).toContain("Revisión");
    act(() => caja.querySelector<HTMLElement>('button[aria-label="Reactivar: Toda la IA"]')!.click());
    expect(alCambiar).toHaveBeenCalledWith("g", false);
  });
});
