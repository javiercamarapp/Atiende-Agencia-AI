// @vitest-environment jsdom
// Piezas de «El pase»: lo que prometen a quien las usa (un nulo nunca es 0, lo plegado no se pierde, la entrada ocurre una vez, el video
// solo se pide cuando conviene). El aspecto vive en la hoja y se revisa en /dev/catalogo.
import { act, StrictMode, type ReactElement } from "react";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BarChartSimple, BarraGuardar, Cascada, CeldaConBarra, EscenaPase, EstadoVacio, FilasEje, FotoPlatillo, IMAGENES_PASE, Linea, ListaPorDia, Plegado,
  RielPedido, SolicitudesArcoPanel, Tabs, TabsList, TabsTrigger, TarjetaDecision, useEntradaUnica, type SolicitudArcoVista,
} from "../src/index";
import { ENTRADA_TOPE_MS, olvidarEntradas } from "../src/lib/entrada-unica";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let caja: HTMLElement;
function pintar(ui: ReactElement): HTMLElement {
  act(() => raiz.render(<MemoryRouter>{ui}</MemoryRouter>));
  return caja;
}
const q = <T extends Element = HTMLElement>(s: string) => caja.querySelector<T>(s);
const qa = <T extends Element = HTMLElement>(s: string) => [...caja.querySelectorAll<T>(s)];
const clic = (el: Element | null) => act(() => (el as HTMLElement).click());

beforeEach(() => {
  olvidarEntradas();
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
});
afterEach(() => {
  act(() => raiz.unmount());
  caja.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useEntradaUnica", () => {
  let terminar = () => {};
  function Prueba({ clave }: { clave: string }) {
    const e = useEntradaUnica(clave);
    terminar = e.terminar;
    return <i data-animar={e.animar} />;
  }
  const animar = () => q("i")!.dataset.animar;

  it("anima la primera vez (también en modo estricto) y ya no al volver a la misma clave", () => {
    pintar(<StrictMode><Prueba clave="/a" /></StrictMode>);
    expect(animar()).toBe("true");
    pintar(<StrictMode><Prueba clave="/b" /></StrictMode>);
    expect(animar()).toBe("true");
    pintar(<StrictMode><Prueba clave="/a" /></StrictMode>);
    expect(animar()).toBe("false");
  });

  it("se apaga con el primer toque y al cumplirse el tope", () => {
    vi.useFakeTimers();
    pintar(<Prueba clave="/a" />);
    act(() => terminar());
    expect(animar()).toBe("false");
    pintar(<Prueba clave="/b" />);
    act(() => void vi.advanceTimersByTime(ENTRADA_TOPE_MS));
    expect(animar()).toBe("false");
  });
});

