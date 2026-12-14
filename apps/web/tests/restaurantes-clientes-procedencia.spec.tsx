// @vitest-environment jsdom
//
// Migracion 118: filtros de procedencia / segmento del gym / ranking en Clientes, «Compras» en la ficha (de los pedidos, no de notas) y
// «Quien lo metio» en el detalle del pedido. `fetch` mockeado por ruta; estados de carga, error y vacio honestos.
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PedidoDetalle } from "../src/verticals/restaurantes/components/pedidos/PedidoDetalle.tsx";
import { etiquetaProcedencia } from "../src/verticals/restaurantes/lib/customers-client.ts";
import { ClienteFichaPage } from "../src/verticals/restaurantes/pages/ClienteFicha.tsx";
import { ClientesListPage } from "../src/verticals/restaurantes/pages/Clientes.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { elegirValor, prepararJsdomParaRadix } from "./test-utils/seleccionar.tsx";

beforeAll(prepararJsdomParaRadix);

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;
const CTX: RestaurantesShellContext = { apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1", orgSlug: "demo", role: "owner", staffFullName: "Ana", staffEmail: "ana@example.com" };
const BASE = "https://api.test/v1/restaurantes/prop-1/admin/customers";

function json(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response;
}
async function esperar(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i++) await flushMicrotasks();
  });
}
const q = (sel: string) => rendered!.container.querySelector<HTMLElement>(sel);

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("etiquetaProcedencia", () => {
  it("nombres conocidos, WhatsApp y contactos de un negocio, y lo demas legible", () => {
    expect(etiquetaProcedencia("gym")).toBe("Socios del gym");
    expect(etiquetaProcedencia("whatsapp_sandritos_y_dirty_chicken")).toBe("WhatsApp Sandritos y Dirty Chicken");
    expect(etiquetaProcedencia("contactos_salamanca_express")).toBe("Contactos de Salamanca Express");
    expect(etiquetaProcedencia("feria_2026")).toBe("Feria 2026");
  });
});

