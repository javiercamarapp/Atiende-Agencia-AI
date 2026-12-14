// UNI-6 (shells): las dos consolas (restaurantes y superadmin) pintan el marco de Likida.
//  - Escritorio: restaurantes agrupa sus destinos en categorias del Sidebar con acordeon EXCLUSIVO (abrir una cierra la
//    otra); el superadmin es una lista plana de paginas, sin botones de grupo. En ambas la raiz "Resumen" es el primer
//    enlace y la tarjeta de usuario lleva nombre y rol.
//  - Movil: barra inferior con etiquetas completas (sin recortar) + "Más", y la hoja "Más" con los mismos titulos de
//    categoria, la raiz sin titulo, "Cuenta" con el pie y TODOS los destinos alcanzables.
import { expect, test } from "../helpers/fixtures.ts";
import type { ObjetivoLogin } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { abrirMasMovil, barraMovil, esMovil, sidebar } from "../helpers/navegacion.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

interface Esperado {
  /** Botones de grupo del Sidebar; vacio en una consola plana (sin acordeon). */
  readonly categorias: readonly string[];
  readonly barra: readonly string[];
  /** Etiquetas del pie del Sidebar que son enlaces reales (restaurantes lleva "Seguridad de la cuenta", PL-21, y "Pregúntale a tus datos" segun el asistente). */
  readonly pie: readonly string[];
  /** Destinos que la hoja "Más" repite a proposito (el pie lleva a una pantalla que tambien es un destino del menu). */
  readonly repetidos?: readonly string[];
}

const CONSOLAS: Readonly<Record<"superadmin" | "restaurantes", Esperado>> = {
  superadmin: { categorias: [], barra: ["Resumen", "Cuentas", "Operación"], pie: ["Notificaciones"] },
  // CHAT-08: la API simulada activa el asistente de restaurantes, asi que su pie lleva la pildora "Pregúntale a tus datos" (enlace al Copiloto,
  // que tambien es la entrada "Copiloto" del menu: por eso la hoja "Más" la repite).
  restaurantes: { categorias: ["Operación", "Catálogo", "Clientes", "Agente", "Configuración"], barra: ["Resumen", "Pedidos", "Historial", "Productos"], pie: ["Notificaciones", "Pregúntale a tus datos", "Seguridad de la cuenta"], repetidos: [`/restaurantes/${restaurantes.orgSlug}/copiloto`] },
};

for (const [objetivo, esperado] of Object.entries(CONSOLAS) as [ObjetivoLogin, Esperado][]) {
  const plana = esperado.categorias.length === 0;
  test.describe(`shell de ${objetivo} @shell`, () => {
    test(plana ? "escritorio: lista plana de paginas sin grupos y tarjeta de usuario" : "escritorio: categorias en el orden de Likida, acordeon exclusivo y tarjeta de usuario", async ({ page, iniciarSesion, vigilante }) => {
      test.skip(esMovil(page), "el Sidebar es solo de escritorio");
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await afirmarPantallaSana(page, `${objetivo}: aterrizaje`);
      const lateral = sidebar(page);
      const grupos = lateral.locator("button[aria-expanded]");
      await expect(grupos).toHaveText([...esperado.categorias]);
      if (!plana) {
        // Una sola categoria abierta; al abrir otra se cierra la anterior (acordeon exclusivo, como Likida).
        await expect(lateral.locator("button[aria-expanded='true']")).toHaveCount(1);
        const ultimo = grupos.nth(esperado.categorias.length - 1);
        await ultimo.click();
        await expect(ultimo).toHaveAttribute("aria-expanded", "true");
        await expect(lateral.locator("button[aria-expanded='true']")).toHaveCount(1);
      }
      // La raiz "Resumen" no es un grupo: es un enlace siempre visible, el primero del <nav>.
      await expect(lateral.locator("nav a").first()).toContainText("Resumen");
      // Pie: tarjeta de usuario con nombre y rol (no un correo cortado) y cerrar sesion.
      await expect(lateral.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
      const nombre = lateral.locator("p[title]").first();
      expect(((await nombre.textContent()) ?? "").trim().length).toBeGreaterThan(0);
      expect(((await nombre.locator("xpath=following-sibling::p[1]").textContent()) ?? "").trim().length).toBeGreaterThan(0);
      for (const etiqueta of esperado.pie) await expect(lateral.getByRole("link", { name: etiqueta })).toBeVisible();
      // «Pregúntale a tus datos» y la campana viven en el pie del menu, NUNCA en el encabezado.
      await expect(page.getByTestId("barra-pagina")).not.toContainText("Pregúntale a tus datos");
      await expect(page.getByTestId("barra-pagina").locator('[aria-label^="Notificaciones"]')).toHaveCount(0);
      vigilante.verificar();
    });

    test("movil: barra de 4 destinos con etiquetas completas, y la hoja Más con las mismas categorias y todos los destinos", async ({ page, iniciarSesion, vigilante }) => {
      test.skip(!esMovil(page), "la barra inferior es solo de movil");
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await afirmarPantallaSana(page, `${objetivo}: aterrizaje`);
      const barra = barraMovil(page);
      // «Preguntar» (decision de Omar 7-nov-2026) es solo-ds3: sin la bandera su <li hidden> no cuenta como lugar de la barra.
      await expect(barra.locator("li:not([hidden]) a span")).toHaveText([...esperado.barra]);
      // Ninguna etiqueta de la barra queda recortada con puntos suspensivos a 375 px.
      const recortadas = await barra.locator("li:not([hidden]) a span").evaluateAll((spans) => spans.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent));
      expect(recortadas, `${objetivo}: etiquetas recortadas en la barra`).toEqual([]);
      await expect(barra.getByRole("button", { name: "Más" })).toBeVisible();

      const hoja = await abrirMasMovil(page);
      const titulos = [...esperado.categorias, ...(esperado.pie.length > 0 ? ["Cuenta"] : [])];
      await expect(hoja.locator("p.font-mono")).toHaveText(titulos);
      // La raiz "Resumen" va sin titulo y es el primer enlace de la hoja.
      await expect(hoja.getByRole("link").first()).toContainText("Resumen");
      // Cada destino de la barra tambien esta en la hoja.
      const hrefsHoja = await hoja.getByRole("link").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
      for (const href of await barra.locator("li:not([hidden]) a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) expect(hrefsHoja).toContain(href);
      // Solo los destinos declarados en `repetidos` se repiten: la pildora "Pregúntale a tus datos" (restaurantes, repite "Copiloto").
      const duplicados = hrefsHoja.filter((h, i) => hrefsHoja.indexOf(h) !== i);
      expect(duplicados, `${objetivo}: destinos repetidos en la hoja`).toEqual([...(esperado.repetidos ?? [])]);
      vigilante.verificar();
    });
  });
}
