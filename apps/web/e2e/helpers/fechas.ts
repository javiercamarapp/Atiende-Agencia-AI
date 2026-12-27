// Elegir fechas en `CampoFecha`: abre el campo, pasa de mes con las flechas y toca el día (uno, o los dos extremos de un rango).
import type { Locator, Page } from "@playwright/test";

export async function elegirFechas(page: Page, campo: Locator, ...dias: readonly string[]): Promise<void> {
  await campo.click();
  const visible = page.locator("[data-dia]").first();
  for (const dia of dias) {
    for (let i = 0; i < 60; i++) {
      const mes = (await visible.getAttribute("data-dia"))!.slice(0, 7);
      if (mes === dia.slice(0, 7)) break;
      await page.getByRole("button", { name: mes > dia.slice(0, 7) ? "Mes anterior" : "Mes siguiente" }).click();
    }
    await page.locator(`[data-dia="${dia}"]`).click();
  }
}
