// @vitest-environment jsdom
//
// ds3: encabezado del shell, PageHeader y barra de alcance. La barra del diseno actual sigue sin botones propios; PageHeader suma
// eyebrow y la guia de lectura «¿Cómo leer esto?» solo cuando se pasan.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { CalendarCheck } from "lucide-react";
import { BarraAlcance, BarraAlcanceEspaciador, BotonFiltros, ChipFiltro, PageHeader, VerticalShell } from "@atiende/ui";
import { click, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

let rendered: RenderedComponent | undefined;

beforeEach(() => {
  installMatchMediaStub();
  installMemoryLocalStorage();
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  document.body.innerHTML = "";
});

function renderShell(): RenderedComponent {
  return renderComponent(
    <MemoryRouter initialEntries={["/v/demo/agenda"]}>
      <VerticalShell
        vertical="demo"
        sections={[{ title: "Agenda", siempreAbierto: true, items: [{ to: "/v/demo/agenda", label: "Agenda", icon: CalendarCheck }] }]}
        mobileItems={[]}
        user={{ email: "a@b.mx" }}
        onLogout={() => {}}
        header={{ icon: <span />, title: "Demo" }}
      >
        <p>contenido</p>
      </VerticalShell>
    </MemoryRouter>,
  );
}

const q = (sel: string) => rendered!.container.querySelector<HTMLElement>(sel);

describe("ds3 — encabezado del shell", () => {
  it("la zona del encabezado envuelve la barra del diseno actual, que sigue sin botones propios", () => {
    rendered = renderShell();
    expect(q('[data-testid="barra-pagina"]')!.closest(".ds3-cabecera-zona")).not.toBeNull();
    expect(q('[data-testid="barra-pagina"]')!.querySelector("a, button")).toBeNull();
    expect(q('[data-testid="barra-pagina"]')!.classList.contains("ds3-cabecera")).toBe(true);
    expect(q(".ds3-cabecera-titulo [data-testid='barra-pagina-titulo']")!.textContent).toBe("Agenda");
    expect(q('[data-testid="barra-guia"]')).toBeNull();
    expect(q('[data-testid="movil-guia"]')).toBeNull();
  });
});

describe("ds3 — PageHeader", () => {
  it("sin eyebrow ni guia el arbol es el de siempre (un h1, descripcion y acciones)", () => {
    rendered = renderComponent(
      <MemoryRouter>
        <PageHeader titulo="Reservas" descripcion="Todas las reservas" acciones={<button type="button">Nueva</button>} />
      </MemoryRouter>,
    );
    expect(rendered.container.querySelectorAll("h1")).toHaveLength(1);
    expect(q(".ds3-encabezado-eyebrow")).toBeNull();
    expect(q(".ds3-encabezado-guia")).toBeNull();
    expect(q(".ds3-encabezado-descripcion")!.textContent).toBe("Todas las reservas");
    expect(q(".ds3-encabezado-acciones button")!.textContent).toBe("Nueva");
  });

  it("con eyebrow lo pinta sobre el h1; con guia, «¿Cómo leer esto?» abre un popover de 340 con las viñetas", () => {
    rendered = renderComponent(
      <MemoryRouter>
        <PageHeader eyebrow="Ficha del cliente" titulo="Ana" descripcion="Historial" guia={["Las cifras son del mes en curso.", "Estimado = sin ticket."]} />
      </MemoryRouter>,
    );
    const eyebrow = q(".ds3-encabezado-eyebrow")!;
    expect(eyebrow.textContent).toBe("Ficha del cliente");
    expect(eyebrow.compareDocumentPosition(q("h1")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const boton = q(".ds3-encabezado-guia")!;
    expect(boton.textContent).toBe("¿Cómo leer esto?");
    act(() => {
      boton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    click(boton);
    const panel = document.body.querySelector<HTMLElement>(".ds3-popover-guia");
    expect(panel).not.toBeNull();
    expect(panel!.className).toContain("w-[340px]");
    expect([...panel!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Las cifras son del mes en curso.", "Estimado = sin ticket."]);
  });
});

describe("ds3 — barra de alcance", () => {
  it("una fila con nombre accesible, filtros con conteo, chips quitables y espaciador", () => {
    const quitar = vi.fn();
    const abrir = vi.fn();
    rendered = renderComponent(
      <BarraAlcance>
        <BotonFiltros activos={2} onClick={abrir} />
        <ChipFiltro etiqueta="Sucursal: Centro" onQuitar={quitar} />
        <BarraAlcanceEspaciador />
        <span>Actualizado hoy</span>
      </BarraAlcance>,
    );
    const barra = q('[role="group"][aria-label="Alcance y filtros"]')!;
    expect(barra.className).toContain("whitespace-nowrap");
    expect(barra.className).toContain("overflow-x-auto");
    const filtros = q(".ds3-alcance-filtros")!;
    expect(filtros.textContent).toBe("Filtros (2)");
    click(filtros);
    expect(abrir).toHaveBeenCalledTimes(1);
    click(q('button[aria-label="Quitar filtro Sucursal: Centro"]')!);
    expect(quitar).toHaveBeenCalledTimes(1);
    expect(q(".ds3-alcance-espaciador")).not.toBeNull();
  });

  it("sin filtros activos el boton dice solo «Filtros»", () => {
    rendered = renderComponent(<BotonFiltros />);
    expect(q(".ds3-alcance-filtros")!.textContent).toBe("Filtros");
  });
});