describe("renders", () => {
  it("cada nombre tiene su archivo chico y grande", () => {
    const base = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/images/pase");
    for (const n of IMAGENES_PASE) for (const f of [`${n}.webp`, `g/${n}.webp`]) expect(existsSync(join(base, f)), f).toBe(true);
  });

  it("EstadoVacio: el render ocupa el lugar del ícono; compacto lo ignora", () => {
    pintar(<EstadoVacio imagen="moto" titulo="Nadie en camino" mensaje="Aún no" />);
    expect(q<HTMLImageElement>("img")!.getAttribute("src")).toBe("/images/pase/moto.webp");
    expect(q("img")!.getAttribute("alt")).toBe("");
    expect(q("svg")).toBeNull();
    pintar(<EstadoVacio imagen="moto" compacto mensaje="Aún no" />);
    expect(q("img")).toBeNull();
    expect(q("svg")).not.toBeNull();
  });

  const conMedios = (reglas: Record<string, boolean>, saveData = false) => {
    vi.stubGlobal("matchMedia", (m: string) => ({ matches: reglas[m] ?? false, addEventListener() {}, removeEventListener() {} }));
    Object.defineProperty(navigator, "connection", { value: { saveData }, configurable: true });
  };
  const ANCHO = "(min-width: 700px)";
  it.each([
    ["teléfono", {}, false, false],
    ["pantalla ancha", { [ANCHO]: true }, false, true],
    ["movimiento reducido", { [ANCHO]: true, "(prefers-reduced-motion: reduce)": true }, false, false],
    ["ahorro de datos", { [ANCHO]: true }, true, false],
  ])("EscenaPase en %s", (_n, reglas, ahorro, video) => {
    conMedios(reglas, ahorro);
    pintar(<EscenaPase />);
    expect(q<HTMLImageElement>("img")!.width).toBe(1280);
    expect(q("video") !== null).toBe(video);
    expect(q("button") !== null).toBe(video);
  });
  it("EscenaPase: la segunda vez en la sesión queda la imagen y se puede repetir", () => {
    conMedios({ [ANCHO]: true });
    pintar(<EscenaPase key="1" />);
    pintar(<EscenaPase key="2" />);
    expect(q("video")).toBeNull();
    clic(q("button"));
    expect(q("video")).not.toBeNull();
  });

  it("FotoPlatillo: sin foto o rota enseña cubiertos; una foto nueva se vuelve a intentar", () => {
    pintar(<FotoPlatillo src={null} />);
    expect(q("svg")).not.toBeNull();
    pintar(<FotoPlatillo src="/a.jpg" />);
    act(() => void q("img")!.dispatchEvent(new Event("error")));
    expect(q("img")).toBeNull();
    pintar(<FotoPlatillo src="/b.jpg" />);
    expect(q("img")!.getAttribute("src")).toBe("/b.jpg");
  });
});

describe("datos sin inventar", () => {
  it("CeldaConBarra: nulo es «—» sin barra; un cero real se escribe sin barra", () => {
    pintar(<CeldaConBarra valor={null} max={10} texto="$0" />);
    expect(caja.textContent).toBe("—");
    pintar(<CeldaConBarra valor={0} max={0} texto="$0" />);
    expect(caja.textContent).toBe("$0");
    expect(q("i")).toBeNull();
    pintar(<CeldaConBarra valor={5} max={10} texto="$5" />);
    expect(q("i")!.style.width).toBe("50%");
  });

  it("FilasEje: tramos a escala, recortados al eje; sin tramos no dibuja y las marcas se leen", () => {
    pintar(
      <FilasEje min={0} max={100} aria="Tiempos" cortes={[{ valor: 0, texto: "0" }, { valor: 100, texto: "100" }]} filas={[
        { id: "a", etiqueta: "A", texto: "20 a 140", tramos: [{ desde: 20, hasta: 140, tono: "acento" }], marcas: [{ valor: 50, tipo: "meta", etiqueta: "Meta 50" }] },
        { id: "b", etiqueta: "B", texto: "Sin entregas", tramos: [{ desde: Number.NaN, hasta: 10, tono: "suave" }] },
      ]} />,
    );
    const tramos = qa("[data-testid=eje-tramo]");
    expect(tramos.map((t) => [t.style.left, t.style.width])).toEqual([["20%", "80%"]]);
    expect(qa("[data-testid=fila-eje]")[0]!.textContent).toContain("Meta 50");
    expect(caja.textContent).toContain("Sin entregas");
  });

  it("Cascada: con pérdida la escala cruza el cero y el resultado negativo no se pinta como ganancia", () => {
    pintar(<Cascada formato={(v) => `$${v}`} pasos={[
      { etiqueta: "Ventas", valor: 100, tipo: "total" },
      { etiqueta: "Insumos", valor: 300, tipo: "resta" },
      { etiqueta: "Margen", valor: -200, tipo: "total" },
      { etiqueta: "Ganancia", valor: null, tipo: "total", textoSinDato: "Falta la nómina" },
    ]} />);
    const barras = qa("[data-testid=cascada-barra]").map((b) => [Math.round(parseFloat(b.style.left)), Math.round(parseFloat(b.style.width))]);
    expect(barras).toEqual([[67, 33], [0, 100], [0, 67]]);
    expect(qa("[data-testid=cascada-cero]")).toHaveLength(4);
    expect(caja.textContent).toContain("−$200");
    expect(caja.textContent).toContain("Falta la nómina");
    expect(qa("[data-tono=acento]")).toHaveLength(1);
  });

  it("Linea escribe hasta dos rótulos e ignora un índice que no existe; BarChartSimple resalta una", () => {
    pintar(<Linea valores={[1, 9, 3]} rotulos={[{ indice: 1, texto: "9" }, { indice: 7, texto: "x" }, { indice: 2, texto: "3" }, { indice: 0, texto: "1" }]} />);
    expect(qa("[data-testid=linea-rotulo]").map((g) => g.textContent)).toEqual(["9", "3"]);
    pintar(<BarChartSimple hi={1} datos={[{ dia: "2026-12-01", valor: 1 }, { dia: "2026-12-02", valor: 2 }]} />);
    expect(qa(".bar.hi")).toHaveLength(1);
  });

  it("RielPedido: sin hora lo dice, la estimada lleva la palabra y el detenido se explica", () => {
    pintar(<RielPedido aria="Pedido" hitos={[
      { id: "1", etiqueta: "Listo", hora: null, estado: "hecho" },
      { id: "2", etiqueta: "Entrega", hora: "11:08", estado: "estimado" },
      { id: "f", etiqueta: "Salió", hora: null, estado: "falta" },
      { id: "3", etiqueta: "Cancelado", hora: "11:20", iso: "2026-12-27T11:20:00Z", estado: "detenido" },
    ]} />);
    const [a, b, falta, c] = qa("li").map((l) => l.textContent);
    expect(a).toBe("Listo—Sin hora");
    expect(falta).toBe("SalióFalta");
    expect(qa(".riel-hora")).toHaveLength(3);
    expect(b).toBe("EntregaEstimada 11:08");
    expect(c).toContain("Aquí se detuvo el pedido");
    expect(q("time[datetime='2026-12-27T11:20:00Z']")).not.toBeNull();
  });

  it("ListaPorDia agrupa en orden de llegada sin repetir el día ni contarlo", () => {
    const filas = [{ id: "1", d: "27" }, { id: "2", d: "26" }, { id: "3", d: "27" }];
    pintar(<ListaPorDia filas={filas} idDe={(f) => f.id} diaDe={(f) => f.d} tituloDia={(d) => `Día ${d}`} fila={(f) => f.id} aria="Cambios" />);
    expect(qa("section").map((s) => s.textContent)).toEqual(["Día 2713", "Día 262"]);
  });
});

