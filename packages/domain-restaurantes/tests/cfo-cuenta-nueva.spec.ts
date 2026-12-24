// Cuenta recién cargada: historial importado y WhatsApp sin conectar. Las estadísticas no deben inventar una caída, ni abrir en un periodo vacío, ni atribuirle al
// agente lo que vendió el personal; y la forma nueva de leer (juntas y una vez por rango) tiene que dar las mismas cifras.
import { describe, expect, it } from "vitest";
import { PostgresCfoRepository, consultaConjunta } from "../src/cfo/repositorio-postgres.ts";
import { InMemoryCfoRepository, type DatasetCfoMemoria } from "../src/cfo/repositorio-memoria.ts";
import { ServicioCfo, rangosEnvolventes, separarImportados, type ConsultaCfo } from "../src/cfo/servicio.ts";
import type { FilaAgenteDiario, FilaImportados, FilaVentasDiarias } from "../src/cfo/tipos.ts";
import { sumarDiasFecha } from "../src/cfo/util.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const ORG = "00000000-0000-4000-8000-0000000000b1";
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000a2";
const ULTIMA = "2026-12-06";
const SEMANA: ConsultaCfo = { desde: "2026-12-18", hasta: "2026-12-24", comparar: "periodo_anterior", granularidad: "dia" };

const venta = (propertyId: string, diaNegocio: string, x: Partial<FilaVentasDiarias> = {}): FilaVentasDiarias => ({
  propertyId, diaNegocio, canal: "domicilio", source: "whatsapp", paymentMethod: "efectivo", pedidos: 10, brutaCentavos: 200_000, descPromoCentavos: 0, descCompCentavos: 0, netaCentavos: 200_000,
  propinaCentavos: 0, cancelados: 0, canceladosCentavos: 0, noRecogidos: 0, noRecogidosCentavos: 0, reposiciones: 0, reposicionUnidades: 0, entregados: 0, entregaMinSuma: 0, entregaTarde: 0, ...x,
});
const conversacion = (propertyId: string, diaNegocio: string) => ({
  propertyId, diaNegocio, waConversacionesNuevas: 5, waConPedido: 3, waConHandoff: 0, waHandoffs: 0, vozLlamadas: 0, vozPedidoCreado: 0, vozEscalado: 0, vozAbandonado: 0, costoVozMicroUsd: 0,
  costoTelefoniaMicroUsd: 0, costoMetaMicroUsd: null, costoLlmMicroUsd: null, costoVozCentavos: null, costoTelefoniaCentavos: null, costoMetaCentavos: null, costoLlmCentavos: null, metaEventos: 0, mxnPorUsd: null,
}) as FilaAgenteDiario;
const dias = (desde: string, n: number): string[] => Array.from({ length: n }, (_, i) => sumarDiasFecha(desde, i));
/** 40 días de historial hasta el 6 de diciembre en las dos sucursales. */
const HISTORIAL = dias("2026-10-28", 40).flatMap((d) => [venta(A, d), venta(B, d)]);
const IMPORTADOS: FilaImportados[] = HISTORIAL.map((f) => ({ propertyId: f.propertyId, diaNegocio: f.diaNegocio, canal: f.canal, paymentMethod: f.paymentMethod, pedidos: f.pedidos, netaCentavos: f.netaCentavos }));

function servicio(dataset: Partial<DatasetCfoMemoria>, ultimo = ULTIMA) {
  const repo = new InMemoryCfoRepository({
    sucursales: [A, B],
    dataset: { cobertura: [A, B].map((propertyId) => ({ propertyId, primerDia: "2026-10-28", ultimoDia: ultimo, zona: "America/Merida", corte: "00:00:00" })), ...dataset },
  });
  const s = new ServicioCfo({
    repo, organizationId: "org", alcance: { propertyIds: [A, B], todas: true, organizacionCompleta: true }, propertyIdsSql: null,
    sucursales: [{ propertyId: A, nombre: "Centro", slug: "centro" }, { propertyId: B, nombre: "Norte", slug: "norte" }], ahora: new Date("2026-12-24T20:00:00Z"),
  });
  return { repo, s };
}
const ventasNetas = (r: Awaited<ReturnType<ServicioCfo["resumen"]>>) => r.kpis.total.kpis.find((k) => k.id === "ventas_netas")!;

