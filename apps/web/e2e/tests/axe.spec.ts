// Accesibilidad con axe (WCAG 2.0/2.1/2.2, A y AA) en el acceso y en cada pantalla del panel: cero violaciones, sin linea base.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { esperarAnimaciones } from "../helpers/esperas.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { seccionesDelPanel } from "../helpers/navegacion.ts";

const ETIQUETAS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function auditar(page: Page): Promise<string[]> {
  await expect(page.locator("main .sk-carga")).toHaveCount(0);
  await expect(page.locator(".at-arranque-logo")).toBeHidden(); // la capa de arranque ya se desvanecio
  await page.waitForLoadState("networkidle"); // los datos ya llegaron: ninguna tarjeta queda a media entrada
  await expect(page.locator("main .sk-carga")).toHaveCount(0);
  await esperarAnimaciones(page);
  // El mapa es de Leaflet y sus mosaicos llegan de fuera: se audita aparte de axe.
  // `label-content-name-mismatch` es experimental y cuenta como texto visible las iniciales, el atajo «Ctrl K» y la cifra del anillo, que van
  // ocultos a los lectores a proposito.
  const r = await new AxeBuilder({ page }).withTags(ETIQUETAS).disableRules(["label-content-name-mismatch"]).exclude(".leaflet-container").analyze();
  return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`));
}

test("axe: acceso", async ({ page }) => {
  for (const ruta of ["/", "/restaurantes/login", "/superadmin/login", "/no-existe"]) {
    await page.goto(ruta);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await auditar(page), ruta).toEqual([]);
  }
});

for (const objetivo of ["restaurantes", "superadmin"] as const) {
  test(`axe: todas las pantallas de ${objetivo}`, async ({ page, iniciarSesion }) => {
    test.setTimeout(240_000);
    await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
    const defectos: string[] = [];
    for (const { href } of await seccionesDelPanel(page)) {
      await page.goto(href);
      await expect(page.locator(`[data-ruta-confirmada="${href}"]`)).toBeAttached();
      defectos.push(...(await auditar(page)).map((d) => `${href} ${d}`));
    }
    expect(defectos).toEqual([]);
  });
}
