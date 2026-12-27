// Errores 4xx/5xx inyectados y latencia configurable en la API simulada: la SPA debe degradar con honestidad.
import { afirmarEncabezadoResumen } from "../helpers/ds.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

const RESUMEN = `/restaurantes/${restaurantes.orgSlug}`;
// Cifra de la tarjeta de ventas del Resumen: aparece solo cuando las lecturas de /admin/kpis/* ya respondieron.
const KPI_ORDENES = "Valor promedio";

test.describe("errores y latencia @errores", () => {
  test("5xx al cargar sucursales: error visible con Reintentar y reintentar recupera el panel", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    vigilante.permitirRespuesta5xx(/\/admin\/branches/);
    await mock.inyectarFalla({ metodo: "GET", ruta: "/admin/branches", status: 503, veces: 1 });
    await page.reload();
    const reintentar = page.getByRole("button", { name: "Reintentar" });
    await expect(reintentar).toBeVisible();
    await reintentar.click();
    await afirmarEncabezadoResumen(page);
    await expect(page.getByText(KPI_ORDENES).first()).toBeVisible();
    // Una falla inyectada deja huella en el registro (para aserciones del tipo "se reintento").
    const registro = await mock.peticiones();
    expect(registro.filter((p) => p.inyectada && p.status === 503)).toHaveLength(1);
    expect(registro.filter((p) => p.ruta.includes("/admin/branches") && p.status === 200).length).toBeGreaterThanOrEqual(1);
  });

  test("401 con sesion vencida: la SPA refresca el token una vez y reintenta sin pedir login", async ({ page, iniciarSesion, mock, vigilante }) => {
    await iniciarSesion("restaurantes", "owner");
    await expect(page.getByText(KPI_ORDENES).first()).toBeVisible(); // la carga inicial ya termino: la falla es para el goto de abajo
    await mock.limpiarRegistro();
    await mock.inyectarFalla({ metodo: "GET", ruta: "/admin/kpis/channels", status: 401, veces: 1 });
    await page.goto(RESUMEN);
    await expect(page.getByText(KPI_ORDENES).first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${RESUMEN}$`));
    const refrescos = await mock.buscar({ metodo: "POST", ruta: "/auth/refresh" });
    expect(refrescos).toHaveLength(1);
    vigilante.verificar();
  });

  test("refresh rechazado: la sesion se limpia y vuelve al login de la vertical, que dice por que", async ({ page, iniciarSesion, mock }) => {
    await iniciarSesion("restaurantes", "owner");
    await expect(page.getByText(KPI_ORDENES).first()).toBeVisible();
    await mock.inyectarFalla({ metodo: "GET", ruta: "/admin/kpis/channels", status: 401, veces: 1 });
    await mock.inyectarFalla({ metodo: "POST", ruta: "/auth/refresh", status: 401, veces: 1 });
    await page.goto(RESUMEN);
    await expect(page).toHaveURL(/\/restaurantes\/login\?sesion=vencida$/);
    await expect(page.getByRole("alert")).toContainText("Tu sesión venció");
  });

  test("403 por rol: staff abre /staff por URL directa y la SPA ni se rompe ni pide endpoints de gestion", async ({ page, iniciarSesion, mock, vigilante }) => {
    // El mock responde 403 a staff en miembros/invitaciones (solo owner/admin): la SPA ya lo anticipa y no los pide.
    await iniciarSesion("restaurantes", "staff");
    await page.goto(`${RESUMEN}/staff`);
    await expect(page.locator("main#contenido-principal")).toBeVisible();
    await expect(page.getByText("Esta pantalla no pudo mostrarse")).toHaveCount(0);
    const gestion = await mock.buscar({ ruta: /\/staff\/(miembros|invitaciones)/ });
    expect(gestion).toEqual([]);
    vigilante.verificar();
  });

  test("latencia: con 700 ms por peticion se ve el estado de carga antes de los datos", async ({ page, iniciarSesion, mock }) => {
    await iniciarSesion("restaurantes", "owner");
    await expect(page.getByText(KPI_ORDENES).first()).toBeVisible();
    await mock.configurar({ latenciaMs: 700 });
    await page.goto(RESUMEN);
    await expect(page.getByRole("status", { name: "Cargando panel…" }).or(page.getByText("Cargando panel…")).first()).toBeVisible();
    await expect(page.getByText(KPI_ORDENES).first()).toBeVisible({ timeout: 15_000 });
  });
});