describe("acciones", () => {
  it("Plegado conserva lo escrito al cerrar, avisa y sigue a la página", () => {
    const cambios: boolean[] = [];
    const ui = (abierto: boolean) => <Plegado titulo="Zona" falta="Sin zona" abierto={abierto} alCambiar={(a) => cambios.push(a)}><input /></Plegado>;
    pintar(ui(false));
    const boton = q("button")!;
    expect(boton.getAttribute("aria-expanded")).toBe("false");
    clic(boton);
    q<HTMLInputElement>("input")!.value = "a medias";
    clic(boton);
    expect(document.getElementById(boton.getAttribute("aria-controls")!)!.hidden).toBe(true);
    expect(q<HTMLInputElement>("input")!.value).toBe("a medias");
    expect(cambios).toEqual([true, false]);
    pintar(ui(true));
    expect(boton.getAttribute("aria-expanded")).toBe("true");
  });

  it("TarjetaDecision: ocupada no dispara; sin acciones no pinta botones", () => {
    const si = vi.fn();
    const ui = (ocupado: boolean) => <TarjetaDecision tipo="Aviso" titulo="¿Lo envío?" ocupado={ocupado} aprobar={{ texto: "Enviar", onClick: si }} />;
    pintar(ui(true));
    clic(q("button"));
    expect(si).not.toHaveBeenCalled();
    pintar(ui(false));
    clic(q("button"));
    expect(si).toHaveBeenCalledTimes(1);
    pintar(<TarjetaDecision tipo="Aviso" titulo="Solo para saber" />);
    expect(q("button")).toBeNull();
  });

  it("BarraGuardar solo existe con cambios, y el error se anuncia", () => {
    const nada = () => {};
    pintar(<BarraGuardar sucio={false} guardando={false} textoGuardar="Guardar" onGuardar={nada} />);
    expect(caja.textContent).toBe("");
    pintar(<BarraGuardar sucio guardando textoGuardar="Guardar" onGuardar={nada} textoDescartar="Descartar" onDescartar={nada} />);
    expect(qa<HTMLButtonElement>("button").every((b) => b.disabled)).toBe(true);
    pintar(<BarraGuardar sucio guardando={false} textoGuardar="Guardar" onGuardar={nada} error="Sin conexión" />);
    expect(q("[role=alert]")!.textContent).toBe("Sin conexión");
  });

  it("TabsList en línea no pinta la píldora en sus pestañas", () => {
    const ui = (v?: "linea") => <Tabs defaultValue="a"><TabsList variante={v}><TabsTrigger value="a">A</TabsTrigger></TabsList></Tabs>;
    pintar(ui("linea"));
    expect(q("[role=tab]")!.className).not.toContain("bg-primary");
    pintar(ui());
    expect(q("[role=tab]")!.className).toContain("bg-primary");
  });
});

