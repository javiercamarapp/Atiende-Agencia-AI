// @vitest-environment jsdom
// Dibujos del paquete «El negocio a la vista»: lo que prometen con datos, con un nulo y con teclado. El aspecto se revisa en el navegador.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdiomaProvider, Linea } from "../src/index";
import { cargarIdioma } from "../src/i18n/mensajes";
import { horasDeNegocio, tramosDeHoras } from "../src/lib/horas-negocio";
import { AvanceMeta } from "../src/plan/AvanceMeta";
import { BarraConMarca } from "../src/plan/BarraConMarca";
import { CienPuntos } from "../src/plan/CienPuntos";
import { CuadreDia } from "../src/plan/CuadreDia";
import { Cupon } from "../src/plan/Cupon";
import { MapaDiaHora } from "../src/plan/MapaDiaHora";
import { ParBarras } from "../src/plan/ParBarras";
import { PublicoCampana } from "../src/plan/PublicoCampana";
import { ZonaArchivo } from "../src/plan/ZonaArchivo";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let caja: HTMLElement;
const pintar = (ui: ReactElement, idioma: "es" | "en" = "es") => act(() => raiz.render(<IdiomaProvider idiomaInicial={idioma}>{ui}</IdiomaProvider>));
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const clic = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
const tecla = (key: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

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

describe("horas de día de negocio", () => {
  it("empieza donde termina el hueco más largo y deja el cierre de madrugada al final", () => {
    const abre12 = new Set([12, 13, 14, 18, 19, 20, 21, 22, 23, 0]);
    expect(horasDeNegocio(abre12).slice(0, 13)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0]);
    expect(tramosDeHoras(abre12).filter((x) => x.vacio).map((x) => [x.horas[0], x.horas.at(-1)])).toEqual([[15, 17], [1, 11]]);
  });
  it("sin datos o abierto las 24 horas va de 0 a 23, y siempre están las 24", () => {
    expect(horasDeNegocio(new Set())[0]).toBe(0);
    expect(horasDeNegocio(new Set(Array.from({ length: 24 }, (_, h) => h)))[0]).toBe(0);
    expect([...horasDeNegocio(new Set([5]))].sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, h) => h));
  });
  it("una sola hora sin venta no se junta", () => {
    expect(tramosDeHoras(new Set([12, 13, 15, 16])).filter((x) => x.vacio)).toHaveLength(1);
  });
});

describe("MapaDiaHora", () => {
  const celdas = [{ dia: 0, hora: 13, valor: 100 }, { dia: 5, hora: 20, valor: 900 }, { dia: 5, hora: 21, valor: 300 }, { dia: 5, hora: 0, valor: 50 }];
  const pesos = (v: number) => `$${v}`;
  it("junta las horas sin ventas en franjas que se abren y se vuelven a juntar", () => {
    pintar(<MapaDiaHora celdas={celdas} formato={pesos} metrica="ventas" sinDatos="Sin ventas" />);
    expect(qa("[data-testid=mapa-franja]").map((b) => b.textContent)).toEqual(["2 p.m. a 7 p.m., sin ventas", "10 p.m. a 11 p.m., sin ventas", "1 a.m. a 12 p.m., sin ventas"]);
    expect(q("[role=group]")!.getAttribute("aria-label")).toContain("Máximo: $900 el Sáb a las 8 p.m.");
    clic(qa("[data-testid=mapa-franja]")[1]);
    expect(qa("[data-testid=mapa-franja]")).toHaveLength(2);
    clic(qa("button").find((b) => b.textContent === "Juntar las horas sin ventas"));
    expect(qa("[data-testid=mapa-franja]")).toHaveLength(3);
  });
  it("solo se tocan las celdas con dato; las flechas saltan a la siguiente con dato y la abierta queda marcada", () => {
    const elegir = vi.fn();
    pintar(<MapaDiaHora celdas={celdas} formato={pesos} metrica="ventas" sinDatos="Sin ventas" alElegir={elegir} elegida={{ dia: 5, hora: 20 }} />);
    expect(qa("button[data-testid=mapa-celda]").map((b) => b.getAttribute("aria-label"))).toContain("Sáb, 8 p.m.: $900");
    expect(qa("button[data-testid=mapa-celda]")).toHaveLength(4);
    const abierta = q("[data-celda='5:20']")!;
    expect(abierta.getAttribute("aria-pressed")).toBe("true");
    expect(abierta.tabIndex).toBe(0);
    act(() => abierta.focus());
    tecla("ArrowRight");
    expect((document.activeElement as HTMLElement).dataset.celda).toBe("5:21");
    tecla("ArrowRight");
    expect((document.activeElement as HTMLElement).dataset.celda).toBe("5:0");
    clic(document.activeElement);
    expect(elegir).toHaveBeenLastCalledWith({ dia: 5, hora: 0, valor: 50 });
  });
  it("sin nada que dibujar lo dice; en inglés no queda español", async () => {
    pintar(<MapaDiaHora celdas={[{ dia: 0, hora: 1, valor: 0 }]} formato={pesos} metrica="ventas" sinDatos="Sin ventas" />);
    expect(q("[role=status]")!.textContent).toBe("Sin ventas");
    await cargarIdioma("en");
    act(() => raiz.unmount());
    raiz = createRoot(caja);
    pintar(<MapaDiaHora celdas={celdas} formato={pesos} metrica="sales" sinDatos="No sales" />, "en");
    expect(qa("[data-testid=mapa-franja]").map((b) => b.textContent)).toContain("2 PM to 7 PM, no sales");
  });
});

