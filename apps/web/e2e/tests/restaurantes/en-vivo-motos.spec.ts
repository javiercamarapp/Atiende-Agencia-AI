// En vivo con repartidores: la moto avanza de forma continua entre dos avisos del GPS y no pasa del último; tocar en la lista resalta y abre su tarjeta;
// seguirlo, soltarlo con un gesto y retomarlo; y el panel de cocina en pantalla completa. Las teselas se sirven vacías: la prueba no depende de internet.
import type { Page } from "@playwright/test";
import { expect, test } from "../../helpers/fixtures.ts";
import { ir } from "../../helpers/recorrido.ts";

const INICIO = { lat: 20.9742, lng: -89.6155 };
const DESPUES = { lat: 20.9757, lng: -89.614 };

async function preparar(page: Page): Promise<{ avisar: () => void }> {
  let movido = false;
  const t0 = Date.now();
  await page.route("https://tiles.openfreemap.org/**", (r) =>
    r.request().url().endsWith("/planet")
      ? r.fulfill({ json: { tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 } })
      : r.fulfill({ status: 200, contentType: "application/x-protobuf", body: "" }),
  );
  await page.route("**/admin/mapas/en-vivo", async (r) => {
    const respuesta = await r.fetch();
    const d = (await respuesta.json()) as { pedidos: { repartidor: unknown }[]; repartidores: { ubicacion: object }[] };
    const chofer = d.repartidores[0]!;
    chofer.ubicacion = { ...chofer.ubicacion, ...(movido ? DESPUES : INICIO), recordedAt: new Date(movido ? t0 + 6_000 : t0).toISOString(), antiguedadS: 2 };
    d.pedidos[0]!.repartidor = chofer;
    await r.fulfill({ response: respuesta, json: d });
  });
  return { avisar: () => void (movido = true) };
}

const posicion = (page: Page) => page.locator('.at-moto[data-id="rep:usr-2"]').evaluate((e) => {
  const m = new DOMMatrix((e as HTMLElement).style.transform);
  return { x: m.e, y: m.f };
});

test("la moto recorre el tramo entre dos avisos y se detiene en el último", async ({ page, iniciarSesion }) => {
  test.setTimeout(90_000);
  const { avisar } = await preparar(page);
  await iniciarSesion("restaurantes", "owner");
  await ir(page, "/en-vivo");
  const moto = page.locator('.at-moto[data-id="rep:usr-2"]');
  await expect(moto).toBeAttached({ timeout: 25_000 });
  await expect(page.locator(".at-moto[data-vieja]")).toHaveCount(1);
  const a = await posicion(page);
  avisar();
  // En pleno recorrido: ya no está donde empezó, y sigue cambiando.
  await expect.poll(async () => Math.hypot((await posicion(page)).x - a.x, (await posicion(page)).y - a.y), { timeout: 30_000, intervals: [100] }).toBeGreaterThan(1);
  const medio = await posicion(page);
  await expect.poll(async () => { const p = await posicion(page); await page.waitForTimeout(700); const q = await posicion(page); return p.x === q.x && p.y === q.y; }, { timeout: 20_000 }).toBe(true);
  const fin = await posicion(page);
  expect(Math.hypot(fin.x - a.x, fin.y - a.y)).toBeGreaterThan(Math.hypot(medio.x - a.x, medio.y - a.y));
});

test("la lista y el mapa van a la par; seguir, soltar con un gesto y retomar", async ({ page, iniciarSesion }, info) => {
  test.setTimeout(90_000);
  await preparar(page);
  await iniciarSesion("restaurantes", "owner");
  await ir(page, "/en-vivo");
  const moto = page.locator('.at-moto[data-id="rep:usr-2"]');
  await expect(moto).toBeAttached({ timeout: 25_000 });
  await page.getByTestId("en-vivo-repartidores").getByRole("button", { name: /Ramon Uc/ }).click();
  await expect(moto).toHaveAttribute("data-seleccion", "");
  const tarjeta = page.getByTestId("tarjeta-repartidor");
  await expect(tarjeta).toContainText("Pedido #1003");
  // Sin calles, la distancia dice que es en línea recta y no se estima la llegada.
  await expect(tarjeta).toContainText("en línea recta");
  await expect(tarjeta).not.toContainText("estimado");
  await tarjeta.getByRole("button", { name: "Seguir en el mapa" }).click();
  await expect(tarjeta.getByRole("button", { name: "Dejar de seguir" })).toBeVisible();
  if (!info.project.name.startsWith("movil")) {
    await page.waitForTimeout(500);
    const c = (await page.locator(".at-mapa-lienzo").first().boundingBox())!;
    await page.mouse.move(c.x + 80, c.y + 200);
    await page.mouse.down();
    await page.mouse.move(c.x + 160, c.y + 240, { steps: 6 });
    await page.mouse.up();
    const retomar = page.getByRole("button", { name: "Volver a seguir a Ramon Uc" });
    await retomar.click();
    await expect(retomar).toHaveCount(0);
    await page.getByRole("button", { name: "Pantalla completa", exact: true }).click();
    await expect(page.getByTestId("panel-cocina")).toBeVisible();
    await tarjeta.getByRole("button", { name: "Ver recorrido del pedido #1003" }).click();
    await expect(page.getByTestId("linea-de-tiempo")).toBeVisible();
  }
});
