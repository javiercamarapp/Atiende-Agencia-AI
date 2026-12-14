// Navegacion de escritorio de VerticalShell -- la barra superior de grupos (rediseño estilo Skipper, 14-dic-2026; menus en Popover)
// o el Sidebar del diseño legado -- y la barra inferior + hoja "Más" (movil).
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

export interface EnlaceNav {
  readonly texto: string;
  readonly href: string;
}

export function esMovil(page: Page): boolean {
  const v = page.viewportSize();
  return v !== null && v.width < 768;
}

/** Navegacion de escritorio: la barra de grupos (ds3, por omision) o el Sidebar (diseño legado). */
export function sidebar(page: Page): Locator {
  return page.getByRole("complementary", { name: "Navegación principal" }).or(barraGrupos(page));
}

/** La barra de grupos visible (en movil existe en el DOM pero va oculta: `hidden md:grid`). */
export function barraGrupos(page: Page): Locator {
  return page.getByTestId("barra-grupos").filter({ visible: true });
}

async function conBarraGrupos(page: Page): Promise<boolean> {
  return (await barraGrupos(page).count()) > 0;
}

/** Abre un Popover de la barra (grupo o cuenta), espera su contenido y lo devuelve. */
async function abrirPopover(page: Page, disparador: Locator, clase: string): Promise<Locator> {
  await disparador.click();
  const menu = page.locator(`.${clase}`).last();
  await expect(menu).toBeVisible();
  return menu;
}

