// Privacidad a 375 px: las solicitudes ARCO salen como tarjetas, con sus botones a la vista, y no ensanchan la pagina (antes la pagina medía ~549 px y se cortaba por la derecha).
import { expect, test } from "../../helpers/fixtures.ts";
import { esMovil } from "../../helpers/navegacion.ts";
import { BASE } from "../../helpers/recorrido.ts";

test("Privacidad: sin desborde horizontal en movil", async ({ page, iniciarSesion, vigilante }) => {
  test.skip(!esMovil(page), "solo movil");
  await iniciarSesion("restaurantes", "owner");
  await page.goto(`${BASE}/privacidad`);
  await expect(page.getByText("ARCO-0001")).toBeVisible();
  const medidas = await page.evaluate(() => {
    const ancho = document.documentElement.clientWidth;
    const fuera = Array.from(document.querySelectorAll("main *")).filter((el) => !el.closest(".overflow-x-auto, .tbl-w, .tabs") && el.getBoundingClientRect().right > ancho + 1).length;
    // Toda tabla debe caber en su contenedor con scroll o, si es mas ancha, ese contenedor debe poder enfocarse (teclado).
    const tablas = Array.from(document.querySelectorAll("main table")).map((t) => {
      // Contenedor que de verdad hace scroll horizontal (estilo calculado, no por nombre de clase).
      let cont: Element | null = t.parentElement;
      while (cont && cont !== document.body && !["auto", "scroll"].includes(getComputedStyle(cont).overflowX)) cont = cont.parentElement;
      if (cont === document.body) cont = null;
      return { tieneContenedor: cont !== null, masAncha: cont !== null && t.scrollWidth > cont.clientWidth + 1, enfocable: cont?.getAttribute("tabindex") === "0" };
    });
    return { fuera, paginaAncha: document.documentElement.scrollWidth - ancho, tablas };
  });
  expect(medidas.fuera, "elementos fuera de la pantalla (fuera de un contenedor con scroll propio)").toBe(0);
  expect(medidas.paginaAncha, "la pagina no debe tener scroll horizontal").toBeLessThanOrEqual(1);
  for (const t of medidas.tablas) {
    expect(t.tieneContenedor, "toda tabla va dentro de un contenedor con scroll propio").toBe(true);
    if (t.masAncha) expect(t.enfocable, "una tabla mas ancha que su contenedor exige un contenedor enfocable").toBe(true);
  }
  const tarjeta = page.getByRole("list", { name: "Solicitudes de derechos ARCO" }).getByRole("listitem").filter({ hasText: "ARCO-0001" });
  await expect(tarjeta).toBeVisible();
  const accion = tarjeta.getByRole("button").first();
  await accion.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  await expect(accion).toBeInViewport({ ratio: 1 });
  vigilante.verificar();
});
