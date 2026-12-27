// Notificaciones de punta a punta contra la API simulada, en las dos consolas (restaurantes y superadmin):
// la campana vive en la barra superior (escritorio y movil), dice cuantos avisos hay sin leer, lleva a la lista (filtros, marcar leido,
// un boton que dice a donde lleva) y se vuelve a encender cuando llega uno nuevo, sin recargar.
import { expect, test } from "../helpers/fixtures.ts";
import type { ObjetivoLogin } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { esMovil } from "../helpers/navegacion.ts";
import type { Locator, Page } from "@playwright/test";

const CONSOLAS: ReadonlyArray<{ objetivo: ObjetivoLogin; destino: RegExp }> = [
  // El enlace del aviso es la ruta vieja /superadmin/salud: la SPA la redirige a la pestana Salud de Operacion.
  { objetivo: "superadmin", destino: /\/superadmin\/operacion\?tab=salud$/ },
  { objetivo: "restaurantes", destino: /\/restaurantes\/[^/]+\/pedidos$/ },
];

/** Abre la pagina de notificaciones desde donde vive ahora el acceso: campana de la barra de grupos (escritorio) u hoja "Mas" (movil). */
async function irANotificaciones(page: Page): Promise<void> {
  await campana(page).click();
  // En el escritorio del restaurante la campana abre un panel con las recientes; la pagina esta en «Ver todas».
  if (await conPanel(page)) await page.getByRole("link", { name: "Ver todas" }).click();
  await expect(page).toHaveURL(/\/notificaciones$/);
}

/** Campana de la barra de grupos (escritorio; rediseño estilo Skipper): lleva a Notificaciones y su contador marca los sin leer. */
function campana(page: Page): Locator {
  return page.locator('[data-testid="barra-campana"]:visible, [data-testid="barra-campana-panel"]:visible');
}
async function conPanel(page: Page): Promise<boolean> {
  return !esMovil(page) && (await page.getByTestId("barra-campana-panel").count()) > 0;
}

/** Aviso de sin leer de la campana: su contador visible (sin avisos no se pinta). */
function avisoDeCampana(c: Locator): Locator {
  return c.locator(".contador:visible");
}

for (const { objetivo, destino } of CONSOLAS) {
  const primero = objetivo === "superadmin" ? "Cierre del día sin correr" : "Pedido 1001 por aceptar";
  test.describe(`notificaciones: ${objetivo}`, () => {
    test("el punto rojo se enciende con avisos, se apaga al leerlos y vuelve al llegar uno nuevo", async ({ page, iniciarSesion, mock, vigilante }) => {
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await afirmarPantallaSana(page, `${objetivo}: aterrizaje`);
      const punto = avisoDeCampana(campana(page));
      // Hay dos sin leer en la semilla: el contador y el nombre accesible lo dicen.
      await expect(punto).toHaveText("2");
      await expect(campana(page)).toHaveAttribute("aria-label", /2/);
      await irANotificaciones(page);
      const tarjetas = page.getByTestId("notificacion");
      await expect(tarjetas).toHaveCount(2);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await afirmarPantallaSana(page, `${objetivo}: notificaciones`);

      // Severidades visibles con su rotulo de Likida.
      await expect(page.getByText("Requiere atención").first()).toBeVisible();
      await expect(page.getByText("Crítica").first()).toBeVisible();

      // Marcar una: la lista se queda con una y el punto sigue (aun hay otra sin leer).
      await tarjetas.first().getByRole("button", { name: "Marcar leído" }).click();
      await expect(tarjetas).toHaveCount(1);
      await expect(punto).toBeVisible();
      expect((await mock.buscar({ metodo: "POST", ruta: /\/notifications\/ntf-[^/]+\/read$/ })).length).toBe(1);

      // Marcar todas: lista vacia honesta y el punto SE APAGA.
      await page.getByRole("button", { name: "Marcar todas" }).click();
      await expect(page.getByText("Sin novedades.")).toBeVisible();
      await expect(tarjetas).toHaveCount(0);
      await expect(punto).toHaveCount(0);

      // Llega un aviso nuevo (evento del ciclo): el sondeo lo detecta al volver el foco y el punto se enciende,
      // y la pagina abierta lo muestra sin recargar.
      await mock.emitirNotificacion({ titulo: "Llegó un aviso nuevo", severidad: "atencion", categoria: "operacion", enlace: "/superadmin/salud" });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(punto).toBeVisible();
      await expect(tarjetas).toHaveCount(1);
      await expect(tarjetas.first()).toContainText("Llegó un aviso nuevo");

      // "Todas" muestra tambien lo leido; un filtro de categoria sin resultados lo dice.
      await page.getByRole("button", { name: "Todas", exact: true }).click();
      await expect(tarjetas).toHaveCount(4);
      // El filtro de categoria es una lista dentro del contenido.
      await page.locator("main").getByLabel("Categoría").selectOption("fiscal");
      await expect(page.getByText("Sin resultados.")).toBeVisible();
      vigilante.verificar();
    });

    test("el boton dice a donde lleva, abre la pantalla origen y marca el aviso como leido", async ({ page, iniciarSesion, mock, vigilante }) => {
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await irANotificaciones(page);
      const primera = page.getByTestId("notificacion").filter({ hasText: primero });
      await expect(primera).toBeVisible();
      await primera.getByRole("link", { name: objetivo === "superadmin" ? "Ver tarea" : "Ver pedidos" }).click();
      await expect(page).toHaveURL(destino);
      expect((await mock.buscar({ metodo: "POST", ruta: "/notifications/ntf-1/read" })).length).toBe(1);
      vigilante.verificar();
    });

    test("si el servidor falla al marcar, el aviso vuelve y se dice inline", async ({ page, iniciarSesion, mock, vigilante }) => {
      test.skip(esMovil(page), "el comportamiento es el mismo en escritorio");
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await irANotificaciones(page);
      await expect(page.getByTestId("notificacion")).toHaveCount(2);
      vigilante.permitirRespuesta5xx(/\/notifications\/ntf-1\/read/);
      await mock.inyectarFalla({ metodo: "POST", ruta: "/notifications/ntf-1/read", status: 500, veces: 1 });
      await page.getByTestId("notificacion").filter({ hasText: primero }).getByRole("button", { name: "Marcar leído" }).click();
      await expect(page.getByRole("alert")).toContainText("El servidor no pudo atender la solicitud");
      await expect(page.getByTestId("notificacion")).toHaveCount(2);
      await expect(avisoDeCampana(campana(page))).toBeVisible();
      vigilante.verificar();
    });
  });
}
