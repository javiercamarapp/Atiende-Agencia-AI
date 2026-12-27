// @vitest-environment jsdom
//
// Smoke tests reales de <RestaurantesDashboardPage /> (panel ejecutivo de KPIs
// — ventas, canales de IA, clientes). `fetch` global mockeado por ruta real
// contra `GET /v1/restaurantes/:propertyId/admin/kpis/*`
// (apps/web/src/verticals/restaurantes/dashboard-client.ts::fetchDashboardData,
// 4 llamadas en paralelo), estado de carga, estado de error real (nunca datos
// a medias), datos reales con formato (dinero/pct/"Sin datos" honesto cuando
// el backend manda `null`), cambiar de periodo y el botón "Actualizar".
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { RestaurantesDashboardPage } from "../src/verticals/restaurantes/pages/Dashboard.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import type { ChannelKpis, CustomerKpis, SalesKpis } from "../src/verticals/restaurantes/dashboard-client.ts";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as unknown as Response;
}

const CTX: RestaurantesShellContext = {
  apiBaseUrl: "https://api.test",
  token: "tok-123",
  propertyId: "prop-1",
  orgSlug: "demo",
  role: "owner",
  staffFullName: "Gaby Demo",
  staffEmail: "gaby@example.com",
};

const SALES_30: SalesKpis = {
  revenue: 45230.5,
  orders: 312,
  customers: 180,
  averageOrder: 145,
  revenueChangePct: 12.4,
  ordersChangePct: 5.1,
  customersChangePct: null,
  avgOrderChangePct: -2.3,
  periodLabel: "vs. 30 días anteriores",
};

const CHANNELS: ChannelKpis = {
  totalOrders: 312,
  totalRevenue: 45230.5,
  voice: { orders: 40, completed: 38, cancelled: 2, revenue: 5800 },
  whatsapp: { orders: 90, completed: 85, cancelled: 5, revenue: 12500 },
  whatsappConversations: { total: 120, withOrder: 90, averageMessages: 6.5 },
  aiAdoptionPct: 41.7,
  aiRevenuePct: 40.5,
  periodo: { acotado: true, etiqueta: "Últimos 30 días" },
};

const CUSTOMERS_CON_DATOS: CustomerKpis = {
  totalCustomers: 180,
  averageOrderValue: 145,
  recurringCustomerPct: 62.5,
  topCustomer: { name: "Ana Torres", phone: "5512345678", orderCount: 14 },
  avgDaysSinceLastOrder: 6,
  tierDistribution: { metric: "gasto", BLACK: 3, PLATINUM: 12, GOLD: 40, BLUE: 125, withoutTier: 0 },
};

interface Handlers {
  zona?: string | null;
  voz?: boolean;
  pendientes?: number;
  ultimaWa?: string | null;
  ultimaVoz?: string | null;
  sales?: SalesKpis;
  channels?: ChannelKpis;
  customers?: CustomerKpis;
  salesOk?: boolean;
  channelsOk?: boolean;
  customersOk?: boolean;
  resumenCfg?: { minutosPorConversacion: number | null; metaPedidosIaPct: number | null; metaIngresosIaPct: number | null } | "falla" | "sin-migrar";
  productos?: number | "falla";
  categorias?: number | "falla";
}

