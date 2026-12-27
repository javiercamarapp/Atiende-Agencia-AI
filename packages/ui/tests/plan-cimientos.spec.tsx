// @vitest-environment jsdom
// Piezas de `plan/` y `FormDialog` con contexto: lo que prometen a quien las usa. El aspecto se revisa en /dev/catalogo.
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FormDialog, FormField, IdiomaProvider } from "../src/index";
import { cargarIdioma } from "../src/i18n/mensajes";
import { acotar, aDia, semanasDelMes, sumarDias, sumarMeses } from "../src/lib/calendario";
import { BarraPartes, partesCuadran } from "../src/plan/BarraPartes";
import { CampoFecha, type RangoFechas } from "../src/plan/CampoFecha";
import { CampoMes } from "../src/plan/CampoMes";
import { medirPlazo, PistaPlazo } from "../src/plan/PistaPlazo";
import { SinAcceso } from "../src/plan/SinAcceso";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let caja: HTMLElement;
const pintar = (ui: ReactElement, idioma: "es" | "en" = "es") => act(() => raiz.render(<IdiomaProvider idiomaInicial={idioma}>{ui}</IdiomaProvider>));
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const clic = (el: Element | null) => act(() => (el as HTMLElement).click());
const tecla = (key: string, extra: KeyboardEventInit = {}) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra })));
const enfocado = () => (document.activeElement as HTMLElement).dataset.dia;
const conNombre = (n: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === n) ?? null;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
});
afterEach(() => {
  act(() => raiz.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("calendario", () => {
  it("solo acepta fechas que existen", () => {
    expect(aDia("2026-02-30")).toBeNull();
    expect(aDia("09/21/2026")).toBeNull();
    expect(aDia(null)).toBeNull();
    expect(aDia("2028-02-29")?.toISOString()).toBe("2028-02-29T12:00:00.000Z");
  });
  it("suma días y meses sin salirse del mes que llega", () => {
    expect(sumarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(sumarMeses("2026-01-31", 1)).toBe("2026-02-28");
    expect(sumarMeses("2026-01", -1)).toBe("2025-12");
    expect(acotar("2026-01-05", "2026-02-01", "2026-03-01")).toBe("2026-02-01");
  });
  it("las semanas van de lunes a domingo", () => {
    const s = semanasDelMes("2026-09");
    expect(s[0]).toEqual([null, "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"]);
    expect(s.flat().filter(Boolean)).toHaveLength(30);
  });
});

describe("CampoFecha", () => {
  function Uno({ alCambiar = () => undefined, inicial = "2026-09-21", ...resto }: { alCambiar?: (v: string | null) => void; inicial?: string | null; min?: string; max?: string; borrable?: boolean }) {
    const [v, setV] = useState<string | null>(inicial);
    return <CampoFecha etiqueta="Desde" valor={v} alCambiar={(n) => { setV(n); alCambiar(n); }} {...resto} />;
  }

  it("se escribe en el idioma del panel y el lector oye nombre y valor", () => {
    pintar(<Uno />);
    expect(q("button")!.textContent).toBe("21 sep 2026");
    expect(q("button")!.getAttribute("aria-label")).toBe("Desde: 21 sep 2026");
  });
  it("en inglés", async () => {
    await cargarIdioma("en");
    pintar(<Uno />, "en");
    expect(q("button")!.textContent).toBe("Sep 21, 2026");
  });
  it("sin fecha, o con una que no existe, lo dice", () => {
    pintar(<Uno inicial={null} />);
    expect(q("button")!.textContent).toBe("Elige una fecha");
    act(() => raiz.unmount());
    raiz = createRoot(caja);
    pintar(<Uno inicial="2026-13-40" />);
    expect(q("button")!.textContent).toBe("Elige una fecha");
  });

  it("con el teclado: flechas, inicio y fin de semana, mes y año; Enter elige y cierra", () => {
    const alCambiar = vi.fn();
    pintar(<Uno alCambiar={alCambiar} />);
    clic(q("button"));
    expect(enfocado()).toBe("2026-09-21");
    tecla("ArrowRight");
    tecla("ArrowDown");
    expect(enfocado()).toBe("2026-09-29");
    tecla("Home");
    expect(enfocado()).toBe("2026-09-28");
    tecla("PageDown");
    expect(enfocado()).toBe("2026-10-28");
    tecla("PageUp", { shiftKey: true });
    expect(enfocado()).toBe("2025-10-28");
    clic(document.activeElement);
    expect(alCambiar).toHaveBeenCalledWith("2025-10-28");
    expect(q('[role="grid"]')).toBeNull();
  });

  it("no deja salir de min y max, ni con el teclado ni con el dedo", () => {
    pintar(<Uno min="2026-09-20" max="2026-09-23" />);
    clic(q("button"));
    tecla("ArrowDown");
    expect(enfocado()).toBe("2026-09-23");
    expect(q<HTMLButtonElement>('[data-dia="2026-09-24"]')!.disabled).toBe(true);
    expect((conNombre("Mes siguiente") as HTMLButtonElement).disabled).toBe(true);
    expect((conNombre("Mes anterior") as HTMLButtonElement).disabled).toBe(true);
  });

  it("el mes y el año se cambian desde su título", () => {
    pintar(<Uno />);
    clic(q("button"));
    clic(conNombre("septiembre de 2026, cambiar mes y año"));
    clic(conNombre("Año anterior"));
    clic(q('[data-mes="2025-03"]'));
    expect(enfocado()).toBe("2025-03-01");
  });

  it("si es opcional, se puede quitar", () => {
    const alCambiar = vi.fn();
    pintar(<Uno borrable alCambiar={alCambiar} />);
    clic(q("button"));
    clic(conNombre("Quitar fecha"));
    expect(alCambiar).toHaveBeenCalledWith(null);
  });

  it("en rango: dos toques en cualquier orden, un solo aviso, y el mes no se repite", () => {
    const alCambiar = vi.fn<(r: RangoFechas) => void>();
    function Rango() {
      const [r, setR] = useState<RangoFechas | null>({ desde: "2026-08-28", hasta: "2026-09-03" });
      return <CampoFecha rango etiqueta="Periodo" valor={r} alCambiar={(n) => { setR(n); alCambiar(n); }} atajos={[{ id: "a", etiqueta: "Año", desde: "2026-01-01", hasta: "2026-12-31" }]} />;
    }
    pintar(<Rango />);
    expect(q("button")!.textContent).toBe("28 ago al 3 sep 2026");
    clic(q("button"));
    clic(q('[data-dia="2026-09-27"]'));
    expect(alCambiar).not.toHaveBeenCalled();
    clic(q('[data-dia="2026-09-21"]'));
    expect(alCambiar.mock.calls).toEqual([[{ desde: "2026-09-21", hasta: "2026-09-27" }]]);
    expect(q("button")!.textContent).toBe("21 al 27 sep 2026");
    clic(q("button"));
    clic(conNombre("Año"));
    expect(alCambiar).toHaveBeenLastCalledWith({ desde: "2026-01-01", hasta: "2026-12-31" });
  });

  it("dentro de FormField enlaza la etiqueta y el error, sin atributos que un botón no admite", () => {
    pintar(
      <FormField label="Desde" required error="Elige una fecha">
        {(p) => (
          <>
            <CampoFecha {...p} etiqueta="Desde" valor={null} alCambiar={() => undefined} />
            <CampoMes {...p} id="mes" etiqueta="Mes" valor={null} alCambiar={() => undefined} />
          </>
        )}
      </FormField>,
    );
    const [fecha, mes] = document.querySelectorAll("button");
    expect(q("label")!.getAttribute("for")).toBe(fecha!.id);
    expect(q(`#${CSS.escape(fecha!.getAttribute("aria-describedby")!)}`)!.textContent).toBe("Elige una fecha");
    for (const b of [fecha!, mes!]) expect(b.hasAttribute("aria-required")).toBe(false);
  });
});

describe("CampoMes", () => {
  it("escribe el mes en el idioma del panel y respeta el tope", () => {
    const alCambiar = vi.fn();
    pintar(<CampoMes etiqueta="Mes" valor="2026-12" alCambiar={alCambiar} max="2026-12" />);
    expect(q("button")!.textContent).toBe("diciembre de 2026");
    clic(q("button"));
    expect((conNombre("Año siguiente") as HTMLButtonElement).disabled).toBe(true);
    clic(q('[data-mes="2026-10"]'));
    expect(alCambiar).toHaveBeenCalledWith("2026-10");
  });
});

describe("BarraPartes", () => {
  const partes = [
    { id: "a", etiqueta: "Pedido", valor: 715, tono: "acento" },
    { id: "b", etiqueta: "Persona", valor: 135, tono: "medio" },
    { id: "c", etiqueta: "Colgó", valor: 459, tono: "contorno" },
    { id: "d", etiqueta: "Nadie", valor: 0, tono: "suave" },
  ] as const;

  it("un tramo por parte con algo, a escala, y su cifra escrita", () => {
    pintar(<BarraPartes total={1309} partes={partes} texto="1,309 llamadas" />);
    expect(document.querySelectorAll('[data-testid="parte-tramo"]')).toHaveLength(3);
    expect(q('[data-testid="barra-partes"]')!.getAttribute("aria-label")).toBe("1,309 llamadas");
    expect([...document.querySelectorAll("li")].map((l) => l.textContent)).toEqual(["715Pedido", "135Persona", "459Colgó"]);
  });
  it("si no suman el total, no se dibuja", () => {
    pintar(<BarraPartes total={1310} partes={partes} texto="x" />);
    expect(q('[data-testid="barra-partes"]')).toBeNull();
    expect(partesCuadran(0, [])).toBe(false);
    expect(partesCuadran(5, [{ valor: 6 }, { valor: -1 }])).toBe(false);
    expect(partesCuadran(Number.NaN, [{ valor: 1 }])).toBe(false);
    expect(partesCuadran(0.3, [{ valor: 0.1 }, { valor: 0.2 }])).toBe(true);
  });
  it("la marca fuera de la escala no se finge en el borde", () => {
    pintar(<BarraPartes total={1309} partes={partes} texto="x" marca={{ valor: 2000, etiqueta: "Meta" }} />);
    expect(q('[data-testid="parte-marca"]')).toBeNull();
  });
});

describe("PistaPlazo", () => {
  it("mide lo que se fue y lo que se pasó", () => {
    expect(medirPlazo("2026-12-01", "2026-12-21", "2026-12-11")).toEqual({ plazo: 100, ido: 50, pasado: 0 });
    expect(medirPlazo("2026-12-01", "2026-12-21", "2026-11-01")).toEqual({ plazo: 100, ido: 0, pasado: 0 });
    expect(medirPlazo("2026-12-01", "2026-12-21", "2026-12-25")?.pasado).toBeCloseTo(15);
    expect(medirPlazo("2026-01-01", "2026-01-21", "2026-12-25")?.pasado).toBe(25);
    expect(medirPlazo("2026-12-01", "2026-12-01", "2026-12-25")).toBeNull();
    expect(medirPlazo("2026-12-01", "no es fecha", "2026-12-25")).toBeNull();
  });
  it("el texto siempre está, también sin dibujo", () => {
    pintar(<PistaPlazo inicio="" vence="" ahora="" texto="Sin plazo" />);
    expect(q('[data-testid="pista-plazo"]')!.textContent).toBe("Sin plazo");
    pintar(<PistaPlazo inicio="2026-12-01" vence="2026-12-21" ahora="2026-12-25" texto="Venció hace 4 días" />);
    expect(q('[data-testid="plazo-pasado"]')).not.toBeNull();
  });
});

describe("SinAcceso y FormDialog con contexto", () => {
  it("dice por qué y da una salida", () => {
    pintar(<SinAcceso titulo="Es del dueño" mensaje="Pídeselo a él." accion={<button type="button">Ir a Pedidos</button>} />);
    expect(q('[data-testid="sin-acceso"]')!.textContent).toBe("Es del dueñoPídeselo a él.Ir a Pedidos");
    expect(q("img")!.getAttribute("src")).toBe("/images/pase/seguridad.webp");
  });
  it("el contexto sale en el diálogo; sin él no queda ni el hueco", () => {
    pintar(<FormDialog open onOpenChange={() => undefined} titulo="Precio" contexto={<b>$90.00</b>}><input /></FormDialog>);
    expect(q('[role="dialog"] [data-testid="form-dialog-contexto"]')!.textContent).toBe("$90.00");
    pintar(<FormDialog open onOpenChange={() => undefined} titulo="Precio"><input /></FormDialog>);
    expect(q('[data-testid="form-dialog-contexto"]')).toBeNull();
  });
});
