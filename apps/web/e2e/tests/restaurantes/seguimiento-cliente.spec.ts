// Enlace de seguimiento para el cliente y pantalla del repartidor con mapa (migracion 220, API simulada). Lo que se puede afirmar sin mapa se afirma sin
// mapa. Capturas (390, 768 y 1440) solo si CAPTURAS_SEGUIMIENTO_DIR apunta a una carpeta.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { esperarAnimaciones } from "../../helpers/esperas.ts";
import { expect, test } from "../../helpers/fixtures.ts";
import { ir } from "../../helpers/recorrido.ts";
import { codigoDePrueba, CODIGO_NUEVO } from "../../mock-api/fixtures/seguimiento.ts";
import { restaurantes } from "../../mock-api/fixtures/restaurantes.ts";

test.use({ actionTimeout: 30_000 }); // el mapa por software ocupa el procesador en una máquina cargada

const DIR = process.env["CAPTURAS_SEGUIMIENTO_DIR"];
const ANCHOS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

async function sinWebGL(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, tipo: string, ...resto: unknown[]) {
      return tipo.startsWith("webgl") ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, tipo, ...resto);
    } as typeof original;
  });
}

async function sinDesborde(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "sin desborde horizontal").toBeLessThanOrEqual(0);
}

/** El mapa se encuadra al cargar: cada ancho se ve como lo vería quien abre la página en ese equipo. */
async function enAncho(page: Page, v: { width: number; height: number }): Promise<void> {
  if (page.viewportSize()!.width === v.width) return;
  await page.setViewportSize(v);
  await page.reload({ timeout: 60_000 });
}

