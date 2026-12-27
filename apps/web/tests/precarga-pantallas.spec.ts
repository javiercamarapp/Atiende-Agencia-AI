// @vitest-environment jsdom
//
// Descarga por adelantado de la pantalla que se está por abrir: qué enlaces cuentan, cuáles no, y que un fallo nunca recargue la página.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cargaPerezosa, instalarManejadorPreloadError } from "../src/lib/carga-perezosa.tsx";
import { ESPERA_BARRA_MS, instalarPrecargaDePantallas, piezasDeRuta, type TablaPantallas } from "../src/lib/precarga-pantallas.ts";

const pieza = () => ({ precargar: vi.fn() });
let inicio: ReturnType<typeof pieza>;
let pedidos: ReturnType<typeof pieza>;
let nuevo: ReturnType<typeof pieza>;
let tabla: TablaPantallas;
let quitar: (() => void) | undefined;

beforeEach(() => {
  inicio = pieza();
  pedidos = pieza();
  nuevo = pieza();
  tabla = { "": [inicio], "/pedidos": [pedidos], "/operacion/nuevo": [nuevo] };
  window.history.replaceState(null, "", "/restaurantes/login");
});
afterEach(() => {
  quitar?.();
  quitar = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const enlace = (href: string, extra = "") => {
  document.body.innerHTML = `<a href="${href}" ${extra}><span>ir</span></a>`;
  return document.querySelector("span")!;
};
const apuntar = (en: Element, tipo = "pointerover") => en.dispatchEvent(new Event(tipo, { bubbles: true }));

describe("piezasDeRuta", () => {
  it("elige la entrada más específica y el Inicio solo para la raíz de la cuenta", () => {
    expect(piezasDeRuta(tabla, "/restaurantes/demo")).toEqual([inicio]);
    expect(piezasDeRuta(tabla, "/restaurantes/demo/")).toEqual([inicio]);
    expect(piezasDeRuta(tabla, "/restaurantes/demo/pedidos/123")).toEqual([pedidos]);
    expect(piezasDeRuta(tabla, "/restaurantes/demo/operacion/nuevo")).toEqual([nuevo]);
  });
  it("una ruta fuera del panel, desconocida o con nombre de propiedad heredada no baja nada", () => {
    for (const r of ["/superadmin", "/seguir/abc", "/restaurantes/demo/no-existe", "/restaurantes/demo/operacion", "/restaurantes/demo/constructor"]) expect(piezasDeRuta(tabla, r)).toEqual([]);
  });
});

describe("instalarPrecargaDePantallas", () => {
  it("baja la pantalla al apuntar, enfocar o tocar un enlace del panel", () => {
    quitar = instalarPrecargaDePantallas(tabla, { haySesion: () => false });
    expect(inicio.precargar).not.toHaveBeenCalled();
    const s = enlace("/restaurantes/demo/pedidos");
    for (const tipo of ["pointerover", "focusin", "pointerdown"]) apuntar(s, tipo);
    expect(pedidos.precargar).toHaveBeenCalledTimes(3);
  });
  it("no baja enlaces externos ni de otra pestaña, y al quitarse deja de escuchar", () => {
    quitar = instalarPrecargaDePantallas(tabla, { haySesion: () => false });
    apuntar(enlace("https://otro.example/restaurantes/demo/pedidos"));
    apuntar(enlace("/restaurantes/demo/pedidos", 'target="_blank"'));
    quitar();
    apuntar(enlace("/restaurantes/demo/pedidos"));
    expect(pedidos.precargar).not.toHaveBeenCalled();
  });
  it("con ahorro de datos no adelanta nada al apuntar", () => {
    Object.defineProperty(window.navigator, "connection", { value: { saveData: true }, configurable: true });
    quitar = instalarPrecargaDePantallas(tabla, { haySesion: () => false });
    apuntar(enlace("/restaurantes/demo/pedidos"));
    expect(pedidos.precargar).not.toHaveBeenCalled();
    Reflect.deleteProperty(window.navigator, "connection");
  });
  it("al arrancar baja la pantalla de la URL solo si hay sesión", () => {
    window.history.replaceState(null, "", "/restaurantes/demo/pedidos");
    instalarPrecargaDePantallas(tabla, { haySesion: () => false })();
    expect(pedidos.precargar).not.toHaveBeenCalled();
    quitar = instalarPrecargaDePantallas(tabla, { haySesion: () => true });
    expect(pedidos.precargar).toHaveBeenCalledTimes(1);
  });
});

describe("barra de abajo del teléfono", () => {
  const conToque = (toque: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: toque && q === "(pointer: coarse)" }));
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<nav class="sk-dock"><a href="/restaurantes/demo/pedidos">Pedidos</a></nav><a href="/restaurantes/demo/operacion/nuevo">Nuevo</a>';
  });
  afterEach(() => vi.useRealTimers());

  it("con pantalla táctil baja sus destinos pasados unos segundos, y solo esos", () => {
    conToque(true);
    quitar = instalarPrecargaDePantallas(tabla, { haySesion: () => true });
    vi.advanceTimersByTime(ESPERA_BARRA_MS - 1);
    expect(pedidos.precargar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(pedidos.precargar).toHaveBeenCalledTimes(1);
    expect(nuevo.precargar).not.toHaveBeenCalled();
  });
  it("sin sesión o con puntero no baja nada por su cuenta", () => {
    conToque(true);
    instalarPrecargaDePantallas(tabla, { haySesion: () => false })();
    conToque(false);
    quitar = instalarPrecargaDePantallas(tabla, { haySesion: () => true });
    vi.advanceTimersByTime(ESPERA_BARRA_MS * 2);
    expect(pedidos.precargar).not.toHaveBeenCalled();
  });
});

describe("cargaPerezosa().precargar", () => {
  it("pide el módulo una sola vez, y otra si falló", async () => {
    const cargar = vi.fn().mockRejectedValueOnce(new Error("red")).mockResolvedValue({ Pagina: () => null });
    const P = cargaPerezosa(cargar as () => Promise<{ Pagina: () => null }>, "Pagina");
    P.precargar();
    P.precargar();
    expect(cargar).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    P.precargar();
    await new Promise((r) => setTimeout(r, 0));
    P.precargar();
    expect(cargar).toHaveBeenCalledTimes(2);
  });
  it("un fallo mientras se adelanta no recarga la página; el mismo fallo sin adelanto sí", async () => {
    window.sessionStorage.clear();
    const quitarManejador = instalarManejadorPreloadError();
    let soltar = (): void => undefined;
    const P = cargaPerezosa(() => new Promise<{ Pagina: () => null }>((r) => (soltar = () => r({ Pagina: () => null }))), "Pagina");
    P.precargar();
    const durante = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(durante);
    expect(durante.defaultPrevented).toBe(true);
    expect(window.sessionStorage.getItem("atiende:recarga-por-chunk")).toBeNull();
    soltar();
    await new Promise((r) => setTimeout(r, 0));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    expect(window.sessionStorage.getItem("atiende:recarga-por-chunk")).not.toBeNull();
    quitarManejador();
  });
});
