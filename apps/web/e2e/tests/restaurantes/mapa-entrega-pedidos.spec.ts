// Mapa «Entrega en curso» de Pedidos con datos reales (migracion 112, API simulada): en camino = linea de tiempo del pedido + posicion del
// repartidor de En vivo; centro de colonia = «aproximado»; sin coordenadas = «Sin ubicacion de entrega» sin mapa. Las capturas (1440 y 390 px)
// solo se escriben si CAPTURAS_MAPA_ENTREGA_DIR apunta a una carpeta; entonces se espera a que el mapa (teselas de OpenFreeMap) termine de pintar.
import { abrirRutaDePedido } from "../../helpers/listas.ts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { esperarAnimaciones } from "../../helpers/esperas.ts";
import { expect, test } from "../../helpers/fixtures.ts";
import { ir } from "../../helpers/recorrido.ts";
import { propiedadDe } from "../../mock-api/personas.ts";

const PROP = propiedadDe("restaurantes");
const main = (page: Page) => page.locator("main#contenido-principal");
const DIR = process.env["CAPTURAS_MAPA_ENTREGA_DIR"];

const base = {
  propertyId: PROP.id, branch: PROP.nombre, customerId: "cli-4", customerPhone: "+529995550104", items: [{ id: "p-3", name: "Cochinita pibil (torta)", price: 95, quantity: 2 }],
  total: 190, source: "whatsapp", notes: null, paymentMethod: "efectivo", incidentNote: null, canal: "domicilio", propina: null, horaRecogida: null, deliveredAt: null,
} as const;
const enCamino = { ...base, id: "ord-3001", orderNumber: 1005, customerName: "Pedro Chan", customerAddress: "Calle 45 #210, Garcia Gineres", status: "en_camino", createdAt: new Date(Date.now() - 30 * 60_000).toISOString(), assignedRepartidorId: "usr-2", estimatedDeliveryAt: new Date(Date.now() + 15 * 60_000).toISOString() };
const sinCoordenadas = { ...base, id: "ord-3002", orderNumber: 1006, customerName: "Ana Dzul", customerAddress: "Calle 33 #501, Chuburna", status: "pending", createdAt: new Date(Date.now() - 4 * 60_000).toISOString(), assignedRepartidorId: null, estimatedDeliveryAt: null };

async function vista(page: Page, movil: boolean): Promise<string> {
  if (!DIR) return movil ? "390" : "1440";
  await page.setViewportSize(movil ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  return movil ? "390" : "1440";
}

async function foto(page: Page, nombre: string, ancho: string, conMapa: boolean): Promise<void> {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  if (conMapa) {
    await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 25_000 });
    await expect(page.locator(".at-mapa-estado")).toHaveCount(0, { timeout: 25_000 });
    await page.waitForLoadState("networkidle"); // teselas y trazo por calle: espera a que la red quede quieta, no un tiempo fijo
  }
  await esperarAnimaciones(page);
  await page.screenshot({ path: join(DIR, `${nombre}-${ancho}.png`), fullPage: true });
}

test.describe("mapa de entrega en Pedidos", () => {
  test.beforeEach(async ({ iniciarSesion }) => {
    await iniciarSesion("restaurantes", "owner");
  });

  test("el lienzo del mapa llena su caja en En vivo y en Pedidos (la hoja de MapLibre no lo deja sin altura)", async ({ page }) => {
    for (const sub of ["/en-vivo", "/pedidos"]) {
      await ir(page, sub);
      if (sub === "/pedidos") await abrirRutaDePedido(page);
      const lienzo = main(page).locator(".at-mapa-lienzo.maplibregl-map").first();
      await expect(lienzo).toBeAttached({ timeout: 25_000 });
      const caja = main(page).locator(".at-mapa-caja").first();
      await expect.poll(async () => Math.abs((await lienzo.boundingBox())!.height - (await caja.boundingBox())!.height), { message: `${sub}: alto del lienzo` }).toBeLessThanOrEqual(3);
      expect((await lienzo.boundingBox())!.height).toBeGreaterThan(150);
    }
  });

  test("en camino: sucursal, destino real y la ultima posicion del repartidor (de la sucursal del pedido)", async ({ page, mock, vigilante }, info) => {
    const ancho = await vista(page, info.project.name.startsWith("movil"));
    await ir(page, "/pedidos");
    await expect(main(page).getByText("Marisol Pech").first()).toBeVisible();
    await mock.agregarAEstado("rest.ordenes", enCamino);
    await mock.limpiarRegistro();
    await main(page).getByRole("tab", { name: "Enviadas" }).click();
    await abrirRutaDePedido(page);
    const tarjeta = main(page).getByTestId("mapa-entrega");
    await expect(tarjeta.getByText("Pedro Chan")).toBeVisible();
    await expect(tarjeta.getByTestId("mapa-entrega-estado")).toHaveText("Ramon Uc · ubicación de hace 30 s");
    await expect(tarjeta.getByRole("region", { name: "Mapa de la entrega" })).toBeVisible();
    await expect.poll(async () => (await mock.buscar({ metodo: "GET", ruta: `/v1/restaurantes/${PROP.id}/admin/mapas/pedidos/ord-3001/linea-de-tiempo` })).length).toBeGreaterThan(0);
    await expect.poll(async () => (await mock.buscar({ metodo: "GET", ruta: `/v1/restaurantes/${PROP.id}/admin/mapas/en-vivo` })).length).toBeGreaterThan(0);
    await expect(main(page).getByText("Simulado")).toHaveCount(0);
    vigilante.verificar();
    await foto(page, "pedidos-enviadas-en-camino", ancho, true);
  });

  test("recibidas: el destino del centro de colonia se marca aproximado", async ({ page }, info) => {
    const ancho = await vista(page, info.project.name.startsWith("movil"));
    await ir(page, "/pedidos");
    await abrirRutaDePedido(page);
    const tarjeta = main(page).getByTestId("mapa-entrega");
    await expect(tarjeta.getByText("Marisol Pech")).toBeVisible();
    await expect(tarjeta.getByText("Ubicación aproximada: centro de la colonia del cliente.")).toBeVisible();
    await expect(tarjeta.getByTestId("mapa-entrega-estado")).toHaveText("Aún no sale a reparto");
    await foto(page, "pedidos-recibidas-aproximado", ancho, true);
  });

  test("detalle sin coordenadas: «Sin ubicacion de entrega» y ningun mapa", async ({ page, mock, vigilante }, info) => {
    const ancho = await vista(page, info.project.name.startsWith("movil"));
    await ir(page, "/pedidos");
    await expect(main(page).getByText("Marisol Pech").first()).toBeVisible();
    // El estado del mock existe tras la primera lectura; se agrega el pedido y se vuelve a entrar para leerlo.
    await mock.agregarAEstado("rest.ordenes", sinCoordenadas);
    await ir(page, "/pedidos");
    await main(page).getByRole("button", { name: "Abrir el pedido de Ana Dzul" }).click();
    const detalle = main(page).getByTestId("pedido-detalle");
    await expect(detalle.getByRole("heading", { name: "Venta 1006" })).toBeVisible();
    const tarjeta = detalle.getByTestId("mapa-entrega");
    await expect(tarjeta.getByText("Sin ubicación de entrega")).toBeVisible();
    await expect(tarjeta.locator('[data-testid="mapa-base"]')).toHaveCount(0);
    vigilante.verificar();
    await foto(page, "pedido-detalle-sin-ubicacion", ancho, false);
  });
});
