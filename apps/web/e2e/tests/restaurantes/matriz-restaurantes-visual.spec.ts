// Matriz visual del panel de restaurantes: cada pagina del menu en claro, oscuro, escritorio y movil (los 4 proyectos corren las
// pruebas; el movil es el Pixel 7 de la config, 375x812): sin desborde horizontal, sin errores de consola ni 5xx, un solo <main>
// y a lo mucho un <h1> por pagina.
import { afirmarSinScrollHorizontal } from "../../helpers/ds.ts";
import { expect, test } from "../../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../../helpers/humo.ts";
import { DESTINOS, ir } from "../../helpers/recorrido.ts";

test.describe("restaurantes: matriz visual @recorrido", () => {
  test("owner: cada pagina del panel se ve sana, sin desbordes y con un solo h1", async ({ page, iniciarSesion, vigilante }) => {
    test.setTimeout(120_000);
    await iniciarSesion("restaurantes", "owner");
    const defectos: string[] = [];
    for (const d of DESTINOS) {
      await ir(page, d.sub);
      // Espera a que termine la carga (ningun estado "Cargando…" visible) antes de medir.
      await expect(page.getByText(/^Cargando/)).toHaveCount(0, { timeout: 15_000 });
      await afirmarPantallaSana(page, d.nombre);
      const h1 = await page.locator("h1").count();
      if (h1 > 1) defectos.push(`${d.sub || "/"}: ${h1} <h1>`);
      const desborda = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      if (desborda) defectos.push(`${d.sub || "/"}: desborde horizontal`);
    }
    expect(defectos, "defectos visuales por pagina").toEqual([]);
    await afirmarSinScrollHorizontal(page);
    vigilante.verificar();
  });

  // BUG-E2E-REST-004 (resuelto por ThemeBoot): /repartidor vive fuera del VerticalShell; el tema ahora lo aplica ThemeBoot en todas las rutas.
  test("repartidor: Mis entregas no desborda", async ({ page, iniciarSesion, vigilante }) => {
    await iniciarSesion("restaurantes", "repartidor");
    await afirmarSinScrollHorizontal(page);
    vigilante.verificar();
  });
});
