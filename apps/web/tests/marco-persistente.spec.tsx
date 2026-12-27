// @vitest-environment jsdom
//
// Al cambiar de pantalla el marco del panel sigue montado: mismo menú en el DOM, sin volver a la carga y sin repetir lo que el marco ya sabía.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { esperarRutaCargada, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

const cuenta = (id: string, slug: string) => ({ id, slug, nombre: slug, vertical: "restaurantes", rol: "owner" });
const SESSION = { token: "tok", refreshToken: "ref", email: "staff@example.com", fullName: "Staff", organizations: [cuenta("org-1", "demo"), cuenta("org-2", "otra")] };
let rendered: RenderedComponent | undefined;
const pedidas: string[] = [];

beforeEach(() => {
  installMatchMediaStub();
  installMemoryLocalStorage().setItem("atiende.restaurantes.session", JSON.stringify(SESSION));
  pedidas.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      pedidas.push(new URL(String(url)).pathname);
      const cuerpo = String(url).includes("/admin/branches") ? { branches: [{ propertyId: "p1", name: "Centro" }] } : { items: [], unreadCount: 0 };
      return new Response(JSON.stringify(cuerpo), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
  window.history.pushState({}, "", "/");
});

const asentar = async () => {
  await esperarRutaCargada(rendered!.container);
  await act(async () => {
    for (let i = 0; i < 4; i += 1) await flushMicrotasks();
  });
};
const ir = async (ruta: string) => {
  act(() => {
    window.history.pushState({}, "", ruta);
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });
  await asentar();
};
const veces = (fin: string) => pedidas.filter((p) => p.endsWith(fin)).length;

it("de una pantalla a otra conserva el menú y no repite avisos ni medidores; otra cuenta sí monta su propio marco", async () => {
  window.history.pushState({}, "", "/restaurantes/demo/plan");
  rendered = renderComponent(<App />);
  await asentar();
  const menu = () => rendered!.container.querySelector('[data-testid="barra-grupos"]');
  const antes = menu();
  expect(antes).not.toBeNull();
  expect(veces("/notifications/unread-count")).toBe(1);

  await ir("/restaurantes/demo/notificaciones");
  expect(window.location.pathname).toBe("/restaurantes/demo/notificaciones");
  expect(menu()).toBe(antes);
  expect(veces("/notifications/unread-count")).toBe(1);
  // Las sucursales sí se releen, sin quitar lo que se ve.
  expect(veces("/admin/branches")).toBe(2);

  await ir("/restaurantes/otra/notificaciones");
  expect(menu()).not.toBeNull();
  expect(menu()).not.toBe(antes);
});
