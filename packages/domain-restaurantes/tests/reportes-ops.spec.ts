// Indicadores de operacion (migracion 116): calculo puro honesto (sin denominador no hay porcentaje), periodos y metas; y el adaptador Postgres
// contra la base sin migrar (SAVEPOINT -> «no disponible», la transaccion sigue sana) y los rechazos de la base.
import { describe, expect, it } from "vitest";
import { CONTEOS_VACIOS, PostgresReportesOpsRepository, ReportesOpsRechazadoError, calcularIndicadores, errorDePeriodo, periodoAnterior, validarMetasOperacion } from "../src/index.ts";
import type { ConteosOperacion } from "../src/index.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const conteos = (p: Partial<ConteosOperacion>): ConteosOperacion => ({ ...CONTEOS_VACIOS, ...p });
const errPg = (code: string, mensaje = `pg ${code}`) => Object.assign(new Error(mensaje), { code });
const sinFuncion = (nombre: string) => errPg("42883", `function restaurantes.${nombre}(uuid) does not exist`);

describe("calcularIndicadores", () => {
  it("calcula cancelacion, queja y demora con su denominador propio, el periodo anterior y la meta", () => {
    const r = calcularIndicadores(
      conteos({ pedidos: 10, cancelados: 2, canceladosSinProducto: 1, entregados: 8, entregadosConQueja: 2, entregadosConPromesa: 4, entregadosTarde: 1, preparacionMuestras: 3, preparacionMinPromedio: 18.5 }),
      conteos({ pedidos: 5, cancelados: 1, entregados: 4, entregadosConQueja: 0, entregadosConPromesa: 0 }),
      { metaCancelacionPct: 15, metaQuejaPct: 20, metaDemoraPct: null },
    );
    const [cancel, queja, demora] = r.indicadores;
    expect(cancel).toMatchObject({ clave: "cancelacion", valor: 0.2, numerador: 2, denominador: 10, anterior: 0.2, meta: 15, cumpleMeta: false });
    expect(queja).toMatchObject({ clave: "queja", valor: 0.25, anterior: 0, meta: 20, cumpleMeta: false });
    expect(demora).toMatchObject({ clave: "demora", valor: 0.25, anterior: null, meta: null, cumpleMeta: null });
    expect(r.canceladosSinProducto).toBe(1);
    expect(r.preparacion).toEqual({ minutos: 18.5, anterior: null, muestras: 3 });
  });

  it("sin denominador es «sin dato» (null), nunca 0 %", () => {
    const r = calcularIndicadores(CONTEOS_VACIOS, CONTEOS_VACIOS, null);
    for (const i of r.indicadores) expect(i).toMatchObject({ valor: null, anterior: null, cumpleMeta: null });
  });

  it("igualar la meta cuenta como cumplida", () => {
    const r = calcularIndicadores(conteos({ pedidos: 20, cancelados: 1 }), CONTEOS_VACIOS, { metaCancelacionPct: 5, metaQuejaPct: null, metaDemoraPct: null });
    expect(r.indicadores[0]?.cumpleMeta).toBe(true);
  });
});

describe("periodos", () => {
  it("el periodo anterior tiene la misma duracion y termina el dia previo", () => {
    expect(periodoAnterior("2026-12-08", "2026-12-14")).toEqual({ desde: "2026-12-01", hasta: "2026-12-07" });
    expect(periodoAnterior("2026-03-01", "2026-03-01")).toEqual({ desde: "2026-02-28", hasta: "2026-02-28" });
  });

  it("rechaza fechas invalidas, invertidas o de mas de 367 dias", () => {
    expect(errorDePeriodo("2026-12-01", "2026-12-14")).toBeNull();
    expect(errorDePeriodo("2026-02-30", "2026-03-01")).not.toBeNull();
    expect(errorDePeriodo("2026-12-14", "2026-12-01")).not.toBeNull();
    expect(errorDePeriodo("2025-01-01", "2026-12-14")).not.toBeNull();
    expect(errorDePeriodo("14/12/2026", "2026-12-14")).not.toBeNull();
  });
});

