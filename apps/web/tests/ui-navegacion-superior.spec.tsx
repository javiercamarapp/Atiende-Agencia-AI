// @vitest-environment jsdom
//
// Rediseño estilo Skipper (14-dic-2026): VerticalShell disposicion="superior". Se prueba que (1) la barra de grupos sustituye al
// Sidebar con las MISMAS sections (rutas intactas) y marca el grupo y la pagina actual, (2) el riel trae Buscar, Pregúntale y las
// acciones rapidas, y el medidor SOLO con dato, (3) Ctrl K abre el buscador, que filtra pantallas sin acentos y consulta el servidor
// con espera y mensajes honestos (no disponible / error), y (4) la disposicion lateral no cambia.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ChefHat, ClipboardList, Package, Settings, Users } from "lucide-react";
import { BUSCAR_ESPERA_MS, VerticalShell, filtrarPantallas, seccionActiva, sinAcentos, type RespuestaBusquedaRemota, type SidebarSection } from "@atiende/ui";
import { renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

const SECCIONES: SidebarSection[] = [
  { title: "Operación", items: [{ to: "/r/demo/pedidos", label: "Pedidos", icon: ClipboardList }, { to: "/r/demo/cola", label: "Cola de cocina", icon: ChefHat }] },
  { title: "Menú y clientes", items: [{ to: "/r/demo/productos", label: "Menú", icon: Package }, { to: "/r/demo/clientes", label: "Clientes", icon: Users }] },
  { title: "Ajustes", items: [{ to: "/r/demo/configuracion", label: "Configuración", icon: Settings }] },
];

let rendered: RenderedComponent | undefined;
beforeEach(() => {
  installMatchMediaStub();
  installMemoryLocalStorage();
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.useRealTimers();
});

function renderShell(o: { ruta?: string; disposicion?: "lateral" | "superior"; medidor?: { valor: number; etiqueta: string; texto: string } | null; buscarRemoto?: (q: string, s: AbortSignal) => Promise<RespuestaBusquedaRemota> } = {}) {
  rendered = renderComponent(
    <MemoryRouter initialEntries={[o.ruta ?? "/r/demo/pedidos"]}>
      <VerticalShell
        vertical="restaurantes"
        sections={SECCIONES}
        mobileItems={[]}
        user={{ email: "duena@example.test", nombre: "Dueña Demo", rol: "owner" }}
        onLogout={() => {}}
        header={{ icon: <span />, title: "Consola" }}
        disposicion={o.disposicion ?? "superior"}
        preguntarHref="/r/demo/copiloto"
        accionesRapidas={[{ id: "nuevo", titulo: "Nuevo pedido", icono: ClipboardList, to: "/r/demo/nuevo" }]}
        medidor={o.medidor}
        buscarRemoto={o.buscarRemoto}
      >
        <h1>Pagina</h1>
      </VerticalShell>
    </MemoryRouter>,
  );
  return rendered;
}

const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
async function teclearCtrlK() {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
}
async function escribir(campo: HTMLInputElement, valor: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("funciones puras", () => {
  it("sinAcentos y filtrarPantallas: «menu» encuentra «Menú», tambien por el nombre del grupo, sin duplicar rutas", () => {
    expect(sinAcentos("  Menú Ñandú ")).toBe("menu nandu");
    expect(filtrarPantallas(SECCIONES, "menu").map((r) => r.titulo)).toEqual(["Menú", "Clientes"]);
    expect(filtrarPantallas(SECCIONES, "cocina").map((r) => r.to)).toEqual(["/r/demo/cola"]);
    expect(filtrarPantallas([...SECCIONES, SECCIONES[0]!], "").length).toBe(5);
  });
  it("seccionActiva: el prefijo mas largo gana y fuera del menu es null", () => {
    expect(seccionActiva(SECCIONES, "/r/demo/clientes/abc")).toEqual({ seccion: 1, to: "/r/demo/clientes" });
    expect(seccionActiva(SECCIONES, "/r/demo/otra")).toBeNull();
  });
});

describe("VerticalShell disposicion=superior", () => {
  it("barra de grupos en lugar del Sidebar, con el grupo actual marcado; riel con Buscar, Pregúntale y acciones", () => {
    const { container } = renderShell();
    expect(container.querySelector('[data-testid="barra-grupos"]')).not.toBeNull();
    expect(container.querySelector(".ds3-shell-lateral")).toBeNull();
    const raiz = container.querySelector(".ds3-shell")!;
    expect(raiz.getAttribute("data-disposicion")).toBe("superior");
    const grupos = Array.from(container.querySelectorAll(".ds3-grupo-btn"));
    expect(grupos.map(texto)).toEqual(["Operación", "Menú y clientes", "Ajustes"]);
    expect(grupos.filter((g) => g.hasAttribute("data-activo")).map(texto)).toEqual(["Operación"]);
    const riel = container.querySelector('[data-testid="riel-acciones"]')!;
    expect(Array.from(riel.querySelectorAll(".ds3-riel-etq")).map(texto)).toEqual(["Buscar · Ctrl K", "Pregúntale", "Nuevo pedido"]);
    expect(riel.querySelector('a[href="/r/demo/copiloto"]')).not.toBeNull();
    expect(riel.querySelector('[data-testid="riel-medidor"]')).toBeNull();
  });

  it("el medidor solo aparece con dato real y su nombre accesible lo dice", () => {
    const { container } = renderShell({ medidor: { valor: 0.67, etiqueta: "Carga de cocina: 6 de 9", texto: "67 %" } });
    const medidor = container.querySelector('[data-testid="riel-medidor"]')!;
    expect(medidor.getAttribute("aria-label")).toBe("Carga de cocina: 6 de 9");
    expect(medidor.querySelector(".ds3-anillo-avance")?.getAttribute("stroke-dasharray")).toBe("67 100");
  });

  it("hover y clic no se pelean: el clic tras abrir por hover deja el menu abierto y Escape no lo reabre el reloj", async () => {
    vi.useFakeTimers();
    try {
      const { container } = renderShell();
      const boton = container.querySelector<HTMLButtonElement>("button.ds3-grupo-btn")!;
      const puntero = (tipo: string) => {
        const e = new MouseEvent(tipo, { bubbles: true, relatedTarget: document.body });
        Object.defineProperty(e, "pointerType", { value: "mouse" });
        boton.dispatchEvent(e);
      };
      const abiertos = () => document.body.querySelectorAll('.ds3-grupo-menu[data-state="open"]').length;
      await act(async () => {
        puntero("pointerover");
        vi.advanceTimersByTime(100);
      });
      expect(abiertos(), "abre por hover").toBe(1);
      await act(async () => boton.click());
      expect(abiertos(), "el clic no cierra lo que abrio el hover").toBe(1);
      // Clic + Escape antes de que venza el reloj de hover: el reloj no reabre el menu.
      await act(async () => {
        boton.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      await act(async () => {
        puntero("pointerover");
        boton.click();
        vi.advanceTimersByTime(10);
      });
      await act(async () => {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        vi.advanceTimersByTime(200);
      });
      expect(abiertos(), "Escape cierra y el reloj pendiente no lo reabre").toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Ctrl K abre el buscador; filtra pantallas sin acentos y pide al servidor tras la espera", async () => {
    vi.useFakeTimers();
    const buscar = vi.fn(async (_q: string, _s: AbortSignal): Promise<RespuestaBusquedaRemota> => ({
      estado: "ok",
      grupos: { clientes: [{ id: "c1", titulo: "Cliente Uno", detalle: "3 pedidos", to: "/r/demo/clientes/c1" }] },
    }));
    renderShell({ buscarRemoto: buscar });
    await teclearCtrlK();
    const campo = document.querySelector<HTMLInputElement>('[data-testid="buscador-campo"]')!;
    expect(campo).not.toBeNull();
    await escribir(campo, "clie");
    expect(texto(document.querySelector('[data-testid="buscador-resultados"]'))).toContain("Clientes");
    expect(buscar).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(BUSCAR_ESPERA_MS);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(buscar.mock.calls[0]![0]).toBe("clie");
    expect(document.querySelector('a[href="/r/demo/clientes/c1"]')).not.toBeNull();
  });

  it("si el servidor dice que la busqueda no esta disponible, se dice tal cual y las pantallas siguen", async () => {
    vi.useFakeTimers();
    renderShell({ buscarRemoto: async () => ({ estado: "no_disponible" }) });
    await teclearCtrlK();
    await escribir(document.querySelector<HTMLInputElement>('[data-testid="buscador-campo"]')!, "pedidos");
    await act(async () => {
      vi.advanceTimersByTime(BUSCAR_ESPERA_MS);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const resultados = texto(document.querySelector('[data-testid="buscador-resultados"]'));
    expect(resultados).toContain("no está disponible aún");
    expect(document.querySelector('a[href="/r/demo/pedidos"]')).not.toBeNull();
  });

  it("una sola seccion (superadmin): sus destinos van en linea como enlaces directos, sin menu de un solo grupo", () => {
    rendered = renderComponent(
      <MemoryRouter initialEntries={["/sa/cuentas/x"]}>
        <VerticalShell
          vertical="superadmin"
          sections={[{ title: "Resumen", items: [{ to: "/sa", label: "Resumen", icon: Package, end: true }, { to: "/sa/cuentas", label: "Cuentas", icon: Users }] }]}
          mobileItems={[]}
          user={{ email: "sa@example.test", nombre: "SA", rol: "superadmin" }}
          onLogout={() => {}}
          header={{ icon: <span />, title: "Consola" }}
          disposicion="superior"
        >
          <h1>Pagina</h1>
        </VerticalShell>
      </MemoryRouter>,
    );
    const barra = rendered.container.querySelector('[data-testid="barra-grupos"]')!;
    const enlaces = [...barra.querySelectorAll<HTMLAnchorElement>("a.ds3-grupo-btn")];
    expect(enlaces.map((a) => a.getAttribute("href"))).toEqual(["/sa", "/sa/cuentas"]);
    expect(enlaces[1]!.getAttribute("aria-current")).toBe("page");
    expect(barra.querySelector("button.ds3-grupo-btn")).toBeNull();
  });

  it("disposicion lateral (por omision): Sidebar y sin barra de grupos ni riel", () => {
    const { container } = renderShell({ disposicion: "lateral" });
    expect(container.querySelector('[data-testid="barra-grupos"]')).toBeNull();
    expect(container.querySelector('[data-testid="riel-acciones"]')).toBeNull();
    expect(container.querySelector(".ds3-shell-lateral")).not.toBeNull();
  });
});