async function foto(page: Page, nombre: string, conMapa: boolean): Promise<void> {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  if (conMapa) await expect(page.locator(".at-mapa-estado")).toHaveCount(0, { timeout: 25_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await esperarAnimaciones(page);
  await page.screenshot({ path: join(DIR, `${nombre}-${page.viewportSize()!.width}.png`), fullPage: true });
}

test.describe("página del cliente", () => {
  const casos = [
    { momento: "camino", titulo: "Ramón lleva tu pedido", texto: "Ubicación de hace", actual: "En camino" },
    { momento: "preparando", titulo: "Estamos preparando tu pedido", texto: "cuando salga del restaurante", actual: "Preparando" },
    { momento: "singps", titulo: "Ramón lleva tu pedido", texto: "Su ubicación no está disponible", actual: "En camino" },
    { momento: "otra", titulo: "Ramón lleva tu pedido", texto: "Tu repartidor está haciendo otra entrega", actual: "En camino" },
    { momento: "retraso", titulo: "Ramón lleva tu pedido", texto: "Va con retraso", actual: "En camino" },
    { momento: "problema", titulo: "Estamos revisando tu entrega", texto: "el restaurante ya lo está viendo", actual: "En camino" },
    { momento: "demo", titulo: "Ramón lleva tu pedido", texto: "Recorrido de demostración", actual: "En camino" },
  ] as const;

  for (const { momento, titulo, texto, actual } of casos) {
    test(`${momento}: dice qué pasa sin depender del mapa`, async ({ page }) => {
      await page.goto(`/seguir/${codigoDePrueba(momento)}`);
      const hoja = page.getByTestId("seguimiento");
      await expect(hoja.getByRole("heading", { level: 1 })).toHaveText(titulo);
      await expect(hoja).toContainText(texto);
      await expect(hoja.locator('[aria-current="step"]')).toContainText(actual);
      await expect(hoja.getByText("Recorrido de demostración")).toHaveCount(momento === "demo" ? 1 : 0);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      for (const v of DIR ? ANCHOS : [page.viewportSize()!]) {
        await enAncho(page, v);
        await expect(hoja).toBeVisible();
        await sinDesborde(page);
        await foto(page, `cliente-${momento}`, true);
      }
    });
  }

  test("terminado, vencido o inventado: el mismo mensaje y ningún dato", async ({ page }) => {
    await page.goto(`/seguir/${"x".repeat(32)}`);
    await expect(page.getByRole("heading", { name: "Este seguimiento ya terminó" })).toBeVisible();
    await expect(page.getByTestId("seguimiento")).toHaveCount(0);
    await foto(page, "cliente-terminado", false);
  });
});

test("el equipo copia el enlace desde el detalle, no se manda nada solo y lo puede desactivar", async ({ page, context, iniciarSesion, mock }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await sinWebGL(page); // copiar el enlace no depende de que el mapa cargue
  await iniciarSesion("restaurantes", "owner");
  await ir(page, "/pedidos");
  await page.getByRole("button", { name: "Abrir el pedido de Marisol Pech" }).click();
  const tarjeta = page.getByTestId("enlace-seguimiento");
  await mock.limpiarRegistro();
  await tarjeta.getByRole("button", { name: "Copiar enlace de seguimiento" }).click();
  const campo = tarjeta.getByLabel("Enlace de seguimiento", { exact: true });
  await expect(campo).toHaveValue(new RegExp(`/seguir/${CODIGO_NUEVO}$`));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await campo.inputValue());
  expect((await mock.buscar({ metodo: "POST" })).map((p) => p.ruta).filter((r) => /whatsapp|mensaje/.test(r))).toEqual([]);
  // Copiarlo otra vez no crea otro.
  await tarjeta.getByRole("button", { name: "Copiar enlace de seguimiento" }).click();
  expect(await mock.buscar({ metodo: "POST", ruta: "/seguimiento" })).toHaveLength(1);
  await sinDesborde(page);
  if (DIR) {
    for (const { width, height } of ANCHOS) {
      await page.setViewportSize({ width, height });
      await sinDesborde(page);
      await tarjeta.scrollIntoViewIfNeeded();
      await tarjeta.screenshot({ path: join(DIR, `equipo-enlace-${width}.png`) });
    }
  }
  await tarjeta.getByRole("button", { name: "Desactivar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Desactivar" }).click();
  await expect(campo).toHaveCount(0);
  await expect(tarjeta).not.toContainText("activo");
});

test("repartidor: orden sugerido por cercanía, mapa de la parada y navegación al punto o a la dirección", async ({ page, iniciarSesion, mock }) => {
  await iniciarSesion("restaurantes", "repartidor");
  await mock.agregarAEstado("op.chofer.habilitado", true);
  await page.goto(`/restaurantes/${restaurantes.orgSlug}/repartidor`);
  await expect(page.getByRole("article", { name: "Pedido 145" })).toBeVisible();
  await expect(page.getByTestId("orden-sugerido")).toHaveCount(0); // sin puntos en el mapa no se presume un orden
  await mock.agregarAEstado("op.chofer.paradas", true);
  await page.reload({ timeout: 60_000 });
  await expect(page.getByTestId("orden-sugerido")).toContainText("Tú decides");
  // 146 está más cerca del restaurante: va primero y abierto. Su punto es el centro de la colonia, así que se navega por la dirección.
  const entregas = page.getByRole("article", { name: /^Pedido \d+$/ });
  await expect(entregas.first()).toHaveAccessibleName("Pedido 146");
  await expect(entregas.first().getByRole("link", { name: /con Waze/ })).toHaveAttribute("href", /waze\.com\/ul\?q=Calle/);
  await expect(entregas.first()).toContainText("guíate por la dirección");
  await page.getByTestId("entrega-cerrada-145").click();
  const ana = page.getByRole("article", { name: "Pedido 145" });
  await expect(ana.getByRole("link", { name: /con Google Maps/ })).toHaveAttribute("href", /destination=20\.9905,-89\.6095/);
  for (const nombre of [/con Google Maps/, /con Waze/]) expect((await ana.getByRole("link", { name: nombre }).boundingBox())!.height).toBeGreaterThanOrEqual(56);
  await expect(ana.getByRole("region", { name: "Mapa del pedido 145" })).toBeVisible({ timeout: 25_000 });
  await sinDesborde(page);
  for (const v of DIR ? ANCHOS : []) {
    await enAncho(page, v);
    await expect(page.getByRole("region", { name: "Mapa del pedido 146" })).toBeVisible({ timeout: 25_000 });
    await sinDesborde(page);
    await foto(page, "repartidor", true);
  }
});
