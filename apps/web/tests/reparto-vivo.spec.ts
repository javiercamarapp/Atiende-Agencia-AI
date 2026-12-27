// Reparto en vivo (puro): orden de las entregas, una línea por repartidor, llegada honesta (estimada solo con calle, destino exacto, GPS reciente y
// velocidad vista; si no, la prometida; si no, nada) y ubicaciones que envejecen aunque el servidor deje de contestar.
import { describe, expect, it } from "vitest";
import type { RutaViva } from "@atiende/ui/mapa-rutas";
import { avanceDePedido, entregasAntes, entregasDe, envejecer, lineasDeReparto, pedidosQueLleva, textoDistancia } from "../src/verticals/restaurantes/lib/reparto-vivo.ts";
import type { EnVivo, PedidoVivo, RepartidorVivo } from "../src/verticals/restaurantes/mapas-client.ts";

const AHORA = Date.parse("2026-12-27T18:00:00Z");
const en = (min: number) => new Date(AHORA + min * 60_000).toISOString();
const REP: RepartidorVivo = { userId: "r", nombre: "R", pedidosAbiertos: 2, estadoUbicacion: "reciente", ubicacion: { lat: 20.97, lng: -89.62, precisionM: 8, orderId: null, recordedAt: en(-0.5), antiguedadS: 30 } };
const pedido = (id: string, extra: Partial<PedidoVivo> = {}): PedidoVivo => ({
  id, numero: 1, estado: "en_camino", canal: "domicilio", cliente: null, createdAt: en(-30), listoAt: null, salioAt: en(-9), estimatedDeliveryAt: null,
  destino: { lat: 20.98, lng: -89.61, fuente: "cliente_ubicacion" }, repartidor: REP, ...extra,
});
const datos = (pedidos: PedidoVivo[]): EnVivo => ({ propertyId: "p", generadoAt: en(0), sucursal: null, pedidos, repartidores: [REP] });
const ruta = (extra: Partial<RutaViva> = {}): RutaViva => ({ id: "rep:r", trayecto: { coords: [], acum: [], metros: 0 }, partes: [], paradas: [1_300, 2_500], porCalle: true, avance: 100, ping: "x", velocidadMps: 5, ...extra });
const B = pedido("b", { estimatedDeliveryAt: en(20) });
const A = pedido("a", { estimatedDeliveryAt: en(5) });

describe("orden y líneas", () => {
  it("primero la prometida antes; sin hora, al final por salida; solo en camino y de ese repartidor", () => {
    const sinHora = pedido("c");
    const otro = pedido("d", { repartidor: { ...REP, userId: "x" } });
    expect(pedidosQueLleva([sinHora, B, otro, A, pedido("e", { estado: "preparando" })], "r").map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(entregasAntes(datos([B, A]), "r", "b").map((p) => p.id)).toEqual(["a"]);
    expect(entregasAntes(datos([B, A]), "r", "a")).toEqual([]);
  });
  it("con sucursal, el mismo orden por cercanía que sugiere el teléfono del repartidor", () => {
    const lejos = pedido("lejos", { estimatedDeliveryAt: en(1), destino: { lat: 21.02, lng: -89.61, fuente: "cliente_ubicacion" } });
    const sin = pedido("sin", { estimatedDeliveryAt: en(0), destino: null });
    expect(pedidosQueLleva([lejos, sin, A], "r", { lat: 20.97, lng: -89.62 }).map((p) => p.id)).toEqual(["a", "lejos", "sin"]);
  });
  it("una sola línea que pasa por todas sus entregas; sin destino no hay parada y sin ubicación no hay línea", () => {
    const [l] = lineasDeReparto(datos([B, pedido("z", { destino: null, estimatedDeliveryAt: en(1) }), A]));
    expect(l!.via).toHaveLength(1);
    expect(l!.toca).toEqual(["pedido:a", "pedido:b"]);
    const sin = { ...REP, estadoUbicacion: "sin_ubicacion" as const, ubicacion: null };
    expect(lineasDeReparto({ ...datos([{ ...A, repartidor: sin }]), repartidores: [sin] })).toEqual([]);
  });
});

describe("llegada", () => {
  it("la próxima se estima con lo que falta y su velocidad; a la segunda solo se le dice la prometida", () => {
    const [a, b] = entregasDe(datos([B, A]), REP, ruta(), AHORA);
    expect(a!.metros).toBe(1_200);
    expect(a!.llegada).toEqual({ tipo: "estimada", atMs: AHORA - 30_000 + 240_000 });
    expect(b!.metros).toBe(2_400);
    expect(b!.llegada).toEqual({ tipo: "prometida", atMs: AHORA + 20 * 60_000 });
  });
  it("sin velocidad, sin calle, con GPS viejo o destino aproximado no se estima", () => {
    const tipo = (r: RepartidorVivo, x: RutaViva, p = A) => entregasDe(datos([p]), r, x, AHORA)[0]!.llegada?.tipo;
    expect(tipo(REP, ruta({ velocidadMps: null }))).toBe("prometida");
    expect(tipo(REP, ruta({ porCalle: false }))).toBe("prometida");
    expect(tipo({ ...REP, estadoUbicacion: "desactualizada" }, ruta())).toBe("prometida");
    expect(tipo(REP, ruta(), { ...A, destino: { ...A.destino!, fuente: "zona_centroide" } })).toBe("prometida");
    expect(tipo(REP, ruta({ velocidadMps: null }), pedido("s"))).toBeUndefined();
  });
  it("sin destino no hay metros y no se le asignan los de otra entrega", () => {
    const r = entregasDe(datos([{ ...A, destino: null }, B]), REP, ruta({ paradas: [900] }), AHORA);
    expect(r.map((e) => e.metros)).toEqual([null, 800]);
    expect(avanceDePedido(REP, B, ruta(), 1, AHORA)).toMatchObject({ metros: 2_400, llegada: { tipo: "prometida" } });
  });
});

it("las ubicaciones envejecen aunque el servidor no conteste", () => {
  const d = envejecer(datos([A]), 400);
  expect(d.repartidores[0]!.estadoUbicacion).toBe("desactualizada");
  expect(d.repartidores[0]!.ubicacion!.antiguedadS).toBe(430);
  expect(d.pedidos[0]!.repartidor!.estadoUbicacion).toBe("desactualizada");
});

it("distancias en m y km", () => {
  const n = (x: number, o?: Intl.NumberFormatOptions) => new Intl.NumberFormat("es-MX", o).format(x);
  expect(textoDistancia(643, n)).toBe("640 m");
  expect(textoDistancia(3, n)).toBe("10 m");
  expect(textoDistancia(1_234, n)).toBe("1.2 km");
});
