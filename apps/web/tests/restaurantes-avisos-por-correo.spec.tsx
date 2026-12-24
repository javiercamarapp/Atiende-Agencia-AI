// @vitest-environment jsdom
//
// Avisos por correo: dos interruptores independientes que solo cambian cuando el servidor confirma.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AvisosPorCorreo } from "../src/verticals/restaurantes/components/AvisosPorCorreo.tsx";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let r: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;
const PROPS = { apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1" };
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const esperar = () => act(async () => { await flushMicrotasks(); await flushMicrotasks(); });
const interruptor = (nombre: string) => r!.container.querySelector<HTMLElement>(`[role="switch"][aria-label="Recibir por correo: ${nombre}"]`)!;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  r?.unmount();
  r = undefined;
  vi.unstubAllGlobals();
});

async function montar(role: string, get: unknown, put: () => Response = () => json({ ok: true })) {
  fetchMock.mockImplementation(async (_u: string, i?: RequestInit) => (i?.method === "PUT" ? put() : json(get)));
  r = renderComponent(<AvisosPorCorreo {...PROPS} role={role} />);
  await esperar();
}

describe("AvisosPorCorreo", () => {
  it("apaga el resumen sin tocar los avisos urgentes", async () => {
    await montar("owner", { disponible: true, avisos: true, resumen: true });
    click(interruptor("Resumen del día"));
    await esperar();
    const put = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PUT")!;
    expect(put[0]).toBe("https://api.test/v1/restaurantes/prop-1/admin/avisos/correo");
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ canal: "resumen", enabled: false });
    expect(interruptor("Resumen del día").getAttribute("aria-checked")).toBe("false");
    expect(interruptor("Avisos urgentes").getAttribute("aria-checked")).toBe("true");
  });

  it("si el servidor falla, el interruptor no se mueve y lo dice", async () => {
    await montar("admin", { disponible: true, avisos: true, resumen: true }, () => json({ message: "no" }, 500));
    click(interruptor("Avisos urgentes"));
    await esperar();
    expect(interruptor("Avisos urgentes").getAttribute("aria-checked")).toBe("true");
    expect(r!.container.querySelector("[role=status]")!.textContent).toBe("No se pudo guardar el cambio.");
  });

  it("base sin migrar: estado honesto sin interruptores; el personal no ve nada ni llama al servidor", async () => {
    await montar("owner", { disponible: false, avisos: true, resumen: true });
    expect(r!.container.querySelector("[role=switch]")).toBeNull();
    expect(r!.container.textContent).toContain("todavía no están activos");
    r!.unmount();
    fetchMock.mockClear();
    await montar("staff", {});
    expect(r!.container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