describe("ParBarras", () => {
  it("las dos barras van a la misma escala; un cero se escribe sin barra", () => {
    pintar(<ParBarras filas={[{ id: "a", etiqueta: "Este periodo", valor: 400, texto: "$4", acento: true }, { id: "b", etiqueta: "Lo normal", valor: 100, texto: "$1" }, { id: "c", etiqueta: "Nada", valor: 0, texto: "$0" }]} />);
    expect(qa("[data-testid=par-barra]").map((b) => b.style.width)).toEqual([expect.stringMatching(/\b1\b/), expect.stringMatching(/\b0\.25\b/)]);
    expect(qa("dd").map((d) => d.textContent)).toEqual(["$4", "$1", "$0"]);
  });
});

describe("Linea con detalle", () => {
  const detalle = [1, 2, 3].map((v) => ({ titulo: `Día ${v}`, filas: [{ etiqueta: "Este periodo", texto: `$${v}`, tono: "acento" as const }] }));
  it("las flechas recorren los puntos, se lee en voz alta y Escape lo quita", () => {
    pintar(<Linea valores={[1, 2, 3]} detalle={detalle} aria="Ventas" />);
    const r = q("[data-testid=linea-recorrido]")!;
    expect(r.getAttribute("aria-label")).toBe("Ventas");
    expect(q("[data-testid=linea-detalle]")).toBeNull();
    act(() => r.focus());
    tecla("ArrowRight");
    expect(q("[data-testid=linea-detalle]")!.textContent).toContain("Día 1");
    tecla("End");
    expect(q("[aria-live]")!.textContent).toBe("Día 3. Este periodo: $3.");
    tecla("Escape");
    expect(q("[data-testid=linea-detalle]")).toBeNull();
  });
  it("sin detalle queda el globo de siempre", () => {
    pintar(<Linea valores={[1, 2, 3]} aria="Ventas" />);
    expect(q("[data-testid=linea-recorrido]")).toBeNull();
    expect(q("svg[role=img]")!.getAttribute("aria-label")).toBe("Ventas");
  });
});

describe("BarraConMarca", () => {
  it("sin dato no hay barra; sin comparación no hay raya", () => {
    pintar(<BarraConMarca valor={null} max={10} />);
    expect(q("[data-testid=barra-con-marca]")).toBeNull();
    pintar(<BarraConMarca valor={5} max={10} />);
    expect(q("[data-testid=barra-antes]")).toBeNull();
    pintar(<BarraConMarca valor={5} max={10} antes={8} textoAntes="Antes: $8" />);
    expect(q("[data-testid=barra-antes]")!.style.left).toBe("80%");
  });
});

describe("CuadreDia", () => {
  const base = { id: "cobrado", etiqueta: "Cobrado", valor: 300, texto: "$3" };
  it("si coinciden, los bordes quedan alineados; si no, el tramo que sobra va rayado", () => {
    pintar(<CuadreDia base={base} contra={[{ id: "cierre", etiqueta: "Cierre", valor: 300, texto: "$3", veredicto: "Cuadra" }, { id: "sr", etiqueta: "SoftRestaurant", valor: 400, texto: "$4", veredicto: "Distinto" }]} />);
    expect(qa("[data-testid=cuadre-barra]").map((b) => b.style.width)).toEqual(["75%", "75%", "75%"]);
    expect(qa("[data-testid=cuadre-diferencia]").map((b) => [b.style.left, b.style.width])).toEqual([["75%", "25%"]]);
  });
  it("lo que falta también se raya, y sin registro solo se escribe", () => {
    pintar(<CuadreDia base={base} contra={[{ id: "cierre", etiqueta: "Cierre", valor: 150, texto: "$1.5", veredicto: "No cuadra", alerta: true }, { id: "sr", etiqueta: "SoftRestaurant", valor: null, texto: "Sin reporte" }]} />);
    expect(qa("[data-testid=cuadre-barra]")).toHaveLength(2);
    expect(q("[data-testid=cuadre-diferencia]")!.style.left).toBe("50%");
    expect(q("[data-fila=sr]")!.textContent).toBe("SoftRestaurantSin reporte");
  });
});

