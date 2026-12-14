// UNI-6 (shells), rediseño estilo Skipper (14-dic-2026): las dos consolas (restaurantes y superadmin) llevan la barra superior.
//  - Escritorio: restaurantes agrupa sus destinos en seis grupos de la barra (cada uno abre su menu); el superadmin pone sus
//    siete paginas en linea, sin grupos. En ambas "Resumen" es el primer destino, la campana lleva a Notificaciones y el menu de
//    cuenta muestra nombre y rol, el pie y "Cerrar sesión".
//  - Movil: barra inferior con etiquetas completas (sin recortar) + "Más", y la hoja "Más" con los mismos titulos de
//    categoria, la raiz sin titulo, "Cuenta" con el pie y TODOS los destinos alcanzables.
import { expect, test } from "../helpers/fixtures.ts";
import type { ObjetivoLogin } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { abrirMasMovil, barraGrupos, barraMovil, esMovil } from "../helpers/navegacion.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

interface Esperado {
  /** Botones de grupo de la barra superior; vacio en una consola plana (destinos en linea). */
  readonly grupos: readonly string[];
  /** Titulos de categoria de la hoja "Más" (la raiz va sin titulo). */
  readonly categorias: readonly string[];
  readonly barra: readonly string[];
  /** Pie de la consola: en escritorio vive en el menu de cuenta (salvo Notificaciones, que es la campana); en movil, en "Más" > "Cuenta". */
  readonly pie: readonly string[];
  /** Destinos que la hoja "Más" repite a proposito (el pie lleva a una pantalla que tambien es un destino del menu). */
  readonly repetidos?: readonly string[];
}

const CONSOLAS: Readonly<Record<"superadmin" | "restaurantes", Esperado>> = {
  superadmin: { grupos: [], categorias: [], barra: ["Resumen", "Cuentas", "Operación"], pie: ["Notificaciones"] },
  // CHAT-08: la API simulada activa el asistente de restaurantes, asi que su pie lleva la pildora "Pregúntale a tus datos" (enlace al Copiloto,
  // que tambien es la entrada "Copiloto" del menu: por eso la hoja "Más" la repite).
  restaurantes: {
    grupos: ["Inicio", "Operación", "Menú y clientes", "Números", "Agentes", "Ajustes"],
    categorias: ["Operación", "Menú y clientes", "Números", "Agentes", "Ajustes"],
    barra: ["Resumen", "Pedidos", "Historial", "Productos"],
    pie: ["Notificaciones", "Pregúntale a tus datos", "Seguridad de la cuenta"],
    repetidos: [`/restaurantes/${restaurantes.orgSlug}/copiloto`],
  },
};

for (const [objetivo, esperado] of Object.entries(CONSOLAS) as [ObjetivoLogin, Esperado][]) {
  const plana = esperado.grupos.length === 0;
  test.describe(`shell de ${objetivo} @shell`, () => {
    test(plana ? "escritorio: paginas en linea sin grupos, campana y menu de cuenta" : "escritorio: seis grupos con su menu, campana y menu de cuenta", async ({ page, iniciarSesion, vigilante }) => {
      test.skip(esMovil(page), "la barra de grupos es solo de escritorio");
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await afirmarPantallaSana(page, `${objetivo}: aterrizaje`);
      const barra = barraGrupos(page);
      const grupos = barra.locator("button.ds3-grupo-btn");
      await expect(grupos).toHaveText([...esperado.grupos]);
      if (plana) {
        // Sin grupos: los destinos van en linea y "Resumen" es el primero.
        await expect(barra.locator("a.ds3-grupo-btn").first()).toHaveText("Resumen");
      } else {
        // El primer grupo abre un menu cuyo primer destino es "Resumen"; un solo menu abierto a la vez.
        await grupos.first().click();
        const menu = page.locator('.ds3-grupo-menu[data-state="open"]');
        await expect(menu).toHaveCount(1);
        await expect(menu.getByRole("link").first()).toContainText("Resumen");
        await grupos.last().click();
        await expect(page.locator('.ds3-grupo-menu[data-state="open"]')).toHaveCount(1);
        await page.keyboard.press("Escape");
      }
      // Campana con su ruta real; nunca en el encabezado de la pagina.
      await expect(barra.getByTestId("barra-campana")).toHaveAttribute("href", /\/notificaciones$/);
      await expect(page.getByTestId("barra-pagina")).not.toContainText("Pregúntale a tus datos");
      await expect(page.getByTestId("barra-pagina").locator('[aria-label^="Notificaciones"]')).toHaveCount(0);
      // Menu de cuenta: nombre y rol (no un correo cortado), el pie (salvo Notificaciones) y cerrar sesion.
      await barra.locator("button.ds3-circulo-avatar").click();
      const cuenta = page.locator(".ds3-cuenta-menu");
      await expect(cuenta).toBeVisible();
      expect(((await cuenta.locator(".ds3-cuenta-nombre b").textContent()) ?? "").trim().length).toBeGreaterThan(0);
      expect(((await cuenta.locator(".ds3-cuenta-nombre small").textContent()) ?? "").trim().length).toBeGreaterThan(0);
      for (const etiqueta of esperado.pie.filter((e) => e !== "Notificaciones")) await expect(cuenta.getByRole("link", { name: etiqueta })).toBeVisible();
      await expect(cuenta.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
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
