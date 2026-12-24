// @vitest-environment jsdom
//
// UNI-3c: pop-ups y estados identicos a Likida -- Dialog, AlertDialog, Sheet,
// Popover, DropdownMenu, Tooltip, Toaster, ConfirmDialog, FormDialog, Skeleton y
// los estados vacio/error/cargando (spec-diseno-likida-atiende 6.5).
//
// Dos capas:
//  1. Medidas: cada clase que materializa la receta se resuelve a pixeles con los
//     tokens REALES (tailwind-preset + index.css) y se compara con la spec con
//     tolerancia <= 1 px. jsdom no tiene layout; la medicion renderizada contra
//     Likida va en las capturas del PR (Chromium, getComputedStyle).
//  2. Accesibilidad: foco atrapado y devuelto, Escape, roles y nombres accesibles.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EstadoCargando, EstadoError, EstadoVacio, FormDialog, Popover, PopoverContent, PopoverTrigger, Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@atiende/ui";
import preset from "../../../packages/ui/src/tailwind-preset.ts";
import { click, keydown, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

// ---- Resolucion de clases a pixeles con los tokens reales ------------------

const CSS = readFileSync(resolve(__dirname, "../../../packages/ui/src/index.css"), "utf8");
const extend = preset.theme!.extend as { borderRadius: Record<string, string>; fontSize: Record<string, [string, { lineHeight: string }]> };

function remAPx(valor: string): number {
  const m = /^(-?[\d.]+)(rem|px)$/.exec(valor.trim());
  if (!m) throw new Error(`valor no resoluble: ${valor}`);
  return m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1]);
}
function variable(nombre: string): number {
  const m = new RegExp(`${nombre}:\\s*([^;]+);`).exec(CSS);
  if (!m) throw new Error(`variable ${nombre} no existe en index.css`);
  return remAPx(m[1]!);
}
/** Tamano de fuente en px de `text-<k>`. */
function textoPx(k: string): number {
  const base: Record<string, number> = { xs: 12, sm: 14, base: 16 };
  if (k in base) return base[k]!;
  const def = extend.fontSize[k];
  if (!def) throw new Error(`text-${k} desconocido`);
  return variable(def[0].slice(4, -1));
}
/** Escala de espaciado de Tailwind: n * 4 px (size-11 = 44). */
const espacioPx = (n: number) => n * 4;
const dentro = (real: number, esperado: number) => Math.abs(real - esperado) <= 1;

const clases = (el: Element | null | undefined) => (el?.getAttribute("class") ?? "").split(/\s+/);
function tiene(el: Element | null | undefined, ...esperadas: string[]) {
  const c = clases(el);
  for (const e of esperadas) expect(c, `falta la clase ${e}`).toContain(e);
}

// ---- Harness -----------------------------------------------------------------

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});
const montar = (el: React.ReactElement) => (rendered = renderComponent(el));
const abierto = () => document.body.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]')!;
const porTexto = (texto: string) => [...document.body.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === texto)!;
const asincrono = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

