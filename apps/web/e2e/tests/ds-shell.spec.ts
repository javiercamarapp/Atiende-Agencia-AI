// Aserciones del sistema de diseno sobre el shell compartido (VerticalShell): se ejercitan con el Resumen de restaurantes;
// el shell es el mismo en restaurantes y en superadmin.
// Las pruebas marcadas @oscuro corren tambien en los proyectos escritorio-oscuro y movil-oscuro.
import { afirmarEncabezadoResumen, afirmarModo, afirmarSinScrollHorizontal, afirmarSkipLink, afirmarUnSoloMain } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

const RESUMEN = `/restaurantes/${restaurantes.orgSlug}`;

test.describe("DS del shell @ds", () => {
  test("la bandera ?ds=v2 se retiro: el parametro no cambia nada; <html> lleva el diseno nuevo y data-theme sigue al tema", async ({ page, iniciarSesion }) => {
    await iniciarSesion("restaurantes", "owner");
    await page.goto(`${RESUMEN}?ds=v2`);
    await afirmarPantallaSana(page, "resumen con ?ds=v2");
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-diseno", "ds3");
    // Puente data-theme del diseno nuevo: siempre igual a la clase .dark (claro en este proyecto).
    await expect(html).toHaveAttribute("data-theme", (await html.evaluate((h) => h.classList.contains("dark"))) ? "dark" : "light");
    // Nada se recuerda en localStorage: la siguiente navegacion sin parametro tampoco cambia nada.
    await page.goto(RESUMEN);
    await expect(html).toHaveAttribute("data-diseno", "ds3");
    expect(await page.evaluate(() => window.localStorage.getItem("atiende-ds"))).toBeNull();
  });

  test("el shell ya no pinta migas de pan (retiradas con el marco nuevo, UNI-1)", async ({ page, iniciarSesion }) => {
    await iniciarSesion("restaurantes", "owner");
    await page.goto(RESUMEN);
    await afirmarPantallaSana(page, "resumen");
    await expect(page.getByTestId("vertical-migas")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Migas de pan" })).toHaveCount(0);
  });

  test("shell: un solo <main>, skip link, foco y sin desborde horizontal @oscuro", async ({ page, iniciarSesion, vigilante }, info) => {
    await iniciarSesion("restaurantes", "owner");
    await page.goto(RESUMEN);
    await afirmarUnSoloMain(page);
    await afirmarSkipLink(page);
    await afirmarSinScrollHorizontal(page);
    // Los proyectos "-oscuro" siguen al sistema (colorScheme dark); el shell monta ThemeSelector y aplica `html.dark`.
    await afirmarModo(page, info.project.name.endsWith("oscuro") ? "oscuro" : "claro");
    vigilante.verificar();
  });

  // BUG-E2E-002 (resuelto en UNI-4): la barra superior del shell pinta el nombre de la pagina en un <p>; el <h1> es solo de la pagina.
  // Tambien en movil (UNI-1): la barra de escritorio esta oculta, pero el nombre de la pagina se ve en la cabecera movil.
  test("cada pantalla tiene un solo <h1> (BUG-E2E-002)", async ({ page, iniciarSesion }) => {
    await iniciarSesion("restaurantes", "owner");
    await page.goto(RESUMEN);
    // ds3 por omision (#758): el nivel 1 del Resumen es «Resumen», no el saludo legado (ver afirmarEncabezadoResumen).
    await afirmarEncabezadoResumen(page);
  });
});
