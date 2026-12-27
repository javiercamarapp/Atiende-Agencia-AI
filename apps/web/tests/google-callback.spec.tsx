// @vitest-environment jsdom
// Retorno del acceso: quien tiene dos negocios llega al selector con su sesión, y un enlace vencido no menciona a Google.
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleCallbackPage } from "../src/shell/GoogleCallback.tsx";
import { SeleccionarOrganizacionPage } from "../src/shell/SeleccionarOrganizacion.tsx";
import { renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

async function volver(rutas: Record<string, { status: number; body: unknown }>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const r = rutas[new URL(url).pathname]!;
      return { ok: r.status < 400, status: r.status, json: async () => r.body } as unknown as Response;
    }),
  );
  rendered = renderComponent(
    <MemoryRouter initialEntries={["/restaurantes/auth/google/callback?code=abc"]}>
      <Routes>
        <Route path="/:vertical/auth/google/callback" element={<GoogleCallbackPage apiBaseUrl="https://api.test" />} />
        <Route path="/seleccionar-organizacion" element={<SeleccionarOrganizacionPage apiBaseUrl="http://api.test" />} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  return rendered.container;
}

describe("GoogleCallbackPage", () => {
  it("con dos negocios muestra la lista para elegir", async () => {
    const org = (n: string) => ({ id: n, slug: n, nombre: `Negocio ${n}`, vertical: "restaurantes", rol: "owner" });
    const c = await volver({ "/auth/exchange-code": { status: 200, body: { token: "t", refreshToken: "r" } }, "/auth/me": { status: 200, body: { email: "a@b.mx", organizations: [org("uno"), org("dos")] } } });
    expect([...c.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Negocio unoPropietario", "Negocio dosPropietario", "Cerrar sesión y usar otro correo"]);
  });

  it("con otra cuenta abierta en el navegador no la cambia sola: la persona decide", async () => {
    window.localStorage.setItem("atiende.restaurantes.session", JSON.stringify({ token: "t0", refreshToken: "r0", email: "yo@b.mx", fullName: "", organizations: [] }));
    const rutas = { "/auth/exchange-code": { status: 200, body: { token: "t", refreshToken: "r" } }, "/auth/me": { status: 200, body: { email: "otra@b.mx", organizations: [] } }, "/auth/logout": { status: 200, body: { ok: true } } };
    const c = await volver(rutas);
    expect(c.textContent).toContain("yo@b.mx");
    const guardada = () => JSON.parse(window.localStorage.getItem("atiende.restaurantes.session")!) as { email: string };
    expect(guardada().email).toBe("yo@b.mx");
    const boton = (texto: string) => [...c.querySelectorAll("button")].find((b) => b.textContent?.includes(texto))!;
    act(() => boton("Entrar como").click());
    expect(guardada().email).toBe("otra@b.mx");
  });

  it("un enlace ya usado ofrece volver a entrar, sin mencionar a Google", async () => {
    const c = await volver({ "/auth/exchange-code": { status: 400, body: {} } });
    expect(c.textContent).not.toContain("Google");
    expect(c.querySelector('a[href="/restaurantes/login"]')).not.toBeNull();
  });
});