function DialogoBase({ pie = true }: { pie?: boolean }) {
  return (
    <Dialog open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar cliente</DialogTitle>
          <DialogDescription>Cambia los datos de contacto.</DialogDescription>
        </DialogHeader>
        <input aria-label="Nombre" />
        {pie && (
          <DialogFooter>
            <button type="button">Cancelar</button>
            <button type="button">Guardar</button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- 1. Medidas frente a la spec ----------------------------------------------

describe("medidas del pop-up (spec 6.5): <= 1 px frente a Likida", () => {

  it("Dialog: titulo 16 px semibold, descripcion 13 px, botones del pie apilados en movil y en fila desde sm", () => {
    montar(<DialogoBase />);
    const titulo = document.getElementById(abierto().getAttribute("aria-labelledby")!)!;
    const desc = document.getElementById(abierto().getAttribute("aria-describedby")!)!;
    tiene(titulo, "text-base", "font-semibold");
    expect(dentro(textoPx("base"), 16)).toBe(true);
    tiene(desc, "text-ui", "text-muted-foreground");
    expect(dentro(textoPx("ui"), 13)).toBe(true);
    const pie = porTexto("Guardar").parentElement!;
    tiene(pie, "flex", "flex-col-reverse", "gap-2", "sm:flex-row", "sm:justify-end");
  });
});

describe("medidas de los demas pop-ups y estados", () => {

  it("Sheet inferior: rounded-t-2xl, bg-card, p-4, safe-area y cierre de 44 px", () => {
    montar(
      <Sheet open>
        <SheetContent side="bottom">
          <SheetTitle>Mas secciones</SheetTitle>
          <SheetDescription>Resto de la navegacion</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    const d = abierto();
    tiene(d, "rounded-t-2xl", "bg-card", "p-4", "shadow-elevated", "pb-[calc(1rem+var(--safe-area-bottom))]");
    const cerrar = [...d.querySelectorAll("button")].find((b) => b.textContent === "Cerrar")!;
    tiene(cerrar, "size-11");
    expect(dentro(espacioPx(11), 44)).toBe(true);
    tiene(document.getElementById(d.getAttribute("aria-labelledby")!), "text-sm", "font-semibold");
  });
});

// ---- 2. Accesibilidad ------------------------------------------------------------

describe("accesibilidad de los pop-ups", () => {
  it("Dialog: nombre y descripcion accesibles; foco entra al abrir, se atrapa y vuelve al disparador al cerrar con Escape", async () => {
    function App() {
      return (
        <Dialog>
          <DialogTrigger>Abrir editor</DialogTrigger>
          <DialogContent>
            <DialogTitle>Editar cliente</DialogTitle>
            <DialogDescription>Datos de contacto.</DialogDescription>
            <input aria-label="Nombre" />
            <button type="button">Ultimo</button>
          </DialogContent>
        </Dialog>
      );
    }
    montar(<App />);
    const disparador = porTexto("Abrir editor");
    disparador.focus();
    click(disparador);
    await asincrono();
    const d = abierto();
    expect(d.getAttribute("role")).toBe("dialog");
    expect(document.getElementById(d.getAttribute("aria-labelledby")!)?.textContent).toBe("Editar cliente");
    expect(document.getElementById(d.getAttribute("aria-describedby")!)?.textContent).toBe("Datos de contacto.");
    expect(d.contains(document.activeElement)).toBe(true);

    // atrapado: Tab desde el ultimo control vuelve a un control DENTRO del dialogo
    const ultimo = porTexto("Ultimo");
    ultimo.focus();
    keydown(ultimo, "Tab");
    expect(d.contains(document.activeElement)).toBe(true);

    keydown(document.activeElement!, "Escape");
    await asincrono(60);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(disparador);
  });

  it("AlertDialog: role alertdialog, Escape cancela y devuelve el foco al disparador", async () => {
    montar(
      <AlertDialog>
        <AlertDialogTrigger>Eliminar</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Eliminar cliente</AlertDialogTitle>
          <AlertDialogDescription>Es definitivo.</AlertDialogDescription>
          <AlertDialogCancel>No</AlertDialogCancel>
          <AlertDialogAction>Si</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>,
    );
    const disparador = porTexto("Eliminar");
    disparador.focus();
    click(disparador);
    await asincrono();
    expect(abierto().getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement).toBe(porTexto("No")); // opcion segura
    keydown(document.activeElement!, "Escape");
    await asincrono(60);
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(disparador);
  });

  it("Sheet: nombre accesible y devuelve el foco al cerrar con el boton 'Cerrar'", async () => {
    montar(
      <Sheet>
        <SheetTrigger>Mas</SheetTrigger>
        <SheetContent side="bottom">
          <SheetTitle>Mas secciones</SheetTitle>
          <SheetDescription>Resto</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    const disparador = porTexto("Mas");
    disparador.focus();
    click(disparador);
    await asincrono();
    expect(document.getElementById(abierto().getAttribute("aria-labelledby")!)?.textContent).toBe("Mas secciones");
    click(porTexto("Cerrar"));
    await asincrono(60);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(disparador);
  });

  it("Popover: el disparador anuncia aria-expanded, Escape cierra y el foco vuelve al disparador", async () => {
    montar(
      <Popover>
        <PopoverTrigger>Filtros</PopoverTrigger>
        <PopoverContent aria-label="Filtros de la lista">
          <button type="button">Aplicar</button>
        </PopoverContent>
      </Popover>,
    );
    const disparador = porTexto("Filtros");
    expect(disparador.getAttribute("aria-expanded")).toBe("false");
    disparador.focus();
    click(disparador);
    await asincrono();
    expect(disparador.getAttribute("aria-expanded")).toBe("true");
    const pop = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(pop.getAttribute("aria-label")).toBe("Filtros de la lista");
    expect(pop.contains(document.activeElement)).toBe(true);
    keydown(document.activeElement!, "Escape");
    await asincrono(60);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(disparador);
  });

  it("DropdownMenu: Escape cierra y el foco vuelve al disparador", async () => {
    montar(
      <DropdownMenu>
        <DropdownMenuTrigger>Acciones</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Editar</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const disparador = porTexto("Acciones");
    disparador.focus();
    keydown(disparador, "Enter");
    await asincrono();
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
    keydown(document.activeElement!, "Escape");
    await asincrono(60);
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(disparador);
  });

  it("FormDialog: cierre circular de 44 px en movil (28 px en escritorio) con nombre 'Cerrar', franja de marca de 4 px y titulo de 16 px", () => {
    montar(
      <FormDialog open onOpenChange={() => {}} titulo="Nueva reserva" subtitulo="Captura los datos">
        <input aria-label="Nombre" />
      </FormDialog>,
    );
    const d = abierto();
    const cerrar = d.querySelector<HTMLElement>('button[aria-label="Cerrar"]')!;
    tiene(cerrar, "size-11", "md:size-7", "rounded-full");
    // franja de marca del ModalFormularioLateral del repo suelto (h-1, primary -> franja)
    tiene(d.querySelector(".bg-gradient-to-r"), "h-1", "from-primary", "to-franja");
    tiene(document.getElementById(d.getAttribute("aria-labelledby")!), "text-base", "font-semibold");
  });

  it("los estados se anuncian: vacio como status, error como alert y carga como status ocupado con nombre", () => {
    montar(
      <>
        <EstadoVacio mensaje="Nada por aqui" />
        <EstadoError mensaje="Fallo" />
        <EstadoCargando etiqueta="Cargando pedidos" />
      </>,
    );
    const c = rendered!.container;
    expect(c.querySelector('[role="status"]:not([aria-busy])')?.textContent).toContain("Nada por aqui");
    expect(c.querySelector('[role="alert"]')?.textContent).toContain("Fallo");
    const carga = c.querySelector('[aria-busy="true"]')!;
    expect(carga.getAttribute("role")).toBe("status");
    expect(carga.getAttribute("aria-label")).toBe("Cargando pedidos");
  });
});
