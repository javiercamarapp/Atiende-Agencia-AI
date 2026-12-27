// Listas desplegables (`Selector` de @atiende/ui = Radix Select): el disparador es un boton `role=combobox` y las opciones viven en un portal.
// El Selector marca cada opcion con `data-valor` (el valor, no la etiqueta), de modo que estas ayudas sustituyen a
// `selectOption(valor)` / `toHaveValue(valor)` de un <select> nativo.
import { expect, type Locator, type Page } from "@playwright/test";

/** Elige la opcion de ese VALOR. */
export async function elegirValor(disparador: Locator, valor: string): Promise<void> {
  const page: Page = disparador.page();
  await disparador.click();
  await page.locator(`[role="option"][data-valor="${valor}"]`).click();
}

/** Elige la opcion por su etiqueta exacta. */
export async function elegirEtiqueta(disparador: Locator, etiqueta: string): Promise<void> {
  const page: Page = disparador.page();
  await disparador.click();
  await page.getByRole("option", { name: etiqueta, exact: true }).click();
}

/** Afirma el valor ELEGIDO (el `toHaveValue` de un <select>): abre la lista y comprueba que Radix marca esa opcion como elegida; la cierra confirmando esa misma opcion. */
export async function esperarValor(disparador: Locator, valor: string): Promise<void> {
  const page: Page = disparador.page();
  await disparador.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  const opcion = page.locator(`[role="option"][data-valor="${valor}"]`);
  await expect(opcion).toHaveAttribute("data-state", "checked");
  // Se cierra confirmando la misma opcion (no cambia nada); Escape tambien podria cerrar el dialogo que contiene la lista.
  await opcion.click();
  await expect(page.getByRole("listbox")).toBeHidden();
}

/** Elige una accion del menu «Más» de una fila (las acciones secundarias de un pedido viven ahi). */
export async function elegirOpcion(fila: Locator, nombre: string | RegExp): Promise<void> {
  const page: Page = fila.page();
  await fila.locator('[aria-haspopup="menu"]').click();
  await page.getByRole("menu").getByRole("menuitem", typeof nombre === "string" ? { name: nombre, exact: true } : { name: nombre }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** Un filtro de estado de Pedidos: a la vista si tiene pedidos; si no (o mientras se cuentan), en «Más filtros». */
export async function elegirFiltroPedidos(page: Page, nombre: string): Promise<void> {
  const aLaVista = page.locator("main .chips").getByRole("button", { name: new RegExp(`^${nombre}\\s*\\d*$`) });
  const guardado = page.getByRole("menuitem", { name: nombre, exact: true });
  await expect(async () => {
    if ((await aLaVista.count()) > 0) await aLaVista.click({ timeout: 1000 });
    else {
      await page.getByTestId("mas-filtros").click({ timeout: 1000 });
      await guardado.click({ timeout: 1000 });
    }
    await expect(aLaVista).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

/** El mapa de Pedidos: en pantallas angostas se abre con «Ver ruta»; en escritorio ya está. */
export async function abrirRutaDePedido(page: Page): Promise<void> {
  if ((page.viewportSize()?.width ?? 1280) > 860) return;
  const boton = page.getByTestId("ver-ruta");
  await expect(boton).toBeVisible();
  if ((await boton.getAttribute("aria-expanded")) !== "true") await boton.click();
}
