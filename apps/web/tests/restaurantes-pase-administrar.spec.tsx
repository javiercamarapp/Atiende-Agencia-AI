// @vitest-environment jsdom
// «El pase» en Administrar: lo que ordena o dibuja cada pantalla sin pedir nada nuevo al servidor.
import { describe, expect, it } from "vitest";
import { ordenarCatalogo } from "../src/verticals/restaurantes/pages/Productos.tsx";
import type { Product } from "../src/verticals/restaurantes/lib/catalog-client.ts";
import { agotadosPrimero, filasDeMatriz } from "../src/verticals/restaurantes/pages/DisponibilidadSucursales.tsx";
import { puntosDeSucursales } from "../src/verticals/restaurantes/pages/Sucursales.tsx";
import type { BandejaItemWire, CallbackWire } from "../src/verticals/restaurantes/lib/conversaciones-client.ts";
import { ordenarCallbacks } from "../src/verticals/restaurantes/pages/CallbacksPanel.tsx";
import { conservarOrden, ordenarBandeja } from "../src/verticals/restaurantes/pages/Conversaciones.tsx";
import { filasDeSemana } from "../src/verticals/restaurantes/pages/Horarios.tsx";

const producto = (id: string, isAvailable: boolean | null) => ({ id, branch: isAvailable === null ? null : { isAvailable } }) as unknown as Product;

describe("Productos y Disponibilidad", () => {
  it("lo agotado va arriba, luego lo disponible y al final lo que no se vende aquí", () => {
    expect(ordenarCatalogo([producto("a", null), producto("b", true), producto("c", false), producto("d", true)]).map((p) => p.id)).toEqual(["c", "b", "d", "a"]);
  });

  it("en la matriz, primero lo que falta en alguna sucursal", () => {
    const filas = filasDeMatriz({
      disponible: true,
      sucursales: [{ id: "s", nombre: "Centro" }],
      productos: ["a", "b", "c"].map((id) => ({ id, nombre: id, categoria: null, precioBase: 1 })),
      celdas: [{ productoId: "a", sucursalId: "s", precio: 1, disponible: true, agotadoHasta: null }, { productoId: "c", sucursalId: "s", precio: 1, disponible: false, agotadoHasta: null }],
      puedeEditar: true,
    });
    expect(agotadosPrimero(filas).map((f) => f.id)).toEqual(["c", "a", "b"]);
  });
});

describe("Sucursales y Horarios", () => {
  it("al mapa solo van las sucursales con las dos coordenadas", () => {
    const base = { name: "Centro", slug: "c", status: "active" as const, phone: null, address: null };
    expect(puntosDeSucursales([{ ...base, propertyId: "a", lat: 21, lng: -89 }, { ...base, propertyId: "b", lat: 21, lng: null }]).map((p) => p.id)).toEqual(["a"]);
  });

  const TEXTOS = { cerrado: "Cerrado", ultimoDomicilio: "Domicilio", ultimoRecoger: "Recoger", nombre: String };

  it("un turno que pasa de medianoche se parte donde ocurre, lleva «+1» y el día cerrado no tiene tramo propio", () => {
    const filas = filasDeSemana([{ dias: [5], abre: "19:30", cierra: "01:00" }], 5, TEXTOS);
    const viernes = filas.find((f) => f.id === "5")!;
    expect(viernes).toMatchObject({ texto: "7:30 p.m. – 1 a.m. +1", resaltada: true, tramos: [{ desde: 19.5, hasta: 24, tono: "acento" }] });
    expect(filas.find((f) => f.id === "6")).toMatchObject({ texto: "Cerrado", tramos: [{ desde: 0, hasta: 1, tono: "suave" }] });
    expect(filas.find((f) => f.id === "1")!.tramos).toEqual([]);
  });

  it("cerrar a las 00:00 llena el día y no deja nada en el siguiente", () => {
    const filas = filasDeSemana([{ dias: [6], abre: "12:00", cierra: "00:00" }], 1, TEXTOS);
    expect(filas.find((f) => f.id === "6")!.tramos).toEqual([{ desde: 12, hasta: 24, tono: "suave" }]);
    expect(filas.find((f) => f.id === "0")!.tramos).toEqual([]);
  });

  it("el turno que se está tocando va en acento, y el último pedido de la madrugada se marca al día siguiente", () => {
    const horario = [{ dias: [5], abre: "12:00", cierra: "01:00", ultimoPedidoDomicilio: "23:15", ultimoPedidoRecoger: "00:30" }, { dias: [5], abre: "08:00", cierra: "10:00" }];
    const filas = filasDeSemana(horario, 5, TEXTOS, 1);
    expect(filas.find((f) => f.id === "5")).toMatchObject({ tramos: [{ desde: 8, tono: "acento" }, { desde: 12, tono: "suave" }], marcas: [{ valor: 23.25, tipo: "punto" }] });
    expect(filas.find((f) => f.id === "6")!.marcas).toEqual([{ valor: 0.5, tipo: "hueco", etiqueta: "Recoger: 12:30 a.m." }]);
  });
});

describe("Conversaciones", () => {
  const item = (conversationId: string, estado: string, solicitadaEn: string | null = null) => ({ canal: "whatsapp", conversationId, estado, solicitadaEn, actividadEn: "2026-12-27T10:00:00.000Z" }) as unknown as BandejaItemWire;
  const bandeja = [item("a", "agente"), item("b", "tomada"), item("c", "pendiente", "2026-12-27T09:50:00.000Z"), item("d", "pendiente", "2026-12-27T09:10:00.000Z")];

  it("arriba quien espera, primero quien lleva más; luego las tomadas y el resto", () => {
    expect(ordenarBandeja(bandeja).map((i) => i.conversationId)).toEqual(["d", "c", "b", "a"]);
  });

  it("mientras se escribe se conserva el orden visto y lo nuevo queda al final", () => {
    expect(conservarOrden([item("n", "pendiente"), ...bandeja], ["whatsapp:a", "whatsapp:b", "whatsapp:c", "whatsapp:d"]).map((i) => i.conversationId)).toEqual(["a", "b", "c", "d", "n"]);
  });

  it("llamadas: lo más vencido primero y lo resuelto al final", () => {
    const cb = (id: string, minutosRestantes: number | null, estado = "nuevo") => ({ id, estado, resuelto: estado === "resuelto", sla: { minutosRestantes } }) as unknown as CallbackWire;
    expect(ordenarCallbacks([cb("hecha", -90, "resuelto"), cb("luego", 20), cb("sinPlazo", null), cb("vencida", -5), cb("masVencida", -40)]).map((c) => c.id)).toEqual(["masVencida", "vencida", "luego", "sinPlazo", "hecha"]);
  });
});
