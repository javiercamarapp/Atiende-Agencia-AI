import { describe, expect, it } from "vitest";
import { aCentavos, aFecha, armarResumenCobros, esColumnaPersonal, leerCsv, mapearLiquidacion, sugerirMapeo, PostgresCobrosRepository, CobrosRechazadoError } from "../src/index.ts";
import type { LecturaCobrosSql } from "../src/index.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

function pgError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

describe("leerCsv", () => {
  it("separador punto y coma, comillas con coma dentro, BOM y renglones vacios", () => {
    const t = leerCsv('﻿Fecha;Monto;Nota\r\n01/12/2026;"1.234,50";"a; b"\r\n\r\n02/12/2026;10;""x""\n');
    expect(t.encabezados).toEqual(["Fecha", "Monto", "Nota"]);
    expect(t.filas).toEqual([
      ["01/12/2026", "1.234,50", "a; b"],
      ["02/12/2026", "10", "x"],
    ]);
  });
});

describe("montos y fechas", () => {
  it.each([
    ["$1,234.50", 123450],
    ["1.234,50", 123450],
    ["(12.00)", -1200],
    ["-7.5", -750],
    ["MXN 90", 9000],
    ["abc", null],
    ["", null],
  ])("aCentavos(%s) = %s", (raw, esperado) => expect(aCentavos(raw)).toBe(esperado));

  it.each([
    ["2026-12-01", "2026-12-01"],
    ["2026/12/01 13:45", "2026-12-01"],
    ["01/12/2026", "2026-12-01"],
    ["30/02/2026", null],
    ["ayer", null],
  ])("aFecha(%s) = %s", (raw, esperado) => expect(aFecha(raw)).toBe(esperado));
});

describe("sugerirMapeo y columnas personales", () => {
  it("reconoce encabezados reales y nunca sugiere una columna de cliente", () => {
    const m = sugerirMapeo(["Order ID", "Nombre del cliente", "Fecha del pedido", "Venta bruta", "Comisión", "Pago neto", "Teléfono"]);
    expect(m).toEqual({ fecha: "Fecha del pedido", pedidoExterno: "Order ID", bruto: "Venta bruta", comision: "Comisión", neto: "Pago neto" });
    expect(esColumnaPersonal("Nombre del cliente")).toBe(true);
    expect(esColumnaPersonal("Customer email")).toBe(true);
    expect(esColumnaPersonal("Venta bruta")).toBe(false);
  });
});