function stubFetch(handlers: Handlers) {
  fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/admin/resumen/config")) {
      if (handlers.resumenCfg === "falla") return jsonResponse({}, false);
      const cfg = typeof handlers.resumenCfg === "object" ? handlers.resumenCfg : { minutosPorConversacion: null, metaPedidosIaPct: null, metaIngresosIaPct: null };
      return jsonResponse({ disponible: handlers.resumenCfg !== "sin-migrar", config: cfg, actualizadoEn: null, rangos: { minutos: { min: 1, max: 120 }, meta: { min: 1, max: 100 } }, formula: "Horas ahorradas = conversaciones de WhatsApp atendidas por el agente (acumulado historico de las sucursales que puedes ver; no cambia con el periodo) × minutos por conversacion que configuraste para toda la organizacion ÷ 60. Es una estimacion con tu supuesto, no una medicion." });
    }
    if (url.includes("/admin/products")) return handlers.productos === "falla" ? jsonResponse({}, false) : jsonResponse({ products: Array.from({ length: handlers.productos ?? 0 }, (_, i) => ({ id: `p${i}` })) });
    if (url.includes("/admin/categories")) return handlers.categorias === "falla" ? jsonResponse({}, false) : jsonResponse({ categories: Array.from({ length: handlers.categorias ?? 0 }, (_, i) => ({ id: `c${i}` })) });
    if (url.includes("/admin/config/zona-horaria")) return jsonResponse({ zonaHoraria: handlers.zona ?? null });
    if (url.includes("/admin/voz/kpi")) {
      if (!handlers.voz) return jsonResponse({ disponible: false }, false);
      return jsonResponse({ disponible: true, zonaHoraria: "America/Mexico_City", hoy: "2026-10-02", diaDeHoy: { llamadas: 4 }, mes: { llamadas: 57 }, serie: [] });
    }
    if (url.includes("/admin/conversaciones")) {
      const q = new URL(url).searchParams;
      const item = (iso: string | null | undefined) => (iso ? [{ canal: "whatsapp", conversationId: "c1", actividadEn: iso }] : []);
      const cobertura = { sinCobertura: false, turnosVigentes: [], guardia: [] };
      if (q.get("estado") === "pendiente") return jsonResponse({ disponible: true, total: handlers.pendientes ?? 0, nextOffset: null, cobertura, items: [] });
      const iso = q.get("canal") === "voz" ? handlers.ultimaVoz : handlers.ultimaWa;
      return jsonResponse({ disponible: true, total: iso ? 1 : 0, nextOffset: null, cobertura, items: item(iso) });
    }
    if (url.includes("/kpis/sales/trend")) return jsonResponse({ buckets: [{ label: "1", revenue: 100, orders: 2 }] }, handlers.salesOk ?? true);
    if (url.includes("/kpis/sales")) return jsonResponse(handlers.sales ?? SALES_30, handlers.salesOk ?? true);
    if (url.includes("/kpis/channels")) return jsonResponse(handlers.channels ?? CHANNELS, handlers.channelsOk ?? true);
    if (url.includes("/admin/mapas/")) return jsonResponse({ disponible: false, motivo: "migracion_112_pendiente" });
    if (url.includes("/kpis/customers")) return jsonResponse(handlers.customers ?? CUSTOMERS_CON_DATOS, handlers.customersOk ?? true);
    throw new Error(`fetch inesperado en el test: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderPage(ctx: RestaurantesShellContext = CTX): RenderedComponent {
  return renderComponent(
    <MemoryRouter>
      <RestaurantesDashboardPage {...ctx} />
    </MemoryRouter>,
  );
}

async function esperarCarga(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}

const texto = () => rendered!.container.textContent ?? "";
const enlace = (inicio: string) => [...rendered!.container.querySelectorAll("a")].find((a) => a.textContent?.trim().startsWith(inicio))?.getAttribute("href");
const peticiones = (parte: string) => fetchMock.mock.calls.filter(([u]) => String(u).includes(parte)).length;
async function montar(ctx: RestaurantesShellContext = CTX): Promise<void> {
  rendered = renderPage(ctx);
  await esperarCarga();
}

describe("Inicio de restaurantes", () => {
  it("primero dice que carga; si falla una de las lecturas de ventas muestra el error y deja reintentar", async () => {
    stubFetch({ customersOk: false });
    rendered = renderPage();
    expect(texto()).toContain("Cargando panel");
    await esperarCarga();
    expect(texto()).not.toContain("Cargando panel");
    expect(texto()).toContain("No disponible ahora");
    const antes = peticiones("/kpis/customers");
    await act(async () => {
      [...rendered!.container.querySelectorAll("button")].find((b) => b.textContent?.includes("Reintentar"))!.click();
      await flushMicrotasks();
    });
    expect(peticiones("/kpis/customers")).toBe(antes + 1);
  });

  it("cifras reales del periodo: ventas, órdenes, promedio, canales, clientes y productos", async () => {
    stubFetch({ productos: 48 });
    await montar();
    expect(texto()).toContain("$45,230.50");
    expect(texto()).toContain("312");
    expect(texto()).toContain("$145.00");
    expect(texto()).toContain("$18,300.00"); // voz 5,800 + WhatsApp 12,500
    expect(texto()).toContain("130 de 312 pedidos los tomó un agente");
    expect(texto()).toContain("Otros: 182 pedidos, sin agente");
    expect(texto()).toMatch(/90 pedidos\$12,500\.00/);
    // Una sola gráfica: las columnas de ventas. Las cifras del periodo van con ellas, en la tarjeta oscura.
    expect(rendered!.container.querySelectorAll(".chart, .donut")).toHaveLength(1);
    expect(rendered!.container.querySelector(".card.dark")!.textContent).toMatch(/Pedidos312Valor promedio\$145\.00/);
    expect(texto()).toContain("63 %");
    expect(enlace("Total de productos48") ?? enlace("Total de productos")).toBe("/restaurantes/demo/productos");
    expect(enlace("Clientes registrados")).toBe("/restaurantes/demo/clientes");
  });

  it("una respuesta atrasada de otro periodo no pisa al elegido y, si un periodo falla, los rótulos siguen siendo los de las cifras visibles", async () => {
    stubFetch({});
    await montar();
    const normal = fetchMock.getMockImplementation() as (u: string) => Promise<Response>;
    let soltar = () => {};
    const espera = new Promise<void>((r) => (soltar = r));
    fetchMock.mockImplementation(async (url: string) => {
      const p = new URL(url).searchParams.get("period");
      if (url.includes("/kpis/") && p === "historico") await espera;
      if (url.includes("/kpis/") && p === "7") return { ok: false, status: 502, json: async () => Promise.reject(new Error("sin cuerpo")) } as unknown as Response;
      if (url.includes("/kpis/sales?")) return jsonResponse({ ...SALES_30, revenue: p === "historico" ? 999999 : 111 });
      return normal(url);
    });
    const elegir = async (p: string) => {
      await act(async () => {
        rendered!.container.querySelector<HTMLInputElement>(`input[type="radio"][value="${p}"]`)!.click();
        await flushMicrotasks();
      });
      await esperarCarga();
    };
    await elegir("historico");
    await elegir("today");
    expect(texto()).toContain("$111.00");
    await act(async () => soltar());
    await esperarCarga();
    expect(texto()).toContain("$111.00");
    expect(texto()).not.toContain("$999,999");
    const pedidos = () => [...rendered!.container.querySelectorAll(".card")].map((c) => c.textContent ?? "").find((x) => x.startsWith("Pedidos"));
    const antes = pedidos();
    await elegir("7");
    expect(pedidos()).toBe(antes);
    expect(rendered!.container.querySelector(".card.dark [role=alert]")!.textContent).toBe("No se pudieron cargar las cifras. Reintentar");
  });

  it("sin lectura en vivo las cifras del momento dicen «sin dato», nunca 0", async () => {
    stubFetch({});
    await montar();
    expect([...rendered!.container.querySelectorAll(".kpis .sd")].length).toBe(4);
  });

  it("la variación solo existe con periodo comparable y desaparece en el histórico", async () => {
    stubFetch({ sales: { ...SALES_30, revenueChangePct: null } });
    await montar();
    const ventas = rendered!.container.querySelector(".card.dark")!;
    expect(ventas.querySelector(".delta")).toBeNull();
    rendered!.unmount();
    stubFetch({ sales: { ...SALES_30, revenueChangePct: 12.5 } });
    await montar();
    expect(rendered!.container.querySelector(".card.dark .delta")!.textContent).toContain("↑ 12.5 %");
    await act(async () => {
      rendered!.container.querySelector<HTMLInputElement>('input[type="radio"][value="historico"]')!.click();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(rendered!.container.querySelector(".card.dark .delta")).toBeNull();
    // El catálogo y la configuración no dependen del periodo: se leen una sola vez.
    expect(peticiones("/admin/products")).toBe(1);
    expect(peticiones("/admin/resumen/config")).toBe(1);
  });

  it("el repartidor no llega aquí: se le lleva a su panel sin pedir ningún dato", async () => {
    stubFetch({});
    rendered = renderComponent(
      <MemoryRouter initialEntries={["/restaurantes/demo"]}>
        <Routes>
          <Route path="/restaurantes/demo" element={<RestaurantesDashboardPage {...CTX} role="repartidor" />} />
          <Route path="/restaurantes/demo/repartidor" element={<p>panel del repartidor</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await esperarCarga();
    expect(texto()).toContain("panel del repartidor");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requiere tu atención: conversaciones que esperan a una persona", async () => {
    stubFetch({ pendientes: 3 });
    await montar();
    expect(texto()).toContain("3 conversaciones esperan a una persona");
    expect(enlace("3 conversaciones")).toBe("/restaurantes/demo/conversaciones");
  });

  it("si una lectura de pendientes falla no dice «Nada pendiente»", async () => {
    stubFetch({});
    const normal = fetchMock.getMockImplementation() as (u: string) => Promise<Response>;
    fetchMock.mockImplementation(async (u: string) => (u.includes("transferencia=por_verificar") ? jsonResponse({ orders: [], nextCursor: null }) : normal(u)));
    await montar();
    await esperarCarga();
    expect(texto()).toContain("Nada pendiente por ahora.");
    rendered!.unmount();
    fetchMock.mockImplementation(async (u: string) => (u.includes("transferencia=por_verificar") ? jsonResponse({ orders: [], nextCursor: null }) : u.includes("estado=pendiente") ? jsonResponse({}, false) : normal(u)));
    await montar();
    await esperarCarga();
    expect(texto()).not.toContain("Nada pendiente por ahora.");
    expect(texto()).toContain("No se pudo revisar si hay pendientes.");
  });

  it("agentes: con llamadas da las de hoy y del mes; sin la lectura de voz no inventa cifras; una cuenta sin voz no la ve ni la consulta", async () => {
    const conVoz = { ...CTX, capacidades: { voz: true, vozActiva: true } };
    stubFetch({ voz: true });
    await montar(conVoz);
    expect(texto()).toContain("4 llamadas hoy");
    expect(enlace("Agente de voz")).toBe("/restaurantes/demo/agente-voz");
    rendered!.unmount();
    stubFetch({});
    await montar(conVoz);
    expect(texto()).not.toContain("llamadas hoy");
    rendered!.unmount();
    stubFetch({ voz: true, channels: { ...CHANNELS, voice: { orders: 0, completed: 0, cancelled: 0, revenue: 0 } } });
    await montar({ ...CTX, capacidades: { voz: false, transferencias: false } });
    expect(enlace("Agente de voz")).toBeUndefined();
    expect(texto()).not.toContain("Ventas por llamada");
    expect([peticiones("/admin/voz/kpi"), peticiones("canal=voz"), peticiones("transferencia")]).toEqual([0, 0, 0]);
  });

  it("horas ahorradas: sin configurar no hay cifra; con minutos aplica la fórmula; ilegible ofrece reintentar", async () => {
    stubFetch({});
    await montar();
    expect(texto()).toContain("Configúralo");
    rendered!.unmount();
    stubFetch({ resumenCfg: { minutosPorConversacion: 5, metaPedidosIaPct: null, metaIngresosIaPct: null } });
    await montar();
    expect(texto()).toContain("10.0"); // 120 conversaciones x 5 min / 60
    rendered!.unmount();
    stubFetch({ resumenCfg: "falla" });
    await montar();
    await act(async () => {
      [...rendered!.container.querySelectorAll("li")].find((l) => l.textContent?.includes("Horas de atención"))!.querySelector("button")!.click();
      await flushMicrotasks();
    });
    expect(peticiones("/admin/resumen/config")).toBe(2);
  });

  it("«Horas y metas» señala cada campo fuera de rango, no solo el último, y no guarda", async () => {
    stubFetch({});
    await montar();
    click([...rendered!.container.querySelectorAll("button")].find((b) => b.textContent?.includes("Configurar"))!);
    const campos = ["minutos", "meta-pedidos", "meta-ingresos"].map((x) => document.querySelector<HTMLInputElement>(`#resumen-${x}`)!);
    for (const c of campos) await act(async () => changeValue(c, "-5"));
    click([...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith("Guardar"))!);
    await esperarCarga();
    expect(campos.map((c) => c.getAttribute("aria-invalid"))).toEqual(["true", "true", "true"]);
    expect(fetchMock.mock.calls.some(([, i]) => (i as RequestInit | undefined)?.method === "PUT")).toBe(false);
  });

  it("el personal recibe el tablero operativo: pedidos por estado, «Toca ahora» y repartidores, sin tocar rutas de ventas", async () => {
    const pedido = (numero: number, estado: string, semaforo: string, mas: object = {}) => ({ id: `o${numero}`, numero, estado, canal: "domicilio", origen: "whatsapp", clienteNombre: "Ana R.", resumenItems: "2 tacos", total: 90, creadoEn: "2026-12-24T18:00:00.000Z", aceptadoEn: null, listoAt: null, salioAt: null, repartidorId: null, sinAviso: false, minutos: 50, semaforo, accionesDisponibles: [], ...mas });
    fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/operacion/cola")) return jsonResponse({ pedidos: [pedido(1, "pending", "verde"), pedido(2, "preparando", "rojo"), pedido(3, "preparando", "verde", { listoAt: "x" }), pedido(4, "problema", "rojo")], conteos: {}, actualizadoEn: "x" });
      if (url.includes("/operacion/viajes")) return jsonResponse({ porSalir: [], enCamino: [], recientes: [], repartidores: [{ id: "r1", nombre: "Luis", activos: 2, disponible: true, sugerido: false }], actualizadoEn: "x" });
      if (url.includes("/admin/orders?")) return jsonResponse({ orders: [{ id: "t1" }], nextCursor: null });
      if (url.includes("/admin/conversaciones")) return jsonResponse({ disponible: true, total: 0, items: [] });
      throw new Error(`fetch inesperado en el test: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await montar({ ...CTX, role: "staff" });
    await esperarCarga();
    for (const x of ["#2 · Ana R.", "50 min", "1 transferencia por verificar", "1 pedido con incidencia", "Lleva 2"]) expect(texto(), x).toContain(x);
    expect(texto()).not.toContain("#4 · Ana R.");
    expect(texto()).not.toContain("$");
    expect([enlace("Nuevo pedido"), enlace("Abrir la cola")]).toEqual(["/operacion/nuevo", "/operacion"].map((r) => `/restaurantes/demo${r}`));
    // Lo atrasado va antes que lo que espera a alguien.
    const toca = [...rendered!.container.querySelectorAll('ul[aria-label="Toca ahora"] .li-t')].map((x) => x.textContent);
    expect(toca).toEqual(["#2 · Ana R.", "1 transferencia por verificar", "1 pedido con incidencia"]);
    expect(fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => /kpis|chat-datos|resumen|voz/.test(u))).toEqual([]);
  });
});

describe("cuenta recién cargada", () => {
  const VACIO: SalesKpis = { ...SALES_30, revenue: 0, orders: 0, averageOrder: 0, ultimaVenta: "2026-10-21" };
  const IMPORTADO: ChannelKpis = { ...CHANNELS, totalOrders: 100, voice: { orders: 0, completed: 0, cancelled: 0, revenue: 0 }, whatsapp: { orders: 0, completed: 0, cancelled: 0, revenue: 0 }, importados: { orders: 100, revenue: 9000 }, aiAdoptionPct: 0 };
  const SIN_NADA = { ...CTX, capacidades: { voz: false, vozActiva: false, whatsapp: false } };
  const periodos = () => fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/kpis/sales?")).map((u) => new URL(u).searchParams.get("period"));

  it("con el periodo por omisión vacío abre en el más corto con ventas, lo dice y respeta lo que la persona elija después", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T18:00:00Z") });
    try {
      stubFetch({ sales: VACIO, channels: IMPORTADO });
      rendered = renderPage(SIN_NADA);
      await esperarCarga();
      await esperarCarga();
      expect(periodos()).toEqual(["30", "90"]);
      const aviso = rendered.container.querySelector("[data-testid=aviso-ultima-venta]")?.textContent ?? "";
      expect(aviso).toContain("Última venta registrada: 21 oct 2026. Las nuevas aparecerán al conectar tu WhatsApp.");
      expect(aviso).toMatch(/^Sin ventas en /);
      const hoy = [...rendered.container.querySelectorAll<HTMLInputElement>("input[name=resumen-periodo]")][0]!;
      await act(async () => {
        hoy.click();
        await flushMicrotasks();
      });
      await esperarCarga();
      expect(periodos()).toEqual(["30", "90", "today"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("los pedidos importados salen aparte (no «los tomó un agente») y sin voz no se habla de llamadas", async () => {
    stubFetch({ sales: { ...SALES_30, ultimaVenta: "2026-12-06" }, channels: IMPORTADO, pendientes: 2 });
    rendered = renderPage(SIN_NADA);
    await esperarCarga();
    const texto = rendered.container.textContent ?? "";
    expect(texto).toContain("Antes de Atiende: 100 pedidos");
    expect(texto).toContain("0 de 100 pedidos los tomó un agente");
    expect(texto).not.toMatch(/llamada|Agente de voz/i);
  });

  it("la voz solo aparece con el agente encendido", async () => {
    stubFetch({ channels: IMPORTADO });
    rendered = renderPage({ ...CTX, capacidades: { voz: true, vozActiva: true } });
    await esperarCarga();
    expect(rendered.container.textContent).toContain("Agente de voz");
    rendered.unmount();
    rendered = renderPage({ ...CTX, capacidades: { voz: true, vozActiva: false } });
    await esperarCarga();
    expect(rendered.container.textContent).not.toContain("Agente de voz");
  });
});