describe("ZonaArchivo", () => {
  const textos = { invita: "Arrastra el archivo", ayuda: "CSV", cambiar: "Toca para cambiarlo" };
  it("soltar y elegir llaman a lo mismo; con archivo dice su nombre", () => {
    const alElegir = vi.fn();
    pintar(<ZonaArchivo id="a" accept=".csv" alElegir={alElegir} textos={textos} />);
    const archivo = new File(["x"], "liquidacion.csv");
    const suelta = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(suelta, "dataTransfer", { value: { files: [archivo] } });
    act(() => void q("label")!.dispatchEvent(suelta));
    expect(alElegir).toHaveBeenLastCalledWith(archivo);
    pintar(<ZonaArchivo id="a" accept=".csv" alElegir={alElegir} elegido="liquidacion.csv" textos={textos} />);
    expect(q("label")!.textContent).toBe("liquidacion.csvToca para cambiarlo");
  });
});

describe("CienPuntos", () => {
  it("pinta n de cien y lo dice; un número que no es entero de 0 a 100 no se dibuja", () => {
    pintar(<CienPuntos n={73} texto="De cada 100, vuelven 73" />);
    expect(q("[role=img]")!.getAttribute("aria-label")).toBe("De cada 100, vuelven 73");
    expect(qa("[data-pintado]")).toHaveLength(73);
    expect(q("[data-testid=cien-puntos]")!.children).toHaveLength(100);
    pintar(<CienPuntos n={72.7} texto="x" />);
    expect(q("[data-testid=cien-puntos]")).toBeNull();
  });
});

describe("PublicoCampana", () => {
  const textos = { conMensaje: "con mensaje", sinMensaje: "sin mensaje", aria: "23 y 2" };
  it("un punto por cliente; sin nadie no dibuja; con más de 200, barra partida", () => {
    pintar(<PublicoCampana conMensaje={23} sinMensaje={2} textos={textos} />);
    expect(qa("[role=img] > i")).toHaveLength(25);
    expect(qa("[role=img] > i[data-con]")).toHaveLength(23);
    pintar(<PublicoCampana conMensaje={0} sinMensaje={0} textos={textos} />);
    expect(q("[data-testid=publico-campana]")).toBeNull();
    pintar(<PublicoCampana conMensaje={450} sinMensaje={50} textos={textos} />);
    expect(q("[data-testid=publico-campana]")).toBeNull();
    expect(document.body.textContent).toContain("450");
  });
});

describe("AvanceMeta", () => {
  it("solo el tramo que rebasa la meta cambia de tono; sin dato no hay barra, pero sí la meta", () => {
    pintar(<AvanceMeta valor={0.06} max={0.1} meta={{ valor: 0.05, texto: "Meta: hasta 5 %" }} />);
    expect(q("[data-testid=avance-barra]")!.style.width).toBe("50%");
    expect(q("[data-testid=avance-exceso]")!.style.left).toBe("50%");
    pintar(<AvanceMeta valor={0.04} max={0.1} meta={{ valor: 0.05, texto: "Meta: hasta 5 %" }} />);
    expect(q("[data-testid=avance-exceso]")).toBeNull();
    pintar(<AvanceMeta valor={null} max={0.1} meta={{ valor: 0.05, texto: "Meta: hasta 5 %" }} />);
    expect(q("[data-testid=avance-barra]")).toBeNull();
    expect(document.body.textContent).toBe("Meta: hasta 5 %");
  });
});

it("Cupon: talón con valor y código; apagado lo dice en el dato", () => {
  pintar(<Cupon valor="20 %" codigo="MARTES20" apagado>detalle</Cupon>);
  expect(q("[data-testid=cupon-dibujo]")!.dataset.apagado).toBe("true");
  expect(document.body.textContent).toBe("20 %MARTES20detalle");
});