describe("mapearLiquidacion", () => {
  const tabla = leerCsv(
    [
      "Order ID,Cliente,Fecha,Bruto,Comision,Neto",
      "RP-1,Ana Lopez,01/12/2026,300.00,60.00,240.00",
      "RP-2,Beto,02/12/2026,200,40,",
      "RP 3,Carla,03/12/2026,100,20,80",
      "RP-4,Dan,fecha mala,100,20,80",
    ].join("\n"),
  );

  it("solo viajan los campos mapeados (sin la columna del cliente) y los renglones ilegibles se rechazan con su numero", () => {
    const r = mapearLiquidacion(tabla, { pedidoExterno: "Order ID", fecha: "Fecha", bruto: "Bruto", comision: "Comision", neto: "Neto" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.renglones).toEqual([{ pedido_externo: "RP-1", fecha: "2026-12-01", bruto_centavos: 30000, comision_centavos: 6000, ajustes_centavos: 0, neto_centavos: 24000 }]);
    expect(JSON.stringify(r.renglones)).not.toMatch(/Ana|Beto|Carla/);
    expect(r.rechazados).toBe(3);
    expect(r.errores.map((e) => [e.renglon, e.campo])).toEqual([
      [3, "neto"],
      [4, "pedidoExterno"],
      [5, "fecha"],
    ]);
    expect(r.periodoDesde).toBe("2026-12-01");
    expect(r.totales.neto).toBe(24000);
  });

  it("sin columna de neto lo calcula como bruto - comision + ajustes", () => {
    const r = mapearLiquidacion(leerCsv("Fecha,Bruto,Comision,Promo\n2026-12-01,100,15,-5\n"), { fecha: "Fecha", bruto: "Bruto", comision: "Comision", ajustes: "Promo" });
    expect(r.ok && r.renglones[0]).toEqual({ fecha: "2026-12-01", bruto_centavos: 10000, comision_centavos: 1500, ajustes_centavos: -500, neto_centavos: 8000 });
  });

  it("rechaza mapear una columna personal, una columna inexistente y un mapeo incompleto", () => {
    expect(mapearLiquidacion(tabla, { fecha: "Fecha", bruto: "Bruto", neto: "Neto", pedidoExterno: "Cliente" })).toMatchObject({ ok: false, motivo: "columna_personal" });
    expect(mapearLiquidacion(tabla, { fecha: "Dia", bruto: "Bruto", neto: "Neto" })).toMatchObject({ ok: false, motivo: "faltan_columnas" });
    expect(mapearLiquidacion(tabla, { fecha: "Fecha", bruto: "Bruto" })).toMatchObject({ ok: false, motivo: "faltan_columnas" });
  });
});

describe("armarResumenCobros", () => {
  const P1 = "00000000-0000-0000-0000-0000000000a1";
  const base: LecturaCobrosSql = {
    sucursales: [P1],
    metodos: [
      { dia: "2026-12-01", propertyId: P1, metodo: "efectivo", source: "whatsapp", pedidos: 2, cobradoCentavos: 30000, propinaCentavos: 1000 },
      { dia: "2026-12-01", propertyId: P1, metodo: "tarjeta", source: "voice", pedidos: 1, cobradoCentavos: 10000, propinaCentavos: 0 },
      { dia: "2026-12-02", propertyId: P1, metodo: "transferencia", source: "web", pedidos: 1, cobradoCentavos: 5000, propinaCentavos: 0 },
    ],
    cierres: [{ dia: "2026-12-01", propertyId: P1, ventasCentavos: 39000, pedidos: 3 }],
    softrestaurant: [
      { dia: "2026-12-01", propertyId: P1, formaPago: "efectivo", tickets: 9, netaCentavos: 90000 },
      { dia: "2026-12-01", propertyId: P1, formaPago: "plataforma", tickets: 2, netaCentavos: 8000 },
    ],
    plataformas: [],
    lotesImportados: 0,
  };

  it("suma por metodo y compara contra cierre y SoftRestaurant solo donde hay dato (null, nunca 0)", () => {
    const r = armarResumenCobros(base, "2026-12-01", "2026-12-02");
    expect(r.totales).toEqual({ pedidos: 4, cobradoCentavos: 45000, propinaCentavos: 1000, porMetodo: { efectivo: 30000, tarjeta: 10000, transferencia: 5000, sin_dato: 0 } });
    const d1 = r.dias.find((d) => d.dia === "2026-12-01")!;
    expect(d1).toMatchObject({ cobradoCentavos: 40000, cierreCentavos: 39000, diferenciaCierreCentavos: 1000, softrestaurantCentavos: 90000, diferenciaSrCentavos: -50000 });
    const d2 = r.dias.find((d) => d.dia === "2026-12-02")!;
    expect(d2).toMatchObject({ cierreCentavos: null, diferenciaCierreCentavos: null, softrestaurantCentavos: null, plataformasBrutoCentavos: null });
    expect(r.dias[0]!.dia).toBe("2026-12-02");
  });

  it("canales: sin liquidaciones usa SoftRestaurant «plataforma»; con liquidaciones, las liquidaciones; sin ninguna, null", () => {
    expect(armarResumenCobros(base, "a", "b").canales).toEqual({ directoCentavos: 45000, appsCentavos: 8000, appsFuente: "softrestaurant", pctApps: 15.1 });
    const conLiq = armarResumenCobros(
      { ...base, plataformas: [{ dia: "2026-12-01", propertyId: P1, plataforma: "rappi", filas: 3, brutoCentavos: 15000, comisionCentavos: 3000, ajustesCentavos: 0, netoCentavos: 12000 }] },
      "a",
      "b",
    );
    expect(conLiq.canales).toEqual({ directoCentavos: 45000, appsCentavos: 15000, appsFuente: "liquidaciones", pctApps: 25 });
    expect(conLiq.plataformas).toEqual([{ plataforma: "rappi", filas: 3, brutoCentavos: 15000, comisionCentavos: 3000, ajustesCentavos: 0, netoCentavos: 12000 }]);
    expect(armarResumenCobros({ ...base, softrestaurant: [] }, "a", "b").canales).toEqual({ directoCentavos: 45000, appsCentavos: null, appsFuente: null, pctApps: null });
  });
});

describe("PostgresCobrosRepository", () => {
  it("base SIN la 117: lecturas no disponibles, importacion null y la transaccion sigue utilizable", async () => {
    const falta = () => pgError("42883", "function restaurantes.cobros_leer(uuid, uuid[], date, date) does not exist");
    const s = new AbortAwareFakeSession([
      { match: /cobros_leer/, respond: falta },
      { match: /plataforma_liquidacion_lote/, respond: () => pgError("42P01", "relation does not exist") },
      { match: /plataforma_liquidacion_importar/, respond: falta },
      { match: /select 1 as despues/, respond: () => [{ despues: 1 }] },
    ]);
    const repo = new PostgresCobrosRepository(s);
    expect(await repo.leer("o", null, "2026-12-01", "2026-12-02")).toEqual({ disponible: false, valor: null });
    expect(await repo.listarLotes("o", null, 10)).toEqual({ disponible: false, valor: null });
    expect(await repo.importar({ organizationId: "o", propertyId: "p", plataforma: "rappi", archivoNombre: "a.csv", huella: "0".repeat(64), renglones: [] })).toBeNull();
    await expect(s.query("select 1 as despues")).resolves.toEqual({ rows: [{ despues: 1 }] });
  });

  it("42501 -> sin_acceso, 22023 -> invalido, otro error se repropaga", async () => {
    const sin = new PostgresCobrosRepository(new AbortAwareFakeSession([{ match: /cobros_leer/, respond: () => pgError("42501", "cfo: sin acceso") }]));
    await expect(sin.leer("o", null, "2026-12-01", "2026-12-02")).rejects.toMatchObject({ motivo: "sin_acceso" });
    const inv = new PostgresCobrosRepository(new AbortAwareFakeSession([{ match: /plataforma_liquidacion_importar/, respond: () => pgError("22023", "plataforma_liquidacion_importar: plataforma invalida") }]));
    const e = await inv.importar({ organizationId: "o", propertyId: "p", plataforma: "rappi", archivoNombre: "a.csv", huella: "0".repeat(64), renglones: [] }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CobrosRechazadoError);
    expect((e as CobrosRechazadoError).message).toBe("plataforma invalida");
    const otro = new PostgresCobrosRepository(new AbortAwareFakeSession([{ match: /cobros_leer/, respond: () => pgError("XX000", "falla interna") }]));
    await expect(otro.leer("o", null, "a", "b")).rejects.toThrow("falla interna");
  });
});

describe("leerCsv: archivos desmedidos", () => {
  it("un encabezado con miles de columnas se trata como archivo sin encabezado, sin compararlas", () => {
    const t0 = performance.now();
    const t = leerCsv(`${"fecha,".repeat(500_000)}\n1,2`);
    expect(t).toEqual({ encabezados: [], filas: [] });
    expect(sugerirMapeo(t.encabezados)).toEqual({});
    expect(mapearLiquidacion(t, {})).toMatchObject({ ok: false, motivo: "sin_encabezado" });
    expect(performance.now() - t0).toBeLessThan(1_500);
  });
});