async function cerrarPopover(page: Page, menu: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

/** Botones de grupo de la barra superior (cada uno abre su menu). */
function gruposDeBarra(page: Page): Locator {
  return barraGrupos(page).locator("button.ds3-grupo-btn");
}

function cuentaDeBarra(page: Page): Locator {
  return barraGrupos(page).locator("button.ds3-circulo-avatar");
}

/** Enlaces de la barra superior: enlaces directos, cada menu de grupo, campana y menu de cuenta (en ese orden). */
async function enlacesBarra(page: Page): Promise<EnlaceNav[]> {
  const unicos = new Map<string, EnlaceNav>();
  const agregar = (lista: EnlaceNav[]) => {
    for (const e of lista) if (!unicos.has(e.href)) unicos.set(e.href, e);
  };
  agregar(await leerEnlaces(barraGrupos(page).locator("nav")));
  const grupos = gruposDeBarra(page);
  const n = await grupos.count();
  for (let i = 0; i < n; i++) {
    const menu = await abrirPopover(page, grupos.nth(i), "ds3-grupo-menu");
    agregar(await leerEnlaces(menu));
    await cerrarPopover(page, menu);
  }
  const cuenta = await abrirPopover(page, cuentaDeBarra(page), "ds3-cuenta-menu");
  agregar(await leerEnlaces(cuenta));
  await cerrarPopover(page, cuenta);
  // La campana es solo icono: su nombre accesible cambia con el contador ("2 sin leer"); la pagina a la que lleva se llama Notificaciones.
  const campana = barraGrupos(page).getByTestId("barra-campana");
  if ((await campana.count()) > 0) {
    const href = await campana.getAttribute("href");
    if (href) agregar([{ texto: "Notificaciones", href }]);
  }
  return [...unicos.values()];
}

/** Devuelve el enlace a `href` de la barra superior, abriendo el menu (grupo o cuenta) que lo contiene. */
async function abrirEnBarra(page: Page, href: string): Promise<Locator> {
  const directo = barraGrupos(page).locator(`a[href="${href}"]`).first();
  if ((await directo.count()) > 0) return directo;
  const grupos = gruposDeBarra(page);
  const n = await grupos.count();
  for (let i = 0; i < n; i++) {
    const menu = await abrirPopover(page, grupos.nth(i), "ds3-grupo-menu");
    const enlace = menu.locator(`a[href="${href}"]`).first();
    if ((await enlace.count()) > 0) return enlace;
    await cerrarPopover(page, menu);
  }
  const cuenta = await abrirPopover(page, cuentaDeBarra(page), "ds3-cuenta-menu");
  const enlace = cuenta.locator(`a[href="${href}"]`).first();
  if ((await enlace.count()) > 0) return enlace;
  await cerrarPopover(page, cuenta);
  throw new Error(`La barra superior no tiene ningun enlace a ${href}`);
}

export function barraMovil(page: Page): Locator {
  return page.getByRole("navigation", { name: "Navegación móvil" });
}

/** Botones de grupo del Sidebar (un acordeon: abrir uno cierra el anterior; los grupos "siempre abiertos" no tienen boton). */
function botonesDeGrupo(page: Page): Locator {
  return page.getByRole("complementary", { name: "Navegación principal" }).locator("button[aria-expanded]");
}

async function leerEnlaces(raiz: Locator): Promise<EnlaceNav[]> {
  const enlaces = raiz.getByRole("link");
  const n = await enlaces.count();
  const salida: EnlaceNav[] = [];
  for (let i = 0; i < n; i++) {
    const e = enlaces.nth(i);
    const href = await e.getAttribute("href");
    // El enlace de la pagina actual en un menu de grupo lleva la marca "Aquí" (`.ds3-grupo-aqui`): no es parte del nombre del destino.
    const texto = await e.evaluate((el) => {
      const marca = el.querySelector<HTMLElement>(".ds3-grupo-aqui")?.innerText.trim() ?? "";
      const todo = (el as HTMLElement).innerText.trim();
      return marca && todo.endsWith(marca) ? todo.slice(0, -marca.length) : todo;
    });
    if (href) salida.push({ texto: (texto.trim() || (await e.getAttribute("aria-label")) || "").trim(), href });
  }
  return salida;
}

/** Enlaces de seccion del Sidebar de escritorio: recorre cada grupo del acordeon y une lo que muestra cada uno. */
export async function enlacesSidebar(page: Page): Promise<EnlaceNav[]> {
  if (await conBarraGrupos(page)) return enlacesBarra(page);
  const unicos = new Map<string, EnlaceNav>();
  // Gana el PRIMER enlace de cada ruta y el menu (`<nav>`) va antes que las pildoras del pie, que pueden repetir un destino con
  // otro texto ("Pregúntale a tus datos" repite "Copiloto" en restaurantes). Si el grupo abierto por defecto no trae ese destino,
  // la pildora ganaria. Por eso el menu se lee aparte y el pie se une al final (solo agrega destinos que el menu no tiene, p. ej.
  // "Notificaciones").
  const agregar = async (soloMenu: boolean): Promise<void> => {
    const raiz = soloMenu ? sidebar(page).locator("nav") : sidebar(page);
    for (const e of await leerEnlaces(raiz)) if (!unicos.has(e.href)) unicos.set(e.href, e);
  };
  await agregar(true);
  const botones = botonesDeGrupo(page);
  const n = await botones.count();
  for (let i = 0; i < n; i++) {
    const boton = botones.nth(i);
    if ((await boton.getAttribute("aria-expanded")) === "false") await boton.click();
    await agregar(true);
  }
  await agregar(false);
  return [...unicos.values()];
}

/** Abre el grupo del Sidebar que contiene `href` (si ya esta visible no hace nada). */
async function abrirGrupoDe(page: Page, href: string): Promise<Locator> {
  if (await conBarraGrupos(page)) return abrirEnBarra(page, href);
  const enlace = sidebar(page).locator(`a[href="${href}"]`).first();
  if ((await enlace.count()) > 0) return enlace;
  const botones = botonesDeGrupo(page);
  const n = await botones.count();
  for (let i = 0; i < n; i++) {
    const boton = botones.nth(i);
    if ((await boton.getAttribute("aria-expanded")) === "false") {
      await boton.click();
      // El grupo pinta sus enlaces despues del clic: se espera al enlace en vez de contarlo al instante (carrera con la carga).
      if (await enlace.waitFor({ state: "attached", timeout: 1500 }).then(() => true, () => false)) return enlace;
    }
    if ((await enlace.count()) > 0) return enlace;
  }
  throw new Error(`El Sidebar no tiene ningun enlace a ${href}`);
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
