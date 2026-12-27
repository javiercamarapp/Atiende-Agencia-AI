// Aceptar una invitación de principio a fin: cuenta nueva, cuenta que ya existe (entrar y volver) y sesión de otra persona.
import { personaDe } from "../mock-api/personas.ts";
import { afirmarSinScrollHorizontal, afirmarUnSoloMain } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";

const DUENO = personaDe("restaurantes", "owner");
const REPARTIDOR = personaDe("restaurantes", "repartidor");

test.describe("invitaciones @humo", () => {
  test("cuenta nueva: nombre y contraseña, y entra a su panel", async ({ page, mock, vigilante }) => {
    await page.goto(`/aceptar-invitacion?token=${encodeURIComponent(`nueva~${DUENO.id}~${mock.escenario}`)}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Únete a Negocio de prueba");
    await afirmarUnSoloMain(page);
    await afirmarSinScrollHorizontal(page);
    await page.getByLabel("Nombre completo").fill("Ana Prueba");
    await page.getByLabel(/^Contraseña/).fill("clave-de-prueba");
    await page.getByLabel("Confirma tu contraseña").fill("clave-de-prueba");
    await page.getByRole("button", { name: "Crear cuenta y entrar" }).click();
    await expect(page).toHaveURL(new RegExp(`/restaurantes/${DUENO.orgSlug}$`));
    vigilante.verificar();
  });

  test("el correo ya tiene cuenta: manda a iniciar sesión, vuelve a la invitación y solo entonces se acepta", async ({ page, mock, vigilante }) => {
    await page.goto(`/aceptar-invitacion?token=${encodeURIComponent(`existente~${DUENO.id}~${mock.escenario}`)}`);
    await expect(page.getByText("que ya tiene una cuenta")).toBeVisible();
    await expect(page.locator("input")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Aceptar invitación" })).toHaveCount(0);
    await page.getByRole("button", { name: "Iniciar sesión" }).click();
    await expect(page).toHaveURL(/\/restaurantes\/login$/);

    // El enlace de acceso del correo.
    await page.goto(`/restaurantes/auth/google/callback?code=${encodeURIComponent(mock.codigoLogin(DUENO.id))}`);
    // Aquí no se pidió ese acceso (se abre como desde otro dispositivo): primero dice qué cuenta es y la persona confirma.
    await page.getByRole("button", { name: `Entrar como ${DUENO.email}` }).click();
    await expect(page).toHaveURL(/\/aceptar-invitacion$/);
    await expect(page.getByText(`Tienes abierta la sesión de ${DUENO.email}`)).toBeVisible();
    await page.getByRole("button", { name: "Aceptar invitación" }).click();
    await expect(page).toHaveURL(new RegExp(`/restaurantes/${DUENO.orgSlug}$`));
    vigilante.verificar();
  });

  test("con la sesión de otra persona no se acepta y se ofrece cambiar de cuenta", async ({ page, mock, iniciarSesion }) => {
    await iniciarSesion("restaurantes", "repartidor");
    await page.goto(`/aceptar-invitacion?token=${encodeURIComponent(`existente~${DUENO.id}~${mock.escenario}`)}`);
    await expect(page.getByText(`Tienes abierta la sesión de ${REPARTIDOR.email}`)).toBeVisible();
    await page.getByRole("button", { name: "Aceptar invitación" }).click();
    await expect(page.getByRole("alert")).toContainText("Esta invitación es para");
    await expect(page).toHaveURL(/\/aceptar-invitacion/);
    await page.getByRole("button", { name: "Entrar con otra cuenta" }).click();
    await expect(page).toHaveURL(/\/restaurantes\/login$/);
    await expect(page.getByRole("button", { name: "Continuar con correo" })).toBeVisible();
  });
});
