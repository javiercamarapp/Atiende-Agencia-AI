// SA-L-09 y SA-L-10: pagina Agentes del superadmin (pestanas «WhatsApp y voz» y «Modelos») en claro, oscuro y movil (las pruebas
// marcadas @oscuro corren en los 4 proyectos). Contra la API simulada: nunca la base ni Vercel reales. Son pantallas de solo lectura:
// ningun control escribe (el mock registra cada peticion). Las rutas viejas (/superadmin/agente-whatsapp, /superadmin/model-ops)
// redirigen a su pestana.
import { afirmarModo, afirmarSinScrollHorizontal } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";

const WHATSAPP = "/superadmin/agentes?tab=whatsapp";

test.describe("fichas de agente y Model Ops @captura", () => {
  test("WhatsApp y voz: un solo h1, cifras reales, sin desborde y modo correcto @oscuro", async ({ page, iniciarSesion, mock, vigilante }, info) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin/agente-whatsapp");
    await expect(page).toHaveURL(/\/superadmin\/agentes\?tab=whatsapp$/);
    await afirmarPantallaSana(page, "agente de WhatsApp y voz");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Agentes");
    await expect(page.getByRole("tab", { name: "WhatsApp y voz" })).toHaveAttribute("aria-selected", "true");
    for (const texto of ["Minutos de voz", "Tasa de escalamiento", "Desglose por vertical"]) await expect(page.getByText(texto, { exact: false }).first()).toBeVisible();
    await afirmarSinScrollHorizontal(page);
    await afirmarModo(page, info.project.name.endsWith("oscuro") ? "oscuro" : "claro");
    expect(await mock.buscar({ metodo: "GET", ruta: "/superadmin/agentes/whatsapp" })).not.toHaveLength(0);
    vigilante.verificar();
  });

  test("Model Ops: una fila por rol, circuit breaker 'no legible', nota de solo lectura y sin desborde @oscuro", async ({ page, iniciarSesion, vigilante }, info) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin/model-ops");
    await expect(page).toHaveURL(/\/superadmin\/agentes\?tab=modelos$/);
    await afirmarPantallaSana(page, "model ops");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Agentes");
    await expect(page.getByText("restaurantes:whatsapp_agent").first()).toBeVisible();
    await expect(page.getByText("no legible").first()).toBeVisible();
    await expect(page.getByText(/no versiona prompts ni cambia modelos/)).toBeVisible();
    await afirmarSinScrollHorizontal(page);
    await afirmarModo(page, info.project.name.endsWith("oscuro") ? "oscuro" : "claro");
    vigilante.verificar();
  });

  test("el Resumen enlaza a la ficha de WhatsApp y la navegacion llega; ninguna escribe", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("superadmin");
    await page.goto("/superadmin");
    const enlace = page.locator(`main#contenido-principal a[href="${WHATSAPP}"]`);
    await expect(enlace).toBeVisible();
    await enlace.click();
    await expect(page).toHaveURL(/\/superadmin\/agentes\?tab=whatsapp$/);
    await afirmarPantallaSana(page, "agente de WhatsApp y voz");
    expect(await mock.escrituras()).toHaveLength(0);
    vigilante.verificar();
  });
});
