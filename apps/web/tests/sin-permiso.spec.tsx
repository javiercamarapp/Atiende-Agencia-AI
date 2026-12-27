// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SinPermiso } from "../src/verticals/restaurantes/components/SinPermiso.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SinPermiso", () => {
  it("dice por qué y lleva al Inicio de esa misma cuenta", async () => {
    const caja = document.createElement("div");
    const raiz = createRoot(caja);
    await act(async () =>
      raiz.render(
        <MemoryRouter initialEntries={["/restaurantes/la-ermita/finanzas/cobros"]}>
          <Routes>
            <Route path="/restaurantes/:orgSlug/*" element={<SinPermiso titulo="Solo para dueño o administrador" mensaje="Pídele acceso al dueño." nivel={1} />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    expect(caja.querySelector('[role="heading"][aria-level="1"]')?.textContent).toBe("Solo para dueño o administrador");
    expect(caja.querySelector("a")?.getAttribute("href")).toBe("/restaurantes/la-ermita");
    expect(caja.querySelector("a")?.textContent).toBe("Ir al Inicio");
    await act(async () => raiz.unmount());
  });
});
