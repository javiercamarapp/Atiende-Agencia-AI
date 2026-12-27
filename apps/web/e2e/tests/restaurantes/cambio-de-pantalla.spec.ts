// Cambiar de pantalla no desmonta el marco: el mismo menú sigue en el documento, nunca aparece la carga de pantalla completa y la pantalla ya viene
// descargada cuando se apuntó al enlace.
import { test, expect } from "../../helpers/fixtures.ts";
import { barraGrupos, barraMovil, esMovil } from "../../helpers/navegacion.ts";

test("de Inicio a Pedidos y de vuelta, el menú no se desmonta ni hay destello de carga", async ({ page, iniciarSesion, vigilante }) => {
  const inicio = await iniciarSesion("restaurantes", "owner");
  const menu = esMovil(page) ? barraMovil(page) : barraGrupos(page);
  await expect(menu).toBeVisible();
  await menu.evaluate((nodo) => {
    const w = window as unknown as { __menu: Element; __cargas: number };
    w.__menu = nodo;
    w.__cargas = 0;
    new MutationObserver(() => {
      if (!w.__menu.isConnected || document.querySelector("[data-atiende-carga-ruta]")) w.__cargas += 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const chunks: string[] = [];
  page.on("request", (r) => {
    if (/\/assets\/Pedidos-[^/]+\.js$/.test(r.url())) chunks.push(r.url());
  });
  const aPedidos = page.locator(`a[href="${inicio}/pedidos"]:visible`).first();
  if (!esMovil(page)) {
    await aPedidos.hover();
    // Al apuntar ya se está bajando: el clic no espera al código.
    await expect.poll(() => chunks.length).toBe(1);
    expect(new URL(page.url()).pathname).toBe(inicio);
  }
  await aPedidos.click();
  await expect(page.locator(`[data-ruta-confirmada="${inicio}/pedidos"]`)).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.locator(`a[href="${inicio}"]:visible`).first().click();
  await expect(page.locator(`[data-ruta-confirmada="${inicio}"]`)).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __cargas: number }).__cargas)).toBe(0);
  expect(chunks).toHaveLength(1);
  vigilante.verificar();
});
