// Humo de restaurantes: login -> shell -> todas las secciones del menu sin errores -> dialogo destructivo.
// Es la PLANTILLA de los recorridos completos (ver docs/QA-E2E.md).
import { afirmarCancelarNoEscribe } from "../helpers/dialogos.ts";
import { afirmarSkipLink } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarPantallaSana, recorrerSecciones } from "../helpers/humo.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

test.describe("restaurantes @humo", () => {
  test("owner: entra, recorre todo el menu sin errores de consola ni 5xx", async ({ page, iniciarSesion, vigilante }) => {
    // Recorre cada destino abriendo su menu de grupo: con las seis paginas nuevas del 14-dic rebasa el tope por defecto en CI (como el recorrido por rol).
    test.slow();
    const aterrizaje = await iniciarSesion("restaurantes", "owner");
    expect(aterrizaje).toBe(`/restaurantes/${restaurantes.orgSlug}`);
    await afirmarPantallaSana(page, "panel");
    await afirmarSkipLink(page);

    // owner ve Operacion, Catalogo, Equipo y Cuenta: 15 destinos como minimo.
    const { secciones } = await recorrerSecciones(page, { minimo: 12 });
    expect(secciones.some((s) => s.href.endsWith("/staff"))).toBe(true);
    vigilante.verificar();
  });

  test("staff: el menu no ofrece Staff ni Auditoria", async ({ page, iniciarSesion }) => {
    await iniciarSesion("restaurantes", "staff");
    const { secciones } = await recorrerSecciones(page, { minimo: 8 });
    expect(secciones.some((s) => s.href.endsWith("/staff") || s.href.endsWith("/auditoria"))).toBe(false);
  });

  test("dar de baja: Cancelar y Escape no escriben; confirmar hace un DELETE", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    await page.goto(`/restaurantes/${restaurantes.orgSlug}/staff`);
    const fila = page.getByText("Lucia Xool").first();
    await expect(fila).toBeVisible();
    // «Dar de baja» vive en la hoja de la persona; al cancelar, la hoja sigue abierta.
    const boton = page.getByTestId("hoja-persona").getByRole("button", { name: "Dar de baja" });
    const baja = {
      click: async () => {
        if (!(await boton.isVisible())) await page.locator("[data-persona]", { hasText: "Lucia Xool" }).click();
        await boton.click();
      },
    };

    await afirmarCancelarNoEscribe(page, mock, baja, { nombre: /Dar de baja a/, foco: boton });

    // Confirmar si dispara exactamente una escritura DELETE.
    await baja.click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Dar de baja" }).click();
    await expect.poll(async () => (await mock.buscar({ metodo: "DELETE", ruta: "/staff/miembros/" })).length).toBe(1);
    vigilante.verificar();
  });

  // BUG-E2E-001 (corregido en packages/ui/src/lib/retorno-foco.ts): la opcion del menu ya no existe al cerrar; el foco va a su boton.
  test("el foco vuelve al boton que abrio el confirm (BUG-E2E-001)", async ({ page, iniciarSesion, mock }) => {
    await iniciarSesion("restaurantes", "owner");
    await page.goto(`/restaurantes/${restaurantes.orgSlug}/staff`);
    const persona = page.locator("[data-persona]", { hasText: "Lucia Xool" });
    await persona.click();
    const menu = page.getByTestId("hoja-persona").getByRole("button", { name: "Dar de baja" });
    await menu.click();
    const dialogo = page.getByRole("alertdialog", { name: /Dar de baja a/ });
    await dialogo.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialogo).toBeHidden();
    expect(await mock.buscar({ metodo: "DELETE", ruta: "/staff/miembros/" })).toHaveLength(0);
    await expect(menu).toBeFocused();
    // Y al cerrar la hoja, a la persona que se tocó.
    await page.keyboard.press("Escape");
    await expect(persona).toBeFocused();
  });
});
