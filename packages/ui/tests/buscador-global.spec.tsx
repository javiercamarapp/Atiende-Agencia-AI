// @vitest-environment jsdom
// Buscador Ctrl K: un fallo del servidor nunca se presenta como «Sin resultados», y las pantallas fuera del menú también se encuentran.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSCAR_ESPERA_MS, BuscadorGlobal, filtrarPantallas } from "../src/components/navegacion/BuscadorGlobal";

const Icono = () => null;
const SECCIONES = [{ title: "Consola", items: [{ to: "/c", label: "Consumo y costos", icon: Icono }] }];
const DESTINOS = [{ titulo: "Planes y precios", detalle: "Consumo y costos", to: "/c?tab=planes" }];

describe("filtrarPantallas", () => {
  it("los destinos extra solo salen al escribir", () => {
    expect(filtrarPantallas(SECCIONES, "", DESTINOS).map((p) => p.to)).toEqual(["/c"]);
    expect(filtrarPantallas(SECCIONES, "plan", DESTINOS).map((p) => p.to)).toEqual(["/c?tab=planes"]);
  });
});

describe("BuscadorGlobal", () => {
  let raiz: Root;
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const caja = document.createElement("div");
    document.body.append(caja);
    raiz = createRoot(caja);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  async function buscar(remoto: () => Promise<never>) {
    act(() =>
      raiz.render(
        <MemoryRouter>
          <BuscadorGlobal abierto onOpenChange={() => undefined} sections={SECCIONES} buscarRemoto={remoto} />
        </MemoryRouter>,
      ),
    );
    const campo = document.querySelector<HTMLInputElement>('[data-testid="buscador-campo"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, "mariso");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSCAR_ESPERA_MS + 10);
    });
    return document.querySelector('[data-testid="buscador-resultados"] [role="status"]')!.textContent;
  }

  it("si el servidor falla lo dice, no afirma que no hay resultados", async () => {
    const texto = await buscar(() => Promise.reject(new Error("500")));
    expect(texto).not.toContain("Sin resultados");
    expect(texto).not.toBe("");
  });
});
