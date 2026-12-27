// Lo que una sola sucursal no ensena: tres marcas que se distinguen, siete sucursales que se buscan, treinta pedidos y nombres largos sin que nada se
// encime, y el mostrador que sigue sin ver ventas.
import { afirmarSinScrollHorizontal } from "../../helpers/ds.ts";
import { expect, test } from "../../helpers/fixtures.ts";

const GRUPO = "/restaurantes/grupo-tres-fuegos";
const SIETE = "/restaurantes/tacos-la-ermita";
const MARCAS = ["La Casona de los Abuelos", "Mariscos El Muelle de Progreso", "Cafe Jacarandas"];

test("Todo el grupo: tres marcas, cada una con su venta, y el total es la suma", async ({ page, iniciarSesion }) => {
  await iniciarSesion("grupo");
  await page.goto(`${GRUPO}/general`);
  for (const marca of MARCAS) await expect(page.locator("main").getByText(marca).filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator("main")).toContainText("$100,974");
  await afirmarSinScrollHorizontal(page);
});

test("selector: siete sucursales se buscan por nombre y al elegir cambia la sucursal activa", async ({ page, iniciarSesion }) => {
  await iniciarSesion("siete");
  await page.goto(SIETE);
  const selector = page.getByTestId("selector-sucursal").filter({ visible: true });
  await selector.click();
  const lista = page.getByRole("listbox");
  await expect(lista.getByRole("option")).toHaveCount(8); // las siete y «Todo el grupo»
  await page.getByRole("searchbox").fill("pension");
  await expect(lista.getByRole("option")).toHaveCount(1);
  await lista.getByRole("option", { name: /Pensiones/ }).click();
  await expect(selector).toContainText("Pensiones");
});

for (const ruta of ["", "/pedidos", "/operacion", "/operacion/viajes", "/menu/disponibilidad", "/conversaciones"]) {
  test(`mostrador con treinta pedidos: ${ruta || "Inicio"} cabe y no enseña ventas`, async ({ page, iniciarSesion }) => {
    await iniciarSesion("siete", "staff");
    await page.goto(`${SIETE}${ruta}`);
    await expect(page.locator("main h1")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-arranque", "suelto");
    await afirmarSinScrollHorizontal(page);
    await expect(page.locator("main")).not.toContainText("Ventas netas");
    await expect(page.locator("main")).not.toContainText("Última venta");
  });
}

test("Sucursales en el teléfono: el mapa que queda abajo no deja el logo tapando la pantalla", async ({ page, iniciarSesion }) => {
  await iniciarSesion("siete");
  await page.goto(`${SIETE}/sucursales`);
  await expect(page.locator("html")).toHaveAttribute("data-arranque", "suelto");
  await expect(page.getByText("Chicxulub Puerto, junto al faro").filter({ visible: true }).first()).toBeVisible();
});

test("al abrir el panel los pedidos entran animados después de que se quita el logo", async ({ page, iniciarSesion }) => {
  await iniciarSesion("siete");
  await page.evaluate(() => window.sessionStorage.removeItem("atiende.entradas"));
  await page.goto(SIETE);
  const avance = page.getByTestId("riel-avance").first();
  await avance.waitFor({ state: "attached" });
  // Mientras el logo tapa la pantalla la animación está detenida en su primer cuadro; al soltarse, corre y termina.
  await expect
    .poll(() => avance.evaluate((el) => (document.documentElement.dataset.arranque === "suelto" ? "sin logo" : (el.getAnimations()[0]?.playState ?? "sin animación"))), { intervals: [20] })
    .toMatch(/^(paused|sin logo)$/);
  await expect(page.locator("html")).toHaveAttribute("data-arranque", "suelto");
  await expect.poll(() => avance.evaluate((el) => el.getAnimations().every((a) => a.playState === "finished"))).toBe(true);
  await expect(page.getByTestId("riel-tiempo")).toHaveCount(6);
});
