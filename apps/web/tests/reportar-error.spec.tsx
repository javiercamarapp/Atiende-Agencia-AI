// @vitest-environment jsdom
// Reporte de pantallas que fallan: sin datos personales ni consulta de la direccion, sin repetir y sin romper nada si el envio falla.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RutaBoundary } from "@atiende/ui";
import { ErrorBoundaryRaiz, instalarManejadorPreloadError } from "../src/lib/carga-perezosa.tsx";
import { instalarReporteDePantallas, olvidarReportes, reportarErrorNavegador } from "../src/lib/reportar-error.ts";
import { installMatchMediaStub } from "./test-utils/memory-storage.ts";
import { renderComponent } from "./test-utils/render.tsx";

const enviados: { url: string; cuerpo: Blob }[] = [];
const leer = (b: Blob): Promise<Record<string, string>> =>
  new Promise((r) => {
    const f = new FileReader();
    f.onload = () => r(JSON.parse(String(f.result)) as Record<string, string>);
    f.readAsText(b);
  });
const Rota = () => {
  throw new TypeError("no pinta");
};

beforeEach(() => {
  installMatchMediaStub();
  olvidarReportes();
  enviados.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (url: string, cuerpo: Blob) => enviados.push({ url, cuerpo }) > 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("reportarErrorNavegador", () => {
  it("manda clase, mensaje y ruta depurados; nunca la consulta, ids ni texto citado", async () => {
    window.history.replaceState(null, "", "/restaurantes/x/pedidos/1234?cliente=Ana&tel=9991112222#nota");
    reportarErrorNavegador("carga", new TypeError('fallo https://app.test/assets/a.js?token=abc "Ana Lopez"'));
    expect(enviados[0]!.url).toMatch(/\/v1\/errores-navegador$/);
    expect(await leer(enviados[0]!.cuerpo)).toEqual({ tipo: "carga", nombre: "TypeError", mensaje: 'fallo /assets/a.js "…"', ruta: "/restaurantes/x/pedidos/:id" });
  });

  it("el código de un enlace de seguimiento no sale en el reporte, aunque no traiga números", async () => {
    window.history.replaceState(null, "", "/seguir/abcdefghijklmnopqrstuvwxyzABCDEF");
    reportarErrorNavegador("pantalla", new Error("x"));
    expect(await leer(enviados[0]!.cuerpo)).toMatchObject({ ruta: "/seguir/:id" });
  });

  it("no repite el mismo error y se detiene a los 5 distintos por pagina", () => {
    for (let i = 0; i < 3; i += 1) reportarErrorNavegador("pantalla", new Error("igual"));
    expect(enviados).toHaveLength(1);
    for (let i = 0; i < 20; i += 1) reportarErrorNavegador("pantalla", new Error(`e${i}`));
    expect(enviados).toHaveLength(5);
  });

  it("si sendBeacon lanza, no propaga", () => {
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: () => { throw new Error("bloqueado"); } });
    expect(() => reportarErrorNavegador("pantalla", "texto")).not.toThrow();
  });
});

describe("quien reporta", () => {
  it("el limite de error global y el de ruta (RutaBoundary) reportan la pantalla que lanza", async () => {
    renderComponent(<ErrorBoundaryRaiz><Rota /></ErrorBoundaryRaiz>).unmount();
    expect(enviados).toHaveLength(1);
    olvidarReportes();
    const quitar = instalarReporteDePantallas();
    renderComponent(<RutaBoundary resetKey="a"><Rota /></RutaBoundary>).unmount();
    quitar();
    expect(enviados).toHaveLength(2);
    expect(await leer(enviados[1]!.cuerpo)).toMatchObject({ tipo: "pantalla", nombre: "TypeError" });
  });

  it("un chunk que no baja se reporta aunque la pagina se recargue sola", async () => {
    window.sessionStorage.setItem("atiende:recarga-por-chunk", String(Date.now())); // en jsdom no hay reload real
    const quitar = instalarManejadorPreloadError(window);
    window.dispatchEvent(Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: new Error("Failed to fetch dynamically imported module: https://app.test/assets/Pedidos-x.js") }));
    quitar();
    expect(await leer(enviados[0]!.cuerpo)).toMatchObject({ tipo: "carga", mensaje: "Failed to fetch dynamically imported module: /assets/Pedidos-x.js" });
  });
});
