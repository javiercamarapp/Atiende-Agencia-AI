// Marco de las dos consolas (VerticalShell): en escritorio la pildora de grupos, la campana y el menu de cuenta; en movil el dock de hasta
// cinco lugares y el cajon «Más» con todos los destinos. Cada pantalla tiene un solo h1, no desborda y no queda tapada por el dock.
import type { ObjetivoLogin } from "../helpers/fixtures.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarSinScrollHorizontal, afirmarSkipLink } from "../helpers/ds.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { abrirMasMovil, barraGrupos, barraMovil, botonCuenta, enlacesMasMovil, esMovil, irASeccion, menuCuenta, seccionesDelPanel } from "../helpers/navegacion.ts";

const GRUPOS = ["Inicio", "Análisis", "Marketing", "Administrar", "Agentes"];

for (const objetivo of ["superadmin", "restaurantes"] as readonly ObjetivoLogin[]) {
  test.describe(`marco de ${objetivo} @shell`, () => {
    test.beforeEach(async ({ iniciarSesion, page }) => {
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await afirmarPantallaSana(page, `${objetivo}: aterrizaje`);
    });

    test("salta al contenido con el teclado", async ({ page }) => {
      await afirmarSkipLink(page);
    });

    test("escritorio: menu por grupos, campana y cuenta", async ({ page, vigilante }) => {
      test.skip(esMovil(page), "la barra de grupos es de escritorio");
      const barra = barraGrupos(page);
      if (objetivo === "restaurantes") {
        const grupos = barra.locator("button.t");
        await expect(grupos).toHaveText(GRUPOS);
        await grupos.nth(1).click();
        await expect(grupos.nth(1)).toHaveAttribute("aria-expanded", "true");
        await expect(barra.locator(".sk-g").nth(1).locator("a").first()).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(grupos.nth(1)).toHaveAttribute("aria-expanded", "false");
        await expect(grupos.nth(1)).toBeFocused();
      }
      if (objetivo === "restaurantes") {
        // La campana abre el panel con las recientes; Escape lo cierra y el foco vuelve a ella.
        const campana = page.getByTestId("barra-campana-panel");
        await campana.click();
        await expect(page.getByTestId("centro-item").first()).toBeVisible();
        await expect(page.getByRole("link", { name: "Ver todas" })).toHaveAttribute("href", /\/notificaciones$/);
        await page.keyboard.press("Escape");
        await expect(campana).toBeFocused();
      } else await expect(page.getByTestId("barra-campana")).toHaveAttribute("href", /\/notificaciones$/);
      await botonCuenta(page).click();
      const cuenta = menuCuenta(page);
      await expect(cuenta.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
      expect(((await cuenta.locator(".cta b").textContent()) ?? "").trim()).not.toBe("");
      await page.keyboard.press("Escape");
      await expect(cuenta).toBeHidden();
      await expect(botonCuenta(page)).toBeFocused();
      vigilante.verificar();
    });

    test("cada destino del menu se alcanza con clics, con un solo h1 visible y sin desborde", async ({ page, vigilante }) => {
      test.setTimeout(150_000);
      const secciones = await seccionesDelPanel(page);
      expect(secciones.length).toBeGreaterThanOrEqual(3);
      for (const s of secciones) {
        await irASeccion(page, s);
        await afirmarPantallaSana(page, `${s.texto} (${s.href})`);
        const h1 = page.getByRole("heading", { level: 1 });
        await expect(h1, `${s.href}: un solo h1`).toHaveCount(1);
        await expect(h1, `${s.href}: h1 visible`).toBeVisible();
        await afirmarSinScrollHorizontal(page);
      }
      vigilante.verificar();
    });

    test("movil: dock con etiquetas completas y cajon «Más» con todos sus destinos", async ({ page, vigilante }) => {
      test.skip(!esMovil(page), "el dock es de movil");
      const dock = barraMovil(page);
      const lugares = dock.locator("a, button");
      const n = await lugares.count();
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(5);
      const recortadas = await dock.locator("span:not(.sr-only)").evaluateAll((ss) => ss.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent));
      expect(recortadas).toEqual([]);
      for (const caja of await lugares.evaluateAll((es) => es.map((e) => e.getBoundingClientRect().height))) expect(caja).toBeGreaterThanOrEqual(44);
      const hoja = new Set((await enlacesMasMovil(page)).map((e) => e.href));
      for (const href of await dock.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) {
        if (!href.endsWith("/copiloto")) expect(hoja.has(href), `${href} tambien esta en «Más»`).toBe(true);
      }
      // El contenido reserva el alto del dock.
      const altoDock = (await dock.boundingBox())!.height;
      const relleno = await page.locator("main#contenido-principal").evaluate((m) => parseFloat(getComputedStyle(m).paddingBottom));
      expect(relleno).toBeGreaterThanOrEqual(altoDock);
      const cajon = await abrirMasMovil(page);
      await cajon.getByRole("button", { name: "Cerrar" }).first().click();
      await expect(cajon).toBeHidden();
      vigilante.verificar();
    });
  });
}
