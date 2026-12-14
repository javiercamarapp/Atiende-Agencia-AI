// @vitest-environment jsdom
//
// El menu del superadmin sale de UN mapa de rutas plano (`superadmin/rutas.ts`): siete paginas, sin grupos. Estas pruebas fijan
// el orden, la unicidad, que cada entrada tenga pagina real, que las rutas viejas redirijan a una que existe y que el sidebar
// renderizado ES el mapa (no una lista paralela).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SuperAdminShell } from "../src/superadmin/SuperAdminShell.tsx";
import { MOVIL_SUPERADMIN, PAGINAS_SUPERADMIN, PARTE_DIARIO, REDIRECCIONES_SUPERADMIN, RUTAS_SIN_MENU } from "../src/superadmin/rutas.ts";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

vi.mock("../src/lib/useNotifications.ts", () => ({
  useNotifications: () => ({ items: [], unreadCount: 0, loading: false, refetch: () => {}, onMarkRead: () => {}, onMarkAllRead: () => {} }),
}));
vi.mock("../src/superadmin/components/ImpersonacionBanner.tsx", () => ({ ImpersonacionBanner: () => null }));

const aqui = dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(join(aqui, "../src/App.tsx"), "utf8");
const SESSION = { token: "tok", refreshToken: "reftok", email: "root@example.com", fullName: "Ana Root" };

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

