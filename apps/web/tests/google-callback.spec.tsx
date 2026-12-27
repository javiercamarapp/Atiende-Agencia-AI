// @vitest-environment jsdom
// Retorno del acceso: quien tiene dos negocios llega al selector con su sesión, y un enlace vencido no menciona a Google.
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { marcarEntradaPedida } from "../src/lib/auth-client.ts";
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

async function volver(rutas: Record<string, { status: number; body: unknown }>, pedida = true) {
  if (pedida) marcarEntradaPedida(window.localStorage);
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
    expect([...c.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["NNegocio unoPropietario", "NNegocio dosPropietario", "Cerrar sesión y usar otro correo"]);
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

  it("un acceso que no se pidió en este navegador dice qué cuenta abre y no guarda nada hasta el clic", async () => {
    const rutas = { "/auth/exchange-code": { status: 200, body: { token: "t", refreshToken: "r" } }, "/auth/me": { status: 200, body: { email: "otra@b.mx", organizations: [] } }, "/auth/logout": { status: 200, body: { ok: true } } };
    const boton = (c: Element, texto: string) => [...c.querySelectorAll("button")].find((b) => b.textContent?.includes(texto))!;
    let c = await volver(rutas, false);
    expect(c.textContent).toContain("otra@b.mx");
    expect(window.localStorage.getItem("atiende.restaurantes.session")).toBeNull();
    act(() => boton(c, "No es mi cuenta").click());
    expect(window.localStorage.getItem("atiende.restaurantes.session")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/auth/logout"))).toBe(true);
    rendered!.unmount();
    // Una marca vencida o puesta con otra vigencia no cuenta.
    window.localStorage.setItem("atiende.entrada.pedida", String(Date.now() + 10 * 24 * 60 * 60_000));
    c = await volver(rutas, false);
    expect(window.localStorage.getItem("atiende.restaurantes.session")).toBeNull();
    act(() => boton(c, "Entrar como").click());
    expect(JSON.parse(window.localStorage.getItem("atiende.restaurantes.session")!)).toMatchObject({ email: "otra@b.mx" });
    expect(window.localStorage.getItem("atiende.entrada.pedida")).toBeNull();
  });

  it("un enlace ya usado ofrece volver a entrar, sin mencionar a Google", async () => {
    const c = await volver({ "/auth/exchange-code": { status: 400, body: {} } });
    expect(c.textContent).not.toContain("Google");
    expect(c.querySelector('a[href="/restaurantes/login"]')).not.toBeNull();
  });
});
