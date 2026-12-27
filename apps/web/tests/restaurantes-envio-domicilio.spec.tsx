// @vitest-environment jsdom
//
// Costo de envio por distancia (migracion 115) en el panel: la seccion «Envío a domicilio» de la sucursal (carga, sin tarifa, vista
// previa del tabulador de 4 a 10 km con y sin lluvia, guardar, quitar con confirmacion, validacion, error con reintento, base sin
// migrar), el interruptor «Lluvia» de En vivo (leer, prender, base sin migrar, error) y el renglon de envio del detalle del pedido.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvioDomicilioSucursal, tarifaDeBorrador } from "../src/verticals/restaurantes/pages/EnvioDomicilioSucursal.tsx";
import { InterruptorLluvia } from "../src/verticals/restaurantes/components/envivo/InterruptorLluvia.tsx";
import { PedidoDetalle } from "../src/verticals/restaurantes/components/pedidos/PedidoDetalle.tsx";
import type { OrderSummary } from "../src/verticals/restaurantes/lib/orders-client.ts";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200): Response => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const URL_TARIFA = "https://api.test/v1/restaurantes/prop-1/admin/config/sucursales/suc-1/envio";
const URL_LLUVIA = "https://api.test/v1/restaurantes/prop-1/operacion/lluvia";
const TARIFA = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: 10 };

async function settle() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await flushMicrotasks();
  });
}
const boton = (texto: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;
const input = (clave: string) => rendered!.container.querySelector<HTMLInputElement>(`#envio-${clave}-suc-1`)!;
const texto = () => rendered!.container.textContent ?? "";

function montarTarifa() {
  rendered = renderComponent(<EnvioDomicilioSucursal apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" branchId="suc-1" />);
}

describe("Envío a domicilio de la sucursal", () => {
  it("sin tarifa: lo dice, no muestra tabulador y no deja guardar vacío", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: true, tarifa: null, tabulador: [] })));
    montarTarifa();
    expect(texto()).toContain("Cargando tarifa de envío…");
    await settle();
    expect(texto()).toContain("Hoy esta sucursal no cobra envío.");
    expect(rendered!.container.querySelector("table")).toBeNull();
    expect(boton("Guardar tarifa")!.disabled).toBe(true);
    expect(boton("Quitar tarifa")).toBeUndefined();
  });

  it("al capturar la tarifa del grupo la vista previa muestra 40 … 82 sin lluvia y 50 … 92 con lluvia, y guarda con PUT", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return json({ disponible: true, tarifa: TARIFA, tabulador: [] });
      return json({ disponible: true, tarifa: null, tabulador: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    montarTarifa();
    await settle();
    changeValue(input("base"), "40");
    changeValue(input("kmIncluidos"), "4");
    changeValue(input("precioKmAdicional"), "7");
    changeValue(input("recargoLluvia"), "10");
    changeValue(input("kmMaximo"), "10");
    await settle();
    const tabla = rendered!.container.querySelector("table")!.textContent!;
    for (const x of ["4 km", "$40.00", "$50.00", "5 km", "$47.00", "$57.00", "10 km", "$82.00", "$92.00"]) expect(tabla).toContain(x);
    click(boton("Guardar tarifa")!);
    await settle();
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT")!;
    expect(put[0]).toBe(URL_TARIFA);
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ tarifa: TARIFA });
    expect(boton("Quitar tarifa")).toBeDefined();
  });

  it("una tarifa incompleta o inválida no se puede guardar y lo explica", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: true, tarifa: null, tabulador: [] })));
    montarTarifa();
    await settle();
    changeValue(input("base"), "40");
    changeValue(input("kmIncluidos"), "4");
    await settle();
    expect(texto()).toContain("Completa base, km incluidos");
    expect(boton("Guardar tarifa")!.disabled).toBe(true);
    expect(tarifaDeBorrador({ base: "40", kmIncluidos: "4", precioKmAdicional: "7", recargoLluvia: "", kmMaximo: "3" })).toBeNull();
    expect(tarifaDeBorrador({ base: "40", kmIncluidos: "4", precioKmAdicional: "-1", recargoLluvia: "", kmMaximo: "" })).toBeNull();
    expect(tarifaDeBorrador({ base: "40", kmIncluidos: "4", precioKmAdicional: "7", recargoLluvia: "", kmMaximo: "" })).toEqual({ base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: null, kmMaximo: null });
  });

  it("con tarifa: la carga en los campos y quitarla pide confirmación y manda tarifa null", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "PUT" ? json({ disponible: true, tarifa: null, tabulador: [] }) : json({ disponible: true, tarifa: TARIFA, tabulador: [] })));
    vi.stubGlobal("fetch", fetchMock);
    montarTarifa();
    await settle();
    expect(input("base").value).toBe("40");
    expect(input("kmMaximo").value).toBe("10");
    click(boton("Quitar tarifa")!);
    await settle();
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toBe(false);
    const confirmar = [...document.body.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent?.trim() === "Quitar tarifa") as HTMLButtonElement;
    click(confirmar);
    await settle();
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT")!;
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ tarifa: null });
    expect(texto()).toContain("Hoy esta sucursal no cobra envío.");
  });

  it("base sin la 115: estado honesto, sin campos", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: false, tarifa: null, tabulador: [] })));
    montarTarifa();
    await settle();
    expect(texto()).toContain("Aún no disponible en este negocio");
    expect(rendered!.container.querySelector("#envio-base-suc-1")).toBeNull();
  });

  it("error al cargar con reintento", async () => {
    let intentos = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        intentos += 1;
        return intentos === 1 ? json({ message: "Solo el dueño o un administrador puede editar los datos de la sucursal." }, 403) : json({ disponible: true, tarifa: TARIFA, tabulador: [] });
      }),
    );
    montarTarifa();
    await settle();
    expect(texto()).toContain("Solo el dueño o un administrador");
    click(boton("Reintentar")!);
    await settle();
    expect(input("base").value).toBe("40");
  });
});

