// ds3 / «Pregúntale a tus datos» de restaurantes con la bandera encendida y contra la API simulada: reglas por rol y aislamiento
// (el recorrido de temas, «Cómo se calculó» e historial vive en copiloto-ds3.spec.ts). Por rol: el staff no ve el tema «CFO» (la
// misma regla `cfo.ver` del diseño actual). Negativos: otra organizacion por slug y el historial de otro usuario (la API simulada
// guarda las conversaciones por persona, como la RLS de 0041).
import { expect, test } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

test.describe("copiloto ds3 de restaurantes: roles y aislamiento @copiloto @ds3", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("atiende-diseno", "ds3");
      } catch {
        // sin almacenamiento: falla la afirmacion de la bandera
      }
    });
  });

  test("restaurantes por rol: el staff no ve el tema «CFO»; el dueño sí", async ({ page, iniciarSesion }) => {
    const ruta = `/restaurantes/${restaurantes.orgSlug}/copiloto`;
    await iniciarSesion("restaurantes", "staff");
    await page.goto(ruta);
    await afirmarPantallaSana(page, "copiloto");
    const temas = page.getByTestId("copiloto-temas");
    await expect(temas.getByRole("button", { name: "Ventas", exact: true })).toBeVisible();
    await expect(temas.getByRole("button", { name: "CFO", exact: true })).toHaveCount(0);

    await iniciarSesion("restaurantes", "owner");
    await page.goto(ruta);
    await afirmarPantallaSana(page, "copiloto");
    await expect(page.getByTestId("copiloto-temas").getByRole("button", { name: "CFO", exact: true })).toBeVisible();
  });

  // ---- Negativos: aislamiento por organizacion y usuario ------------------------------------------------------------------------------
  test("abrir OTRA organizacion por su slug no muestra su chat ni consulta datos de nadie", async ({ page, iniciarSesion, mock }) => {
    await iniciarSesion("restaurantes", "owner");
    // El Resumen de la organizacion PROPIA sigue pidiendo sus graficas fijadas (GET .../chat-datos/pins) tras pintar el sidebar;
    // se espera a que termine antes de contar, para que solo cuente lo que dispare la organizacion ajena.
    await page.waitForLoadState("networkidle");
    const antes = (await mock.buscar({ ruta: /chat-datos/ })).length;
    // La API simulada no modela membresias: devuelve sucursales para CUALQUIER slug. La real (admin-kpis.ts) responde 403
    // «No perteneces a esta organización» en GET /v1/restaurantes/:orgSlug/admin/branches; se reproduce aqui esa respuesta.
    await mock.inyectarFalla({ metodo: "GET", ruta: "/v1/restaurantes/otra-organizacion-ajena/admin/branches", status: 403, cuerpo: { message: "No perteneces a esta organización." } });
    await page.goto("/restaurantes/otra-organizacion-ajena/copiloto");
    // Desde QA fase 5 (9788adceb) la URL ajena ni pinta el panel ni pide nada de esa organizacion: regresa al panel PROPIO, que si
    // pide SUS graficas fijadas. Lo que se exige es que ninguna peticion apunte a la organizacion ajena y que su chat nunca aparezca.
    await expect(page).toHaveURL(new RegExp(`/restaurantes/${restaurantes.orgSlug}(/|$)`));
    await expect(page.getByTestId("copiloto-temas")).toHaveCount(0);
    await expect(page.getByRole("form", { name: "Preguntar al Copiloto" })).toHaveCount(0);
    const nuevas = (await mock.buscar({ ruta: /chat-datos/ })).slice(antes);
    expect(nuevas.filter((r) => r.ruta.includes("otra-organizacion-ajena"))).toEqual([]);
    expect(await mock.buscar({ ruta: /otra-organizacion-ajena/ })).toEqual([]);
  });

  test("el historial es de cada usuario: el staff no ve los chats del dueño (y el dueño sí)", async ({ page, iniciarSesion, mock }) => {
    const ruta = `/restaurantes/${restaurantes.orgSlug}/copiloto`;
    await iniciarSesion("restaurantes", "owner");
    await page.goto(ruta);
    await afirmarPantallaSana(page, "copiloto");
    const pregunta = "¿Cuál es mi ticket medio este mes?";
    await page.getByTestId("copiloto-temas").getByRole("button", { name: pregunta, exact: true }).click();
    await expect(page.getByRole("log", { name: "Conversación con el Copiloto" }).getByText("vendiste")).toBeVisible();

    await iniciarSesion("restaurantes", "staff");
    await page.goto(ruta);
    await afirmarPantallaSana(page, "copiloto");
    await page.getByRole("button", { name: "Historial de chats" }).click();
    const panel = page.getByRole("dialog", { name: "Historial de chats" });
    await expect(panel.getByText("Aún no tienes chats guardados.")).toBeVisible();
    await expect(panel.getByRole("button", { name: pregunta, exact: true })).toHaveCount(0);
    // El staff pidio SU lista (con su sesion), nunca la del dueño.
    const listas = await mock.buscar({ metodo: "GET", ruta: /chat-datos\/conversaciones$/ });
    expect(listas.at(-1)?.persona).toBe("restaurantes-staff");
    await page.keyboard.press("Escape");

    await iniciarSesion("restaurantes", "owner");
    await page.goto(ruta);
    await afirmarPantallaSana(page, "copiloto");
    await page.getByRole("button", { name: "Historial de chats" }).click();
    await expect(page.getByRole("dialog", { name: "Historial de chats" }).getByRole("button", { name: pregunta, exact: true })).toBeVisible();
  });
});
