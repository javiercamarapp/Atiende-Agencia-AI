// QA visual de las pantallas nuevas del 14-dic (migraciones 115-119) a 1440x900 y 390x844, como owner y como staff, con datos, vacias y con
// error: Indicadores de operacion, Solicitudes, Disponibilidad por sucursal, Cobros (con la importacion de CSV), Automatizaciones, Reparto (pagina y
// tarjeta del detalle del pedido), «Envio a domicilio» de la sucursal, interruptor «Lluvia» de En vivo, Clientes (procedencia, segmento, ranking) y su
// ficha, y «Quien lo metio» del detalle del pedido. Las comprobaciones (pantalla sana, un solo h1, sin desborde horizontal, nada por debajo de 11 px)
// corren siempre; el PNG solo se escribe si CAPTURAS_QA_DIR apunta a una carpeta (CI no genera nada). Corre solo en el proyecto escritorio-claro:
// cada bloque fija su propio viewport.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "@playwright/test";
import { afirmarSinScrollHorizontal } from "../../helpers/ds.ts";
import { esperarAnimaciones } from "../../helpers/esperas.ts";
import { expect, test } from "../../helpers/fixtures.ts";
import { afirmarPantallaSana } from "../../helpers/humo.ts";
import { ir } from "../../helpers/recorrido.ts";

const main = (page: Page) => page.locator("main#contenido-principal");

const VISTAS = [
  { nombre: "1440", viewport: { width: 1440, height: 900 }, movil: false },
  { nombre: "390", viewport: { width: 390, height: 844 }, movil: true },
] as const;

async function foto(page: Page, nombre: string, vista: string, opciones: { readonly paginaCompleta?: boolean } = {}): Promise<void> {
  const destino = process.env["CAPTURAS_QA_DIR"];
  if (!destino) return;
  mkdirSync(destino, { recursive: true });
  // Arriba del todo: con la ventana desplazada, la barra fija saldria repetida a media captura.
  await page.evaluate(() => window.scrollTo(0, 0));
  await esperarAnimaciones(page);
  // Los dialogos van en la ventana visible: el velo es fijo y en una captura de pagina completa solo cubriria el primer alto de ventana.
  await page.screenshot({ path: join(destino, `${nombre}-${vista}.png`), fullPage: opciones.paginaCompleta ?? true });
}

/** Ningun texto visible por debajo de 11 px dentro del contenido (regla del rediseño). */
async function afirmarSinTextoDiminuto(page: Page): Promise<void> {
  const diminutos = await page.evaluate(() => {
    const raiz = document.querySelector("main#contenido-principal") ?? document.body;
    const salida: string[] = [];
    for (const el of Array.from(raiz.querySelectorAll<HTMLElement>("*"))) {
      const propio = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
      if (!propio) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const tam = Number.parseFloat(getComputedStyle(el).fontSize);
      if (tam < 11) salida.push(`${tam}px «${(el.textContent ?? "").trim().slice(0, 40)}»`);
    }
    return salida;
  });
  expect(diminutos, "texto por debajo de 11 px").toEqual([]);
}

async function sana(page: Page, contexto: string): Promise<void> {
  await afirmarPantallaSana(page, contexto);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await afirmarSinScrollHorizontal(page);
  await afirmarSinTextoDiminuto(page);
}

/** Comprobaciones de los defectos corregidos en esta QA, por pantalla (con datos). */
async function revisarDatos(page: Page, clave: string, movil: boolean): Promise<void> {
  if (clave === "solicitudes") {
    // El detalle se lee como texto: sin «clave=valor» de la bitacora.
    await expect(main(page).getByText("Creados: 120 · Actualizados: 4 · Sin cambios: 0 · Rechazados: 3")).toBeVisible();
    await expect(main(page).getByText(/\w=\w/)).toHaveCount(0);
  }
  if (clave === "cobros") {
    // Dias en el formato del idioma, no ISO; el selector de alcance rotulado «Alcance».
    await expect(main(page).getByText(/^\d{4}-\d{2}-\d{2}$/)).toHaveCount(0);
    await expect(main(page).getByLabel("Alcance")).toBeVisible();
  }
  if (clave === "reparto" && !movil) {
    // Sin hueco: la vigilancia no se estira hasta la altura de la seccion vecina.
    const vigilancia = await main(page).getByTestId("reparto-vigilancia").boundingBox();
    expect(vigilancia?.height ?? 0).toBeLessThan(200);
  }
}

