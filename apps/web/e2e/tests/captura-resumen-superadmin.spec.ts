// Capturas del Resumen de la consola de superadmin para la aceptacion de UNI-RES-superadmin (escritorio y movil 375 px). Las pruebas
// marcadas corren en los 4 proyectos. Las comprobaciones (un solo h1, sin desborde horizontal, modo correcto) corren siempre; el
// PNG solo se escribe si CAPTURAS_RESUMEN_DIR apunta a una carpeta, asi CI no genera nada.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afirmarSinScrollHorizontal } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";

test.describe("captura del Resumen de superadmin @captura", () => {
  test("Resumen: un solo h1, sin desborde y captura por proyecto", async ({ page, iniciarSesion, vigilante }, info) => {
    await iniciarSesion("superadmin");
    await afirmarPantallaSana(page, "resumen de superadmin");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByText("Tareas automáticas")).toBeVisible();
    // Las tareas que van bien quedan plegadas: a la vista, cuántas son; dentro, cuáles.
    await page.getByRole("button", { name: /en orden/i }).click();
    await expect(page.getByText("Cierre del día")).toBeVisible();
    await afirmarSinScrollHorizontal(page);
    vigilante.verificar();

    const destino = process.env["CAPTURAS_RESUMEN_DIR"];
    if (destino) {
      mkdirSync(destino, { recursive: true });
      await page.screenshot({ path: join(destino, `${info.project.name}.png`), fullPage: true });
    }
  });
});
