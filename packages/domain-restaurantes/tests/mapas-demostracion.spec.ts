// Recorridos de demostracion: funcion pura de la hora, continua, etiquetada y solo con la marca de la cuenta.
import { describe, expect, it } from "vitest";
import { InMemoryDemoRepository, conRecorridosDemo, esDemo, posicionDemo } from "../src/index.ts";
import type { OperacionEnVivo, PedidoEnVivo, RepartidorEnVivo } from "../src/index.ts";

const S = { lat: 20.97, lng: -89.62 };
const D = { lat: 20.985, lng: -89.605 };
const T0 = Date.parse("2026-12-27T18:00:00Z");
const metros = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

const pedido = (extra: Partial<PedidoEnVivo> = {}): PedidoEnVivo => ({
  id: "p1", numero: 1, estado: "en_camino", canal: "domicilio", cliente: "Ficticio", createdAt: "2026-12-27T17:00:00Z", listoAt: null, salioAt: null, estimatedDeliveryAt: null,
  destino: { ...D, fuente: "cliente_ubicacion" }, repartidor: null, ...extra,
});
const vivo = (pedidos: PedidoEnVivo[], repartidores: RepartidorEnVivo[] = [], sucursal: OperacionEnVivo["sucursal"] = S): OperacionEnVivo => ({ propertyId: "s", generadoAt: "", sucursal, pedidos, repartidores });

describe("posicionDemo", () => {
  it("misma hora, misma posicion; avanza sin saltos durante todo el ciclo y va a ritmo de moto", () => {
    expect(posicionDemo("p1", S, D, T0)).toEqual(posicionDemo("p1", S, D, T0));
    let previa = posicionDemo("p1", S, D, T0);
    let recorrido = 0;
    for (let s = 5; s <= 3600; s += 5) {
      const p = posicionDemo("p1", S, D, T0 + s * 1000);
      const paso = metros(previa, p);
      expect(paso).toBeLessThan(40);
      expect(p.rumbo).toBeGreaterThanOrEqual(0);
      expect(p.rumbo).toBeLessThan(360);
      recorrido += paso;
      previa = p;
    }
    expect(recorrido).toBeGreaterThan(5_000);
  });

  it("dos pedidos distintos no van pegados", () => {
    expect(metros(posicionDemo("p1", S, D, T0), posicionDemo("p2", S, D, T0))).toBeGreaterThan(20);
  });
});

describe("conRecorridosDemo", () => {
  it("respeta una posicion real reciente y no inventa salida sin las coordenadas de la sucursal", () => {
    const real: RepartidorEnVivo = { userId: "u", nombre: "Real", pedidosAbiertos: 1, estadoUbicacion: "reciente", ubicacion: { lat: 1, lng: 2, precisionM: 5, rumbo: null, velocidadMps: null, orderId: "p1", recordedAt: "", antiguedadS: 3 } };
    const conReal = vivo([pedido({ repartidor: real })], [real]);
    expect(conRecorridosDemo(conReal, [], T0)).toBe(conReal);
    const sinPunto = vivo([pedido()], [], null);
    expect(conRecorridosDemo(sinPunto, [], T0)).toBe(sinPunto);
  });

  it("conserva al repartidor asignado, etiqueta todo y usa el relleno solo si no hay nada en camino", () => {
    const r: RepartidorEnVivo = { userId: "u", nombre: "Ficticio", pedidosAbiertos: 2, estadoUbicacion: "sin_ubicacion", ubicacion: null };
    const relleno = [{ id: "x", numero: 9, cliente: "Otro", destino: null }];
    const a = conRecorridosDemo(vivo([pedido({ repartidor: r }), pedido({ id: "p2", repartidor: r }), pedido({ id: "p3", estado: "preparando" })], [r]), relleno, T0);
    expect(a.repartidores).toHaveLength(1);
    expect(a.repartidores[0]).toMatchObject({ userId: "u", demostracion: true });
    expect(a.pedidos.map((p) => p.demostracion ?? false)).toEqual([true, true, false]);
    const b = conRecorridosDemo(vivo([]), relleno, T0);
    expect(b.pedidos).toHaveLength(1);
    expect(b.pedidos[0]!.destino).not.toBeNull();
    expect(Date.parse(b.pedidos[0]!.estimatedDeliveryAt!)).toBeGreaterThan(Date.parse(b.pedidos[0]!.salioAt!));
  });
});

describe("esDemo", () => {
  it("falla cerrada: sin repositorio, sin marca u otra organizacion no es demostracion", async () => {
    const repo = new InMemoryDemoRepository();
    repo.markDemo("a");
    expect(await esDemo(undefined, "a")).toBe(false);
    expect(await esDemo(repo, "b")).toBe(false);
    expect(await esDemo(repo, "a")).toBe(true);
  });
});
