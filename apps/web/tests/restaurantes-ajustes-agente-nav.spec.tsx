// @vitest-environment jsdom
//
// Entrada "Ajustes del agente" en la nav lateral de RestaurantesShell: visible para owner/admin (mismo umbral que el resto de la categoría
// Agente) y ausente para el resto.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { RestaurantesShell, buildSections } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { traductorActivo } from "@atiende/ui";
import { nav } from "@atiende/ui/i18n/nav";
import type { BranchOption } from "../src/verticals/restaurantes/dashboard-client.ts";
import { flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

const fetchBranchesMock = vi.fn<(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string) => Promise<readonly BranchOption[]>>();

vi.mock("../src/verticals/restaurantes/dashboard-client.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/verticals/restaurantes/dashboard-client.ts")>();
  return { ...actual, fetchBranches: (...args: Parameters<typeof fetchBranchesMock>) => fetchBranchesMock(...args) };
});
vi.mock("../src/lib/useNotifications.ts", () => ({
  useNotifications: () => ({ items: [], unreadCount: 0, loading: false, refetch: () => {}, onMarkRead: () => {}, onMarkAllRead: () => {} }),
}));

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  fetchBranchesMock.mockReset();
});

async function renderShell(rol: string): Promise<HTMLElement> {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem(
    "atiende.restaurantes.session",
    JSON.stringify({ token: "tok", refreshToken: "r", email: "m@example.com", fullName: "M", organizations: [{ id: "org-1", slug: "demo", nombre: "Demo", vertical: "restaurantes", rol }] }),
  );
  fetchBranchesMock.mockResolvedValue([{ propertyId: "prop-1", name: "Sucursal Centro", slug: "centro" }]);
  rendered = renderComponent(
    <MemoryRouter>
      <RestaurantesShell apiBaseUrl="https://api.test" orgSlug="demo" onRequireLogin={() => {}}>
        {() => <div>child</div>}
      </RestaurantesShell>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
  return rendered.container;
}

// Rediseño estilo Skipper (14-dic-2026): la navegacion de escritorio es la barra de grupos (menus en Popover, cerrados al montar).
// La estructura se lee de `buildSections` (las mismas sections que pinta la barra) y la barra se comprueba por sus grupos.
const grupos = (root: HTMLElement) => [...root.querySelectorAll(".ds3-grupo-btn")].map((b) => b.textContent?.trim());
const enlace = (rol: string, etiqueta: string) =>
  buildSections(traductorActivo(nav), "demo", rol === "owner" || rol === "admin", true)
    .flatMap((s) => s.items)
    .find((i) => i.label === etiqueta);

describe("RestaurantesShell — entrada Ajustes del agente", () => {
  it("owner y admin la ven en el grupo Agentes y apunta a la ruta del agente", async () => {
    for (const rol of ["owner", "admin"]) {
      const root = await renderShell(rol);
      expect(grupos(root)).toContain("Agentes");
      expect(enlace(rol, "Ajustes del agente")?.to).toBe("/restaurantes/demo/agente-ajustes");
      rendered!.unmount();
      rendered = undefined;
    }
  });

  it("el staff de operación no la ve", async () => {
    const root = await renderShell("staff");
    expect(grupos(root)).not.toContain("Agentes");
    expect(enlace("staff", "Ajustes del agente")).toBeUndefined();
    expect(enlace("staff", "Pedidos")?.to).toBe("/restaurantes/demo/pedidos");
  });
});
