// UNI-4 (contrato de pagina): la barra superior de CADA pagina del panel muestra el nombre de esa pagina (el del
// item de navegacion activo), no un titulo fijo. Solo el Resumen conserva el titulo de la consola.
// Se recorre el menu real con clics en las dos consolas (superadmin y restaurantes). La barra es de escritorio
// (en movil la oculta el shell), por eso el movil se salta.
// Tambien afirma que en CADA pagina la barra va delgada: sin campana, sin "Pregúntale a tus datos" y sin chip de fecha (orden del
// dueno); la campana sigue accesible en la barra de grupos (rediseño estilo Skipper) con su ruta real.
import { expect, test } from "../helpers/fixtures.ts";
import type { ObjetivoLogin } from "../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../helpers/humo.ts";
import { esMovil, irASeccion, seccionesDelPanel } from "../helpers/navegacion.ts";

// «Pregúntale a tus datos» NUNCA va en el encabezado: en el Copiloto de restaurantes la barra lleva el titulo de la consola (como el Resumen)
// y el nombre vive en el menu y en el unico h1 de la portada. El superadmin no tiene Copiloto.
const NOMBRE_FUNCION = "Pregúntale a tus datos";
const esCopilotoDeVertical = (texto: string, objetivo: ObjetivoLogin): boolean => texto === "Copiloto" && objetivo !== "superadmin";
const nombreEsperado = (texto: string): string[] => [texto];


const CONSOLAS: ReadonlyArray<{ objetivo: ObjetivoLogin; titulo: RegExp }> = [
  { objetivo: "superadmin", titulo: /^Consola de Atiende$/ },
  { objetivo: "restaurantes", titulo: /^Restaurantes · / },
];

test.describe("barra de pagina: cada pagina muestra su nombre @ds", () => {
  for (const { objetivo, titulo } of CONSOLAS) {
    test(`${objetivo}: la barra superior lleva el nombre de cada pagina y un solo <h1>`, async ({ page, iniciarSesion, vigilante }) => {
      test.skip(esMovil(page), "la barra superior es de escritorio");
      // Recorre cada destino abriendo su menu de grupo: con las seis paginas nuevas del 14-dic el recorrido del dueno rebasa el tope por defecto en CI.
      test.slow();
      await iniciarSesion(objetivo, objetivo === "superadmin" ? undefined : "owner");
      await afirmarPantallaSana(page, `${objetivo}: aterrizaje`);
      const barra = page.getByTestId("barra-pagina-titulo");

      const secciones = await seccionesDelPanel(page);
      expect(secciones.length).toBeGreaterThanOrEqual(3);
      const nombres = new Set<string>();
      let resumenes = 0;
      for (const seccion of secciones) {
        await irASeccion(page, seccion);
        await afirmarPantallaSana(page, `${seccion.texto} (${seccion.href})`);
        // La barra cambia de nombre al montar la ruta nueva: se espera (con reintento) a que sea la de ESTA pagina antes de
        // leerla, para no leer el nombre de la pagina anterior (carrera vista al medir recien hecho el clic).
        await expect
          .poll(async () => {
            const actual = ((await barra.textContent()) ?? "").trim();
            return titulo.test(actual) || nombreEsperado(seccion.texto).includes(actual);
          }, { message: `${seccion.href}: la barra debe pasar a llevar el nombre de la pagina`, timeout: 10_000 })
          .toBe(true);
        const texto = ((await barra.textContent()) ?? "").trim();
        if (esCopilotoDeVertical(seccion.texto, objetivo)) {
          // El Copiloto lleva el titulo de la consola en la barra, NUNCA el nombre de la funcion; el nombre es el unico h1 de la portada.
          expect(texto, `${objetivo}: la barra del Copiloto lleva el titulo de la consola`).toMatch(titulo);
          expect(texto, `${objetivo}: la barra del Copiloto no lleva el nombre de la funcion`).not.toContain(NOMBRE_FUNCION);
          await expect(page.getByRole("heading", { level: 1, name: NOMBRE_FUNCION }), `${objetivo}: el h1 de la portada del Copiloto`).toHaveCount(1);
        } else if (titulo.test(texto)) {
          // Solo el Resumen (la raiz del panel) conserva el titulo de la consola.
          resumenes += 1;
        } else {
          expect(nombreEsperado(seccion.texto), `${objetivo}: la barra de ${seccion.href} debe llevar el nombre de la pagina`).toContain(texto);
        }
        // La barra va delgada en CADA pagina: sin campana, sin chat, sin fecha. La campana vive en la barra de grupos.
        // Excepcion del diseno: la pantalla de chat (Copiloto de restaurantes) va sin encabezado en escritorio.
        const barraCompleta = page.getByTestId("barra-pagina");
        if (esCopilotoDeVertical(seccion.texto, objetivo)) await expect(barraCompleta, `${seccion.href}: la pantalla de chat va sin encabezado`).toBeHidden();
        else await expect(barraCompleta, `${seccion.href}: la barra superior debe estar visible`).toBeVisible();
        await expect(barraCompleta.locator('[aria-label^="Notificaciones"]'), `${seccion.href}: sin campana en la barra`).toHaveCount(0);
        await expect(barraCompleta.getByTestId("barra-pagina-fecha"), `${seccion.href}: sin chip de fecha en la barra`).toHaveCount(0);
        // (En el Copiloto el TITULO de la barra es ese nombre: lo que no debe haber es un boton o enlace de chat.)
        await expect(barraCompleta.getByRole("link", { name: /Pregúntale a tus datos/ }).or(barraCompleta.getByRole("button", { name: /Pregúntale a tus datos/ })), `${seccion.href}: sin boton de "Pregúntale a tus datos" en la barra`).toHaveCount(0);
        await expect(page.getByTestId("barra-campana"), `${seccion.href}: campana accesible en la barra de grupos`).toHaveAttribute("href", /\/notificaciones$/);
        nombres.add(texto);
        await expect(page.getByRole("heading", { level: 1 }), `${seccion.href}: un solo <h1> por pantalla`).toHaveCount(1);
      }
      expect(resumenes, `${objetivo}: el titulo de la consola solo va en el Resumen`).toBe(1);
      // Antes del cambio todas las paginas decian lo mismo: ahora hay un nombre distinto por pagina.
      expect(nombres.size).toBeGreaterThanOrEqual(secciones.length - 1);
      vigilante.verificar();
    });
  }
});