describe("sin ventas nuevas no hay caída", () => {
  it.each([["con sesión de usuario (se sabe qué se importó)", IMPORTADOS], ["en la sesión de sistema del aviso diario (no se sabe)", null]])("%s: ni alerta, ni «-100 %%»; se dice la última venta", async (_n, pedidosImportados) => {
    const r = await servicio({ ventasDiarias: HISTORIAL, pedidosImportados }).s.resumen({ ...SEMANA, desde: "2026-12-05", hasta: "2026-12-11" });
    expect(r.hallazgos.map((h) => h.tipo)).toEqual([]);
    expect(ventasNetas(r).base).toBeNull();
    expect(ventasNetas(r).variacion.valor).toBeNull();
    expect(r.sinVentasNuevas).toEqual({ ultimaVenta: ULTIMA });
  });

  it("una cuenta viva que deja de vender SÍ se alerta: hubo conversaciones en las semanas previas", async () => {
    const r = await servicio({ ventasDiarias: HISTORIAL, pedidosImportados: null, agenteDiario: dias("2026-10-28", 40).flatMap((d) => [conversacion(A, d), conversacion(B, d)]) }).s.resumen({ ...SEMANA, desde: "2026-12-07", hasta: "2026-12-13" });
    expect(r.hallazgos.filter((h) => h.tipo === "caida_ventas").map((h) => h.propertyId).sort()).toEqual([A, B]);
    expect(ventasNetas(r).variacion.valor).toBe(-100);
    expect(r.sinVentasNuevas).toBeNull();
  });

  it("si una sucursal ya vende y la otra no, solo la muerta queda fuera de la comparación", async () => {
    const nuevas = dias("2026-12-07", 7).map((d) => venta(A, d, { source: "mostrador", pedidos: 1, brutaCentavos: 1_000, netaCentavos: 1_000 }));
    const { s } = servicio({ ventasDiarias: [...HISTORIAL, ...nuevas], pedidosImportados: IMPORTADOS, cobertura: [{ propertyId: A, primerDia: "2026-10-28", ultimoDia: "2026-12-13", zona: "America/Merida", corte: "00:00:00" }, { propertyId: B, primerDia: "2026-10-28", ultimoDia: ULTIMA, zona: "America/Merida", corte: "00:00:00" }] });
    const r = await s.resumen({ ...SEMANA, desde: "2026-12-07", hasta: "2026-12-13" });
    expect(r.hallazgos.filter((h) => h.tipo === "caida_ventas").map((h) => h.propertyId)).toEqual([A]);
    expect(r.sinVentasNuevas).toBeNull();
  });
});

describe("periodo por omisión vacío", () => {
  it("con `ultimoConDatos` responde con el último periodo del mismo largo que sí tiene ventas y dice cuál se pidió", async () => {
    const r = await servicio({ ventasDiarias: HISTORIAL, pedidosImportados: IMPORTADOS }).s.resumen({ ...SEMANA, ultimoConDatos: true });
    expect([r.periodo.desde, r.periodo.hasta]).toEqual(["2026-11-30", ULTIMA]);
    expect(r.periodoPedido).toEqual({ desde: SEMANA.desde, hasta: SEMANA.hasta });
    expect(r.kpis.total.sumas.pedidos).toBe(140);
  });
  it("lo que elige la persona no se cambia, y un periodo con ventas tampoco", async () => {
    const elegido = await servicio({ ventasDiarias: HISTORIAL }).s.resumen(SEMANA);
    expect([elegido.periodo.desde, elegido.periodoPedido]).toEqual([SEMANA.desde, null]);
    const conVentas = await servicio({ ventasDiarias: HISTORIAL }).s.resumen({ ...SEMANA, desde: "2026-12-06", hasta: "2026-12-12", ultimoConDatos: true });
    expect([conVentas.periodo.desde, conVentas.periodoPedido]).toEqual(["2026-12-06", null]);
  });
});

describe("el historial importado no es venta del agente", () => {
  it("cuenta en las ventas, no en las del agente, y el titular no lo presume", async () => {
    const r = await servicio({ ventasDiarias: HISTORIAL, pedidosImportados: IMPORTADOS }).s.resumen({ ...SEMANA, desde: "2026-11-30", hasta: ULTIMA });
    expect(r.kpis.total.sumas).toMatchObject({ pedidos: 140, netaCentavos: 2_800_000, pedidosAgente: 0, netaAgenteCentavos: 0, pedidosOtrosOrigenes: 140 });
    expect(r.titular.etiqueta).toBe("Ventas registradas");
    expect(r.narrativa.texto).not.toContain("el agente vendió");
  });
  it("separarImportados reparte un día mezclado sin cambiar ningún total", () => {
    const mezcla = venta(A, "2026-12-01", { brutaCentavos: 210_000, descPromoCentavos: 10_000, cancelados: 1 });
    const out = separarImportados([mezcla, venta(B, "2026-12-01", { source: "voice" })], [{ propertyId: A, diaNegocio: "2026-12-01", canal: "domicilio", paymentMethod: "efectivo", pedidos: 4, netaCentavos: 80_000 }]);
    expect(out.map((f) => [f.source, f.pedidos, f.netaCentavos])).toEqual([["whatsapp", 6, 120_000], ["importado", 4, 80_000], ["voice", 10, 200_000]]);
    for (const k of ["pedidos", "brutaCentavos", "descPromoCentavos", "netaCentavos", "cancelados"] as const) expect(out.slice(0, 2).reduce((s, f) => s + f[k], 0), k).toBe(mezcla[k]);
  });
});

