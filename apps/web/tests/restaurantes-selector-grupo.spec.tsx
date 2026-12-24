// @vitest-environment jsdom
//
// Un grupo con varias sucursales elige un restaurante o «Todo el grupo» desde la barra; sin permiso de consolidado no se ofrece.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { RestaurantesShell } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

const SUCURSALES = [
  { propertyId: "p1", name: "Uno", slug: "uno" },
  { propertyId: "p2", name: "Dos", slug: "dos" },
];
vi.mock("../src/verticals/restaurantes/dashboard-client.ts", async (original) => ({ ...(await original<object>()), fetchBranches: async () => SUCURSALES }));
vi.mock("../src/lib/useNotifications.ts", () => ({ useNotifications: () => ({ items: [], unreadCount: 0, loading: false, refetch: () => {}, onMarkRead: () => {}, onMarkAllRead: () => {} }) }));
// El selector real es un Radix Select; aquí basta con un <select> con el mismo contrato.
vi.mock("@atiende/ui", async (original) => ({
  ...(await original<object>()),
  SelectorSucursal: (p: { id: string; valor: string; onCambia: (v: string) => void; opciones: { valor: string; etiqueta: string }[] }) => (
    <select data-testid="sel" value={p.valor} onChange={(e) => p.onCambia(e.target.value)}>
      {p.opciones.map((o) => (
        <option key={o.valor} value={o.valor}>
          {o.etiqueta}
        </option>
      ))}
    </select>
  ),
}));

let r: RenderedComponent | undefined;
afterEach(() => {
  r?.unmount();
  r = undefined;
});

function Ruta() {
  return <i data-testid="ruta">{useLocation().pathname}</i>;
}
async function montar(rol: string, ruta: string) {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem(
    "atiende.restaurantes.session",
    JSON.stringify({ token: "t", refreshToken: "r", email: "a@example.com", organizations: [{ id: "o", slug: "grupo", nombre: "Grupo", vertical: "restaurantes", rol }] }),
  );
  const shell = (
    <RestaurantesShell apiBaseUrl="https://api.test" orgSlug="grupo" onRequireLogin={() => {}}>
      {(ctx) => <b data-testid="activa">{ctx.propertyId}</b>}
    </RestaurantesShell>
  );
  r = renderComponent(
    <MemoryRouter initialEntries={[ruta]}>
      <Ruta />
      <Routes>
        <Route path="*" element={shell} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
}
const q = (id: string) => r!.container.querySelector(`[data-testid="${id}"]`)!;
async function elegir(v: string) {
  await act(async () => {
    const s = q("sel") as HTMLSelectElement;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(s, v);
    s.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
  });
}

describe("selector de restaurante o todo el grupo", () => {
  it("dueño: va a todo el grupo y, al elegir uno, vuelve a su Inicio con ese restaurante", async () => {
    await montar("owner", "/restaurantes/grupo");
    expect([...(q("sel") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Todo el grupo", "Uno", "Dos"]);
    await elegir("grupo");
    expect(q("ruta").textContent).toBe("/restaurantes/grupo/general");
    expect((q("sel") as HTMLSelectElement).value).toBe("grupo");
    await elegir("p2");
    expect(q("ruta").textContent).toBe("/restaurantes/grupo");
    expect(q("activa").textContent).toBe("p2");
  });

  it("cambiar de restaurante en otra pantalla no la abandona", async () => {
    await montar("owner", "/restaurantes/grupo/pedidos");
    await elegir("p2");
    expect(q("ruta").textContent).toBe("/restaurantes/grupo/pedidos");
  });

  it("personal: sin la opción de todo el grupo", async () => {
    await montar("staff", "/restaurantes/grupo");
    expect([...(q("sel") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Uno", "Dos"]);
  });
});