describe("SolicitudesArcoPanel", () => {
  const base: SolicitudArcoVista = { id: "1", folio: "F1", telefono: "x", derecho: "acceso", estado: "recibida", plazo: "en_plazo", solicitadaEn: "", respuestaVenceEn: "2026-12-30T18:00:00", ejecucionVenceEn: "2027-01-10T18:00:00", notaResolucion: null };
  it.each([
    ["recibida cuenta hasta responder", {}, "Faltan 3 días"],
    ["en proceso cuenta hasta cumplir", { estado: "en_proceso" }, "Faltan 14 días"],
    ["vencida", { plazo: "vencida", respuestaVenceEn: "2026-12-26T18:00:00" }, "Venció hace 1 día"],
    ["venció hoy", { plazo: "vencida", respuestaVenceEn: "2026-12-27T08:00:00" }, "Venció hoy"],
    ["cerrada no lleva plazo", { estado: "resuelta", plazo: null }, "Sin plazo"],
    ["fecha ilegible no se adivina", { respuestaVenceEn: "ayer" }, "Sin plazo"],
  ] as const)("%s", (_n, cambio, texto) => {
    vi.useFakeTimers({ now: new Date("2026-12-27T12:00:00") });
    pintar(<SolicitudesArcoPanel solicitudes={[{ ...base, ...cambio }]} disponible puedeGestionar respuestaDias={20} ejecucionDias={15} onCambiarEstado={async () => {}} />);
    expect(caja.textContent).toContain(texto);
  });

  it("lo vencido va primero, lo cerrado al final, y solo la más urgente lleva el botón lleno", () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T12:00:00") });
    const lista: SolicitudArcoVista[] = [
      { ...base, id: "c", folio: "CERRADA", estado: "resuelta", plazo: null },
      { ...base, id: "l", folio: "LEJOS", solicitadaEn: "2026-12-10T18:00:00" },
      { ...base, id: "v", folio: "VENCIDA", plazo: "vencida", solicitadaEn: "2026-12-04T18:00:00", respuestaVenceEn: "2026-12-24T18:00:00" },
    ];
    pintar(<SolicitudesArcoPanel solicitudes={lista} disponible puedeGestionar respuestaDias={20} ejecucionDias={15} onCambiarEstado={async () => {}} />);
    const texto = caja.textContent!;
    expect(texto.indexOf("VENCIDA")).toBeLessThan(texto.indexOf("LEJOS"));
    expect(texto.indexOf("LEJOS")).toBeLessThan(texto.indexOf("CERRADA"));
    expect(caja.querySelectorAll('[data-testid="pista-plazo"]')).toHaveLength(2);
    expect(caja.querySelectorAll('[data-testid="pista-plazo"][data-vencido]')).toHaveLength(1);
    expect([...caja.querySelectorAll("button")].filter((b) => b.classList.contains("btn-p")).map((b) => b.textContent)).toEqual(["Iniciar"]);
  });
});
