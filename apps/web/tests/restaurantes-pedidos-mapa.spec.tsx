// @vitest-environment jsdom
//
// «Entrega en curso» con datos reales (migracion 112): MapaEntrega lee la linea de tiempo del pedido (origen = sucursal, destino del
// pedido) y, en camino, la ultima posicion de su repartidor de En vivo. MapaBase (maplibre) se sustituye por un doble que expone los
// puntos y recorridos que recibe: sin red ni WebGL. Se afirma: sin destino = «Sin ubicacion de entrega» y ningun mapa (nunca un punto
// inventado); centro de colonia = punto aproximado; en camino = repartidor + recorrido repartidor -> destino; GPS viejo atenuado; sin la
// 112 = aviso honesto; recoger = sin consultas; y la geometria pura.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineaMapa, MapaBaseProps, PuntoMapa } from "@atiende/ui/mapa";
import { geometriaEntrega, MapaEntrega, repartidorDelPedido } from "../src/verticals/restaurantes/components/pedidos/MapaEntrega.tsx";
import type { OrderSummary } from "../src/verticals/restaurantes/lib/orders-client.ts";
import type { EnVivo, LineaDeTiempo, RepartidorVivo } from "../src/verticals/restaurantes/mapas-client.ts";
import { esperarHasta, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

const recibido: { puntos: readonly PuntoMapa[]; lineas: readonly LineaMapa[] }[] = [];
vi.mock("@atiende/ui/mapa", () => ({
  MapaBase: (p: MapaBaseProps) => {
    recibido.push({ puntos: p.puntos ?? [], lineas: p.lineas ?? [] });
    return (
      <figure data-testid="mapa-base-doble" aria-label={p.etiqueta}>
        {(p.puntos ?? []).map((pt) => (
          <span key={pt.id} data-punto={pt.tipo} data-aprox={pt.aproximado ? "si" : "no"} data-viejo={pt.desactualizado ? "si" : "no"}>
            {pt.titulo}
          </span>
        ))}
        {(p.lineas ?? []).map((l) => (
          <i key={l.id} data-linea={`${l.desde.lat},${l.desde.lng}>${l.hasta.lat},${l.hasta.lng}`} />
        ))}
      </figure>
    );
  },
}));

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  recibido.length = 0;
  vi.unstubAllGlobals();
});

const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });

const PEDIDO: OrderSummary = {
  id: "ord-1", orderNumber: 1001, propertyId: "prop-1", branch: "Centro", customerId: "cust-1", customerName: "Juan Pérez", customerPhone: "5511112222",
  customerAddress: "Calle Falsa 123", total: 345.5, status: "en_camino", items: [], source: "web", notes: null, paymentMethod: "efectivo",
  createdAt: "2026-10-08T19:30:00.000Z", assignedRepartidorId: "rep-1", estimatedDeliveryAt: null, incidentNote: null, canal: "domicilio",
};
const ORIGEN = { lat: 20.9671, lng: -89.6237 };
const DESTINO = { lat: 20.9815, lng: -89.6071, fuente: "cliente_ubicacion" as const };
const LINEA: LineaDeTiempo = {
  orderId: "ord-1", numero: 1001, propertyId: "prop-2", estado: "en_camino", canal: "domicilio", createdAt: "x", listoAt: null, salioAt: "x", deliveredAt: null,
  estimatedDeliveryAt: null, origen: ORIGEN, destino: DESTINO, repartidor: { userId: "rep-1", nombre: "Ramón Uc" }, eventos: [],
};
const REP: RepartidorVivo = { userId: "rep-1", nombre: "Ramón Uc", pedidosAbiertos: 1, estadoUbicacion: "reciente", ubicacion: { lat: 20.9742, lng: -89.6155, precisionM: 12, orderId: "ord-1", recordedAt: "x", antiguedadS: 30 } };
const VIVO = (r: RepartidorVivo): EnVivo => ({ propertyId: "prop-2", generadoAt: "x", sucursal: ORIGEN, pedidos: [], repartidores: [r] });

