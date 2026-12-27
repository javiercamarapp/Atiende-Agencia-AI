// @vitest-environment jsdom
// Al cerrar un diálogo, el foco vuelve al botón que lo abrió (BUG-E2E-001): con `open`, desde un menú y montado solo mientras está abierto.
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfirmDialog, Drawer, FormDialog, Sheet, SheetContent, SheetTitle } from "../src/index";
import { devolverFoco, origenDelFoco } from "../src/lib/retorno-foco";

let raiz: Root;
let caja: HTMLDivElement;
beforeEach(() => {
  caja = document.createElement("div");
  document.body.append(caja);
  raiz = createRoot(caja);
});
afterEach(() => {
  flushSync(() => raiz.unmount());
  document.body.innerHTML = "";
});

const pausa = () => new Promise((r) => setTimeout(r, 30));
const pintar = async (ui: React.ReactElement) => {
  flushSync(() => raiz.render(ui));
  await pausa();
};
const boton = (texto: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === texto)!;
const tocar = async (b: HTMLElement) => {
  b.focus();
  flushSync(() => b.click());
  await pausa();
};
const escape = async () => {
  flushSync(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await pausa();
};

type Cual = "form" | "confirm" | "sheet" | "drawer";
function Pantalla({ cual, soloAbierto = false }: { readonly cual: Cual; readonly soloAbierto?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const comun = { open: abierto, onOpenChange: setAbierto };
  const dialogo =
    cual === "form" ? (
      <FormDialog {...comun} titulo="Formulario">
        <input autoFocus aria-label="Nombre" />
      </FormDialog>
    ) : cual === "confirm" ? (
      <ConfirmDialog {...comun} titulo="Dar de baja" onConfirm={() => undefined} />
    ) : cual === "drawer" ? (
      <Drawer {...comun} titulo="Panel">
        <input autoFocus aria-label="Nombre" />
      </Drawer>
    ) : (
      <Sheet {...comun}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Hoja</SheetTitle>
        </SheetContent>
      </Sheet>
    );
  return (
    <>
      <button type="button">Otro</button>
      <button type="button" onClick={() => setAbierto(true)}>Abrir</button>
      {soloAbierto && !abierto ? null : dialogo}
    </>
  );
}

describe("el foco vuelve a quien abrió", () => {
  for (const cual of ["form", "confirm", "sheet", "drawer"] as const) {
    for (const soloAbierto of [false, true]) {
      it(`${cual}, ${soloAbierto ? "montado solo al abrir" : "siempre montado"}, dos veces seguidas`, async () => {
        await pintar(<Pantalla cual={cual} soloAbierto={soloAbierto} />);
        for (let i = 0; i < 2; i++) {
          await tocar(boton("Abrir"));
          expect(document.activeElement!.closest('[role="dialog"], [role="alertdialog"]')).not.toBeNull();
          await escape();
          expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
          expect(document.activeElement).toBe(boton("Abrir"));
        }
      });
    }
  }

  it("desde una opción de menú, el origen incluye el botón del menú, que es el que queda", () => {
    caja.innerHTML = `<button id="b">Más acciones</button><div role="menu" aria-labelledby="b"><div role="menuitem" tabindex="-1" id="op">Dar de baja</div></div>`;
    document.getElementById("op")!.focus();
    const origen = origenDelFoco(document);
    expect(origen.map((e) => e.id)).toEqual(["op", "b"]);
    caja.querySelector('[role="menu"]')!.remove();
    expect(devolverFoco(origen)).toBe(true);
    expect(document.activeElement!.id).toBe("b");
  });

  it("si quien abrió ya no está o quedó desactivado, no se fuerza nada", () => {
    caja.innerHTML = `<button id="a">A</button>`;
    const a = document.getElementById("a") as HTMLButtonElement;
    a.focus();
    const origen = origenDelFoco(document);
    a.disabled = true;
    expect(devolverFoco(origen)).toBe(false);
    a.remove();
    expect(devolverFoco(origen)).toBe(false);
    expect(devolverFoco([])).toBe(false);
  });
});
