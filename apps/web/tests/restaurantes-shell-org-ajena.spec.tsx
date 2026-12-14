// @vitest-environment jsdom
//
// Separacion de cuentas (QA fase 5): una URL con el slug de otra organizacion no pinta el panel ni pide sus sucursales;
// manda a la organizacion propia de la sesion.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { RestaurantesShell } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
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

const SESSION = {
  token: "tok",
  refreshToken: "reftok",
  email: "manager@example.com",
  fullName: "Manager Demo",
  organizations: [{ id: "org-1", slug: "propia", nombre: "Propia", vertical: "restaurantes", rol: "owner" }],
};

let rendered: RenderedComponent | undefined;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  fetchBranchesMock.mockReset();
});

async function montar(slug: string): Promise<RenderedComponent> {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem("atiende.restaurantes.session", JSON.stringify(SESSION));
  fetchBranchesMock.mockResolvedValue([{ propertyId: "prop-1", name: "Sucursal Centro", slug: "centro" }]);
  const shell = (s: string) => (
    <RestaurantesShell apiBaseUrl="https://api.test" orgSlug={s} onRequireLogin={() => {}}>
      {() => <div>panel de {s}</div>}
    </RestaurantesShell>
  );
  const result = renderComponent(
    <MemoryRouter initialEntries={[`/restaurantes/${slug}`]}>
      <Routes>
        <Route path="/restaurantes/ajena" element={shell("ajena")} />
        <Route path="/restaurantes/propia" element={shell("propia")} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
  return result;
}

describe("RestaurantesShell — organizacion ajena en la URL", () => {
  it("no pide sucursales de la ajena y aterriza en la propia", async () => {
    rendered = await montar("ajena");
    expect(fetchBranchesMock.mock.calls.map((c) => c[3])).not.toContain("ajena");
    expect(rendered.container.textContent).toContain("panel de propia");
    expect(rendered.container.textContent).not.toContain("panel de ajena");
  });

  it("la propia se pinta sin redirigir", async () => {
    rendered = await montar("propia");
    expect(fetchBranchesMock.mock.calls.map((c) => c[3])).toEqual(["propia"]);
    expect(rendered.container.textContent).toContain("panel de propia");
  });
});
