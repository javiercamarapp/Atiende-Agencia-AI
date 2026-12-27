// @vitest-environment jsdom
// Piezas del turno (`plan/`): riel de tiempo, estaciones, motos y comandera. Lo que prometen con dato, en cero y sin dato.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { Bike } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Comandera, nivelCocina } from "../src/plan/Comandera";
import { Estaciones, type Estacion } from "../src/plan/Estaciones";
import { MotosTurno, ordenarMotos } from "../src/plan/MotosTurno";
import { puntaDelRiel, RielTiempo, type RielTiempoProps } from "../src/plan/RielTiempo";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let caja: HTMLElement;
const pintar = (ui: ReactElement) => act(() => raiz.render(<MemoryRouter>{ui}</MemoryRouter>));
const id = (n: string) => [...caja.querySelectorAll<HTMLElement>(`[data-testid="${n}"]`)];

beforeEach(() => {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
});
afterEach(() => {
  act(() => raiz.unmount());
  caja.remove();
});

describe("RielTiempo", () => {
  const base: RielTiempoProps = { to: "/x", folio: "#1003", nombre: "Lucía Xool", estado: "En camino", icono: Bike, fraccion: 34 / 65, tiempo: "34 de 65 min", detalle: "Ramón", aria: "Pedido 1003, Lucía Xool, en camino, 34 de 65 min" };

  it("la raya de lo prometido está al 80 %; pasada, el riel llega al borde", () => {
    expect([0, 0.5, 1, 1.02, 9].map(puntaDelRiel)).toEqual([0, 40, 80, 100, 100]);
  });

  it("todo el renglón es un enlace con la frase completa", () => {
    pintar(<RielTiempo {...base} />);
    const a = caja.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("/x");
    expect(a.getAttribute("aria-label")).toBe(base.aria);
    expect(a.textContent).toContain("34 de 65 min");
    expect(id("riel")).toHaveLength(1);
  });

  it("sin saber desde cuándo cuenta no dibuja riel ni inventa un cero", () => {
    pintar(<RielTiempo {...base} fraccion={null} tiempo={null} />);
    expect(id("riel")).toHaveLength(0);
    expect(caja.textContent).not.toMatch(/\d min|hace/i);
  });

  it("el aviso sale con ícono y palabra, y el detalle no se pierde", () => {
    pintar(<RielTiempo {...base} tono="peligro" aviso="Va tarde, 5 min de más" />);
    expect(caja.textContent).toContain("Va tarde, 5 min de más");
    expect(caja.textContent).toContain("Ramón");
    expect(caja.querySelector("svg.lucide-circle-alert")).not.toBeNull();
  });
});

describe("Estaciones", () => {
  const e = (fichas: Estacion["fichas"], textoTarde: string | null = null): Estacion => ({ id: "nuevos", etiqueta: "Nuevos", imagen: "comanda", to: "/cola", fichas, textoTarde, aria: "Nuevos" });

  it("una ficha por pedido, hasta ocho y «+4»; las que van tarde nunca quedan escondidas", () => {
    pintar(<Estaciones etiqueta="x" estaciones={[e(Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, tarde: i === 11 })), "1 tarde")]} />);
    expect(id("ficha")).toHaveLength(8);
    expect(id("ficha")[0]!.dataset.tarde).toBe("true");
    expect(caja.textContent).toContain("12");
    expect(caja.textContent).toContain("+4");
    expect(caja.textContent).toContain("1 tarde");
  });

  it("en cero dice 0 y apaga la imagen; cargando no dice ninguna cifra", () => {
    pintar(<Estaciones etiqueta="x" estaciones={[e([])]} />);
    expect(caja.querySelector("b")!.textContent).toBe("0");
    expect(caja.querySelector("img")!.className).toContain("opacity-45");
    pintar(<Estaciones etiqueta="x" estaciones={[e(null)]} />);
    expect(caja.querySelector("b")).toBeNull();
    expect(caja.querySelector("img")!.className).not.toContain("opacity-45");
  });

  it("solo un pedido que entra después aparece con movimiento", () => {
    pintar(<Estaciones etiqueta="x" estaciones={[e([{ id: "a", tarde: false }])]} />);
    expect(id("ficha")[0]!.className).not.toContain("animate");
    pintar(<Estaciones etiqueta="x" estaciones={[e([{ id: "a", tarde: false }, { id: "b", tarde: false }])]} />);
    expect(id("ficha").map((f) => f.className.includes("animate"))).toEqual([false, true]);
  });
});

describe("MotosTurno", () => {
  const m = (nombre: string, pedidos: number) => ({ id: nombre, nombre, pedidos, texto: pedidos ? `Lleva ${pedidos}` : "Libre" });

  it("libres primero y la moto con las bolsas que lleva (3 como mucho), siempre con su texto", () => {
    expect(ordenarMotos([m("Zoe", 0), m("Luis", 5), m("Ana", 0)]).map((x) => x.nombre)).toEqual(["Ana", "Zoe", "Luis"]);
    pintar(<MotosTurno motos={[m("Luis", 5), m("Ana", 0)]} to="/viajes" etiqueta="x" />);
    expect(id("moto-imagen").map((i) => i.getAttribute("src"))).toEqual(["/mapa/moto-lateral-0.webp", "/mapa/moto-lateral-3.webp"]);
    expect(caja.textContent).toContain("Lleva 5");
  });

  it("si la imagen falla quedan íconos, no un hueco", () => {
    pintar(<MotosTurno motos={[m("Luis", 2)]} to="/viajes" etiqueta="x" />);
    act(() => void id("moto-imagen")[0]!.dispatchEvent(new Event("error")));
    expect(id("moto-iconos")[0]!.querySelectorAll("svg")).toHaveLength(2);
  });
});

describe("Comandera", () => {
  it("casi llena desde 85 %, llena al 100 %", () => {
    expect([nivelCocina(5, 6), nivelCocina(6, 7), nivelCocina(6, 6), nivelCocina(9, 6)]).toEqual(["normal", "casi", "llena", "llena"]);
  });

  it("una ranura por lugar; con más de diez, barra; sin capacidad, nada", () => {
    pintar(<Comandera abiertos={2} capacidad={6} />);
    expect(caja.querySelectorAll("rect[data-llena]")).toHaveLength(2);
    expect(caja.querySelectorAll("rect")).toHaveLength(7);
    pintar(<Comandera abiertos={9} capacidad={14} />);
    expect(caja.querySelectorAll("rect")).toHaveLength(3);
    pintar(<Comandera abiertos={9} capacidad={0} />);
    expect(caja.querySelector("svg")).toBeNull();
  });
});
