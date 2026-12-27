// @vitest-environment jsdom
// Comportamiento de las piezas del sistema azul: dato desconocido nunca es cero, carga y errores se anuncian, y las gráficas dibujan los
// valores reales. El aspecto no se fija aquí (vive en estilo/piezas.css); el contraste lo cubre tokens-azul.spec.ts.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Activity } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Badge, Button, EstadoCargando, EstadoError, EstadoVacio, KpiTile, StatCard } from "../src/index";
import { Anillo, Barras, BarrasH, Linea, Progreso } from "../src/components/graficas-dibujo";
import { Dona } from "../src/components/graficas";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
function montar(ui: ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

describe("cifras", () => {
  it("StatCard sin dato: guion, el motivo y un nombre accesible; nunca el valor que se le pasó", () => {
    const c = montar(<StatCard icon={Activity} label="Ventas" value="$0.00" sinDato="Falta conectar" delta={{ pct: 5, bueno: true }} />);
    expect(c.querySelector(".kpi-v")!.textContent).toBe("—");
    expect(c.querySelector(".kpi-v")!.getAttribute("aria-label")).toContain("Ventas");
    expect(c.textContent).toContain("Falta conectar");
    expect(c.textContent).not.toMatch(/\$0|5%/);
  });

  it("StatCard cargando: avisa a los lectores y no enseña cifra", () => {
    const c = montar(<StatCard icon={Activity} label="Ventas" value="$10.00" nota="hoy" cargando />);
    expect(c.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(c.querySelector('[role="status"]')).not.toBeNull();
    expect(c.textContent).not.toContain("$10.00");
  });

  it("la variación dice si es buena o mala, no solo si sube; sin base lo dice", () => {
    let c = montar(<StatCard icon={Activity} label="Costo" value="$1" delta={{ pct: 8, bueno: false }} />);
    expect(c.querySelector(".delta")!.getAttribute("data-tono")).toBe("malo");
    expect(c.querySelector(".delta")!.textContent).toBe("↑ 8 %");
    act(() => root!.unmount());
    c = montar(<StatCard icon={Activity} label="Costo" value="$1" delta={null} />);
    expect(c.querySelector(".delta")).toBeNull();
    expect(c.querySelector(".kpi-s")!.textContent).not.toBe("");
  });

  it("KpiTile no medible: guion; un cero real sí se pinta", () => {
    let c = montar(<KpiTile icono={null} etiqueta="Pedidos" valor={null} vacio="sin historia" />);
    expect(c.querySelector('[data-testid="kpi-tile-valor"]')!.textContent).toBe("—");
    act(() => root!.unmount());
    c = montar(<KpiTile icono={null} etiqueta="Pedidos" valor={0} />);
    expect(c.querySelector('[data-testid="kpi-tile-valor"]')!.textContent).toBe("0");
  });
});

describe("estados", () => {
  it("vacío se anuncia como estado y enseña su acción", () => {
    const c = montar(<EstadoVacio titulo="Sin pedidos" mensaje="Aún no hay" accion={<button>Crear</button>} />);
    expect(c.querySelector('[role="status"]')!.textContent).toBe("Sin pedidosAún no hayCrear");
  });

  it("error se anuncia como alerta, reintenta y pliega el texto técnico", () => {
    const reintentar = vi.fn();
    const c = montar(<EstadoError mensaje="HTTP 500 TypeError: x is undefined" onReintentar={reintentar} />);
    expect(c.querySelector('[role="alert"]')!.textContent).not.toContain("TypeError");
    const [btn, detalle] = [...c.querySelectorAll("button")];
    act(() => btn!.click());
    expect(reintentar).toHaveBeenCalledTimes(1);
    act(() => detalle!.click());
    expect(detalle!.getAttribute("aria-expanded")).toBe("true");
    expect(c.textContent).toContain("TypeError");
  });

  it("sin credenciales no ofrece reintentar", () => {
    const c = montar(<EstadoError integracion="Rappi" pendienteCredenciales />);
    expect(c.querySelector("button")).toBeNull();
    expect(c.textContent).toContain("Rappi");
  });

  it.each(["bloque", "pantalla", "tabla", "tarjeta"] as const)("carga «%s»: región ocupada con su nombre", (variante) => {
    const c = montar(<EstadoCargando variante={variante} etiqueta="Cargando pedidos" />);
    expect(c.querySelector('[role="status"]')).not.toBeNull();
    expect(c.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(c.textContent).toContain("Cargando pedidos");
  });

  it("botón en espera: ocupado, deshabilitado y con su texto", () => {
    const clic = vi.fn();
    const c = montar(<Button loading onClick={clic}>Guardar</Button>);
    const b = c.querySelector("button")!;
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.textContent).toContain("Guardar");
    act(() => b.click());
    expect(clic).not.toHaveBeenCalled();
  });

  it("cada tono de insignia conserva su texto (el color nunca es la única señal)", () => {
    for (const variant of ["default", "secondary", "success", "warning", "destructive", "outline"] as const) {
      expect(montar(<Badge variant={variant}>Activa</Badge>).textContent).toBe("Activa");
      act(() => root!.unmount());
    }
  });
});

describe("gráficas", () => {
  it("Barras: una por dato, alto proporcional al máximo y el texto real en cada una", () => {
    const c = montar(<Barras valores={[0, 50, 100]} etiquetas={["L", "M", "X"]} alto={130} aria="Ventas" />);
    const altos = [...c.querySelectorAll("rect")].map((r) => Number(r.getAttribute("height")));
    expect(altos).toEqual([1, 50, 100]);
    expect([...c.querySelectorAll("title")].map((t) => t.textContent)).toEqual(["L: 0", "M: 50", "X: 100"]);
    expect(c.querySelector('svg[role="img"]')!.getAttribute("aria-label")).toBe("Ventas");
  });

  it("Linea: un punto no revienta, y la comparativa solo se dibuja con más de uno", () => {
    let c = montar(<Linea valores={[5]} etiquetas={["hoy"]} comparativa={[3]} />);
    expect(c.querySelectorAll("circle")).toHaveLength(1);
    expect(c.querySelector(".ln2")).toBeNull();
    expect(c.innerHTML).not.toContain("NaN");
    act(() => root!.unmount());
    c = montar(<Linea valores={[1, 2, 3]} comparativa={[1, 1, 1]} />);
    expect(c.querySelector(".ln2")).not.toBeNull();
  });

  it("BarrasH: la mayor ocupa todo y las demás su proporción real", () => {
    const c = montar(<BarrasH filas={[{ etiqueta: "A", valor: 80 }, { etiqueta: "B", valor: 20 }, { etiqueta: "C", valor: 0 }]} />);
    expect([...c.querySelectorAll<HTMLElement>(".hb-t i")].map((i) => i.style.width)).toEqual(["100%", "25%", "0%"]);
  });

  it("Anillo: los porcentajes son los reales", () => {
    const c = montar(<Anillo partes={[{ etiqueta: "A", valor: 3 }, { etiqueta: "B", valor: 1 }]} />);
    expect([...c.querySelectorAll("title")].map((t) => t.textContent)).toEqual(["A: 3 (75 %)", "B: 1 (25 %)"]);
  });

  it("Dona sin datos lo dice en vez de dibujar un anillo vacío", () => {
    const c = montar(<Dona segmentos={[]} sinDatos="Nada que mostrar" />);
    expect(c.textContent).toContain("Nada que mostrar");
    expect(c.querySelector("circle")).toBeNull();
  });

  it("Progreso se acota a 0-100 y es legible para lectores", () => {
    const c = montar(<Progreso valor={140} etiqueta="Meta" />);
    expect(c.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("100");
  });
});