function stub(linea: unknown, vivo: unknown = VIVO(REP)) {
  const f = vi.fn(async (url: string) => {
    if (url.includes("/linea-de-tiempo")) return respuesta(linea);
    if (url.includes("/mapas/en-vivo")) return respuesta(vivo);
    throw new Error(`fetch inesperado: ${url}`);
  });
  vi.stubGlobal("fetch", f);
  return f;
}
const montar = (order: OrderSummary | null) => {
  rendered = renderComponent(<MapaEntrega apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" order={order} repartidorNombre="Respaldo" />);
};
const tarjeta = () => rendered!.container.querySelector('[data-testid="mapa-entrega"]')!;
async function asentar() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await flushMicrotasks();
  });
}

describe("MapaEntrega con datos reales", () => {
  it("sin pedido seleccionado pide elegir uno y no consulta nada", async () => {
    const f = stub({ disponible: true, ...LINEA });
    montar(null);
    await asentar();
    expect(tarjeta().textContent).toContain("Selecciona un pedido de la lista");
    expect(f).not.toHaveBeenCalled();
  });

  it("pedido para recoger: estado honesto y ninguna consulta de mapas", async () => {
    const f = stub({ disponible: true, ...LINEA });
    montar({ ...PEDIDO, canal: "recoger" });
    await asentar();
    expect(tarjeta().textContent).toContain("Es para recoger en la sucursal");
    expect(f).not.toHaveBeenCalled();
  });

  it("en camino: sucursal, cliente y repartidor reales; recorrido del repartidor al destino y la antiguedad del GPS", async () => {
    const f = stub({ disponible: true, ...LINEA });
    montar(PEDIDO);
    await esperarHasta(() => rendered!.container.querySelector('[data-testid="mapa-base-doble"]') !== null, "el mapa carga bajo demanda");
    await asentar();
    const mapa = rendered!.container.querySelector('[data-testid="mapa-base-doble"]')!;
    expect([...mapa.querySelectorAll("[data-punto]")].map((e) => e.getAttribute("data-punto"))).toEqual(["sucursal", "cliente", "repartidor"]);
    expect(mapa.querySelector('[data-punto="repartidor"]')?.getAttribute("data-viejo")).toBe("no");
    expect(mapa.querySelector("[data-linea]")?.getAttribute("data-linea")).toBe("20.9742,-89.6155>20.9815,-89.6071");
    expect(tarjeta().querySelector('[data-testid="mapa-entrega-estado"]')?.textContent).toBe("Ramón Uc · ubicación de hace 30 s");
    const urls = f.mock.calls.map(([u]) => String(u));
    expect(urls).toContain("https://api.test/v1/restaurantes/prop-1/admin/mapas/pedidos/ord-1/linea-de-tiempo");
    // La posicion se lee de la sucursal DEL PEDIDO (alcance por sucursal en el servidor), no de la sucursal de la ruta.
    expect(urls).toContain("https://api.test/v1/restaurantes/prop-2/admin/mapas/en-vivo?demostracion=1");
  });

  it("GPS viejo: el repartidor se pinta atenuado y el texto dice «ultima ubicacion»", async () => {
    stub({ disponible: true, ...LINEA }, VIVO({ ...REP, estadoUbicacion: "desactualizada", ubicacion: { ...REP.ubicacion!, antiguedadS: 1320 } }));
    montar(PEDIDO);
    await esperarHasta(() => rendered!.container.querySelector('[data-punto="repartidor"]') !== null, "repartidor en el mapa");
    expect(rendered!.container.querySelector('[data-punto="repartidor"]')?.getAttribute("data-viejo")).toBe("si");
    expect(tarjeta().querySelector('[data-testid="mapa-entrega-estado"]')?.textContent).toBe("Ramón Uc · última ubicación hace 22 min");
  });

  it("repartidor sin ubicacion: no se dibuja, el recorrido sale de la sucursal y se dice «sin ubicacion reciente»", async () => {
    stub({ disponible: true, ...LINEA }, VIVO({ ...REP, estadoUbicacion: "sin_ubicacion", ubicacion: null }));
    montar(PEDIDO);
    await esperarHasta(() => tarjeta().textContent?.includes("sin ubicación reciente") === true, "texto sin ubicacion");
    expect(rendered!.container.querySelector('[data-punto="repartidor"]')).toBeNull();
    expect(rendered!.container.querySelector("[data-linea]")?.getAttribute("data-linea")).toBe("20.9671,-89.6237>20.9815,-89.6071");
  });

  it("sin destino: «Sin ubicacion de entrega», ningun mapa y ningun punto inventado", async () => {
    stub({ disponible: true, ...LINEA, estado: "preparando", destino: null });
    montar({ ...PEDIDO, status: "preparando" });
    await esperarHasta(() => tarjeta().textContent?.includes("Sin ubicación de entrega") === true, "estado sin ubicacion");
    expect(rendered!.container.querySelector('[data-testid="mapa-base-doble"]')).toBeNull();
    expect(recibido).toHaveLength(0);
    expect(tarjeta().querySelector('[data-testid="mapa-entrega-estado"]')?.textContent).toBe("Aún no sale a reparto");
  });

  it("centro de colonia: el destino va marcado aproximado y la tarjeta lo dice", async () => {
    stub({ disponible: true, ...LINEA, estado: "pending", destino: { ...DESTINO, fuente: "zona_centroide" } });
    montar({ ...PEDIDO, status: "pending" });
    await esperarHasta(() => rendered!.container.querySelector('[data-punto="cliente"]') !== null, "cliente en el mapa");
    expect(rendered!.container.querySelector('[data-punto="cliente"]')?.getAttribute("data-aprox")).toBe("si");
    expect(tarjeta().textContent).toContain("Ubicación aproximada: centro de la colonia del cliente.");
  });

  it("sin la migracion 112: aviso honesto (nunca un mapa vacio ni ceros)", async () => {
    stub({ disponible: false, motivo: "migracion_112_pendiente" });
    montar(PEDIDO);
    await esperarHasta(() => tarjeta().textContent?.includes("aún no está activo en tu cuenta") === true, "aviso sin 112");
    expect(rendered!.container.querySelector('[data-testid="mapa-base-doble"]')).toBeNull();
  });

  it("403 del servidor (fuera de alcance): error con Reintentar, sin mapa", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta({ message: "Sin acceso a esta sucursal." }, 403)));
    montar(PEDIDO);
    await esperarHasta(() => tarjeta().textContent?.includes("No se pudo consultar la entrega") === true, "error");
    expect(tarjeta().textContent).toContain("Sin acceso a esta sucursal.");
    expect(rendered!.container.querySelector('[data-testid="mapa-base-doble"]')).toBeNull();
  });
});