describe("leer una vez y todo junto", () => {
  it("rangosEnvolventes une lo que se enciman o se tocan y respeta el tope de 400 días", () => {
    expect(rangosEnvolventes([{ desde: "2026-12-18", hasta: "2026-12-24" }, { desde: "2026-12-11", hasta: "2026-12-17" }, { desde: "2026-11-20", hasta: "2026-12-17" }])).toEqual([{ desde: "2026-11-20", hasta: "2026-12-24" }]);
    expect(rangosEnvolventes([{ desde: "2026-12-18", hasta: "2026-12-24" }, { desde: "2025-12-18", hasta: "2025-12-24" }])).toHaveLength(2);
    expect(rangosEnvolventes([{ desde: "2025-12-25", hasta: "2026-12-24" }, { desde: "2024-12-25", hasta: "2025-12-24" }])).toHaveLength(2);
  });
  it("las cifras de cada rango repartido son las de leerlo solo", async () => {
    const irregular = HISTORIAL.map((f, i) => venta(f.propertyId, f.diaNegocio, { pedidos: 1 + (i % 7), netaCentavos: 10_000 + i * 37, brutaCentavos: 10_000 + i * 37 }));
    const q: ConsultaCfo = { ...SEMANA, desde: "2026-11-30", hasta: ULTIMA };
    const { repo, s } = servicio({ ventasDiarias: irregular });
    const r = await s.resumen(q);
    const suma = (desde: string, hasta: string) => irregular.filter((f) => f.diaNegocio >= desde && f.diaNegocio <= hasta).reduce((n, f) => n + f.netaCentavos, 0);
    expect(ventasNetas(r).valor.valor).toBe(suma(q.desde, q.hasta));
    expect(ventasNetas(r).base).toBe(suma("2026-11-23", "2026-11-29"));
    expect(repo.llamadas.get("ventasDiarias")).toBe(1);
    expect(repo.llamadas.get("agenteDiario")).toBe(1);
  });

  const P = { organizationId: ORG, propertyIds: [A] };
  const fila = { property_id: A, primer_dia: "2026-10-28", ultimo_dia: ULTIMA, zona: "America/Merida", corte: "00:00:00" };
  it("consultaConjunta recorre los parámetros sin mezclarlos", () => {
    const { sql, params } = consultaConjunta([{ sql: "select * from a($1, $2);", params: ["x", 1] }, { sql: "select * from b($1::uuid, $2);", params: ["y", 2] }]);
    expect(params).toEqual(["x", 1, "y", 2]);
    expect(sql).toContain("from (select * from a($1, $2)) q) as r0");
    expect(sql).toContain("from (select * from b($3::uuid, $4)) q) as r1");
  });
  it("dos lecturas pedidas a la vez salen en una consulta con un SAVEPOINT", async () => {
    const s = new AbortAwareFakeSession([{ match: /as r1/, respond: () => [{ r0: [fila], r1: [] }] }]);
    const repo = new PostgresCfoRepository(s);
    const [cob, sr] = await Promise.all([repo.cobertura(P), repo.srCobertura(P)]);
    expect([cob.filas[0]?.ultimoDia, sr.disponible, sr.filas]).toEqual([ULTIMA, true, []]);
    expect(s.calls.filter((c) => c.startsWith("savepoint"))).toHaveLength(1);
  });
  it("si a la base le falta una función, solo se apaga esa lectura", async () => {
    const falta = Object.assign(new Error("no existe"), { code: "42883" });
    const s = new AbortAwareFakeSession([
      { match: /as r1/, respond: () => falta },
      { match: /cfo_cobertura/, respond: () => [fila] },
      { match: /sr_cobertura/, respond: () => falta },
    ]);
    const repo = new PostgresCfoRepository(s);
    const [cob, sr] = await Promise.all([repo.cobertura(P), repo.srCobertura(P)]);
    expect([cob.disponible, cob.filas.length, sr.disponible]).toEqual([true, 1, false]);
  });
  it("si la base corta por tiempo no se repiten las lecturas una por una", async () => {
    const s = new AbortAwareFakeSession([{ match: /as r1/, respond: () => Object.assign(new Error("tiempo"), { code: "57014" }) }]);
    const repo = new PostgresCfoRepository(s);
    const r = await Promise.allSettled([repo.cobertura(P), repo.srCobertura(P)]);
    expect(r.map((x) => x.status)).toEqual(["rejected", "rejected"]);
    expect(s.calls.filter((c) => c.startsWith("savepoint"))).toHaveLength(1);
  });
  it("el historial importado en la sesión de sistema es «no se sabe», no «no hay»", async () => {
    const pedir = (visible: boolean) => new PostgresCfoRepository(new AbortAwareFakeSession([{ match: /importacion_historica/, respond: () => [{ visible, property_id: null }] }])).pedidosImportados(P, { desde: ULTIMA, hasta: ULTIMA }, []);
    expect(await pedir(false)).toEqual({ disponible: false, filas: [] });
    expect(await pedir(true)).toEqual({ disponible: true, filas: [] });
  });
});
