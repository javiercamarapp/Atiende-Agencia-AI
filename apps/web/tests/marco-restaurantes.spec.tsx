// @vitest-environment jsdom
//
// Marco del panel de restaurantes: menú por tareas, pestañas, permisos por rol, dock móvil, cuenta y cierre de sesión.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { PageHeader, traductorActivo } from "@atiende/ui";
import { nav } from "@atiende/ui/i18n/nav";
import { RestaurantesShell, buildSections } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import type { BranchOption } from "../src/verticals/restaurantes/dashboard-client.ts";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

const fetchBranchesMock = vi.fn<(...a: unknown[]) => Promise<readonly BranchOption[]>>();
vi.mock("../src/verticals/restaurantes/dashboard-client.ts", async (original) => ({ ...(await original<object>()), fetchBranches: (...a: unknown[]) => fetchBranchesMock(...a) }));
vi.mock("../src/lib/useNotifications.ts", () => ({ useNotifications: () => ({ items: [], unreadCount: 3, loading: false, refetch: () => {}, onMarkRead: () => {}, onMarkAllRead: () => {} }) }));

const CLAVE = "atiende.restaurantes.session";
let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

async function montar(rol = "owner", ruta = "/restaurantes/demo", conAsistente = false): Promise<HTMLElement> {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem(CLAVE, JSON.stringify({ token: "tok", refreshToken: "r", email: "m@example.com", fullName: "Marta Pech", organizations: [{ id: "org-1", slug: "demo", nombre: "Demo", vertical: "restaurantes", rol }] }));
  fetchBranchesMock.mockResolvedValue([{ propertyId: "prop-1", name: "Sucursal Centro", slug: "centro" }]);
  const cuerpo = (url: string) => (url.endsWith("/estado") ? { available: true, permitido: true, motivo: null, usoHoyPct: 0 } : {});
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(cuerpo(String(url))), { status: conAsistente ? 200 : 403, headers: { "content-type": "application/json" } })));
  rendered = renderComponent(
    <MemoryRouter initialEntries={[ruta]}>
      <RestaurantesShell apiBaseUrl="https://api.test" orgSlug="demo" onRequireLogin={() => {}}>
        {() => <PageHeader titulo="Pantalla" />}
      </RestaurantesShell>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
  return rendered.container;
}

const grupos = (root: HTMLElement) => [...root.querySelectorAll(".sk-gmenu > .sk-g > .t")].map((x) => x.textContent?.trim());
const rutas = (rol: "gestion" | "staff") =>
  buildSections(traductorActivo(nav), "demo", rol === "gestion", rol === "gestion", rol === "gestion", rol === "gestion", false, true)
    .flatMap((s) => s.items.flatMap((i) => [i.to, ...(i.pestanas ?? []).map((p) => p.to)]))
    .map((r) => r.replace("/restaurantes/demo", ""));

describe("menú por tareas", () => {
  it("cinco grupos; ninguna pantalla se perdió al agruparlas", async () => {
    expect(grupos(await montar())).toEqual(["Inicio", "Análisis", "Marketing", "Administrar", "Agentes"]);
    const alcanzables = new Set(rutas("gestion"));
    for (const r of ["", "/general", "/pedidos", "/operacion/agregados", "/historial", "/comandas-pos", "/en-vivo", "/reparto", "/conversaciones", "/finanzas/cobros", "/cierres", "/cfo", "/reportes/operacion", "/reportes/solicitudes", "/campanas", "/promociones", "/clientes", "/productos", "/menu/disponibilidad", "/sucursales", "/horarios", "/staff", "/turnos", "/configuracion", "/avisos", "/privacidad", "/privacidad-organizacion", "/auditoria", "/agente-whatsapp", "/agente-voz", "/agente-ajustes", "/agentes/automatizaciones", "/copiloto"]) expect(alcanzables.has(r), r).toBe(true);
  });

  it("el staff no ve lo que el servidor le rechazaría", async () => {
    await montar("staff");
    const suyas = new Set(rutas("staff"));
    for (const r of ["/general", "/cfo", "/finanzas/cobros", "/cierres", "/reportes/operacion", "/campanas", "/horarios", "/staff", "/configuracion", "/privacidad", "/privacidad-organizacion", "/auditoria", "/agente-whatsapp", "/agente-voz", "/agente-ajustes", "/copiloto"]) expect(suyas.has(r), r).toBe(false);
    for (const r of ["", "/pedidos", "/conversaciones", "/avisos", "/agentes/automatizaciones"]) expect(suyas.has(r), r).toBe(true);
  });

  it("el repartidor no llega a este marco", async () => {
    expect((await montar("repartidor")).querySelector(".sk-gmenu")).toBeNull();
  });

  it("las pantallas hermanas son pestañas bajo el título, con la actual marcada", async () => {
    const root = await montar("owner", "/restaurantes/demo/historial");
    const pestanas = [...root.querySelectorAll("main .tabs a")];
    expect(pestanas.map((a) => a.textContent)).toContain("Pedidos");
    expect(pestanas.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("href"))).toEqual(["/restaurantes/demo/historial"]);
  });
});

