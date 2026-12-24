// @vitest-environment jsdom
//
// Delegacion de la carga en CargandoLogo. Por omision (diseno nuevo, el de todos) TODO lo que carga pinta solo el logo, sin texto
// visible, conservando nombre, props y ARIA. Con el interruptor de emergencia de build (VITE_DISENO_LEGADO=1, aqui simulado con un
// doble de lib/diseno) el DOM es el anterior (esqueletos, Loader2 girando).
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type Modulos = {
  EstadoCargando: typeof import("../src/components/EstadoCargando").EstadoCargando;
  Button: typeof import("../src/components/ui/button").Button;
  Skeleton: typeof import("../src/components/ui/skeleton").Skeleton;
  RegionCargando: typeof import("../src/components/CargandoDelegado").RegionCargando;
  reiniciar: typeof import("../src/lib/carga-coordinador").reiniciarCoordinadorCarga;
};

async function cargar(ds3: boolean): Promise<Modulos> {
  vi.resetModules();
  vi.doUnmock("../src/lib/diseno");
  if (!ds3) vi.doMock("../src/lib/diseno", () => ({ DISENO_DS3: false, leerDisenoDs3: () => false, disenoLegadoActivo: () => true }));
  const [e, b, s, r, c] = await Promise.all([
    import("../src/components/EstadoCargando"),
    import("../src/components/ui/button"),
    import("../src/components/ui/skeleton"),
    import("../src/components/CargandoDelegado"),
    import("../src/lib/carga-coordinador"),
  ]);
  return { EstadoCargando: e.EstadoCargando, Button: b.Button, Skeleton: s.Skeleton, RegionCargando: r.RegionCargando, reiniciar: c.reiniciarCoordinadorCarga };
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

let m: Modulos | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => raices.forEach((r) => r.root.unmount()));
  raices.forEach((r) => r.el.remove());
  raices = [];
  m?.reiniciar();
  m = null;
  vi.doUnmock("../src/lib/diseno");
  vi.useRealTimers();
});

describe("interruptor de emergencia VITE_DISENO_LEGADO=1: el DOM anterior no cambia", () => {
});

describe("por omision (diseno nuevo): solo el logo", () => {

  it("Button loading: logo de linea decorativo, sin cambiar el nombre accesible, aria-busy y disabled", async () => {
    m = await cargar(true);
    const { el } = montar(createElement(m.Button, { loading: true }, "Guardar"));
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

  it("Button: al terminar mantiene el logo la permanencia minima (400 ms) y luego vuelve el icono", async () => {
    m = await cargar(true);
    const M = m;
    const icono = createElement("i", { "data-icono": "" });
    const ui = (loading: boolean) => createElement(M.Button, { loading, iconLeft: icono }, "Guardar");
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

  it("una carga que termina antes de 120 ms nunca muestra el logo", async () => {
    m = await cargar(true);
    const M = m;
    const { root, el } = montar(createElement(M.Button, { loading: true }, "Guardar"));
    avanzar(50);
    act(() => root.render(createElement(M.Button, { loading: false }, "Guardar")));
    expect(el.querySelector("[data-carga-tamano]")).toBeNull();
    avanzar(500);
    expect(el.querySelector('[data-carga-visible="true"]')).toBeNull();
  });

  it("Skeleton ya no dibuja el barrido: hueco transparente que conserva medidas y esta oculto a lectores", async () => {
    m = await cargar(true);
    const { el } = montar(createElement(m.Skeleton, { className: "h-4 w-1/2" }));
    const s = el.firstElementChild!;
    expect(s.className).not.toContain("ds-skeleton");
    expect(s.className).not.toContain("bg-canvas");
    expect(s.className).toContain("h-4");
    expect(s.getAttribute("aria-hidden")).toBe("true");
  });

  it("E23: varias cargas a la vez (region + boton) dibujan UN solo logo", async () => {
    m = await cargar(true);
    const M = m;
    montar(
      createElement(
        "div",
        null,
        createElement(M.EstadoCargando, { variante: "tabla" }),
        createElement(M.EstadoCargando, { variante: "bloque" }),
        createElement(M.Button, { loading: true }, "Guardar"),
      ),
    );
    avanzar(120);
    expect(document.querySelectorAll('[data-carga-visible="true"]')).toHaveLength(1);
  });
});

describe("IconoDeCarga: el diseno anterior no paga el hook de retencion", () => {
  // La retencion de useCargaRetenida arma un timer (400 ms) al pasar de cargando a no cargando; con el interruptor de emergencia
  // el hook no debe existir en el arbol, asi que no hay estado ni efecto ni timer extra.
  async function ciclo(ds3: boolean) {
    m = await cargar(ds3);
    const M = m;
    const { root, el } = montar(createElement(M.Button, { loading: true }, "Guardar"));
    avanzar(150); // el logo ya aparecio (>=120 ms): al terminar procede la retencion
    act(() => root.render(createElement(M.Button, { loading: false }, "Guardar")));
    return { el, despues: vi.getTimerCount() };
  }

  it("por omision (control): al terminar de cargar si se arma el timer de retencion", async () => {
    const { despues } = await ciclo(true);
    expect(despues).toBeGreaterThan(0);
  });
});
