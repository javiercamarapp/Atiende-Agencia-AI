// Resumen (uni-res) y Copiloto (chat-08) del panel de restaurantes: KPIs en su orden, "—" cuando no hay dato, pildoras y tarjetas con su
// destino; en el Copiloto: pregunta libre, abort con "Detener", historial y rol sin acceso.
import { expect, test } from "../../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../../helpers/humo.ts";
import { BASE, ir } from "../../helpers/recorrido.ts";
import type { Page } from "@playwright/test";

const main = (page: Page) => page.locator("main#contenido-principal");

test.describe("restaurantes: Resumen @recorrido", () => {
  test("Inicio: ventas, órdenes, promedio y canales salen del servidor y llevan a su pantalla", async ({ page, iniciarSesion, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    await ir(page, "");
    await expect(main(page).getByText("$18,450.00").first()).toBeVisible();
    await expect(main(page).getByText("96", { exact: true }).first()).toBeVisible();
    await expect(main(page).getByText("$192.20").first()).toBeVisible();
    await expect(main(page).getByText("76%").first()).toBeVisible();
    await expect(main(page).getByRole("link", { name: "Ver pedidos" })).toHaveAttribute("href", `${BASE}/pedidos`);
    await expect(main(page).getByRole("link", { name: /WhatsApp/ }).first()).toHaveAttribute("href", `${BASE}/conversaciones`);
    await afirmarPantallaSana(page, "inicio");
    vigilante.verificar();
  });

  test("Inicio sin adopción de IA: no inventa un 0%", async ({ page, iniciarSesion, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    await page.route(/\/kpis\/channels/, async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...json, aiAdoptionPct: null } });
    });
    await ir(page, "");
    await expect(main(page).getByText("Pedidos por canal")).toBeVisible();
    await expect(main(page).getByText("0%", { exact: true })).toHaveCount(0);
    vigilante.verificar();
  });

  test("staff: su Inicio es el tablero de pedidos, sin ventas ni «Pregúntale», y no pide ninguna ruta de ventas", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "staff");
    await mock.limpiarRegistro();
    await ir(page, "");
    await expect(main(page).getByText("Pedidos atrasados")).toBeVisible();
    for (const [nombre, ruta] of [["Nuevo pedido", "/operacion/nuevo"], ["Cola", "/operacion"], ["Viajes", "/operacion/viajes"], ["Turno", "/operacion/turno"]] as const) {
      await expect(main(page).getByRole("list", { name: "Accesos" }).getByRole("link", { name: new RegExp(`^${nombre}`) })).toHaveAttribute("href", `${BASE}${ruta}`);
    }
    await expect(page.locator('a[href$="/copiloto"]')).toHaveCount(0);
    expect(await mock.buscar({ ruta: /\/(kpis|chat-datos|resumen\/config|customers\/kpis)/ })).toEqual([]);
    await ir(page, "/copiloto");
    await expect(page.getByText("Solo para dueño o administrador")).toBeVisible();
    expect(await mock.buscar({ ruta: /chat-datos/ })).toEqual([]);
    vigilante.verificar();
  });
});

test.describe("restaurantes: Copiloto @recorrido", () => {
  test("pregunta libre con Enter: el POST lleva la pregunta y llega la respuesta con su fuente", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    await ir(page, "/copiloto");
    await page.getByLabel("Tu pregunta").fill("¿Cuánto vendí esta semana en total?");
    await page.getByLabel("Tu pregunta").press("Enter");
    await expect(page.getByText("En los últimos 7 días vendiste")).toBeVisible();
    const posts = await mock.buscar({ metodo: "POST", ruta: "/chat-datos" });
    expect(posts).toHaveLength(1);
    expect(posts[0]?.cuerpo).toMatchObject({ question: "¿Cuánto vendí esta semana en total?", conversationId: "new" });
    vigilante.verificar();
  });

  test("Detener aborta la consulta en curso: no llega respuesta y el compositor vuelve a quedar listo", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    await ir(page, "/copiloto");
    await mock.configurar({ latenciaMs: 3000 });
    await page.getByLabel("Tu pregunta").fill("¿Cuánto vendí esta semana?");
    await page.getByLabel("Tu pregunta").press("Enter");
    await page.getByRole("button", { name: "Detener" }).click();
    await expect(page.getByRole("button", { name: "Detener" })).toHaveCount(0);
    await expect(page.getByLabel("Tu pregunta")).toBeEnabled();
    await mock.configurar({ latenciaMs: 0 });
    await expect(page.getByText("En los últimos 7 días vendiste")).toHaveCount(0);
    vigilante.verificar();
  });

  test("admin entra al Copiloto (el repartidor es devuelto a Mis entregas: ver recorrido por rol)", async ({ page, iniciarSesion }) => {
    await iniciarSesion("restaurantes", "admin");
    await ir(page, "/copiloto");
    await expect(page.getByRole("heading", { level: 1, name: "Pregúntale a tus datos" })).toBeVisible();
  });
});
