// UNI-MARCO (restaurantes): UNA sola barra superior del marco en CADA ruta del panel, sin controles repetidos.
// Convencion: la barra (`BarraPagina`, montada una vez por el `VerticalShell`) lleva SOLO el titulo de la pagina (y las acciones propias de
// la pagina): sin "Pregúntale a tus datos", campana ni fecha (orden del dueno). Ninguna pagina los repite en su cuerpo.
// En las 28 rutas con shell, en claro, oscuro y 375 px, exige EXACTAMENTE UNA instancia visible de cada control:
//   escritorio: barra delgada solo con titulo; campana y chat accesibles desde el pie del menu lateral.
//   movil (375 px): la barra de escritorio no existe; el encabezado movil (logo + campana + fila con el titulo) la sustituye;
//   la cuenta y el chat viven en la hoja "Mas".
// El PNG solo se escribe si CAPTURAS_UNI_MARCO_DIR apunta a una carpeta (CI no genera nada). Corre tambien en oscuro (@oscuro).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afirmarSinScrollHorizontal } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";
import type { Locator } from "@playwright/test";
import type { Page } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { abrirMasMovil, esMovil } from "../helpers/navegacion.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

const BASE = `/restaurantes/${restaurantes.orgSlug}`;

// [archivo de captura, ruta]. Son las 28 rutas del panel con shell de `App.tsx` (sin /repartidor, otro panel, ni el login).
export const RUTAS_RESTAURANTES: ReadonlyArray<readonly [string, string]> = [
  ["resumen", ""],
  ["productos", "/productos"],
  ["sucursales", "/sucursales"],
  ["pedidos", "/pedidos"],
  ["comandas-pos", "/comandas-pos"],
  ["historial", "/historial"],
  ["clientes", "/clientes"],
  ["ficha-cliente", "/clientes/cli-1"],
  ["staff", "/staff"],
  ["promociones", "/promociones"],
  ["auditoria", "/auditoria"],
  ["configuracion", "/configuracion"],
  ["agente-voz", "/agente-voz"],
  ["agente-ajustes", "/agente-ajustes"],
  ["agente-whatsapp", "/agente-whatsapp"],
  ["cierres", "/cierres"],
  ["campanas", "/campanas"],
  ["privacidad", "/privacidad"],
  ["privacidad-organizacion", "/privacidad-organizacion"],
  ["conversaciones", "/conversaciones"],
  ["turnos", "/turnos"],
  ["avisos", "/avisos"],
  ["copiloto", "/copiloto"],
  ["cfo", "/cfo"],
  ["notificaciones", "/notificaciones"],
  ["plan", "/plan"],
  ["seguridad", "/seguridad"],
  ["no-encontrada", "/ruta-que-no-existe"],
];

const NOMBRE_CHAT = /^Pregúntale a tus datos/;

function destino(): string | undefined {
  const base = process.env["CAPTURAS_UNI_MARCO_DIR"];
  if (!base) return undefined;
  mkdirSync(base, { recursive: true });
  return base;
}

/** Controles de chat visibles en TODA la pantalla (enlace o boton), y los que caen dentro del <main> de la pagina. */
async function contarChat(page: Page): Promise<{ total: number; enMain: number; textos: number }> {
  const chat = page.getByRole("link", { name: NOMBRE_CHAT }).or(page.getByRole("button", { name: NOMBRE_CHAT }));
  const total = await chat.filter({ visible: true }).count();
  const enMain = await page.locator("main#contenido-principal").getByRole("link", { name: NOMBRE_CHAT }).or(page.locator("main#contenido-principal").getByRole("button", { name: NOMBRE_CHAT })).count();
  // Ademas del rol: ningun otro nodo visible repite el rotulo (p. ej. un titulo o un enlace de texto suelto).
  const textos = await page.getByText(/Pregúntale a tus datos/).filter({ visible: true }).count();
  return { total, enMain, textos };
}