/** Respuesta vacia: la misma forma que da el mock con cada lista vaciada (el estado vacio honesto de la pantalla). */
function vaciarListas(valor: unknown): unknown {
  if (Array.isArray(valor)) return [];
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, vaciarListas(v)]));
  return valor;
}

async function interceptar(page: Page, patron: RegExp, modo: "vacio" | "error"): Promise<void> {
  await page.route(patron, async (route: Route) => {
    if (route.request().method() !== "GET") return route.continue();
    if (modo === "error") return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Servicio no disponible (QA)" }) });
    const res = await route.fetch();
    return route.fulfill({ response: res, json: vaciarListas(await res.json()) });
  });
}

const PANTALLAS = [
  { clave: "indicadores", sub: "/reportes/operacion", api: /\/admin\/kpis\/operacion(\?|$)/, soloGestion: true },
  { clave: "solicitudes", sub: "/reportes/solicitudes", api: /\/admin\/solicitudes/, soloGestion: true },
  { clave: "disponibilidad", sub: "/menu/disponibilidad", api: /\/admin\/catalogo\/matriz/, soloGestion: false },
  { clave: "cobros", sub: "/finanzas/cobros", api: /\/admin\/cobros(\?|$)/, soloGestion: true },
  { clave: "automatizaciones", sub: "/agentes/automatizaciones", api: /\/admin\/propuestas(\?|$)/, soloGestion: false },
  { clave: "reparto", sub: "/reparto", api: /\/admin\/reparto\/(repartidores-externos|config)/, soloGestion: false },
] as const;

