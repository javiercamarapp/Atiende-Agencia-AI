// Reglas nuevas de «El pase» en Operación (puras): cuánto lleva un pedido, paradas del riel, tramos de Reparto, faltantes con su campo y barra de En vivo.
import { describe, expect, it } from "vitest";
import type { CifraEnVivo } from "@atiende/ui";
import { cifrasDeLaBarra } from "../../src/verticals/restaurantes/components/envivo/BarraEnVivoRestaurantes.tsx";
import { diaDePedido, esDeOtroDia, haceTexto, resumenProductos, telefonoLegible, tiempoDePedido, tituloDia } from "../../src/verticals/restaurantes/components/pedidos/formato.ts";
import { hitosDePedido } from "../../src/verticals/restaurantes/components/pedidos/riel.ts";
import { camposFaltantes, formularioVacio } from "../../src/verticals/restaurantes/lib/captura-pedido.ts";
import { cargaChofer } from "../../src/verticals/restaurantes/lib/viajes.ts";
import { topeDeMinutos, tramosDePedido } from "../../src/verticals/restaurantes/pages/Reparto.tsx";

const AHORA = Date.parse("2026-12-27T20:00:00.000Z");
const hace = (min: number) => new Date(AHORA - min * 60_000).toISOString();
const hora = (iso: string) => iso.slice(11, 16);

describe("cuánto lleva un pedido", () => {
  it("minutos, horas y días", () => {
    expect([0, 12, 125, 1440, 4320].map(haceTexto)).toEqual(["Hace menos de 1 min", "Hace 12 min", "Hace 2 h 05 min", "Hace 1 día", "Hace 3 días"]);
  });

  it("un programado cuenta desde que entró a cocina, no desde que se capturó", () => {
    const o = { status: "preparando", canal: "domicilio", createdAt: hace(600), promovidoAt: hace(10) } as const;
    expect(tiempoDePedido(o, AHORA)).toEqual({ texto: "Hace 10 min", semaforo: "verde" });
    expect(tiempoDePedido({ ...o, promovidoAt: null }, AHORA).semaforo).toBe("rojo");
  });

  it("más de 24 h abierto ya no es de hoy; un programado cuenta desde que entró a cocina", () => {
    expect([1439, 1440].map((m) => esDeOtroDia({ createdAt: hace(m) }, AHORA))).toEqual([false, true]);
    expect(esDeOtroDia({ createdAt: hace(4000), promovidoAt: hace(10) }, AHORA)).toBe(false);
  });

  it("fuera de cocina no hay color", () => {
    for (const status of ["en_camino", "listo_para_recoger", "problema"] as const) expect(tiempoDePedido({ status, canal: "domicilio", createdAt: hace(600) }, AHORA).semaforo).toBeNull();
  });

  it("productos: los primeros tres y cuántos faltan", () => {
    const it4 = ["Tacos", "Horchata", "Torta", "Flan"].map((name, i) => ({ id: String(i), name, price: 1, quantity: 2 }));
    expect(resumenProductos(it4)).toBe("2× Tacos, 2× Horchata, 2× Torta, 1 más");
    expect(resumenProductos([])).toBe("");
  });

  it("día en la zona del negocio y teléfono en grupos; otro formato se deja como llegó", () => {
    expect(diaDePedido("2026-10-01T04:00:00.000Z")).toBe("2026-09-30");
    expect(tituloDia("2026-09-30")).toBe("Miércoles, 30 de septiembre de 2026");
    expect(["+529995550101", "9995550101", "+5219995550101", "+1 305 555 0101"].map(telefonoLegible)).toEqual(["999 555 0101", "999 555 0101", "999 555 0101", "+1 305 555 0101"]);
  });
});

describe("paradas del pedido", () => {
  const P = { status: "en_camino", canal: "domicilio", createdAt: hace(40), listoAt: hace(20), salioAt: hace(15), deliveredAt: null, estimatedDeliveryAt: hace(-10) };
  const ver = (p: Parameters<typeof hitosDePedido>[0]) => hitosDePedido(p, hora, (e) => e.toUpperCase()).map((h) => [h.etiqueta, h.estado, h.hora]);

  it("la entrega estimada nunca sale cumplida, y desaparece al entregar", () => {
    expect(ver(P).at(-1)).toEqual(["Entrega", "estimado", "20:10"]);
    expect(ver({ ...P, status: "entregado", deliveredAt: hace(1) }).at(-1)).toEqual(["Entregado", "hecho", "19:59"]);
  });

  it("una parada que ya pasó sin hora guardada queda sin hora, no pendiente", () => {
    expect(ver({ ...P, listoAt: null })[1]).toEqual(["Listo", "hecho", null]);
  });

  it("para recoger no hay «Salió»; cancelado o con problema se detiene ahí", () => {
    expect(ver({ status: "preparando", canal: "recoger", createdAt: hace(5), horaRecogida: hace(-30) }).map((x) => x[0])).toEqual(["Recibido", "Listo", "Recoge"]);
    expect(ver({ ...P, status: "cancelado", salioAt: null })).toEqual([["Recibido", "hecho", "19:20"], ["Listo", "hecho", "19:40"], ["CANCELADO", "detenido", null]]);
  });

  it("el tiempo entre paradas sale solo entre dos horas conocidas", () => {
    expect(hitosDePedido(P, hora, String).map((h) => h.desdeAnterior)).toEqual([undefined, "20 min después", "5 min después", undefined]);
    expect(hitosDePedido({ ...P, listoAt: null }, hora, String)[2]!.desdeAnterior).toBeUndefined();
  });
});

describe("tramos de Reparto", () => {
  it("salir empieza donde acabó asignar; sin el primer tramo no se dibuja el segundo", () => {
    const p = { orderId: "a", folio: 1003, asignacionMin: 3.8, salidaMin: 9 };
    expect(tramosDePedido(p)).toEqual([{ desde: 0, hasta: 3.8, tono: "suave" }, { desde: 3.8, hasta: 12.8, tono: "acento" }]);
    expect(tramosDePedido({ ...p, salidaMin: null })).toHaveLength(1);
    expect(tramosDePedido({ ...p, asignacionMin: null })).toEqual([]);
    expect(topeDeMinutos([p])).toBe(20);
    expect(topeDeMinutos([])).toBe(10);
  });
});

describe("captura, viajes y En vivo", () => {
  it("cada faltante lleva a su campo", () => {
    expect(camposFaltantes(formularioVacio("p"), null, null).map((x) => x.campo)).toEqual(["telefono", "nombre", "direccion", "productos", "consentimiento"]);
  });

  it("carga del chofer en corto", () => {
    const c = { id: "1", nombre: "Luis", activos: 1, disponible: true, sugerido: true };
    expect([cargaChofer(c), cargaChofer({ ...c, activos: 0, sugerido: false }), cargaChofer({ ...c, disponible: false })]).toEqual(["Sugerido · Lleva 1", "Libre", "Fuera de turno"]);
  });

  it("la barra no repite lo que ya cuentan los filtros del mapa, salvo con todas las sucursales", () => {
    const cifras = ["repartidores", "entregadas", "en-camino", "pendientes", "problema", "venta-entregada", "venta-camino", "tiempo"].map((id) => ({ id, etiqueta: id, valor: "1" })) as CifraEnVivo[];
    expect(cifrasDeLaBarra(cifras, "sucursal").map((c) => c.id)).toEqual(["entregadas", "tiempo", "venta-entregada", "venta-camino"]);
    expect(cifrasDeLaBarra(cifras, "cuenta")).toHaveLength(8);
  });
});