describe("Interruptor «Lluvia» de En vivo", () => {
  function montarLluvia() {
    rendered = renderComponent(<InterruptorLluvia apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" />);
  }

  it("lee el estado, explica el recargo y al prenderlo manda PUT con lloviendo true", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PUT" ? json({ disponible: true, lloviendo: true, cambiadaAt: "2026-12-14T18:00:00.000Z", recargoLluvia: 10, conTarifa: true }) : json({ disponible: true, lloviendo: false, cambiadaAt: null, recargoLluvia: 10, conTarifa: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    montarLluvia();
    await settle();
    const sw = rendered!.container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(texto()).toContain("Lluvia");
    expect(texto()).toContain("Suma $10.00 al envío");
    click(sw);
    await settle();
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT")!;
    expect(put[0]).toBe(URL_LLUVIA);
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ lloviendo: true });
    expect(rendered!.container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
  });

  it("sin tarifa lo dice: la lluvia no cambia ningún cobro", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: true, lloviendo: false, cambiadaAt: null, recargoLluvia: null, conTarifa: false })));
    montarLluvia();
    await settle();
    expect(texto()).toContain("Sin cobro de envío");
  });

  it("base sin la 115: sin interruptor, estado honesto", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: false, lloviendo: false, cambiadaAt: null, recargoLluvia: null, conTarifa: false })));
    montarLluvia();
    await settle();
    expect(rendered!.container.querySelector('[role="switch"]')).toBeNull();
    expect(texto()).toContain("Lluvia: no disponible aún en tu cuenta");
  });

  it("error al leer con reintento", async () => {
    let intentos = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        intentos += 1;
        return intentos === 1 ? json({ message: "boom" }, 500) : json({ disponible: true, lloviendo: true, cambiadaAt: null, recargoLluvia: 10, conTarifa: true });
      }),
    );
    montarLluvia();
    await settle();
    expect(texto()).toContain("No se pudo leer ni cambiar la lluvia.");
    click(boton("Reintentar")!);
    await settle();
    expect(rendered!.container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
  });
});

describe("detalle del pedido: renglón de envío", () => {
  const PEDIDO: OrderSummary = {
    id: "ord-1",
    orderNumber: 1001,
    propertyId: "prop-1",
    branch: "Sucursal Centro",
    customerId: "c1",
    customerName: "Marisol Pech",
    customerPhone: "+529995550101",
    customerAddress: "Calle 60 #412, Centro",
    total: 147,
    status: "pending",
    items: [{ id: "p-1", name: "Horchata", price: 45, quantity: 2 }],
    source: "whatsapp",
    notes: null,
    paymentMethod: "efectivo",
    createdAt: "2026-10-08T20:58:00.000Z",
    deliveredAt: null,
    assignedRepartidorId: null,
    estimatedDeliveryAt: null,
    incidentNote: null,
    canal: "domicilio",
    propina: null,
    envio: { monto: 57, distanciaKm: 4.6, conLluvia: true },
  };

  function montarDetalle(pedido: OrderSummary) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (/\/admin\/orders\/[^/?]+$/.test(url)) return json({ order: pedido });
        if (url.includes("/admin/orders")) return json({ orders: [pedido], nextCursor: null });
        throw new Error(`fetch inesperado: ${url}`);
      }),
    );
    rendered = renderComponent(<PedidoDetalle apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" orderId="ord-1" repartidores={[]} onVolver={vi.fn()} onSelect={vi.fn()} onHistorial={vi.fn()} />);
  }

  it("con envío: renglón con km y lluvia, y el total que ya lo incluye", async () => {
    montarDetalle(PEDIDO);
    await settle();
    const renglon = rendered!.container.querySelector('[data-testid="detalle-envio"]')!;
    expect(renglon.textContent).toContain("Envío (4.60 km, con lluvia, incluido en el total)");
    expect(renglon.textContent).toContain("$57.00");
    expect(rendered!.container.querySelector('[data-testid="detalle-total"]')?.textContent).toBe("$147.00");
  });

  it("sin envío (sucursal sin tarifa o pedido anterior): sin renglón", async () => {
    montarDetalle({ ...PEDIDO, total: 90, envio: null });
    await settle();
    expect(rendered!.container.querySelector('[data-testid="detalle-envio"]')).toBeNull();
  });

  it("si se canceló el pedido que pagaba el viaje: lo avisa y al marcarlo revisado se quita sin cambiar el total", async () => {
    montarDetalle({ ...PEDIDO, total: 160, envio: { monto: 0, distanciaKm: 5.4, conLluvia: false, porRevisar: true } });
    const fetchDeLectura = globalThis.fetch;
    const enviados: string[] = [];
    vi.stubGlobal("fetch", (async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return enviados.push(url), json({ ok: true });
      return fetchDeLectura(url, init);
    }) as typeof fetch);
    await settle();
    expect(texto()).toContain("Revisa el envío de este pedido");
    click(boton("Envío revisado")!);
    await settle();
    expect(enviados).toEqual(["https://api.test/v1/restaurantes/prop-1/admin/orders/ord-1/envio-revisado"]);
    expect(texto()).not.toContain("Revisa el envío de este pedido");
    expect(rendered!.container.querySelector('[data-testid="detalle-total"]')?.textContent).toBe("$160.00");
  });
});
