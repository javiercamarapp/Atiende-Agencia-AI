// @vitest-environment jsdom
//
// Smoke tests reales de <SuperAdminSaludPage /> -- mismo patrón que
// superadmin-gasto-api-page.spec.tsx/superadmin-facturacion-page.spec.tsx:
// `fetch` global mockeado, estados de carga/vacío/error, y el caso especial
// "entorno recién desplegado" (ningún cron corrió todavía -- debe verse como
// un estado vacío claro, nunca un error).
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SuperAdminSaludPage } from "../src/superadmin/pages/Salud.tsx";
import { flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

async function esperarCarga(): Promise<void> {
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

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

const RESUMEN_VACIO = {
  alertas: [],
  resumen: {
    crons: { total: 0, ok: 0, vencido: 0, sinLatido: 0, error: 0 },
    colas: { total: 0, muertos: 0, pendientes: 0 },
  },
};

function stubFetch(handlers: { salud?: unknown; crons?: unknown; colas?: unknown }) {
  fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/superadmin/salud/crons")) return jsonResponse(handlers.crons ?? { crons: [] });
    if (url.includes("/superadmin/salud/colas")) return jsonResponse(handlers.colas ?? { colas: [] });
    if (url.includes("/superadmin/salud")) return jsonResponse(handlers.salud ?? RESUMEN_VACIO);
    throw new Error(`fetch inesperado en el test: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderPage(): RenderedComponent {
  return renderComponent(<SuperAdminSaludPage apiBaseUrl="https://api.test" token="tok-123" />);
}

describe("SuperAdminSaludPage", () => {
  it("muestra el estado de carga primero, y después el título real", async () => {
    stubFetch({});
    rendered = renderPage();
    expect(rendered.container.textContent).toContain("Cargando…");

    await esperarCarga();
    expect(rendered.container.textContent).toContain("Salud operativa");
    expect(rendered.container.querySelector('[role="alert"]')).toBeNull();
  });

  it("estado de error cuando el fetch falla -- nunca se queda atorado en 'Cargando'", async () => {
    fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("No se pudo cargar la salud operativa");
  });

  it("entorno recién desplegado (todos los crons 'sin_latido') -- dice que las tareas aún no corren, NUNCA un error", async () => {
    const cronsSinLatido = Array.from({ length: 3 }, (_, i) => ({
      cronName: `/internal/test/cron-${i}`,
      estado: "sin_latido",
      heartbeat: null,
    }));
    stubFetch({ crons: { crons: cronsSinLatido } });
    rendered = renderPage();
    await esperarCarga();

    expect(rendered.container.textContent).toContain("Las tareas aún no corren");
    expect(rendered.container.querySelector('[role="alert"]')).toBeNull();
  });

  it("una alerta 'critica' real se muestra con su título y detalle", async () => {
    stubFetch({
      salud: {
        alertas: [{ severidad: "critica", titulo: "Cron con error: /internal/whatsapp/dispatch", detalle: "WHATSAPP_ACCESS_TOKEN inválido", href: "/superadmin/salud/crons" }],
        resumen: RESUMEN_VACIO.resumen,
      },
    });
    rendered = renderPage();
    await esperarCarga();

    expect(rendered.container.textContent).toContain("Tarea con error: Envío de WhatsApp");
    expect(rendered.container.textContent).toContain("WHATSAPP_ACCESS_TOKEN inválido");
  });

  it("sin alertas -- dice que todo está en orden, no un error", async () => {
    stubFetch({});
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("Todo en orden");
    expect(rendered.container.textContent).toContain("Sin alertas");
    // Lo que llega de Meta no se mide todavia: se dice, sin inventar una cifra.
    expect(rendered.container.textContent).toContain("Avisos que llegan de Meta: sin dato");
  });

  it("renderiza una cola real con mensajes muertos", async () => {
    stubFetch({
      colas: { colas: [{ queueName: "restaurantes", pendingCount: 1, processingCount: 0, sentCount: 10, failedCount: 0, deadCount: 3, oldestPendingSeconds: 7200, lastSentAt: null }] },
    });
    rendered = renderPage();
    await esperarCarga();

    expect(rendered.container.textContent).toContain("Avisos de restaurantes");
    expect(rendered.container.textContent).toContain("3");
  });

  it("solo pide salud, crons y colas", async () => {
    stubFetch({});
    rendered = renderPage();
    await esperarCarga();
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(urls.map((u) => u.replace("https://api.test", "")).sort()).toEqual(["/superadmin/salud", "/superadmin/salud/colas", "/superadmin/salud/crons"]);
  });

  it("una tarea que no llegó y otra que falló salen con su hora; el error técnico una sola vez y la alerta no se repite", async () => {
    const latido = (cronName: string, lastStatus: string, lastError: string | null) => ({ cronName, lastStartedAt: "2026-12-27T17:35:00Z", lastFinishedAt: "2026-12-27T17:35:01Z", lastStatus, lastError, lastDurationMs: 900, consecutiveFailures: lastError ? 2 : 0 });
    stubFetch({
      salud: { ...RESUMEN_VACIO, alertas: [{ severidad: "critica", titulo: "Cron con error: /internal/whatsapp/dispatch", detalle: "ETIMEDOUT", href: "/superadmin/salud/crons" }] },
      crons: {
        ahora: "2026-12-27T18:04:00Z",
        crons: [
          { cronName: "/internal/whatsapp/dispatch", estado: "error", heartbeat: latido("/internal/whatsapp/dispatch", "error", "ETIMEDOUT"), esperadaEn: null, siguienteEn: "2026-12-27T18:05:00Z" },
          { cronName: "/internal/restaurantes/email-dispatch", estado: "vencido", heartbeat: latido("/internal/restaurantes/email-dispatch", "ok", null), esperadaEn: "2026-12-27T17:50:00Z", siguienteEn: "2026-12-27T18:15:00Z" },
        ],
      },
    });
    rendered = renderPage();
    await esperarCarga();
    const texto = (rendered.container.textContent ?? "").replace(/\s/g, " ");
    expect(texto).toContain("Falló: 11:35 a.m. (2 seguidas)");
    expect(texto).toContain("Debía correr: 11:50 a.m.; no llegó");
    expect(texto.split("ETIMEDOUT")).toHaveLength(2);
    expect(rendered.container.querySelectorAll('[data-testid="tarea-atraso"]')).toHaveLength(1);
  });
});