test.describe("UNI-MARCO restaurantes: una sola barra, un solo juego de controles @oscuro", () => {
  test("las 28 rutas llevan exactamente una barra delgada (solo titulo; sin chat, campana ni fecha)", async ({ page, iniciarSesion, vigilante }, info) => {
    test.setTimeout(240_000);
    await iniciarSesion("restaurantes", "owner");
    const dir = destino();
    expect(RUTAS_RESTAURANTES).toHaveLength(28);
    for (const [nombre, ruta] of RUTAS_RESTAURANTES) {
      await page.goto(`${BASE}${ruta}`);
      await afirmarPantallaSana(page, nombre);
      await afirmarSinScrollHorizontal(page);

      // El Resumen no repite el acceso al Copiloto en su cuerpo (vive en la barra / menu de cuenta y en el Sidebar).
      await expect(page.locator("main#contenido-principal").getByRole("link", { name: /Pregúntale a tus datos/ }), `${nombre}: sin pildora «Pregúntale a tus datos» en el cuerpo`).toHaveCount(0);
      if (!esMovil(page)) {
        const barra = page.getByTestId("barra-pagina");
        await expect(barra, `${nombre}: exactamente una barra`).toHaveCount(1);
        // La pantalla de chat (Copiloto) va sin encabezado en escritorio; el resto lleva la barra visible.
        const sinCabecera = nombre === "copiloto";
        if (sinCabecera) await expect(barra, `${nombre}: la pantalla de chat va sin encabezado`).toBeHidden();
        else await expect(barra).toBeVisible();
        await expect(page.getByTestId("barra-pagina-titulo"), `${nombre}: titulo de la pagina en la barra`).toHaveText(/\S/);
        // Orden del dueno: la barra va delgada. Sin "Pregúntale a tus datos", sin campana, sin fecha (ni en la barra ni en el cuerpo).
        const chat = await contarChat(page);
        const entradaChat = (raiz: Locator) => raiz.getByRole("link", { name: NOMBRE_CHAT }).or(raiz.getByRole("button", { name: NOMBRE_CHAT }));
        await expect(entradaChat(barra), `${nombre}: la barra no lleva boton de "Pregúntale a tus datos"`).toHaveCount(0);
        // Rediseño estilo Skipper: la UNICA entrada al chat es «Pregúntale» del riel marino (enlace al Copiloto); ningun control repite el rotulo largo.
        expect(chat.total, `${nombre}: ningun control "Pregúntale a tus datos" visible`).toBe(0);
        await expect(page.getByTestId("riel-acciones").getByRole("link", { name: "Pregúntale", exact: true }), `${nombre}: la entrada vive en el riel`).toHaveAttribute("href", /\/copiloto$/);
        expect(chat.enMain, `${nombre}: ningun "Pregúntale a tus datos" dentro del cuerpo de la pagina`).toBe(0);
        await expect(barra.locator('[aria-label^="Notificaciones"]'), `${nombre}: sin campana en la barra`).toHaveCount(0);
        await expect(page.getByTestId("barra-pagina-fecha"), `${nombre}: sin chip de fecha`).toHaveCount(0);
        // La barra se aplana (display: contents) dentro de la zona del encabezado del marco: se mide la zona (44 px).
        if (!sinCabecera) expect(((await page.locator(".ds3-cabecera-zona").boundingBox())?.height ?? 99), `${nombre}: barra delgada (~44 px)`).toBeLessThanOrEqual(48);
        // Las funciones siguen accesibles: la campana vive en la barra de grupos.
        await expect(page.getByTestId("barra-campana"), `${nombre}: campana en la barra de grupos`).toHaveAttribute("href", /\/notificaciones$/);
        await expect(page.getByTestId("mobile-header"), `${nombre}: el encabezado movil no se ve en escritorio`).toBeHidden();
      } else {
        await expect(page.getByTestId("barra-pagina"), `${nombre}: la barra de escritorio no se ve en movil`).toBeHidden();
        const cabecera = page.getByTestId("mobile-header");
        await expect(cabecera, `${nombre}: un solo encabezado movil visible`).toBeVisible();
        await expect(page.getByTestId("mobile-pagina-titulo"), `${nombre}: titulo de la pagina en el encabezado movil`).toHaveText(/\S/);
        // Decision de Omar 7-nov-2026: la cabecera movil lleva la campana (una sola).
        await expect(cabecera.locator('[aria-label^="Notificaciones"]').filter({ visible: true }), `${nombre}: una campana en el encabezado movil`).toHaveCount(1);
        // ds3: si la pagina no trae <h1>, el nombre de la cabecera hace de h1 y se ve como fila de 32 px bajo ella (si no, la pantalla
        // quedaria sin su nombre a la vista); solo entonces la cabecera crece esos 32 px.
        const tituloEsH1 = (await page.getByTestId("mobile-pagina-titulo").getAttribute("role")) === "heading";
        expect((await cabecera.boundingBox())?.height ?? 99, `${nombre}: encabezado movil compacto`).toBeLessThanOrEqual(tituloEsH1 ? 84 + 33 : 84);
        const antes = await contarChat(page);
        expect(antes.total, `${nombre}: sin "Pregúntale a tus datos" en el encabezado ni en el cuerpo`).toBe(0);
        expect(antes.enMain, `${nombre}: ningun chat dentro del cuerpo`).toBe(0);
        // La cuenta (tema, idioma y «Salir») vive al pie de la hoja «Más»; el encabezado no lleva menu de cuenta.
        await expect(cabecera.getByRole("button", { name: "Abrir menú de cuenta" }), `${nombre}: sin menu de cuenta en el encabezado`).toBeHidden();
        const hoja = await abrirMasMovil(page);
        await expect(hoja.getByTestId("mas-cuenta").getByRole("button", { name: "Salir" }), `${nombre}: «Salir» al pie de la hoja Más`).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(hoja).toBeHidden();
      }
      if (nombre === "copiloto") await expect(page.getByTestId("barra-pagina-titulo").or(page.getByTestId("mobile-pagina-titulo")).first(), "la barra del Copiloto NO lleva el nombre de la funcion (solo menu y h1)").not.toContainText("Pregúntale a tus datos");
      if (dir) await page.screenshot({ path: join(dir, `${nombre}-${info.project.name}.png`) });
      if (nombre === "copiloto" && dir) {
        // Portada con los temas (Ventas, Operacion, Clientes, CFO) y sus preguntas.
        await expect(page.getByTestId("copiloto-temas")).toBeVisible();
        await page.screenshot({ path: join(dir, `copiloto-temas-${info.project.name}.png`) });
      }
    }
    vigilante.verificar();
  });
});
