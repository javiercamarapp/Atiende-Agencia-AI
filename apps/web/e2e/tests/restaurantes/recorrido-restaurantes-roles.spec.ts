// Recorrido por ROL del panel de restaurantes: cada rol entra, ve exactamente los destinos que le tocan, cada destino pinta sin error
// de render, y un rol sin acceso recibe un 403 MANEJADO (estado de error, sin escrituras ni 5xx) al forzar la URL.
import type { Page } from "@playwright/test";
import { expect, test } from "../../helpers/fixtures.ts";
import { afirmarPantallaSana, TEXTO_PANTALLA_ROTA } from "../../helpers/humo.ts";
import { esMovil, irASeccion, seccionesDelPanel } from "../../helpers/navegacion.ts";
import { BASE, DESTINOS, afirmarSinEscrituras, ir } from "../../helpers/recorrido.ts";

const href = (sub: string): string => `${BASE}${sub}`;

/** Recorre el menu con clics reales y junta lo alcanzable: los destinos del menu y las pestañas hermanas de cada pantalla. */
async function recorrer(page: Page, rol: string): Promise<string[]> {
  const alcanzables = new Set<string>();
  for (const seccion of await seccionesDelPanel(page)) {
    alcanzables.add(seccion.href);
    await irASeccion(page, seccion);
    await afirmarPantallaSana(page, `${rol} ${seccion.href}`);
    const pestanas = page.getByRole("main").getByRole("navigation", { name: "Secciones del panel" }).getByRole("link");
    for (const h of await pestanas.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) alcanzables.add(h);
  }
  return [...alcanzables].sort();
}

test.describe("restaurantes: recorrido por rol @recorrido", () => {
  for (const rol of ["owner", "admin"] as const) {
    test(`${rol}: el menu y las pestañas alcanzan todos los destinos y cada pantalla pinta sana`, async ({ page, iniciarSesion, vigilante }) => {
      test.slow();
      await iniciarSesion("restaurantes", rol);
      expect(await recorrer(page, rol)).toEqual(DESTINOS.map((d) => href(d.sub)).sort());
      vigilante.verificar();
    });
  }

  test("staff: el menu omite los destinos de gestion y los de operacion pintan sanos", async ({ page, iniciarSesion, vigilante }) => {
    await iniciarSesion("restaurantes", "staff");
    // En el telefono la Cola es uno de los accesos grandes de «Más»; en escritorio vive en el riel.
    const accesos = esMovil(page) ? [href("/operacion")] : [];
    expect(await recorrer(page, "staff")).toEqual([...DESTINOS.filter((d) => !d.soloGestion).map((d) => href(d.sub)), ...accesos].sort());
    vigilante.verificar();
  });

  test("repartidor: aterriza en Mis entregas, sin menu de gestion, y el panel lo redirige", async ({ page, iniciarSesion, vigilante }) => {
    const aterrizaje = await iniciarSesion("restaurantes", "repartidor");
    expect(aterrizaje).toBe(`${BASE}/repartidor`);
    await expect(page.getByRole("heading", { name: "Mis entregas" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Navegación principal" })).toHaveCount(0);
    // Forzar el Resumen o el Copiloto por URL lo devuelve a su unico panel (la SPA redirige antes de pintar el menu de gestion).
    for (const sub of ["", "/copiloto", "/staff"]) {
      await page.goto(href(sub));
      await expect(page).toHaveURL(new RegExp(`${BASE}/repartidor$`));
      await expect(page.getByRole("heading", { name: "Mis entregas" })).toBeVisible();
    }
    vigilante.verificar();
  });

  test("staff forzando /staff y /auditoria por URL: la pantalla explica la restriccion y NO pide datos de gestion ni escribe", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "staff");
    await mock.limpiarRegistro();
    await ir(page, "/staff");
    await expect(page.getByText(/Solo los dueños y administradores/)).toBeVisible();
    await ir(page, "/auditoria");
    await expect(page.getByText(/Solo los dueños y administradores pueden ver/)).toBeVisible();
    await expect(page.getByText(TEXTO_PANTALLA_ROTA)).toHaveCount(0);
    expect(await mock.buscar({ ruta: /\/(staff\/miembros|staff\/invitaciones|auditoria)/ }), "un staff no debe pedir las lecturas de gestion").toEqual([]);
    await afirmarSinEscrituras(mock, "staff sin permiso");
    vigilante.verificar();
  });

  test("owner con 403 del servidor en Staff y Auditoria: EstadoError manejado con Reintentar, sin 5xx", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    for (const [sub, ruta] of [["/staff", "/staff/miembros"], ["/auditoria", "/auditoria"]] as const) {
      await mock.inyectarFalla({ metodo: "GET", ruta, status: 403, veces: 1 });
      await ir(page, sub);
      await expect(page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Reintentar" }) })).toBeVisible();
      await expect(page.getByText(TEXTO_PANTALLA_ROTA)).toHaveCount(0);
    }
    vigilante.verificar();
  });

  // BUG-E2E-REST-001 (corregido): /repartidor vive fuera del VerticalShell y pinta su propio landmark <main id="contenido-principal">.
  test("repartidor: Mis entregas tiene un unico landmark <main> (vista anterior y panel nuevo)", async ({ page, iniciarSesion, mock }) => {
    const mains = page.getByRole("main");
    const idsPrincipales = page.locator('[id="contenido-principal"]');
    await iniciarSesion("restaurantes", "repartidor");
    await expect(mains).toHaveCount(1);
    await expect(idsPrincipales).toHaveCount(1);
    await mock.agregarAEstado("op.chofer.habilitado", true);
    await page.reload();
    // Tras recargar el panel pasa por "probando" (legado visible + panel nuevo oculto): nunca dos main ni dos ids, en ningun momento.
    await expect(idsPrincipales).toHaveCount(1);
    // Espera a que el modo sea "nuevo": solo entonces el panel nuevo esta visible (pestanas del panel).
    await expect(page.getByRole("tab", { name: "En camino" })).toBeVisible();
    await expect(page.getByRole("article", { name: "Pedido 145" })).toBeVisible();
    await expect(mains).toHaveCount(1);
    await expect(idsPrincipales).toHaveCount(1);
    await expect(page.locator("main#contenido-principal")).toBeVisible();
  });

  test("sin sesion: una ruta del panel manda al login de restaurantes", async ({ page }) => {
    await page.goto(`${BASE}/pedidos`);
    await expect(page).toHaveURL(/\/restaurantes\/login/);
  });
});
