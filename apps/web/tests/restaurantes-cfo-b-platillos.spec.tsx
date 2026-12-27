// @vitest-environment jsdom
//
// <CfoPlatillos /> y <MatrizDispersion />: ranking por unidades o ingreso, mix por categoría, matriz con cuadrantes «sin margen», canasta con soporte y lift,
// efecto de promociones rotulado «estimado», agotados de hoy con la venta en riesgo (reloj fijo) y estados. Datos SINTÉTICOS.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductosVista } from "@atiende/domain-restaurantes/cfo";
import { CfoPlatillos, rankingsDe } from "../src/verticals/restaurantes/cfo/CfoPlatillos.tsx";
import { crearApiCfo, respuestaBase } from "./test-utils/cfo-api-simulada.ts";
import { bancoCfoB } from "./test-utils/cfo-b-banco.tsx";
import { click } from "./test-utils/render.tsx";

const b = bancoCfoB();
const listo = () => b.esperar(() => b.q("[data-testid=cfo-platillos] [data-testid=chart-card]") !== null, "platillos pintados");

// El CI corre a cualquier hora: «hoy» es un miércoles 12:00 de Mérida (18:00 UTC).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-30T18:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("<CfoPlatillos />", () => {
  it("trae ranking, mix por categoría, matriz, canasta, ticket por número de productos, promociones y agotados", async () => {
    await b.pintar(CfoPlatillos, crearApiCfo());
    await listo();
    const titulos = b.qa("[data-testid=chart-card] h3").map((h) => h.textContent);
    expect(titulos).toEqual(["Qué platillos te convienen", "Lo que se vende", "Ingreso por categoría", "Ticket según cuántos platillos lleva"]);
    expect(b.qa("[data-testid=plegado] > h3 > button").map((x) => x.textContent)).toEqual(["Agotados hoy1", "Lo que se pide junto0", "Efecto de las promociones"]);
    expect(b.q("[data-testid=matriz-dispersion] svg")!.getAttribute("aria-label")).toMatch(/Estrella: .*Taco al pastor/);
    expect(b.q("[data-testid=platillos-sin-margen]")!.textContent).toContain("falta capturar su costo");
    expect(b.q("[data-testid=matriz-sin-margen]")!.textContent).toContain("la mitad de tus platillos");
  });

  it("el conmutador cambia el ranking de unidades a ingreso", async () => {
    const base = await respuestaBase<ProductosVista>("/productos");
    await b.pintar(CfoPlatillos, crearApiCfo());
    await listo();
    const porUnidades = rankingsDe(base.matriz, "unidades").top.map((p) => p.nombre);
    const porIngreso = rankingsDe(base.matriz, "ingreso").top.map((p) => p.nombre);
    expect(b.q("[data-testid=ranking-top]")!.textContent).toContain(porUnidades[0]!);
    const radio = b.q("input[name=cfo-platillos-metrica][value=ingreso]") as HTMLInputElement;
    click(radio);
    await b.esperar(() => b.texto().includes("Ordenados por ingreso"), "ranking por ingreso");
    expect(b.q("[data-testid=ranking-top]")!.textContent).toContain(porIngreso[0]!);
  });

  it("elegir un platillo en la lista lo resalta en la matriz con su ficha, y al revés; tocarlo otra vez lo suelta", async () => {
    await b.pintar(CfoPlatillos, crearApiCfo());
    await listo();
    expect(b.q("[data-testid=ficha-punto]")).toBeNull();
    const boton = () => b.qa("[data-testid=ranking-top] button").find((x) => x.textContent!.includes("Agua fresca")) as HTMLButtonElement;
    click(boton());
    expect(boton().getAttribute("aria-pressed")).toBe("true");
    expect(b.q("[data-testid=ficha-punto]")!.textContent).toContain("Agua fresca 1 L553 · $33,180");
    const punto = b.qa("[data-testid=matriz-punto]").find((g) => g.textContent!.includes("Taco al pastor"))!;
    act(() => void punto.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(b.q("[data-testid=ficha-punto]")!.textContent).toContain("Taco al pastor");
    act(() => void punto.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(b.q("[data-testid=ficha-punto]")).toBeNull();
  });

  it("rankingsDe: top y bottom completos desde la matriz, sin empates ambiguos", () => {
    const m = [
      { productoRef: "a", nombre: "A", unidades: 10, ingresoCentavos: 100, cuadrante: "estrella" as const },
      { productoRef: "b", nombre: "B", unidades: 10, ingresoCentavos: 900, cuadrante: "estrella" as const },
      { productoRef: "c", nombre: "C", unidades: 1, ingresoCentavos: 50, cuadrante: "revisar" as const },
      { productoRef: "d", nombre: "D", unidades: 0, ingresoCentavos: 0, cuadrante: "revisar" as const },
    ];
    expect(rankingsDe(m, "unidades").top.map((p) => p.productoRef)).toEqual(["a", "b", "c"]);
    expect(rankingsDe(m, "ingreso").top.map((p) => p.productoRef)).toEqual(["b", "a", "c"]);
    expect(rankingsDe(m, "unidades").bottom.map((p) => p.productoRef)).toEqual(["c", "b", "a"]);
    expect(rankingsDe(m, "ingreso").top[0]!.participacionIngresoPct).toBe(85.7);
  });

  it("la canasta explica «Veces lo esperado»; sin días comparables el efecto de promociones lo dice", async () => {
    const base = await respuestaBase<ProductosVista>("/productos");
    // La fixture no trae pares por encima de lo esperado: se dice, sin tabla de «1.0».
    await b.pintar(CfoPlatillos, crearApiCfo());
    await listo();
    expect(b.q("[data-testid=canasta-sin-pares]")!.textContent).toBe("Ningún par se pide más de lo esperado.");
    b.desmontar();
    const canasta0 = base.canasta.map((p, i) => ({ ...p, lift: i === 0 ? 1.6 : 1.04 }));
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 200, cuerpo: { ...base, canasta: canasta0 } } }));
    await listo();
    expect(b.qa("table[aria-label='Pares de platillos más frecuentes'] tbody tr")).toHaveLength(1); // 1.04 se redondea a 1.0
    const canasta = b.q("table[aria-label='Pares de platillos más frecuentes']")!;
    expect([...canasta.querySelectorAll("thead th")].map((t) => t.textContent?.trim())).toEqual(["Platillos", "Sucursal", "Pedidos juntos", "% de los pedidos", "Veces lo esperado"]);
    expect(b.texto()).toContain("Más de 1 en «Veces lo esperado»");
    // Sin un solo platillo comparable no se pinta una tabla de guiones: se dice.
    expect(b.q("table[aria-label='Efecto de las promociones por platillo']")).toBeNull();
    expect(b.q("[data-testid=promos-sin-comparar]")!.textContent).toContain("Aún no hay días con y sin promoción");
  });

  it("agotados de hoy: lista el agotado, suma la venta en riesgo y dice que es estimado", async () => {
    await b.pintar(CfoPlatillos, crearApiCfo());
    await listo();
    const tabla = b.q("table[aria-label='Platillos agotados hoy']")!;
    expect(tabla.textContent).toContain("Flan");
    expect(tabla.textContent).toContain("Sin fecha de regreso");
    expect(b.q("[data-testid=aviso-agotados]")!.textContent).toMatch(/^1 platillo agotado: Flan\. Venta en riesgo por día: \$\d+ \(estimado\)\.$/);
  });

  it("un agotado programado cuya fecha ya pasó no cuenta como agotado hoy", async () => {
    const base = await respuestaBase<ProductosVista>("/productos");
    const pasado = { ...base, agotados: base.agotados.map((a) => ({ ...a, disponible: true, agotadoHasta: "2026-09-29T12:00:00.000Z" })) };
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 200, cuerpo: pasado } }));
    await listo();
    expect(b.texto()).toContain("Nada agotado hoy");
  });

  it("vista «Por sucursal»: ranking de cada sucursal", async () => {
    await b.pintar(CfoPlatillos, crearApiCfo(), { filtros: { vista: "sucursal" } });
    await listo();
    expect(b.qa("[data-testid=platillos-por-sucursal] h4").length).toBe(7);
  });

  it("matriz sin puntos: aviso honesto, no un lienzo vacío", async () => {
    const base = await respuestaBase<ProductosVista>("/productos");
    const sinMatriz = { ...base, matriz: [], agotados: [{ ...base.agotados[0]! }] };
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 200, cuerpo: sinMatriz } }));
    await listo();
    expect(b.q("[data-testid=matriz-dispersion] svg")).toBeNull();
    expect(b.texto()).toContain("Sin ventas por platillo en este periodo");
  });

  it("sin ventas de platillos: estado vacío", async () => {
    const base = await respuestaBase<ProductosVista>("/productos");
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 200, cuerpo: { ...base, matriz: [], agotados: [], canasta: [], mixCategoria: [], efectoPromocion: [], ticketPorNumeroProductos: [] } } }));
    await b.esperar(() => b.texto().includes("Sin ventas de platillos"), "vacío");
  });

  it("estados: 403, base sin migrar, disponible:false y error con reintento", async () => {
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 403 } }));
    await b.esperar(() => b.texto().includes("Tu rol no tiene acceso a Estadísticas"), "403");
    b.desmontar();
    const base = await respuestaBase<ProductosVista>("/productos");
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 200, cuerpo: { ...base, disponible: false } } }));
    await b.esperar(() => b.texto().includes("Las estadísticas aún no están disponibles"), "no disponible");
    b.desmontar();
    await b.pintar(CfoPlatillos, crearApiCfo({ "GET /productos": { status: 500, cuerpo: { message: "Falló platillos." } } }));
    await b.esperar(() => b.texto().includes("Falló platillos."), "500");
    expect(b.boton("Reintentar")).toBeDefined();
  });

  it("el rango de fechas viaja al API", async () => {
    const api = crearApiCfo();
    await b.pintar(CfoPlatillos, api);
    await listo();
    const peticion = api.peticiones("GET", "/productos")[0]!;
    expect(peticion.consulta.get("desde")).toBe("2026-09-21");
    expect(peticion.consulta.get("hasta")).toBe("2026-09-27");
  });
});
