// @vitest-environment jsdom
// Banner global «agregados por validar». Fuera de un shell se pinta en su lugar (AvisoPagina).
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BannerAgregados } from "../../src/verticals/restaurantes/components/operacion/BannerAgregados.tsx";
import { renderComponent, type RenderedComponent } from "../test-utils/render.tsx";

const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });

let rendered: RenderedComponent | undefined;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

describe("BannerAgregados", () => {
  it("con pendientes: avisa cuántos hay y «Validar ahora» lleva a la pantalla", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { disponible: true, agregados: [130, 725].map((segundosEspera) => ({ estado: "pendiente", sla: { segundosEspera } })), pendientes: 2, ahora: new Date().toISOString() })));
    await act(async () => {
      rendered = renderComponent(
        <MemoryRouter initialEntries={["/restaurantes/demo/pedidos"]}>
          <BannerAgregados apiBaseUrl="https://api.test" token="t" propertyId="prop-1" orgSlug="demo" activo />
        </MemoryRouter>,
      );
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const banner = document.querySelector<HTMLElement>('[data-testid="banner-agregados-global"]')!;
    expect(banner.textContent).toContain("2 agregados por validar");
    expect(banner.textContent).toContain("El más antiguo espera 12 min");
    const enlace = [...banner.querySelectorAll("a")].find((a) => a.textContent === "Validar ahora")!;
    expect(enlace.getAttribute("href")).toBe("/restaurantes/demo/operacion/agregados");
  });
});