describe("Clientes: procedencia, segmento del gym y ranking", () => {
  const CLIENTES = [
    { id: "c1", name: "Socio Gym", phone: "******0101", orderCount: 2, tier: null, lastOrderAt: null, procedencia: ["gym", "whatsapp_salamanca_express"], totalGastado: 500, pedidosVigentes: 2, marcas: [{ propertyId: "prop-1", nombre: "Salamanca Express", pedidos: 2 }] },
  ];
  function stub(opts: { procedencias?: unknown; lista?: unknown } = {}) {
    fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/admin/customers/kpis")) return json({ disponible: false });
      if (url.endsWith("/admin/kpis/customers")) return json({ tierDistribution: { metric: "sin_datos", BLACK: 0, PLATINUM: 0, GOLD: 0, BLUE: 0, withoutTier: 0 } });
      if (url.endsWith("/admin/branches")) return json({ branches: [] });
      if (url.endsWith("/admin/customers/procedencias")) return json(opts.procedencias ?? { disponible: true, procedencias: [{ valor: "whatsapp_salamanca_express", clientes: 2 }, { valor: "gym", clientes: 1 }] });
      if (url.startsWith(BASE)) return json(opts.lista ?? { customers: CLIENTES, nextCursor: null, filtrosDisponibles: true });
      throw new Error(`fetch inesperado: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  }
  const ultimaLista = () => new URL(fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith(BASE) && !u.includes("/kpis") && !u.includes("/procedencias")).at(-1)!);
  const montar = () => {
    rendered = renderComponent(
      <MemoryRouter>
        <ClientesListPage {...CTX} />
      </MemoryRouter>,
    );
  };

  it("los filtros nuevos viajan al servidor y la fila muestra gasto, procedencia y donde pidio", async () => {
    stub();
    montar();
    await esperar();
    const fila = q("[data-testid='cliente-procedencia']")!.textContent!;
    expect(fila).toContain("$500.00 gastado");
    expect(fila).toContain("Socios del gym");
    expect(fila).toContain("WhatsApp Salamanca Express");
    expect(fila).toContain("Pidió en Salamanca Express");
    elegirValor(q("#restaurantes-clientes-procedencia"), "whatsapp_salamanca_express");
    await esperar();
    elegirValor(q("#restaurantes-clientes-segmento"), "gym");
    await esperar();
    elegirValor(q("#restaurantes-clientes-orden"), "gastado");
    await esperar();
    expect(Object.fromEntries(ultimaLista().searchParams)).toMatchObject({ procedencia: "whatsapp_salamanca_express", segmento: "gym", orden: "gastado" });
  });

  it("sin socios del gym no hay selector de segmento; sin la 118 no hay filtros de procedencia ni orden", async () => {
    stub({ procedencias: { disponible: true, procedencias: [{ valor: "base_clientes", clientes: 3 }] } });
    montar();
    await esperar();
    expect(q("#restaurantes-clientes-procedencia")).toBeTruthy();
    expect(q("#restaurantes-clientes-segmento")).toBeNull();
    rendered!.unmount();
    rendered = undefined;
    stub({ procedencias: { disponible: false } });
    montar();
    await esperar();
    expect(q("#restaurantes-clientes-procedencia")).toBeNull();
    expect(q("#restaurantes-clientes-orden")).toBeNull();
  });

  it("si la base no tiene la 118 y se pidio un filtro suyo, lo dice con la migracion correcta", async () => {
    stub({ lista: { customers: [], nextCursor: null, filtrosDisponibles: false } });
    montar();
    await esperar();
    elegirValor(q("#restaurantes-clientes-orden"), "pedidos");
    await esperar();
    expect(q("[data-testid='clientes-filtros-sin-migracion']")!.textContent).toContain("migración 118");
  });
});

describe("Ficha del cliente: Compras", () => {
  const FICHA = {
    customer: { id: "c1", name: "Ana Torres", phone: "9991112222", orderCount: 3, lastOrderAt: null, createdAt: "2026-01-01T00:00:00.000Z", fechaNacimientoDia: null, fechaNacimientoMes: null, staffNotes: null },
    addresses: [],
    preferences: [],
    reliability: { noRecogidos90d: 0, pedidosFalsos: 0, umbral: 2, ventanaDias: 90 },
    tier: null,
    orders: [],
    whatsapp: { conversaciones: 0, ultimaActividad: null, mensajes: 0 },
    llamadas: [],
  };
  const METRICAS = { pedidos: 3, totalGastado: 750.5, ticketPromedio: 250.17, primeraCompra: "2026-12-01T18:00:00.000Z", ultimaCompra: "2026-12-11T18:00:00.000Z", frecuenciaDias: 5, marcas: [{ propertyId: "p1", nombre: "Sandritos", pedidos: 3 }], procedencia: ["punto_de_venta"], procedenciaDisponible: true };
  function stub(metricas: () => Response) {
    fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/policy")) return json({ policy: { umbralNoRecogidos: 2, ventanaDias: 90 } });
      if (u.endsWith("/metricas")) return metricas();
      return json({ ficha: FICHA });
    });
    vi.stubGlobal("fetch", fetchMock);
  }
  const montar = () => {
    rendered = renderComponent(
      <MemoryRouter>
        <ClienteFichaPage {...CTX} customerId="c1" />
      </MemoryRouter>,
    );
  };

  it("ticket promedio, frecuencia, ultima compra, marcas y procedencia calculados en el servidor", async () => {
    stub(() => json({ metricas: METRICAS }));
    montar();
    await esperar();
    const caja = q("[data-testid='cliente-compras']")!.textContent!;
    expect(q("[data-testid='compras-ticket']")!.textContent).toBe("$250.17");
    expect(q("[data-testid='compras-frecuencia']")!.textContent).toBe("Cada 5 días");
    expect(caja).toContain("$750.50");
    expect(caja).toContain("3 pedidos vigentes");
    expect(q("[data-testid='compras-marcas']")!.textContent).toContain("Sandritos · 3");
    expect(q("[data-testid='compras-procedencia']")!.textContent).toContain("Punto de venta");
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/admin/customers/c1/metricas"))).toBe(true);
  });

  it("sin compras lo dice; sin la 118 la procedencia queda como no disponible", async () => {
    stub(() => json({ metricas: { ...METRICAS, pedidos: 0, totalGastado: 0, ticketPromedio: null, primeraCompra: null, ultimaCompra: null, frecuenciaDias: null, marcas: [], procedencia: null, procedenciaDisponible: false } }));
    montar();
    await esperar();
    const caja = q("[data-testid='cliente-compras']")!.textContent!;
    expect(caja).toContain("Aún no tiene compras vigentes.");
    expect(caja).toContain("requiere la migración 118");
  });

  it("si falla ofrece Reintentar y recupera", async () => {
    let intentos = 0;
    stub(() => (++intentos === 1 ? json({ message: "boom" }, 500) : json({ metricas: METRICAS })));
    montar();
    await esperar();
    const caja = q("[data-testid='cliente-compras']")!;
    expect(caja.textContent).toContain("No se pudieron calcular las compras.");
    click(Array.from(caja.querySelectorAll("button")).find((b) => b.textContent?.includes("Reintentar"))!);
    await esperar();
    expect(q("[data-testid='compras-ticket']")!.textContent).toBe("$250.17");
  });
});

describe("Detalle del pedido: quien lo metio", () => {
  const PEDIDO = {
    id: "ord-1", orderNumber: 1001, propertyId: "prop-1", branch: "Centro", customerId: "c1", customerName: "Marisol", customerPhone: "******0101", customerAddress: null,
    total: 100, status: "entregado", items: [], source: "admin", notes: null, paymentMethod: null, createdAt: "2026-10-08T20:58:00.000Z", deliveredAt: null,
    assignedRepartidorId: null, estimatedDeliveryAt: null, incidentNote: null, canal: "domicilio",
  };
  function stub(origen: () => Response) {
    fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/admin/orders/ord-1/origen")) return origen();
      if (/\/admin\/orders\/ord-1$/.test(url)) return json({ order: PEDIDO });
      if (url.includes("/admin/orders")) return json({ orders: [], nextCursor: null });
      throw new Error(`fetch inesperado: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  }
  const montar = () => {
    rendered = renderComponent(<PedidoDetalle apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" orderId="ord-1" repartidores={[]} onVolver={vi.fn()} onSelect={vi.fn()} onHistorial={vi.fn()} />);
  };

  it("staff con nombre, canal y hora; sin telefonos", async () => {
    stub(() => json({ origen: { quien: "staff", fuente: "admin", canalCaptura: "llamada", capturadoPorNombre: "Lupita", creadoEn: "2026-10-08T20:58:00.000Z" } }));
    montar();
    await esperar();
    const texto = q("[data-testid='pedido-origen']")!.textContent!;
    expect(texto).toMatch(/^Lupita \(equipo\) · por llamada · \d{2}:\d{2}$/);
  });

  it("plataforma de reparto (Rappi)", async () => {
    stub(() => json({ origen: { quien: "plataforma", fuente: "rappi", canalCaptura: null, capturadoPorNombre: null, creadoEn: "2026-10-08T20:58:00.000Z" } }));
    montar();
    await esperar();
    expect(q("[data-testid='pedido-origen']")!.textContent).toContain("Plataforma de reparto · Rappi");
  });

  it("consultando y luego «No disponible» si el servidor falla (el detalle sigue)", async () => {
    stub(() => json({ message: "boom" }, 500));
    montar();
    await esperar();
    expect(q("[data-testid='pedido-origen']")!.textContent).toBe("No disponible");
    expect(rendered!.container.textContent).toContain("Marisol");
  });
});