describe("panel del operador en el menú", () => {
  it("«Nuevo pedido» queda junto a «Pedidos», a un toque; las demás pantallas también son pestañas de Órdenes", async () => {
    const root = await montar("staff", "/restaurantes/demo/pedidos");
    const pestanas = [...root.querySelectorAll("main .tabs a")].map((a) => a.textContent);
    expect(pestanas.slice(0, 2)).toEqual(["Pedidos", "Nuevo pedido"]);
    for (const x of ["Viajes", "Turno"]) expect(pestanas).toContain(x);
    expect(pestanas).not.toContain("Cola");
  });
});

describe("accesos del marco", () => {
  it("salto al contenido, un solo h1 y la campana con lo pendiente", async () => {
    const root = await montar();
    expect(root.querySelector('a[href="#contenido-principal"]')).not.toBeNull();
    expect(root.querySelector("main#contenido-principal")!.getAttribute("tabindex")).toBe("-1");
    expect(root.querySelectorAll("h1")).toHaveLength(1);
    const campana = root.querySelector('[data-testid="barra-campana"]')!;
    expect(campana.getAttribute("href")).toBe("/restaurantes/demo/notificaciones");
    expect(campana.getAttribute("aria-label")).toContain("3");
    // En escritorio abre el panel; el enlace es el del teléfono.
    expect(root.querySelector('[data-testid="barra-campana-panel"]')!.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("«Pregúntale» solo aparece si el servidor lo confirma", async () => {
    const enlaces = (root: HTMLElement) => root.querySelectorAll('.sk-top a[href$="/copiloto"].sk-iconb, .sk-rail a[href$="/copiloto"], .sk-dock a[href$="/copiloto"]').length;
    expect(enlaces(await montar())).toBe(0);
    rendered!.unmount();
    expect(enlaces(await montar("owner", "/restaurantes/demo", true))).toBe(3);
  });

  it("el personal nunca tiene «Pregúntale», aunque el servidor contestara que está activo", async () => {
    const root = await montar("staff", "/restaurantes/demo", true);
    expect(root.querySelectorAll('a[href$="/copiloto"]')).toHaveLength(0);
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([u]) => /chat-datos|kpis/.test(String(u)))).toEqual([]);
  });

  it("sin voz configurada, el menú dice «WhatsApp» y no ofrece la pantalla de voz; sin el dato se queda como siempre", () => {
    const agentes = (conVoz?: boolean) => buildSections(traductorActivo(nav), "demo", true, true, true, true, true, true, conVoz).flatMap((x) => x.items).find((i) => i.to.endsWith("/agente-whatsapp"))!;
    expect(agentes(false).label).toBe("WhatsApp");
    expect(agentes(false).pestanas!.map((x) => x.to)).not.toContain("/restaurantes/demo/agente-voz");
    expect(agentes().label).toBe("WhatsApp y voz");
  });

  it("el dock móvil lleva a lo diario y «Más» abre todo el menú", async () => {
    const root = await montar();
    const dock = root.querySelector('nav[aria-label="Navegación móvil"]')!;
    expect([...dock.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Inicio", "Pedidos", "En vivo", "Productos"]);
    click(dock.querySelector("button")!);
    const cajon = document.body.querySelector('[role="dialog"]')!;
    for (const texto of ["Estadísticas", "Clientes", "Configuración", "Seguridad de la cuenta", "Cerrar sesión"]) expect(cajon.textContent).toContain(texto);
  });

  it("el menú de cuenta dice quién es, enlaza a Seguridad y cierra la sesión en el servidor y en el equipo", async () => {
    const root = await montar();
    const cuenta = root.querySelector(".sk-user")!;
    click(cuenta.querySelector("button")!);
    expect(cuenta.textContent).toContain("Marta Pech");
    expect(cuenta.querySelector('a[href="/restaurantes/demo/seguridad"]')).not.toBeNull();
    const salir = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", salir);
    await act(async () => {
      click([...cuenta.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cerrar sesión")!);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect((salir.mock.calls as unknown as [string][]).map((c) => String(c[0]))).toContain("https://api.test/auth/logout");
    expect(window.localStorage.getItem(CLAVE)).toBeNull();
  });
});
