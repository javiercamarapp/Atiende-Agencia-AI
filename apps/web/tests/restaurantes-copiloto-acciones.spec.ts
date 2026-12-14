// Acciones del Copiloto de restaurantes sobre la tabla de promociones: pausar / reactivar usan el MISMO PATCH de la pantalla de
// Promociones (rol, alcance y bitacora del servidor); el id se resuelve con el estado ACTUAL del servidor al confirmar.
import { describe, expect, it } from "vitest";
import type { CopilotoBloque } from "@atiende/ui";
import { accionesCopilotoRestaurantes, MAX_ACCIONES_POR_TABLA } from "../src/verticals/restaurantes/lib/copiloto-acciones.ts";

const API = "https://api.test";
const PROP = "prop-1";
const bloque = (rows: CopilotoBloque["rows"], tool = "promociones"): CopilotoBloque => ({ tool, title: "Promociones", columns: [], rows, truncated: false });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fetchFalso(promos: { id: string; code: string; isActive: boolean }[], patch: (status: number) => Response = () => json(200, { promotion: {} })) {
  const llamadas: { url: string; method: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    llamadas.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if ((init?.method ?? "GET") === "GET") return json(200, { promotions: promos });
    return patch(200);
  }) as unknown as typeof fetch;
  return { fetchImpl, llamadas };
}

describe("accionesCopilotoRestaurantes", () => {
  it("solo la tabla de promociones: Pausar las activas y Reactivar las pausadas; filas sin codigo o con estado raro no tienen boton", () => {
    const acciones = accionesCopilotoRestaurantes({ fetchImpl: fetch, apiBaseUrl: API, token: "tok", propertyId: PROP });
    expect(acciones(bloque([{ codigo: "2X1", activa: "Sí" }], "ventas_por_dia"))).toEqual([]);
    const lista = acciones(bloque([{ codigo: "2X1", activa: "Sí" }, { codigo: "VERANO", activa: "No" }, { codigo: "", activa: "Sí" }, { codigo: "RARO", activa: "quizá" }, { codigo: 5, activa: "Sí" }]));
    expect(lista.map((a) => [a.id, a.etiqueta, a.confirmar, a.tono])).toEqual([
      ["promocion:pausar:2X1", "Pausar 2X1", "Pausar promoción", "danger"],
      ["promocion:reactivar:VERANO", "Reactivar VERANO", "Reactivar promoción", "default"],
    ]);
    expect(lista[0]!.descripcion).toContain("bitácora");
  });

  it("como mucho MAX_ACCIONES_POR_TABLA botones", () => {
    const filas = Array.from({ length: 25 }, (_, i) => ({ codigo: `P${i}`, activa: "Sí" }));
    expect(accionesCopilotoRestaurantes({ fetchImpl: fetch, apiBaseUrl: API, token: "tok", propertyId: PROP })(bloque(filas))).toHaveLength(MAX_ACCIONES_POR_TABLA);
  });

  it("ejecutar: lee las promociones actuales, resuelve el id por codigo y hace el PATCH { isActive } de la pantalla de Promociones", async () => {
    const { fetchImpl, llamadas } = fetchFalso([{ id: "p-9", code: "2X1", isActive: true }]);
    const [pausar] = accionesCopilotoRestaurantes({ fetchImpl, apiBaseUrl: API, token: "tok", propertyId: PROP })(bloque([{ codigo: "2X1", activa: "Sí" }]));
    expect(await pausar!.ejecutar()).toBe("Promoción 2X1 pausada.");
    expect(llamadas).toEqual([
      { url: `${API}/v1/restaurantes/${PROP}/admin/promotions`, method: "GET", body: null },
      { url: `${API}/v1/restaurantes/${PROP}/admin/promotions/p-9`, method: "PATCH", body: { isActive: false } },
    ]);
  });

  it("si ya estaba en ese estado no hace PATCH; si ya no existe, error legible y sin PATCH; un 403 del servidor llega como error", async () => {
    const ya = fetchFalso([{ id: "p-9", code: "2X1", isActive: false }]);
    const [a] = accionesCopilotoRestaurantes({ fetchImpl: ya.fetchImpl, apiBaseUrl: API, token: "tok", propertyId: PROP })(bloque([{ codigo: "2X1", activa: "Sí" }]));
    expect(await a!.ejecutar()).toContain("ya estaba");
    expect(ya.llamadas.map((l) => l.method)).toEqual(["GET"]);

    const borrada = fetchFalso([]);
    const [b] = accionesCopilotoRestaurantes({ fetchImpl: borrada.fetchImpl, apiBaseUrl: API, token: "tok", propertyId: PROP })(bloque([{ codigo: "2X1", activa: "Sí" }]));
    await expect(b!.ejecutar()).rejects.toThrow("La promoción 2X1 ya no existe.");
    expect(borrada.llamadas.map((l) => l.method)).toEqual(["GET"]);

    const prohibido = fetchFalso([{ id: "p-9", code: "2X1", isActive: true }], () => json(403, { message: "No tienes permiso para esta acción." }));
    const [c] = accionesCopilotoRestaurantes({ fetchImpl: prohibido.fetchImpl, apiBaseUrl: API, token: "tok", propertyId: PROP })(bloque([{ codigo: "2X1", activa: "Sí" }]));
    await expect(c!.ejecutar()).rejects.toThrow();
  });
});
