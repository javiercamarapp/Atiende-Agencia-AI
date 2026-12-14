// @vitest-environment jsdom
//
// F-01 del informe de diseno-ux: SuperAdminShell no tenia MobileHeader ni
// BottomNav, asi que en movil el back office de plataforma no ofrecia ni
// navegacion ni cerrar sesion (la campana y el chat viven en el pie / "Mas", no en el encabezado). Mismo patron que los specs de nav
// movil de las verticales.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SuperAdminShell } from "../src/superadmin/SuperAdminShell.tsx";
import { MOVIL_SUPERADMIN, PAGINAS_SUPERADMIN } from "../src/superadmin/rutas.ts";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";
import { afirmarCampanaMovil } from "./test-utils/menu-cuenta-movil.ts";

vi.mock("../src/lib/useNotifications.ts", () => ({
  useNotifications: () => ({ items: [], unreadCount: 0, loading: false, refetch: () => {}, onMarkRead: () => {}, onMarkAllRead: () => {} }),
}));

// El banner sondea /superadmin/impersonacion/activa con un setInterval propio: no es lo que se prueba aqui.
vi.mock("../src/superadmin/components/ImpersonacionBanner.tsx", () => ({ ImpersonacionBanner: () => null }));

const SESSION = { token: "tok", refreshToken: "reftok", email: "root@example.com", fullName: "Root" };

let rendered: RenderedComponent | undefined;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

async function renderShell(onRequireLogin: () => void = () => {}, ruta = "/superadmin"): Promise<RenderedComponent> {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem("atiende.superadmin.session", JSON.stringify(SESSION));
  const result = renderComponent(
    <MemoryRouter initialEntries={[ruta]}>
      <SuperAdminShell apiBaseUrl="https://api.test" onRequireLogin={onRequireLogin}>
        {() => <div>child</div>}
      </SuperAdminShell>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
  return result;
}

describe("SuperAdminShell — nav móvil", () => {
  it("agrega MobileHeader y BottomNav con los destinos diarios + «Más»; barra superior y BarraPagina quedan solo para escritorio", async () => {
    rendered = await renderShell();
    const root = rendered.container;
    // Rediseño estilo Skipper: en escritorio la barra superior sustituye al Sidebar.
    expect(root.querySelector('aside[aria-label="Navegación principal"]')).toBeNull();
    expect(root.querySelector('[data-testid="barra-grupos"]')!.className).toContain("md:grid");
    const headers = [...root.querySelectorAll("header")];
    expect(headers.some((h) => h.className.includes("md:hidden") && h.textContent?.includes("atiende"))).toBe(true);
    // La cabecera de escritorio vive dentro de un contenedor `hidden md:block` (VerticalShell).
    const desktop = headers.find((h) => h.textContent?.includes("Consola de Atiende"))!;
    expect(desktop.closest(".hidden")?.className).toContain("md:block");
    expect([...root.querySelectorAll('nav[aria-label="Navegación móvil"] a')].map((a) => a.getAttribute("href"))).toEqual(MOVIL_SUPERADMIN.map((r) => r.to));
    const lugares = [...root.querySelectorAll('nav[aria-label="Navegación móvil"] > ul > li')].filter((li) => !(li as HTMLLIElement).hidden);
    expect(lugares.map((li) => li.textContent?.trim())).toEqual(["Resumen", "Cuentas", "Operación", "Más"]);
  });

  it("el item raíz «Resumen» solo queda activo en /superadmin (no en cada pantalla hija)", async () => {
    rendered = await renderShell(() => {}, "/superadmin/operacion");
    const activos = [...rendered.container.querySelectorAll('[data-testid="barra-grupos"] a.ds3-grupo-btn[aria-current="page"]')].map((a) => a.getAttribute("href"));
    expect(activos).toEqual(["/superadmin/operacion"]);
  });

  it("un solo <main> con skip link (VerticalShell) y el contenido de la página dentro de él", async () => {
    rendered = await renderShell();
    const root = rendered.container;
    const mains = root.querySelectorAll("main");
    expect(mains).toHaveLength(1);
    expect(mains[0]!.id).toBe("contenido-principal");
    expect(mains[0]!.textContent).toContain("child");
    expect(root.querySelector('a[href="#contenido-principal"]')).not.toBeNull();
  });

  it("la barra superior es el mapa de rutas: siete páginas en línea sin grupos, campana con su ruta (Notificaciones ya no se repite en el menú) y el menú de cuenta con nombre y rol", async () => {
    rendered = await renderShell();
    const root = rendered.container;
    const barra = root.querySelector('[data-testid="barra-grupos"]')!;
    expect(barra.querySelectorAll("button.ds3-grupo-btn")).toHaveLength(0);
    expect([...barra.querySelectorAll("a.ds3-grupo-btn")].map((a) => a.textContent?.trim())).toEqual(PAGINAS_SUPERADMIN.map((r) => r.label));
    expect(barra.querySelector('a[data-testid="barra-campana"]')!.getAttribute("href")).toBe("/superadmin/notificaciones");
    click(barra.querySelector<HTMLButtonElement>("button.ds3-circulo-avatar")!);
    const menu = document.body.querySelector(".ds3-cuenta-menu")!;
    expect(menu.querySelector(".ds3-cuenta-nombre b")!.textContent).toBe("Root");
    expect(menu.querySelector(".ds3-cuenta-nombre small")!.textContent).toBe("Superadmin");
  });

  it("«Más» abre las siete páginas más Notificaciones: sin entradas fantasma ni rutas retiradas", async () => {
    rendered = await renderShell();
    const nav = rendered.container.querySelector('nav[aria-label="Navegación móvil"]')!;
    click([...nav.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Más")!);
    const hrefs = [...document.body.querySelectorAll('[role="dialog"] a')].map((a) => a.getAttribute("href"));
    expect(new Set(hrefs)).toEqual(new Set([...PAGINAS_SUPERADMIN.map((r) => r.to), "/superadmin/notificaciones"]));
    expect(hrefs).toHaveLength(PAGINAS_SUPERADMIN.length + 1);
    for (const retirada of ["/superadmin/copiloto", "/superadmin/acciones", "/superadmin/zona-cfo", "/superadmin/ejecutivo", "/superadmin/break-glass"]) {
      expect(hrefs, retirada).not.toContain(retirada);
    }
  });

  it("el encabezado móvil lleva la campana (decisión de Omar 7-nov-2026) y no el chat; cerrar sesión sigue en el menú de cuenta y Notificaciones en 'Más'", async () => {
    const onRequireLogin = vi.fn();
    rendered = await renderShell(onRequireLogin);
    const mobileHeader = [...rendered.container.querySelectorAll("header")].find((h) => h.className.includes("md:hidden"))!;
    expect(afirmarCampanaMovil(mobileHeader).getAttribute("href")).toBe("/superadmin/notificaciones");
    expect(mobileHeader.textContent).not.toContain("Pregúntale a tus datos");
    click(mobileHeader.querySelector('button[aria-label="Abrir menú de cuenta"]')!);
    const hoja = document.body.querySelector('[role="dialog"]')!;
    expect(hoja.textContent).not.toContain("Pregúntale a tus datos");
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => {
      click([...hoja.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cerrar sesión")!);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://api.test/auth/logout");
    expect(window.localStorage.getItem("atiende.superadmin.session")).toBeNull();
    expect(onRequireLogin).toHaveBeenCalled();
  });
});
