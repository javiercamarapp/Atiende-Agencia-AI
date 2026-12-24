// Navegacion del marco (VerticalShell): en escritorio la pildora de grupos y el menu de cuenta; en movil el dock y el cajon «Más».
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

export interface EnlaceNav {
  readonly texto: string;
  readonly href: string;
}

/** El dock sustituye a la barra de grupos por debajo de 861 px. */
export function esMovil(page: Page): boolean {
  const v = page.viewportSize();
  return v !== null && v.width < 861;
}

/** La pildora de grupos (en movil existe en el DOM pero va oculta). */
export function barraGrupos(page: Page): Locator {
  return page.getByTestId("barra-grupos").filter({ visible: true });
}

export const sidebar = barraGrupos;

export function botonCuenta(page: Page): Locator {
  return page.locator(".sk-user > button");
}

export function menuCuenta(page: Page): Locator {
  return page.locator(".sk-user .pop");
}

export function barraMovil(page: Page): Locator {
  return page.getByRole("navigation", { name: "Navegación móvil" });
}

/** Los menus de grupo estan siempre en el DOM (se muestran al abrir): se leen sin abrirlos. */
async function leerEnlaces(raiz: Locator): Promise<EnlaceNav[]> {
  return raiz.locator("a[href]").evaluateAll((as) =>
    as.map((a) => ({ texto: (a.querySelector("span")?.textContent ?? a.textContent ?? a.getAttribute("aria-label") ?? "").trim(), href: a.getAttribute("href") ?? "" })),
  );
}

function sinRepetir(lista: readonly EnlaceNav[]): EnlaceNav[] {
  const vistas = new Set<string>();
  return lista.filter((e) => (vistas.has(e.href) ? false : (vistas.add(e.href), true)));
}

/** Destinos de escritorio: grupos, menu de cuenta y campana. */
export async function enlacesSidebar(page: Page): Promise<EnlaceNav[]> {
  await expect(barraGrupos(page)).toBeVisible();
  const campana = page.getByTestId("barra-campana");
  const href = (await campana.count()) > 0 ? await campana.getAttribute("href") : null;
  return sinRepetir([...(await leerEnlaces(barraGrupos(page))), ...(await leerEnlaces(menuCuenta(page))), ...(href ? [{ texto: "Notificaciones", href }] : [])]);
}

/** Abre el menu (grupo o cuenta) que contiene `href` y devuelve su enlace visible. */
async function abrirGrupoDe(page: Page, href: string): Promise<Locator> {
  const barra = barraGrupos(page);
  await expect(barra).toBeVisible();
  const grupo = barra.locator(".sk-g", { has: page.locator(`a[href="${href}"]`) }).first();
  if ((await grupo.count()) > 0) {
    const boton = grupo.locator("button.t");
    if ((await boton.count()) > 0) await boton.click();
    return grupo.locator(`a[href="${href}"]`);
  }
  const deCuenta = menuCuenta(page).locator(`a[href="${href}"]`);
  if ((await deCuenta.count()) > 0) {
    await botonCuenta(page).click();
    return deCuenta;
  }
  const suelto = page.locator(`header.sk-top a[href="${href}"]`).last();
  if ((await suelto.count()) > 0) return suelto;
  throw new Error(`La barra superior no tiene ningun enlace a ${href}`);
}

export async function abrirMasMovil(page: Page): Promise<Locator> {
  await barraMovil(page).getByRole("button", { name: "Más" }).click();
  const hoja = page.getByRole("dialog", { name: "Más secciones" });
  await expect(hoja).toBeVisible();
  return hoja;
}

/** Enlaces de la hoja "Más" del movil: son TODAS las secciones del panel. */
export async function enlacesMasMovil(page: Page): Promise<EnlaceNav[]> {
  const hoja = await abrirMasMovil(page);
  const enlaces = await leerEnlaces(hoja);
  await page.keyboard.press("Escape");
  await expect(hoja).toBeHidden();
  return enlaces;
}

/** Todas las secciones navegables del panel actual, segun el viewport. */
export async function seccionesDelPanel(page: Page): Promise<EnlaceNav[]> {
  const todas = esMovil(page) ? await enlacesMasMovil(page) : await enlacesSidebar(page);
  const vistas = new Set<string>();
  return todas.filter((e) => (vistas.has(e.href) ? false : (vistas.add(e.href), true)));
}

/** Navega a una seccion con un clic real en su enlace (en movil, via la hoja "Más"). */
export async function irASeccion(page: Page, enlace: EnlaceNav): Promise<void> {
  if (esMovil(page)) {
    const hoja = await abrirMasMovil(page);
    // `.first()`: una pildora de la seccion "Cuenta" puede repetir un destino del menu (p. ej. "Pregúntale a tus datos" de restaurantes).
    await hoja.locator(`a[href="${enlace.href}"]`).first().click();
    await expect(hoja).toBeHidden();
  } else {
    await (await abrirGrupoDe(page, enlace.href)).click();
  }
  // La ruta es exacta; la query es opcional: algunas pantallas (el CFO) completan sus filtros por defecto en la URL al cargar.
  await expect(page).toHaveURL(new RegExp(`${enlace.href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\?.*)?$`));
  // R-37: las pantallas son chunks perezosos; la URL cambia primero y la ruta se confirma (contenido, barra y h1) al bajar el chunk.
  await expect(page.locator(`[data-ruta-confirmada="${enlace.href}"]`)).toBeAttached();
}
