// Dialogos: abrir, cerrar con Cancelar o Escape y comprobar que NO se disparo ninguna escritura.
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import type { ClienteMock } from "../mock-api/cliente.ts";

export function dialogo(page: Page, nombre?: string | RegExp): Locator {
  return nombre === undefined ? page.getByRole("dialog").or(page.getByRole("alertdialog")) : page.getByRole("dialog", { name: nombre }).or(page.getByRole("alertdialog", { name: nombre }));
}

/**
 * Como una persona: se cierra cuando ya termino de entrar. Radix escucha el teclado y el clic fuera un instante despues de montar el dialogo: un
 * Escape en los primeros 20 ms, que nadie alcanza a dar, se pierde.
 */
export async function terminoDeEntrar(d: Locator): Promise<void> {
  await d.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined))).then(() => undefined));
}

export async function abrirDialogo(page: Page, disparador: Pick<Locator, "click">, nombre?: string | RegExp): Promise<Locator> {
  await disparador.click();
  const d = dialogo(page, nombre);
  await expect(d).toBeVisible();
  await terminoDeEntrar(d);
  return d;
}

export async function cerrarConEscape(page: Page, d: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
}

export async function cerrarConCancelar(d: Locator, nombreBoton: string | RegExp = /^(Cancelar|Volver)$/): Promise<void> {
  await d.getByRole("button", { name: nombreBoton }).click();
  await expect(d).toBeHidden();
}

/**
 * Cierra un dialogo destructivo por las dos vias de "no" (Cancelar y Escape) y comprueba que el mock NO recibio
 * ninguna escritura (POST/PUT/PATCH/DELETE). Con `verificarFoco` (por defecto true) comprueba ademas que el foco vuelve
 * al disparador al cerrar (WCAG 2.4.3). Si el disparador es un menu con su opcion (no un Locator), pasa en `foco` el boton
 * del menu, que es el que queda en pantalla.
 */
export async function afirmarCancelarNoEscribe(page: Page, mock: ClienteMock, disparador: Pick<Locator, "click">, opciones: { nombre?: string | RegExp; botonCancelar?: string | RegExp; verificarFoco?: boolean; foco?: Locator } = {}): Promise<void> {
  await mock.limpiarRegistro();
  for (const via of ["cancelar", "escape"] as const) {
    const d = await abrirDialogo(page, disparador, opciones.nombre);
    if (via === "cancelar") await cerrarConCancelar(d, opciones.botonCancelar);
    else await cerrarConEscape(page, d);
    if (opciones.verificarFoco ?? true) await expect(opciones.foco ?? (disparador as Locator)).toBeFocused();
    const escrituras = await mock.escrituras();
    expect(escrituras, `Tras cerrar con ${via} no debe haber escrituras`).toEqual([]);
  }
}