for (const vista of VISTAS) {
  test.describe(`QA pantallas nuevas ${vista.nombre} @qa-pantallas`, () => {
    test.use({ viewport: vista.viewport, isMobile: vista.movil, hasTouch: vista.movil });
    test.beforeEach(() => {
      test.skip(test.info().project.name !== "escritorio-claro", "un solo proyecto: el viewport lo fija el bloque");
    });

    for (const p of PANTALLAS) {
      test(`${p.clave}: owner con datos`, async ({ page, iniciarSesion, vigilante }) => {
        await iniciarSesion("restaurantes", "owner");
        await ir(page, p.sub);
        await expect(main(page).getByText(/cargando/i)).toHaveCount(0);
        await sana(page, `${p.clave} owner`);
        await revisarDatos(page, p.clave, vista.movil);
        await foto(page, `${p.clave}-owner-datos`, vista.nombre);
        vigilante.verificar();
      });

      test(`${p.clave}: staff`, async ({ page, iniciarSesion }) => {
        await iniciarSesion("restaurantes", "staff");
        await ir(page, p.sub);
        await sana(page, `${p.clave} staff`);
        // Una pagina de solo gestion le dice al staff que es un permiso, no «Sin datos aún».
        if (p.soloGestion) {
          await expect(main(page).getByText("Solo para dueño o administrador")).toBeVisible();
          await expect(main(page).getByText("Sin datos aún")).toHaveCount(0);
        }
        await foto(page, `${p.clave}-staff`, vista.nombre);
      });

      test(`${p.clave}: vacio`, async ({ page, iniciarSesion }) => {
        await interceptar(page, p.api, "vacio");
        await iniciarSesion("restaurantes", "owner");
        await ir(page, p.sub);
        await sana(page, `${p.clave} vacio`);
        await foto(page, `${p.clave}-owner-vacio`, vista.nombre);
      });

      test(`${p.clave}: error`, async ({ page, iniciarSesion }) => {
        await interceptar(page, p.api, "error");
        await iniciarSesion("restaurantes", "owner");
        await ir(page, p.sub);
        await sana(page, `${p.clave} error`);
        // Un 503 de lectura es una caida con Reintentar, nunca «no disponible: falta la migracion».
        await expect(main(page).getByRole("button", { name: "Reintentar" }).first()).toBeVisible();
        await expect(main(page).getByText(/no disponible aún/i)).toHaveCount(0);
        await foto(page, `${p.clave}-owner-error`, vista.nombre);
      });
    }

    test("indicadores: dialogo de metas", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/reportes/operacion");
      await main(page).getByRole("button", { name: "Editar metas" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await foto(page, "indicadores-owner-metas", vista.nombre, { paginaCompleta: false });
    });

    test("cobros: importacion de CSV con vista previa", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/finanzas/cobros");
      await main(page).getByRole("button", { name: "Importar liquidación" }).click();
      const dialogo = page.getByRole("dialog");
      await expect(dialogo).toBeVisible();
      await foto(page, "cobros-owner-importar", vista.nombre, { paginaCompleta: false });
      await dialogo.getByLabel("Archivo CSV").setInputFiles({
        name: "rappi-semana.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("fecha,pedido,bruto,comision,neto\n2026-12-10,R-1,250.00,45.00,205.00\n2026-12-11,R-2,180.00,32.40,147.60\n"),
      });
      await dialogo.getByRole("button", { name: "Ver vista previa" }).click();
      await expect(dialogo.getByTestId("cobros-vista-previa")).toBeVisible();
      await foto(page, "cobros-owner-importar-vista-previa", vista.nombre, { paginaCompleta: false });
    });

    test("pedido: detalle con «Quien lo metio» y reparto", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/pedidos");
      await main(page).getByRole("button", { name: "Abrir el pedido de Marisol Pech" }).click();
      await expect(main(page).getByRole("heading", { name: "Venta 1001" })).toBeVisible();
      await sana(page, "detalle pedido");
      await foto(page, "pedido-detalle-owner", vista.nombre);
    });

    test("horarios: «Envio a domicilio» de la sucursal (tabulador)", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/horarios");
      await main(page).getByRole("button", { name: "Editar horario, mínimos y puentes" }).click();
      const envio = main(page).getByRole("region", { name: "Envío a domicilio" });
      await expect(envio).toBeVisible();
      // Con tarifa: el tabulador por km aparece debajo (la tarifa del mock vive en memoria del proceso).
      await envio.getByLabel("Base ($)").fill("35");
      await envio.getByLabel("Km incluidos").fill("3");
      await envio.getByLabel("Por km adicional ($)").fill("8");
      await envio.getByLabel("Recargo con lluvia ($)").fill("10");
      await envio.getByRole("button", { name: "Guardar tarifa" }).click();
      await expect(envio.getByText("Vista previa del tabulador")).toBeVisible();
      await envio.scrollIntoViewIfNeeded();
      await sana(page, "envio a domicilio");
      await foto(page, "horarios-envio-owner", vista.nombre);
    });

    test("en vivo: interruptor «Lluvia»", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/en-vivo");
      await expect(page.getByTestId("interruptor-lluvia")).toBeVisible();
      // El alcance se ve completo junto al interruptor (a 390 px «Todas mis sucursales» quedaba cortado).
      const alcance = main(page).getByRole("radiogroup", { name: "Alcance" });
      expect(await alcance.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await sana(page, "en vivo");
      await foto(page, "en-vivo-lluvia-owner", vista.nombre);
    });

    test("en vivo: staff", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "staff");
      await ir(page, "/en-vivo");
      await sana(page, "en vivo staff");
      await foto(page, "en-vivo-staff", vista.nombre);
    });

    test("clientes: filtros de procedencia, segmento y ranking", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/clientes");
      // La lupa no tapa el texto del buscador: el campo conserva el hueco del icono.
      const buscar = main(page).getByPlaceholder("Buscar por nombre o teléfono…");
      expect(await buscar.evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThanOrEqual(32);
      await sana(page, "clientes");
      await foto(page, "clientes-owner", vista.nombre);
    });

    test("clientes: staff", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "staff");
      await ir(page, "/clientes");
      await sana(page, "clientes staff");
      await foto(page, "clientes-staff", vista.nombre);
    });

    test("clientes: ficha", async ({ page, iniciarSesion }) => {
      await iniciarSesion("restaurantes", "owner");
      await ir(page, "/clientes");
      await main(page).getByRole("link", { name: /Marisol Pech/ }).click();
      await expect(page).toHaveURL(/\/clientes\/[^/]+$/);
      await expect(page.locator("[data-atiende-carga-ruta]")).toHaveCount(0);
      await sana(page, "ficha cliente");
      await foto(page, "cliente-ficha-owner", vista.nombre);
    });
  });
}
