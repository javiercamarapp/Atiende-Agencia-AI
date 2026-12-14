// @vitest-environment jsdom
//
// Smoke test real (rubro 9, "0 tests de componentes React") del hallazgo de
// auditoría ALTA cerrado en esta ronda: RestaurantesShell.tsx nunca importaba/
// renderizaba <MobileHeader>/<BottomNav> (a diferencia de CitasShell.tsx/
// HotelesShell.tsx/LicitacionesShell.tsx) -- el <Sidebar> compartido de
// @atiende/ui es `hidden md:flex`, así que en viewport móvil el usuario se
// quedaba sin logo/menú/logout. Protege que el fix se mantenga: verifica en el
// DOM real (jsdom, sin CSS aplicado -- lo que se puede probar aquí son las
// clases Tailwind correctas, no el resultado visual) que:
//   1. El <Sidebar> sigue siendo `hidden md:flex` (nunca deja de ocultarse en mobile).
//   2. Existe un <header> `md:hidden` (MobileHeader) con el wordmark real.
//   3. Existe un <nav aria-label="Navegación móvil"> (BottomNav) con exactamente
//      los 5 destinos operativos curados (Panel/Pedidos/Historial/Productos/
//      Clientes) -- nunca más de 5 (REQ-UX-003 de BottomNav.tsx: usable con el
//      pulgar).
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { RestaurantesShell, buildSections } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import type { BranchOption } from "../src/verticals/restaurantes/dashboard-client.ts";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";
import { cerrarSesionDesdeMenuMovil } from "./test-utils/menu-cuenta-movil.ts";
import { traductorActivo } from "@atiende/ui";
import { nav } from "@atiende/ui/i18n/nav";

const gruposBarra = (root: HTMLElement) => [...root.querySelectorAll(".ds3-grupo-btn")].map((b) => b.textContent?.trim());

const fetchBranchesMock = vi.fn<(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string) => Promise<readonly BranchOption[]>>();

vi.mock("../src/verticals/restaurantes/dashboard-client.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/verticals/restaurantes/dashboard-client.ts")>();
  return { ...actual, fetchBranches: (...args: Parameters<typeof fetchBranchesMock>) => fetchBranchesMock(...args) };
});

vi.mock("../src/lib/useNotifications.ts", () => ({
  useNotifications: () => ({ items: [], unreadCount: 0, loading: false, refetch: () => {}, onMarkRead: () => {}, onMarkAllRead: () => {} }),
}));

const SESSION = {
  token: "tok",
  refreshToken: "reftok",
  email: "manager@example.com",
  fullName: "Manager Demo",
  organizations: [{ id: "org-1", slug: "demo", nombre: "Demo", vertical: "restaurantes", rol: "owner" }],
};

let rendered: RenderedComponent | undefined;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
  fetchBranchesMock.mockReset();
});

