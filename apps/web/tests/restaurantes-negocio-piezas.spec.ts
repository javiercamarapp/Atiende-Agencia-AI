// Reglas puras de las pantallas de negocio: qué costo sigue, partes de una importación, platillos que se repiten y forma de cada pregunta.
import { describe, expect, it } from "vitest";
import { formaDe } from "../../../packages/ui/src/components/copiloto/TrazoPregunta";
import { COPILOTO_RESTAURANTES } from "../src/lib/copiloto/config/restaurantes.ts";
import { renglonesDeCostos, siguienteFaltante } from "../src/verticals/restaurantes/cfo/costos-faltantes.ts";
import { platillosRepetidos } from "../src/verticals/restaurantes/pages/ClienteFicha.tsx";
import { partesDeImportacion } from "../src/verticals/restaurantes/pages/Solicitudes.tsx";

const SUC = [{ propertyId: "a" }, { propertyId: "b" }, { propertyId: "c" }];
const costo = (propertyId: string | null, concepto: string, monto: number | null = 100, mes = "2026-09-01") => ({ id: `${propertyId}-${concepto}`, propertyId, mes, concepto, montoCentavos: monto, pct: monto === null ? 32 : null, nota: null, creadoEn: "" }) as never;

describe("costos por capturar", () => {
  it("cuenta 5 renglones por sucursal; el porcentaje cubre insumos, marketing cubre otros y lo de la organización cubre a todas", () => {
    const r = renglonesDeCostos([costo("a", "food_cost_objetivo_pct", null), costo("a", "marketing"), costo(null, "renta"), costo("b", "nomina", 100, "2026-08-01")], "2026-09", SUC);
    expect(r).toHaveLength(15);
    const falta = (p: string) => r.filter((x) => x.propertyId === p && x.costos.length === 0).map((x) => x.concepto);
    expect(falta("a")).toEqual(["nomina", "servicios"]);
    expect(falta("b")).toEqual(["insumos", "nomina", "servicios", "otros"]); // el costo de agosto no cuenta en septiembre
    expect(r.find((x) => x.propertyId === "b" && x.concepto === "renta")?.deOrganizacion).toBe(true);
  });

  it("al guardar sigue el mismo concepto en la sucursal siguiente, luego las anteriores, luego otro concepto; completo = null", () => {
    const r = renglonesDeCostos([costo("b", "nomina")], "2026-09", SUC);
    expect(siguienteFaltante(r, { propertyId: "b", concepto: "nomina" })).toMatchObject({ propertyId: "c", concepto: "nomina" });
    const sinNomina = renglonesDeCostos([costo("b", "nomina"), costo("c", "nomina")], "2026-09", SUC);
    expect(siguienteFaltante(sinNomina, { propertyId: "c", concepto: "nomina" })).toMatchObject({ propertyId: "a", concepto: "nomina" });
    const nominas = renglonesDeCostos([costo(null, "nomina")], "2026-09", SUC);
    expect(siguienteFaltante(nominas, { propertyId: null, concepto: "nomina" })).toMatchObject({ propertyId: "a", concepto: "insumos" });
    expect(siguienteFaltante([], { propertyId: "a", concepto: "renta" })).toBeNull();
  });
});

describe("partes de una importación", () => {
  it("suma lo que entró y separa lo rechazado; sin esas cifras no hay barra", () => {
    expect(partesDeImportacion("tipo=clientes; creados=120; actualizados=4; sin_cambios=0; rechazados=3")).toEqual({ aceptados: 124, rechazados: 3 });
    expect(partesDeImportacion("aceptados=310; rechazados=0")).toEqual({ aceptados: 310, rechazados: 0 });
    expect(partesDeImportacion("rechazados=3")).toBeNull();
    expect(partesDeImportacion("formato=xlsx")).toBeNull();
    expect(partesDeImportacion(null)).toBeNull();
  });
});

describe("lo que suele pedir", () => {
  const p = (status: string, ...items: string[]) => ({ id: items.join(), orderNumber: 1, createdAt: "", status, total: 1, items: items.map((name) => ({ name, quantity: 6 })), branch: null, source: "", paymentMethod: null, pedidoFalso: false });
  it("cuenta pedidos, no piezas; una sola vez no es costumbre y los cancelados no cuentan", () => {
    expect(platillosRepetidos([p("entregado", "Pastor", "Horchata"), p("entregado", "Pastor"), p("cancelado", "Horchata")])).toEqual({ de: 2, filas: [{ nombre: "Pastor", veces: 2 }] });
    expect(platillosRepetidos([]).filas).toEqual([]);
  });
});

it("cada pregunta sugerida de restaurantes tiene su trazo", () => {
  for (const c of COPILOTO_RESTAURANTES.categorias) for (const q of c.preguntas) expect(formaDe(COPILOTO_RESTAURANTES.directas[q]), q).not.toBeNull();
  expect(formaDe({ tool: "de_otra_vertical" })).toBeNull();
});