describe("validarMetasOperacion", () => {
  it("acepta 0-100 con un decimal y null", () => {
    expect(validarMetasOperacion({ metaCancelacionPct: 5.5, metaQuejaPct: null, metaDemoraPct: 100 })).toEqual({ metaCancelacionPct: 5.5, metaQuejaPct: null, metaDemoraPct: 100 });
    expect(validarMetasOperacion({ metaCancelacionPct: 1.1, metaQuejaPct: 0, metaDemoraPct: 0.3 }).metaCancelacionPct).toBe(1.1);
  });

  it("rechaza fuera de rango, dos decimales, texto, claves extra o faltantes", () => {
    for (const malo of [
      { metaCancelacionPct: 101, metaQuejaPct: null, metaDemoraPct: null },
      { metaCancelacionPct: -1, metaQuejaPct: null, metaDemoraPct: null },
      { metaCancelacionPct: 5.25, metaQuejaPct: null, metaDemoraPct: null },
      { metaCancelacionPct: "5", metaQuejaPct: null, metaDemoraPct: null },
      { metaCancelacionPct: 5, metaQuejaPct: null, metaDemoraPct: null, extra: 1 },
      { metaCancelacionPct: 5, metaQuejaPct: null },
      null,
      [],
    ]) {
      expect(() => validarMetasOperacion(malo)).toThrow();
    }
  });
});

describe("PostgresReportesOpsRepository", () => {
  it("base sin la 116: cada lectura responde no disponible y la transaccion sigue sana (SAVEPOINT)", async () => {
    const session = new AbortAwareFakeSession([
      { match: /ops_indicadores/, respond: () => sinFuncion("ops_indicadores") },
      { match: /meta_cancelacion_pct as c, meta_queja_pct as q, meta_demora_pct as d from/, respond: () => errPg("42703") },
      { match: /ops_solicitudes/, respond: () => sinFuncion("ops_solicitudes") },
      { match: /ops_catalogo_matriz/, respond: () => sinFuncion("ops_catalogo_matriz") },
      { match: /select 1/, respond: () => [] },
    ]);
    const repo = new PostgresReportesOpsRepository(session);
    expect(await repo.indicadores("org", null, "2026-12-01", "2026-12-07")).toEqual({ disponible: false, valor: null });
    expect(await repo.leerMetas("org")).toEqual({ disponible: false, valor: null });
    expect(await repo.solicitudes("org", { tipo: null, desde: null, hasta: null, limite: 50 })).toEqual({ disponible: false, valor: null });
    expect(await repo.matriz("org")).toEqual({ disponible: false, valor: null });
    await expect(session.query("select 1")).resolves.toBeDefined();
  });

  it("42501 y 22023 de la base se traducen a ReportesOpsRechazadoError", async () => {
    const session = new AbortAwareFakeSession([
      { match: /ops_indicadores/, respond: () => errPg("42501") },
      { match: /ops_solicitudes/, respond: () => errPg("22023") },
    ]);
    const repo = new PostgresReportesOpsRepository(session);
    await expect(repo.indicadores("org", ["p"], "2026-12-01", "2026-12-07")).rejects.toMatchObject({ motivo: "sin_acceso" });
    await expect(repo.solicitudes("org", { tipo: null, desde: null, hasta: null, limite: 50 })).rejects.toBeInstanceOf(ReportesOpsRechazadoError);
  });

  it("mapea los conteos y la matriz de la base", async () => {
    const session = new AbortAwareFakeSession([
      { match: /ops_indicadores/, respond: () => [{ r: { pedidos: 7, cancelados: 3, cancelados_sin_producto: 1, preparacion_min_promedio: "20.5", zona_horaria: "America/Merida" } }] },
      { match: /ops_catalogo_matriz/, respond: () => [{ m: { sucursales: [{ id: "s1", nombre: "Centro" }], productos: [{ id: "p1", nombre: "Taco", categoria: null, precio_base: "25.00" }], celdas: [{ producto_id: "p1", sucursal_id: "s1", precio: "27.50", disponible: false, agotado_hasta: "2026-12-15" }] } }] },
    ]);
    const repo = new PostgresReportesOpsRepository(session);
    const ind = await repo.indicadores("org", null, "2026-12-01", "2026-12-07");
    expect(ind.valor).toMatchObject({ pedidos: 7, cancelados: 3, canceladosSinProducto: 1, entregados: 0, preparacionMinPromedio: 20.5, zonaHoraria: "America/Merida" });
    const m = await repo.matriz("org");
    expect(m.valor?.celdas[0]).toEqual({ productoId: "p1", sucursalId: "s1", precio: 27.5, disponible: false, agotadoHasta: "2026-12-15" });
    expect(m.valor?.productos[0]?.precioBase).toBe(25);
  });
});
