import { afirmarCancelarNoEscribe } from "../helpers/dialogos.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarPantallaSana, recorrerSecciones } from "../helpers/humo.ts";

test.describe("superadmin @humo", () => {
  test("superadmin: entra y recorre todo el menu sin errores de consola ni 5xx", async ({ page, iniciarSesion, vigilante }) => {
    const aterrizaje = await iniciarSesion("superadmin");
    expect(aterrizaje).toBe("/superadmin");
    await afirmarPantallaSana(page, "resumen");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByTestId("kpi-mrr")).toContainText("$48,900");
    await expect(page.getByTestId("kpi-mrr")).toContainText("$1,000,000");
    await expect(page.getByText("Pedidos atendidos", { exact: true })).toBeVisible();
    // SA-L-01: el listado de organizaciones ya no es la raiz; vive en su propia ruta.
    await page.goto("/superadmin/organizaciones");
    await afirmarPantallaSana(page, "organizaciones");
    await expect(page.locator("[data-org-id]").filter({ hasText: "Taqueria El Faro" })).toBeVisible();
    // Siete paginas planas mas la pildora «Notificaciones» del pie.
    await recorrerSecciones(page, { minimo: 8 });
    vigilante.verificar();
  });

  test("resumen: 'Entrar' abre el dialogo con motivo; Cancelar y Escape no escriben; el parte diario vive en su ruta", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("superadmin");
    await expect(page.getByText("Costo por agente")).toBeVisible();
    // Cero botones muertos: no existe /superadmin/analitica, asi que la pildora no se pinta.
    await expect(page.getByRole("link", { name: /Ver analítica/ })).toHaveCount(0);
    const entrar = page.getByRole("button", { name: /^Entrar a / }).first();
    await expect(entrar).toBeVisible();
    await afirmarCancelarNoEscribe(page, mock, entrar, { nombre: /Entrar a / });

    await page.getByRole("link", { name: /Ver parte diario/ }).click();
    await expect(page).toHaveURL(/\/superadmin\/parte-diario$/);
    await afirmarPantallaSana(page, "parte diario");
    // La ruta vieja redirige sin 404.
    await page.goto("/superadmin/resumen");
    await expect(page).toHaveURL(/\/superadmin$/);
    vigilante.verificar();
  });

  test("consumo y costos: pestanas por URL, redirecciones de las rutas viejas y un solo h1", async ({ page, iniciarSesion, vigilante }) => {
    await iniciarSesion("superadmin");
    // SA-L-21: las paginas de costos son pestanas; la activa vive en ?tab= y las rutas viejas redirigen a su pestana.
    await page.goto("/superadmin/costos-facturacion");
    await afirmarPantallaSana(page, "consumo y costos");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Consumo y costos");
    await expect(page.getByText("Gasto de IA hasta hoy")).toBeVisible();
    await page.getByRole("tab", { name: "Resultados" }).click();
    await expect(page).toHaveURL(/\/superadmin\/costos-facturacion\?tab=pyl$/);
    await page.goto("/superadmin/contratos");
    await expect(page).toHaveURL(/\/superadmin\/costos-facturacion\?tab=contratos$/);
    await expect(page.getByRole("tab", { name: "Contratos" })).toHaveAttribute("aria-selected", "true");
    // SA-L-22: Gasto de API de LLM es la pestana Consumo de IA, con la tabla por rol y las alertas.
    await page.goto("/superadmin/gasto-api");
    await expect(page).toHaveURL(/\/superadmin\/costos-facturacion\?tab=consumo$/);
    await afirmarPantallaSana(page, "consumo de IA");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("tab", { name: "Consumo de IA" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Gasto de hoy por agente")).toBeVisible();
    await expect(page.getByText("sin tope").first()).toBeVisible();
    // El Dashboard CFO se retiro: su ruta vieja vuelve a Consumo y costos.
    await page.goto("/superadmin/cfo");
    await expect(page).toHaveURL(/\/superadmin\/costos-facturacion$/);
    await afirmarPantallaSana(page, "consumo y costos");
    vigilante.verificar();
  });

  test("organizaciones: tabla con metricas y 'Entrar' con motivo (Cancelar y Escape no escriben), ficha 360, 404 honesto y pestana Gestion", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin/organizaciones");
    await afirmarPantallaSana(page, "organizaciones");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    // Tabla (tarjetas en movil): una fila por organizacion con las columnas reales.
    const fila = page.locator("[data-org-id]").filter({ hasText: "Taqueria El Faro" });
    await expect(fila).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 768) {
      const tabla = page.getByRole("table", { name: "Cuentas" });
      for (const col of ["Cuenta", "Plan", "Pedidos 30 d", "Costo IA 30 d", "Margen"]) await expect(tabla.getByRole("columnheader", { name: new RegExp(col) })).toBeVisible();
    }

    // "Entrar" abre el dialogo con motivo; Cancelar y Escape NO escriben; con un motivo corto el boton queda bloqueado.
    const entrar = page.getByRole("button", { name: /^Entrar a Taqueria El Faro/ }).first();
    await afirmarCancelarNoEscribe(page, mock, entrar, { nombre: /Entrar a / });
    await entrar.click();
    const dialogo = page.getByRole("alertdialog", { name: /Entrar a / });
    await dialogo.getByLabel(/Motivo/).fill("corto");
    await expect(dialogo.getByRole("button", { name: "Abrir sesión" })).toBeDisabled();
    expect(await mock.escrituras()).toEqual([]);
    await dialogo.getByRole("button", { name: "Cancelar" }).click();

    // Ficha 360 de la organizacion.
    // En teléfono el renglón entero es el botón; en escritorio, el nombre es el enlace.
    if ((page.viewportSize()?.width ?? 0) >= 861) await page.getByRole("link", { name: /^Ficha de Taqueria El Faro/ }).first().click();
    else await fila.getByRole("button", { name: /^Taqueria El Faro/ }).click();
    await expect(page).toHaveURL(/\/superadmin\/organizaciones\/[^/]+$/);
    await afirmarPantallaSana(page, "ficha de organizacion");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Taqueria El Faro/);
    await expect(page.getByRole("heading", { level: 2, name: "Uso · últimos 30 días", exact: true })).toBeVisible();
    await expect(page.getByTestId("sin-errores")).toBeVisible(); // sin nada fallido, los errores son una línea
    for (const titulo of ["Accesos por rol", "Facturación y contrato"]) await expect(page.getByText(titulo, { exact: true })).toBeVisible();
    // 1df7f3a14: la ficha ya no pinta el checklist de onboarding (ni la tabla su columna).
    await expect(page.getByText(/^Onboarding · \d+\/\d+$/)).toHaveCount(0);

    // Una organizacion inexistente: 404 honesto, no una pantalla en blanco.
    await page.goto("/superadmin/organizaciones/00000000-0000-4000-8000-000000000000");
    await expect(page.getByText("No encontramos esta cuenta")).toBeVisible();

    // La ruta vieja de gestion redirige a la pestana, sin 404; la pestana monta la gestion de siempre.
    await page.goto("/superadmin/gestion-organizaciones");
    await expect(page).toHaveURL(/\/superadmin\/organizaciones\?tab=gestion$/);
    await expect(page.getByRole("button", { name: /Dar de alta una cuenta/ })).toBeVisible();
    vigilante.verificar();
  });

  test("interruptores: Cancelar y Escape no escriben; aplicar hace un PUT", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin/interruptores");
    await expect(page).toHaveURL(/\/superadmin\/operacion\?tab=interruptores$/);
    const detener = page.getByRole("button", { name: "Detener" }).first();
    await expect(detener).toBeVisible();

    await afirmarCancelarNoEscribe(page, mock, detener, { nombre: "Detener" });

    await detener.click();
    const dialogo = page.getByRole("dialog", { name: "Detener" });
    await dialogo.getByLabel(/Motivo/).fill("Incidente de prueba: se detiene el LLM para validar el flujo");
    await dialogo.getByRole("button", { name: "Detener" }).click();
    await expect.poll(async () => (await mock.buscar({ metodo: "PUT", ruta: "/superadmin/interruptores" })).length).toBe(1);
    vigilante.verificar();
  });

  test("panel de agentes: Cancelar y Escape en la palanca no escriben; aplicar con motivo hace un PUT y la fila queda Detenida", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin/agentes");
    const detener = page.getByRole("button", { name: "Detener Agente de WhatsApp de restaurantes" });
    await expect(detener).toBeVisible();

    await afirmarCancelarNoEscribe(page, mock, detener, { nombre: /Detener Agente de WhatsApp de restaurantes/ });

    await detener.click();
    const dialogo = page.getByRole("alertdialog", { name: /Detener Agente de WhatsApp de restaurantes/ });
    await dialogo.getByLabel(/Motivo/).fill("Incidente de prueba: se detiene el agente para validar el flujo");
    await dialogo.getByRole("button", { name: "Detener agente" }).click();
    await expect.poll(async () => (await mock.buscar({ metodo: "PUT", ruta: "/superadmin/interruptores" })).length).toBe(1);
    await expect(page.getByRole("button", { name: "Reactivar Agente de WhatsApp de restaurantes" })).toBeVisible();
    vigilante.verificar();
  });

  test("panel de agentes: una corrida abre su traza con el error redactado", async ({ page, iniciarSesion, vigilante }) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin/agentes");
    await page.getByText("Activar pedidos programados", { exact: true }).first().click();
    const traza = page.getByRole("dialog", { name: "Detalle de la ejecución" });
    await expect(traza.getByText("timeout de la base al promover pedidos programados")).toBeVisible();
    vigilante.verificar();
  });
});
