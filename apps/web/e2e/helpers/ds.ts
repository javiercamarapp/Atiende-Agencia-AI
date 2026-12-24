// Aserciones comunes de las pantallas: un solo <main>, enlace para saltar al contenido, foco y sin desborde.
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

/** Un unico <main> (el del shell) y ninguno anidado: HTML valido y un solo landmark principal. */
export async function afirmarUnSoloMain(page: Page): Promise<void> {
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.locator("main main")).toHaveCount(0);
}

/** El primer Tab alcanza "Saltar al contenido" y activarlo mueve el foco al <main id="contenido-principal">. */
export async function afirmarSkipLink(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Saltar al contenido" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#contenido-principal")).toBeFocused();
}

/** Sin desbordamiento horizontal de la pagina (importante en 375 px). */
export async function afirmarSinScrollHorizontal(page: Page): Promise<void> {
  const desborda = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(desborda, "la pagina desborda en horizontal").toBe(false);
}

const SALUDO = /^(Buenos días|Buenas tardes|Buenas noches)/;

/** El Inicio tiene un solo nivel 1 y es el saludo. */
export async function afirmarEncabezadoResumen(page: Page): Promise<void> {
  const nivel1 = page.getByRole("heading", { level: 1 });
  await expect(nivel1).toHaveCount(1);
  await expect(nivel1).toContainText(SALUDO);
}