async function renderShell(ruta: string, sesion: object = SESSION): Promise<RenderedComponent> {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem("atiende.superadmin.session", JSON.stringify(sesion));
  const result = renderComponent(
    <MemoryRouter initialEntries={[ruta]}>
      <SuperAdminShell apiBaseUrl="https://api.test" onRequireLogin={() => {}}>
        {() => <div>child</div>}
      </SuperAdminShell>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
  return result;
}

const MENU = [
  ["/superadmin", "Resumen"],
  ["/superadmin/organizaciones", "Cuentas"],
  ["/superadmin/agentes", "Agentes"],
  ["/superadmin/costos-facturacion", "Consumo y costos"],
  ["/superadmin/operacion", "Operación"],
  ["/superadmin/seguridad", "Seguridad"],
  ["/superadmin/privacidad", "Privacidad"],
];

describe("mapa de rutas del superadmin (rutas.ts)", () => {
  it("son exactamente siete paginas planas, en este orden, sin duplicados", () => {
    expect(PAGINAS_SUPERADMIN.map((r) => [r.to, r.label])).toEqual(MENU);
    expect(new Set(PAGINAS_SUPERADMIN.map((r) => r.to)).size).toBe(7);
  });

  it("toda ruta del menu y de la barra movil tiene una <Route> real en App.tsx", () => {
    for (const ruta of new Set([...PAGINAS_SUPERADMIN, ...MOVIL_SUPERADMIN].map((r) => r.to))) expect(appSrc, ruta).toContain(`path="${ruta}"`);
  });

  it("las paginas retiradas ya no tienen Route propia en App.tsx", () => {
    const retiradas = [
      "/superadmin/copiloto", "/superadmin/agente-extractor", "/superadmin/agente-conciliacion", "/superadmin/acciones", "/superadmin/cerebro",
      "/superadmin/mapa-prospectos", "/superadmin/prospectos", "/superadmin/ejecutivo", "/superadmin/cfo", "/superadmin/zona-cfo",
    ];
    for (const ruta of retiradas) expect(appSrc, ruta).not.toContain(`path="${ruta}"`);
  });

  it("las rutas viejas redirigen a una de las siete paginas (la consulta `?tab=` solo elige la pestana)", () => {
    const paginas = PAGINAS_SUPERADMIN.map((r) => r.to);
    for (const [desde, hacia] of Object.entries(REDIRECCIONES_SUPERADMIN)) {
      expect(desde).not.toBe(hacia);
      expect(paginas, desde).toContain(hacia.split("?")[0]);
      expect(appSrc, desde).not.toContain(`path="${desde}"`);
    }
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/gestion-organizaciones"]).toBe("/superadmin/organizaciones?tab=gestion");
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/impersonacion"]).toBe("/superadmin/organizaciones?tab=entradas");
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/model-ops"]).toBe("/superadmin/agentes?tab=modelos");
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/planes"]).toBe("/superadmin/costos-facturacion?tab=planes");
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/interruptores"]).toBe("/superadmin/operacion?tab=interruptores");
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/auditoria-denegaciones"]).toBe("/superadmin/seguridad?tab=denegaciones");
    expect(REDIRECCIONES_SUPERADMIN["/superadmin/supresion"]).toBe("/superadmin/privacidad?tab=supresion");
  });

  it("el parte diario vive en /superadmin/parte-diario con Route real y SIN item de menu ni barra movil", () => {
    expect(PARTE_DIARIO).toBe("/superadmin/parte-diario");
    expect(RUTAS_SIN_MENU).toContain(PARTE_DIARIO);
    for (const ruta of RUTAS_SIN_MENU) expect(appSrc, ruta).toContain(`path="${ruta}"`);
    const pintadas = new Set([...PAGINAS_SUPERADMIN, ...MOVIL_SUPERADMIN].map((r) => r.to));
    expect(pintadas.has(PARTE_DIARIO)).toBe(false);
    expect(appSrc).toContain("<SuperAdminConsolaResumenPage {...ctx} />");
  });

  it("nada de las entradas del menu anterior da 404: cada ruta vieja sigue en el mapa o redirige", () => {
    const viejas = [
      "/superadmin/gestion-organizaciones", "/superadmin/interruptores", "/superadmin/seguridad", "/superadmin/salud", "/superadmin/acciones",
      "/superadmin/prospectos", "/superadmin/gasto-api", "/superadmin/zona-cfo", "/superadmin/privacidad", "/superadmin/cfo", "/superadmin/pyl",
      "/superadmin/costos-margen", "/superadmin/planes", "/superadmin/contratos", "/superadmin/facturacion", "/superadmin/break-glass",
      "/superadmin/impersonacion", "/superadmin/auditoria-denegaciones", "/superadmin/integraciones", "/superadmin/paneles", "/superadmin/resumen",
      "/superadmin/copiloto", "/superadmin/agente-whatsapp", "/superadmin/model-ops", "/superadmin/consumo-ia", "/superadmin/supresion",
      "/superadmin/agente-extractor", "/superadmin/agente-conciliacion", "/superadmin/cerebro", "/superadmin/mapa-prospectos", "/superadmin/ejecutivo",
    ];
    const vivas = new Set([...PAGINAS_SUPERADMIN.map((r) => r.to), ...Object.keys(REDIRECCIONES_SUPERADMIN)]);
    for (const v of viejas) expect(vivas.has(v), v).toBe(true);
  });
});

describe("barra superior del superadmin (SuperAdminShell)", () => {
  // Rediseño estilo Skipper: una sola seccion => los siete destinos van en linea como enlaces directos (sin menus ni acordeon).
  const barra = (root: HTMLElement) => root.querySelector('[data-testid="barra-grupos"]')!;
  it("pinta las siete paginas planas, sin menus de grupo", async () => {
    rendered = await renderShell("/superadmin/operacion");
    expect(barra(rendered.container).querySelectorAll("button.ds3-grupo-btn")).toHaveLength(0);
    const enlaces = [...barra(rendered.container).querySelectorAll("a.ds3-grupo-btn")].map((a) => [a.getAttribute("href"), a.textContent?.trim()]);
    expect(enlaces).toEqual(MENU);
  });

  it("fuera del menu solo esta la campana de Notificaciones (Costos de IA es la pagina Consumo y costos del menu)", async () => {
    rendered = await renderShell("/superadmin");
    const b = barra(rendered.container);
    const navHrefs = new Set([...b.querySelectorAll("a.ds3-grupo-btn")].map((a) => a.getAttribute("href")));
    const fuera = [...b.querySelectorAll("a")].map((a) => a.getAttribute("href")).filter((h) => !navHrefs.has(h));
    expect(fuera).toEqual(["/superadmin/notificaciones"]);
  });

  it("el menu de cuenta muestra el nombre (no el correo) y SUPERADMIN; sin nombre cae al correo", async () => {
    rendered = await renderShell("/superadmin");
    click(barra(rendered.container).querySelector<HTMLButtonElement>("button.ds3-circulo-avatar")!);
    let menu = document.body.querySelector(".ds3-cuenta-menu")!;
    expect(menu.textContent).toContain("Ana Root");
    expect(menu.textContent).not.toContain("root@example.com");
    expect(menu.textContent?.toLowerCase()).toContain("superadmin");
    rendered.unmount();
    rendered = await renderShell("/superadmin", { token: "tok", refreshToken: "reftok", email: "root@example.com" });
    click(barra(rendered.container).querySelector<HTMLButtonElement>("button.ds3-circulo-avatar")!);
    menu = document.body.querySelector(".ds3-cuenta-menu")!;
    expect(menu.textContent).toContain("root@example.com");
  });
});

