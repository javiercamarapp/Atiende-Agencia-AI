// @vitest-environment jsdom
//
// Smoke tests de <ImpersonacionBanner /> -- el banner PERMANENTE e
// inconfundible que el Bloque C exige mientras hay una sesión activa.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@atiende/ui";
import { anunciarEntradaCuenta } from "../src/superadmin/lib/entrada-cuenta.ts";
import { ImpersonacionBanner } from "../src/superadmin/components/ImpersonacionBanner.tsx";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;

async function esperar(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown): Response {
  return { ok: true, json: async () => body } as unknown as Response;
}

function renderBanner(): RenderedComponent {
  return renderComponent(<ImpersonacionBanner apiBaseUrl="https://api.test" token="tok-123" />);
}

describe("ImpersonacionBanner", () => {
  it("no renderiza NADA cuando no hay sesión activa", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ available: true, session: null })),
    );
    rendered = renderBanner();
    await esperar();
    expect(rendered.container.textContent).toBe("");
  });

  it("renderiza el banner permanente e inconfundible con el botón de terminar mientras hay sesión activa", async () => {
    const ahora = Date.now();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          available: true,
          session: {
            id: "s1",
            organizationId: "org-1",
            reason: "Ticket SOP-9001: revisar configuración del checkout público.",
            actorEmail: "superadmin@atiende.ai",
            startedAtMs: ahora,
            expiresAtMs: ahora + 15 * 60_000,
            activa: true,
            remainingMs: 15 * 60_000,
          },
        }),
      ),
    );
    rendered = renderBanner();
    await esperar();

    expect(rendered.container.textContent).toContain("Solo lectura");
    expect(rendered.container.textContent).toContain("org-1");
    const banner = rendered.container.querySelector('[role="alert"]');
    expect(banner).not.toBeNull();
    const terminarBtn = [...rendered.container.querySelectorAll("button")].find((b) => b.textContent === "Terminar");
    expect(terminarBtn).toBeDefined();
    expect(rendered.container.querySelector('[role="timer"]')?.textContent).toMatch(/^1(5:00|4:59)$/);
    expect(rendered.container.querySelector("[data-por-terminar]")).toBeNull();
  });

  it("cuenta con lo que manda el servidor aunque el reloj del equipo esté mal; a los 2 minutos pasa a ámbar y al acabarse se quita", async () => {
    const sesion = (remainingMs: number) => ({ id: "s1", organizationId: "org-1", reason: "x", actorEmail: null, startedAtMs: 1_000, expiresAtMs: 901_000, activa: true, remainingMs });
    let quedan = 872_000;
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ available: true, session: sesion(quedan) })));
    rendered = renderBanner();
    await esperar();
    expect(rendered.container.querySelector('[role="timer"]')?.textContent).toMatch(/^14:3[12]$/);
    quedan = 90_000;
    act(() => anunciarEntradaCuenta());
    await esperar();
    expect(rendered.container.querySelector("[data-por-terminar]")).not.toBeNull();
    quedan = 0;
    act(() => anunciarEntradaCuenta());
    await esperar();
    expect(rendered.container.textContent).toBe("");
  });

  it("aparece en cuanto se entra a una cuenta (sin esperar al sondeo), con su nombre, y un fallo al terminar se avisa", async () => {
    let abierta = false;
    const sesion = { id: "s1", organizationId: "org-1", reason: "x", actorEmail: null, startedAtMs: 0, expiresAtMs: 0, activa: true, remainingMs: 60_000 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/terminar")) return { ok: false, status: 500, json: async () => ({}) } as unknown as Response;
        if (url.endsWith("/superadmin/organizations")) return jsonResponse({ organizations: [{ id: "org-1", name: "Taquería El Faro" }] });
        return jsonResponse({ available: true, session: abierta ? sesion : null });
      }),
    );
    rendered = renderComponent(
      <>
        <Toaster />
        <ImpersonacionBanner apiBaseUrl="https://api.test" token="tok-123" />
      </>,
    );
    await esperar();
    expect(rendered.container.querySelector('[role="alert"]')).toBeNull();
    abierta = true;
    act(() => anunciarEntradaCuenta());
    await esperar();
    await esperar();
    expect(rendered.container.querySelector('[role="alert"]')?.textContent).toContain("Dentro de Taquería El Faro");
    click([...rendered.container.querySelectorAll("button")].find((b) => b.textContent === "Terminar")!);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(rendered.container.textContent).toContain("Sigue abierta");
  });

  it("no revienta cuando el fetch falla -- simplemente no muestra el banner", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    rendered = renderBanner();
    await esperar();
    expect(rendered.container.textContent).toBe("");
  });

  it("hallazgo no bloqueante corregido: deja de sondear (setInterval) en cuanto available:false (base sin migrar) -- nunca sigue generando un 42883 nuevo cada 30s", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => jsonResponse({ available: false, session: null }));
      vi.stubGlobal("fetch", fetchMock);
      rendered = renderBanner();
      await esperar();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Dos vueltas completas del intervalo de 30s -- si el poll no se hubiera
      // detenido, esto habría disparado 2 llamadas más (3 en total).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
