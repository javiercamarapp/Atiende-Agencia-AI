// @vitest-environment jsdom
// La capa de arranque se suelta aunque la pantalla cambie sola (relojes, sondeos): solo una carga reinicia su espera.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRANQUE_ESTABLE_MS, gobernarArranque } from "../src/lib/arranque.ts";

describe("capa de arranque en una pantalla que se actualiza sola", () => {
  let limpiar: () => void = () => undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    delete document.documentElement.dataset.arranque;
    document.body.innerHTML = '<div id="root"><main><p>0</p></main></div>';
    limpiar = gobernarArranque({ raiz: document.documentElement, documento: document, ruta: () => "/restaurantes/demo/pedidos" });
  });
  afterEach(() => {
    limpiar();
    vi.useRealTimers();
  });

  const latir = async (veces: number, cadaMs: number) => {
    for (let i = 1; i <= veces; i++) {
      document.querySelector("main")!.append(document.createElement("i"));
      await vi.advanceTimersByTimeAsync(cadaMs);
    }
  };

  it("se suelta a tiempo aunque el contenido cambie cada 100 ms", async () => {
    await latir(Math.ceil(ARRANQUE_ESTABLE_MS / 100) + 1, 100);
    expect(document.documentElement.dataset.arranque).toBe("suelto");
  });

  it("una carga pendiente si la detiene, y al terminar vuelve a contar completa", async () => {
    await latir(1, ARRANQUE_ESTABLE_MS / 2);
    document.querySelector("main")!.setAttribute("aria-busy", "true");
    const dentro = document.createElement("section");
    dentro.setAttribute("aria-busy", "true");
    document.querySelector("main")!.append(dentro);
    await vi.advanceTimersByTimeAsync(ARRANQUE_ESTABLE_MS * 2);
    expect(document.documentElement.dataset.arranque).toBeUndefined();
    dentro.remove();
    await vi.advanceTimersByTimeAsync(ARRANQUE_ESTABLE_MS - 50);
    expect(document.documentElement.dataset.arranque).toBeUndefined();
    await vi.advanceTimersByTimeAsync(100);
    expect(document.documentElement.dataset.arranque).toBe("suelto");
  });
  it("el mapa de En vivo cargando no la detiene: las cifras ya se pueden leer", async () => {
    document.querySelector("main")!.innerHTML = '<figure data-testid="mapa-base"><div aria-busy="true"></div></figure>';
    await vi.advanceTimersByTimeAsync(ARRANQUE_ESTABLE_MS + 100);
    expect(document.documentElement.dataset.arranque).toBe("suelto");
  });
  it("lo que espera a que se baje hasta él (el mapa de Sucursales en el teléfono) no tapa la pantalla", async () => {
    document.querySelector("main")!.innerHTML = '<div data-carga-diferida=""><div aria-busy="true"></div></div>';
    await vi.advanceTimersByTimeAsync(ARRANQUE_ESTABLE_MS + 100);
    expect(document.documentElement.dataset.arranque).toBe("suelto");
  });
});