describe("geometriaEntrega / repartidorDelPedido (puras)", () => {
  const textos = { sucursal: "Centro", cliente: "Juan", repartidor: "Ramón", aproximado: "aprox" };
  it("fuera de camino no dibuja al repartidor aunque tenga ubicacion; sin origen ni repartidor no hay recorrido", () => {
    expect(geometriaEntrega({ ...LINEA, estado: "preparando" }, REP, textos).puntos.map((p) => p.tipo)).toEqual(["sucursal", "cliente"]);
    expect(geometriaEntrega({ ...LINEA, origen: null, estado: "preparando" }, null, textos)).toEqual({
      puntos: [{ id: "destino", tipo: "cliente", lat: DESTINO.lat, lng: DESTINO.lng, titulo: "Juan", detalle: undefined, aproximado: false }],
      lineas: [],
    });
  });
  it("el repartidor del pedido gana; si no viene en el pedido, se busca por usuario; si no esta, null", () => {
    const otro = { ...REP, ubicacion: null };
    const d: EnVivo = { ...VIVO(REP), pedidos: [{ id: "ord-1", numero: 1, estado: "en_camino", canal: "domicilio", cliente: null, createdAt: "x", listoAt: null, salioAt: null, estimatedDeliveryAt: null, destino: null, repartidor: otro }] };
    expect(repartidorDelPedido(d, "ord-1", "rep-1")).toBe(otro);
    expect(repartidorDelPedido(VIVO(REP), "ord-1", "rep-1")).toBe(REP);
    expect(repartidorDelPedido(VIVO(REP), "ord-1", "rep-9")).toBeNull();
  });
});