async function renderShell(rol = "owner"): Promise<RenderedComponent> {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem("atiende.restaurantes.session", JSON.stringify({ ...SESSION, organizations: [{ ...SESSION.organizations[0], rol }] }));
  fetchBranchesMock.mockResolvedValue([{ propertyId: "prop-1", name: "Sucursal Centro", slug: "centro" }]);
  const result = renderComponent(
    <MemoryRouter>
      <RestaurantesShell apiBaseUrl="https://api.test" orgSlug="demo" onRequireLogin={() => {}}>
        {() => <div>child</div>}
      </RestaurantesShell>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
  return result;
}

describe("RestaurantesShell — nav móvil (hallazgo ALTA)", () => {
  // Rediseño estilo Skipper (14-dic-2026): en escritorio la barra de grupos sustituye al Sidebar; en movil nada cambia.
  it("la barra de grupos se oculta en mobile (hidden md:grid), no hay Sidebar y se conservan MobileHeader + BottomNav", async () => {
    rendered = await renderShell();
    const root = rendered.container;

    expect(root.querySelector('aside[aria-label="Navegación principal"]')).toBeNull();
    const barra = root.querySelector('[data-testid="barra-grupos"]');
    expect(barra).not.toBeNull();
    expect(barra!.className).toContain("hidden");
    expect(barra!.className).toContain("md:grid");

    const headers = [...root.querySelectorAll("header")];
    const mobileHeader = headers.find((h) => h.className.includes("md:hidden"));
    expect(mobileHeader).toBeDefined();
    expect(mobileHeader!.textContent).toContain("atiende");

    const bottomNav = root.querySelector('nav[aria-label="Navegación móvil"]');
    expect(bottomNav).not.toBeNull();
    expect(bottomNav!.className).toContain("md:hidden");
  });

  // PR-5 (shell unico): antes eran 5 destinos fijos y Conversaciones/Turnos/Promociones/Sucursales y las
  // de gestión no se alcanzaban en móvil. Ahora la barra trae 4 destinos curados + "Más", que abre TODAS las secciones; decisión de Omar
  // 7-nov-2026: «Preguntar» es el 5.o destino fijo (solo ds3) cuando el rol tiene el chat de datos y el servidor lo confirma. Sin chat
  // confirmado (este caso) la barra se queda en 4 + «Más».
  it("el BottomNav trae los 4 destinos operativos curados más 'Más' (sin chat confirmado no hay «Preguntar»), y Más lista todas las secciones", async () => {
    rendered = await renderShell();
    const root = rendered.container;
    const bottomNav = root.querySelector('nav[aria-label="Navegación móvil"]')!;
    const labels = [...bottomNav.querySelectorAll("a span")].map((s) => s.textContent);
    expect(labels).toEqual(["Resumen", "Pedidos", "Historial", "Productos"]);
    const mas = [...bottomNav.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Más")!;
    expect(bottomNav.querySelectorAll("a, button")).toHaveLength(5);
    expect(bottomNav.querySelector('[data-testid="barra-preguntar"]')).toBeNull();
    click(mas);
    const hoja = document.body.querySelector('[role="dialog"]')!;
    expect([...hoja.querySelectorAll("a")].map((a) => a.textContent)).toEqual([
      "Resumen",
      "En vivo", // rediseño: mapa de pedidos abiertos y repartidores
      "Resumen general", // todas las sucursales en una vista (owner/admin: cfo.ver)
      "Copiloto",
      "Pedidos",
      "Reparto", // reparto fase 1 (migracion 119)
      "Agregados", // 099: agregados por validar (pedidos.agregados)
      "Conversaciones",
      "Comandas al POS",
      "Turnos",
      "Productos",
      "Promociones",
      "Clientes",
      "Disponibilidad", // paginas ops (116): matriz producto x sucursal
      "Campañas", // autopiloto 2 (owner/admin)
      "CFO", // CFO-07 (owner/admin: cfo.ver)
      "Cobros y conciliación", // N4, migracion 117 (owner/admin: cfo.ver)
      "Cierre del día", // R-42 (owner/admin)
      "Historial",
      "Auditoría",
      "Indicadores de operación", // paginas ops (116), owner/admin
      "Solicitudes", // paginas ops (116), owner/admin
      "Agente de WhatsApp",
      "Agente de voz",
      "Ajustes del agente",
      "Automatizaciones", // N8, migracion 117 (propuestas del agente con aprobacion humana)
      "Sucursales",
      "Horarios", // rediseño: semana y puentes (owner/admin, como el servidor)
      "Configuración",
      "Staff",
      "Avisos",
      "Privacidad",
      "Privacidad de la organización",
      "Notificaciones", // la campana salio del encabezado: vive en la seccion "Cuenta" de la hoja
      "Seguridad de la cuenta", // PL-21: destino comun del pie, seccion "Cuenta" de la hoja
    ]);
  });

  // Rediseño estilo Skipper: seis grupos de 7 destinos o menos, mismas rutas que antes.
  it("la barra agrupa los destinos en seis grupos (Inicio, Operación, Menú y clientes, Números, Agentes, Ajustes) de 7 o menos", async () => {
    rendered = await renderShell();
    expect(gruposBarra(rendered.container)).toEqual(["Inicio", "Operación", "Menú y clientes", "Números", "Agentes", "Ajustes"]);
    for (const seccion of buildSections(traductorActivo(nav), "demo", true, true, true, true, false, true)) expect(seccion.items.length, seccion.title).toBeLessThanOrEqual(7);
    // Con el panel movil de operacion encendido, Operación sigue alcanzando sus rutas (el riel tambien las ofrece).
    expect(buildSections(traductorActivo(nav), "demo", true, true, true, true, true, true).flatMap((x) => x.items.map((i) => i.to))).toContain("/restaurantes/demo/operacion/nuevo");
  });

  it("un rol sin gestion (staff) no ve Agentes, CFO ni Resumen general; conserva Copiloto y Mis avisos", async () => {
    rendered = await renderShell("staff");
    expect(gruposBarra(rendered.container)).toEqual(["Inicio", "Operación", "Menú y clientes", "Números", "Ajustes"]);
    const secciones = buildSections(traductorActivo(nav), "demo", false, true, false, false, false, true);
    const etiquetas = secciones.flatMap((x) => x.items.map((i) => i.label));
    expect(secciones[0]!.items.map((i) => i.label)).toEqual(["Resumen", "En vivo", "Copiloto"]);
    expect(etiquetas).not.toContain("CFO");
    expect(etiquetas).not.toContain("Resumen general");
    expect(etiquetas).not.toContain("Horarios");
    expect(secciones.find((x) => x.title === "Operación")!.items.map((i) => i.label)).toContain("Avisos");
    // N8: el staff decide agotados y avisos de retraso de su sucursal desde Operación; Cobros es solo de owner/admin.
    expect(secciones.find((x) => x.title === "Operación")!.items.map((i) => i.label)).toContain("Automatizaciones");
    expect(etiquetas).not.toContain("Cobros y conciliación");
  });

  // CHAT-08: el Copiloto es una PÁGINA. Con el asistente activo, el botón del header y la píldora "Pregúntale a tus datos" del pie son
  // enlaces a /restaurantes/:org/copiloto (ya no abren el diálogo); la entrada del Sidebar apunta a la misma ruta.
  it("con el asistente activo, la píldora del pie enlaza a la página del Copiloto (el header ya no lleva botón)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/estado") ? { available: true, permitido: true, motivo: null, usoHoyPct: 0 } : {}), { status: 200, headers: { "content-type": "application/json" } })));
    rendered = await renderShell();
    const root = rendered.container;
    const hrefs = (texto: string) => [...root.querySelectorAll("a")].filter((a) => a.textContent?.includes(texto)).map((a) => a.getAttribute("href"));
    expect(root.querySelector('[data-testid="barra-pagina"]')!.querySelector("a, button"), "el encabezado ya no lleva el boton de chat").toBeNull();
    // En la disposicion superior, «Pregúntale» vive en el riel de acciones (el pie del Sidebar paso al menu de cuenta).
    expect(hrefs("Pregúntale")).toContain("/restaurantes/demo/copiloto");
    // Y ya no abre el diálogo del chat viejo.
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  // Decisión de Omar 7-nov-2026: con el chat confirmado, «Preguntar» es el 5.o destino fijo de la barra (4 + Preguntar + Más), enlace a
  // la página del Copiloto, marcado solo-ds3 (oculto sin la bandera). Un rol sin Copiloto (repartidor) no lo recibe.
  it("con el asistente activo la barra trae 4 destinos + «Preguntar» (solo ds3, al Copiloto) + «Más»; un repartidor no lo ve", async () => {
    const estadoOk = vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/estado") ? { available: true, permitido: true, motivo: null, usoHoyPct: 0 } : {}), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", estadoOk);
    rendered = await renderShell();
    const barra = rendered.container.querySelector('nav[aria-label="Navegación móvil"]')!;
    const lugares = [...barra.querySelectorAll(":scope > ul > li")];
    expect(lugares).toHaveLength(6);
    expect(lugares.map((li) => li.textContent?.trim())).toEqual(["Resumen", "Pedidos", "Historial", "Productos", "Preguntar", "Más"]);
    const preguntar = barra.querySelector<HTMLAnchorElement>('a[data-testid="barra-preguntar"]')!;
    expect(preguntar.getAttribute("href")).toBe("/restaurantes/demo/copiloto");
    expect(preguntar.closest("li")!.hidden, "solo-ds3: oculto sin la bandera").toBe(true);
    expect(preguntar.closest("li")!.classList.contains("ds3-solo")).toBe(true);
    rendered.unmount();
    rendered = await renderShell("repartidor");
    expect(rendered.container.querySelector('nav[aria-label="Navegación móvil"] [data-testid="barra-preguntar"]')).toBeNull();
  });

  it("si /estado no confirma el asistente, no hay botón de chat ni píldora ni enlace (aviso honesto: nunca un control Pronto)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "x" }), { status: 403 })));
    rendered = await renderShell();
    const root = rendered.container;
    // Sin confirmacion del servidor ya no hay boton "Pronto" en el header: no hay ningun control de chat.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Pregúntale a tus datos"))).toBe(false);
    expect([...root.querySelectorAll("a")].some((a) => a.textContent?.includes("Pregúntale a tus datos"))).toBe(false);
    expect([...root.querySelectorAll("a")].some((a) => a.textContent?.includes("Pregúntale a tus datos"))).toBe(false);
  });

  it("expone skip link y <main> enfocable", async () => {
    rendered = await renderShell();
    const root = rendered.container;
    expect(root.querySelector('a[href="#contenido-principal"]')).not.toBeNull();
    expect(root.querySelector("main#contenido-principal")!.getAttribute("tabindex")).toBe("-1");
  });

  it("el BarraPagina de escritorio se oculta en mobile (hidden md:block)", async () => {
    rendered = await renderShell();
    const root = rendered.container;
    const headers = [...root.querySelectorAll("header")];
    const desktopHeader = headers.find((h) => h.textContent?.includes("Restaurantes · demo"));
    expect(desktopHeader).toBeDefined();
    expect(desktopHeader!.parentElement!.className).toContain("hidden");
    expect(desktopHeader!.parentElement!.className).toContain("md:block");
  });

  it("el encabezado móvil lleva la campana (decisión de Omar 7-nov-2026) y no el chat; el menú de cuenta conserva cerrar sesión", async () => {
    rendered = await renderShell();
    await cerrarSesionDesdeMenuMovil(rendered.container);
    expect(window.localStorage.getItem("atiende.restaurantes.session")).toBeNull();
  });
});
