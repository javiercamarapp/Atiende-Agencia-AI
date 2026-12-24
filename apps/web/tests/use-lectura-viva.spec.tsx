// @vitest-environment jsdom
// Sondeo «en vivo»: sin cancelar la consulta en curso, con espera creciente ante fallos y en pausa con la pestaña oculta.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ESPERA_MAX_MS, TOPE_CONSULTA_MS, esperaTrasFallos, useLecturaViva } from "../src/verticals/restaurantes/components/envivo/useLecturaViva.ts";
import { renderComponent } from "./test-utils/render.tsx";

type R = { readonly estado: "ok"; readonly datos: number };
const avanzar = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
function renderHook<T>(usar: () => T): { readonly result: { current: T }; readonly unmount: () => void } {
  const result = {} as { current: T };
  function Sonda() {
    result.current = usar();
    return null;
  }
  const r = renderComponent(<Sonda />);
  desmontar = () => {
    desmontar = undefined;
    r.unmount();
  };
  return { result, unmount: () => desmontar?.() };
}
let desmontar: (() => void) | undefined;
let visible = "visible";
const cambiarVisibilidad = (v: string) =>
  act(async () => {
    visible = v;
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
  });

beforeEach(() => {
  vi.useFakeTimers();
  visible = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
});
afterEach(() => {
  desmontar?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useLecturaViva", () => {
  it("una consulta mas lenta que la cadencia no se cancela ni se encima: su respuesta se muestra", async () => {
    let soltar: (r: R) => void = () => undefined;
    const senales: AbortSignal[] = [];
    const leer = vi.fn((s: AbortSignal) => {
      senales.push(s);
      return new Promise<R>((r) => (soltar = r));
    });
    const { result } = renderHook(() => useLecturaViva(leer, "k", 5_000));
    await avanzar(16_000);
    expect(leer).toHaveBeenCalledTimes(1);
    expect(senales[0]!.aborted).toBe(false);
    await act(async () => soltar({ estado: "ok", datos: 7 }));
    expect(result.current.estado).toMatchObject({ fase: "ok", datos: 7, fallo: false });
    await avanzar(5_000);
    expect(leer).toHaveBeenCalledTimes(2);
  });

  it("ante fallos seguidos espera cada vez mas (10, 20 s) y conserva el ultimo dato bueno; al recuperarse vuelve a la cadencia", async () => {
    let falla = false;
    const leer = vi.fn(async (): Promise<R> => {
      if (falla) throw new Error("caido");
      return { estado: "ok", datos: 1 };
    });
    const { result } = renderHook(() => useLecturaViva(leer, "k", 5_000));
    await avanzar(0);
    falla = true;
    await avanzar(5_000);
    expect(leer).toHaveBeenCalledTimes(2);
    expect(result.current.estado).toMatchObject({ fase: "ok", datos: 1, fallo: true });
    await avanzar(9_900);
    expect(leer).toHaveBeenCalledTimes(2);
    await avanzar(200);
    expect(leer).toHaveBeenCalledTimes(3);
    falla = false;
    await avanzar(20_000);
    expect(leer).toHaveBeenCalledTimes(4);
    await avanzar(5_000);
    expect(leer).toHaveBeenCalledTimes(5);
  });

  it("esperaTrasFallos: duplica con tope y nunca baja de la cadencia", () => {
    expect([0, 1, 2, 3, 50].map((n) => esperaTrasFallos(15_000, n))).toEqual([15_000, 30_000, 60_000, 120_000, ESPERA_MAX_MS]);
    expect(esperaTrasFallos(300_000, 4)).toBe(300_000);
  });

  it("con la pestaña oculta no consulta; al volver consulta de inmediato", async () => {
    const leer = vi.fn(async (): Promise<R> => ({ estado: "ok", datos: 1 }));
    renderHook(() => useLecturaViva(leer, "k", 5_000));
    await avanzar(0);
    await cambiarVisibilidad("hidden");
    await avanzar(60_000);
    expect(leer).toHaveBeenCalledTimes(1);
    await cambiarVisibilidad("visible");
    expect(leer).toHaveBeenCalledTimes(2);
  });

  it("una consulta colgada vence, cuenta como fallo y el sondeo sigue; al desmontar se cancela la que va en curso", async () => {
    const senales: AbortSignal[] = [];
    const leer = vi.fn((s: AbortSignal) => {
      senales.push(s);
      return new Promise<R>(() => undefined);
    });
    const { result, unmount } = renderHook(() => useLecturaViva(leer, "k", 5_000));
    await avanzar(TOPE_CONSULTA_MS);
    expect(senales[0]!.aborted).toBe(true);
    expect(result.current.estado).toMatchObject({ fase: "error" });
    await avanzar(10_000);
    expect(leer).toHaveBeenCalledTimes(2);
    unmount();
    expect(senales[1]!.aborted).toBe(true);
  });
});
