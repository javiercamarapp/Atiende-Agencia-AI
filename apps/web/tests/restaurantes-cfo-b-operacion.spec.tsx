// @vitest-environment jsdom
//
// <CfoOperacion />: tiempos de entrega con «p90 del conjunto, no suma», repartidores, embudo del agente, escalaciones por hora y costo del agente con
// «Meta: no medido» (nunca $0) y la IA de texto «No asignado». Datos SINTÉTICOS.
import { describe, expect, it, vi } from "vitest";
import type { OperacionVista } from "@atiende/domain-restaurantes/cfo";
import { CfoOperacion } from "../src/verticals/restaurantes/cfo/CfoOperacion.tsx";
import { crearApiCfo, respuestaBase } from "./test-utils/cfo-api-simulada.ts";
import { bancoCfoB } from "./test-utils/cfo-b-banco.tsx";
import { click } from "./test-utils/render.tsx";

const b = bancoCfoB();
const listo = () => b.esperar(() => b.q("[data-testid=cfo-operacion] [data-testid=chart-card]") !== null, "operación pintada");

describe("<CfoOperacion />", () => {
  it("trae entregas, entregas por hora, repartidores, embudo, escalaciones y costo del agente", async () => {
    await b.pintar(CfoOperacion, crearApiCfo());
    await listo();
    expect(b.qa("[data-testid=chart-card] h3.sec-t").map((h) => h.textContent)).toEqual(["Tiempo de entrega por sucursal", "Cuánto cierra el agente", "Entregas tarde por hora", "Costo del agente"]);
    for (const x of ["Repartidores", "Conversaciones que pasaron a una persona", "Cierre del agente por sucursal"]) expect(b.qa("[data-testid=plegado] button[aria-expanded=false]").some((p) => p.textContent!.startsWith(x)), x).toBe(true);
    expect(b.q("[data-testid=embudo-agente]")!.textContent).toMatch(/122 de 406 conversaciones de WhatsApp terminaron en pedido/);
    expect(b.q("[data-testid=embudo-agente]")!.textContent).toMatch(/715 de 1,309 llamadas terminaron en pedido/);
    // Las tres partes de voz son el total; en WhatsApp solo se parte en con y sin pedido, porque pasar a una persona puede traslaparse.
    expect(b.qa("[data-testid=barra-partes]").map((x) => x.querySelectorAll("[data-testid=parte-tramo]").length)).toEqual([2, 3]);
    expect(b.q("[data-testid=embudo-agente]")!.textContent).toContain("18 pasaron a una persona, con o sin pedido.");
  });

  it("si hay llamadas sin resultado las partes no suman: sin barra, quedan escritas", async () => {
    const base = await respuestaBase<OperacionVista>("/operacion");
    const t = base.embudo.total;
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 200, cuerpo: { ...base, embudo: { ...base.embudo, total: { ...t, voz: { ...t.voz, llamadas: t.voz.llamadas + 5 } } } } } }));
    await listo();
    expect(b.qa("[data-testid=barra-partes]")).toHaveLength(1);
    expect(b.q("[data-testid=embudo-agente]")!.textContent).toContain("715 con pedido · 135 pasaron a una persona · 459 colgaron");
  });

  it("el renglón del conjunto se rotula «Todas» y trae 9 de cada 10", async () => {
    await b.pintar(CfoOperacion, crearApiCfo());
    await listo();
    const filas = b.qa("[data-testid=fila-eje]");
    expect(filas).toHaveLength(8);
    expect(filas.at(-1)!.textContent).toMatch(/^Todas\d+ a 58 min/);
    expect(b.texto()).not.toContain("p90");
    for (const s of filas.slice(0, -1)) expect(s.textContent).not.toContain("Todas");
    // Sin entregas no hay tramo aunque llegue una mediana; el acento va solo en la que más se retrasa.
    const galerias = filas.find((f) => f.textContent!.startsWith("Galerías"))!;
    expect(galerias.textContent).toContain("Sin entregas");
    expect(galerias.querySelector("[data-testid=eje-tramo]")).toBeNull();
    expect(b.qa("[data-testid=eje-tramo][data-tono=acento]")).toHaveLength(1);
    expect(b.q("[data-testid=entregas-titular]")!.textContent).toContain("Altabrisa");
  });

  it("Meta sin eventos dice «No medido» y «Meta: no medido», nunca $0; la IA de texto va como «No asignado»", async () => {
    await b.pintar(CfoOperacion, crearApiCfo());
    await listo();
    const costo = b.q("[data-testid=costo-agente]")!;
    const meta = b.qa("[data-testid=costo-agente] li").find((c) => c.textContent?.includes("Mensajes de WhatsApp"))!;
    expect(meta.textContent).toContain("Sin dato");
    expect(meta.textContent).toContain("Sin cobros de Meta registrados");
    expect(meta.textContent).not.toContain("$0");
    expect(costo.textContent).toContain("IA de texto");
  });

  it("con Meta medido se muestra el monto y no el aviso", async () => {
    const base = await respuestaBase<OperacionVista>("/operacion");
    const cuerpo = { ...base, costoAgente: { ...base.costoAgente, total: { ...base.costoAgente.total, meta: { valor: 12_345, confianza: "medido", fuente: "x" } } } };
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 200, cuerpo } }));
    await listo();
    const meta = b.qa("[data-testid=costo-agente] li").find((c) => c.textContent?.includes("Mensajes de WhatsApp"))!;
    expect(meta.textContent).toContain("$123.45");
    expect(meta.textContent).not.toContain("Sin cobros");
  });

  it("sin organización completa (admin acotado) la tarjeta «IA de texto · No asignado» no se muestra; con ella, sí", async () => {
    const base = await respuestaBase<OperacionVista>("/operacion");
    const acotado = { ...base, alcance: { ...base.alcance, organizacionCompleta: false }, costoAgente: { ...base.costoAgente, noAsignado: null } };
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 200, cuerpo: acotado } }));
    await listo();
    expect(b.q("[data-testid=costo-agente]")!.textContent).not.toContain("IA de texto");
    expect(b.q("[data-testid=costo-agente]")!.textContent).toContain("Voz");
    b.desmontar();
    await b.pintar(CfoOperacion, crearApiCfo());
    await listo();
    expect(b.q("[data-testid=costo-agente]")!.textContent).toContain("IA de texto");
  });

  it("repartidores: por nombre del personal, con entregas, tiempo, tarde e incidencias", async () => {
    await b.pintar(CfoOperacion, crearApiCfo());
    await listo();
    const tabla = b.q("table[aria-label='Repartidores']")!;
    expect([...tabla.querySelectorAll("thead th")].map((t) => t.textContent?.trim())).toEqual(["Repartidor", "Sucursal", "Entregas", "Tiempo promedio", "Llegó tarde", "Incidencias"]);
    expect(tabla.textContent).toContain("Repartidor SINTÉTICO");
  });

  it("el botón de entregas tardías abre la lista de pedidos con ese filtro", async () => {
    const abrir = vi.fn();
    await b.pintar(CfoOperacion, crearApiCfo(), { abrirPedidos: abrir });
    await listo();
    click(b.boton("Ver entregas tardías"));
    expect(abrir).toHaveBeenCalledWith({ entrega_tarde: true });
  });

  it("sin operación: estado vacío honesto", async () => {
    const base = await respuestaBase<OperacionVista>("/operacion");
    const cero = { ...base, entregas: base.entregas.map((e) => ({ ...e, entregados: 0 })), embudo: { ...base.embudo, total: { ...base.embudo.total, whatsapp: { ...base.embudo.total.whatsapp, conversaciones: 0 }, voz: { ...base.embudo.total.voz, llamadas: 0 } } } };
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 200, cuerpo: cero } }));
    await b.esperar(() => b.texto().includes("Sin operación en este periodo"), "vacío");
  });

  it("estados: 403, base sin migrar, disponible:false y error con reintento", async () => {
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 403 } }));
    await b.esperar(() => b.texto().includes("Tu rol no tiene acceso a Estadísticas"), "403");
    b.desmontar();
    const base = await respuestaBase<OperacionVista>("/operacion");
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 200, cuerpo: { ...base, disponible: false } } }));
    await b.esperar(() => b.texto().includes("Las estadísticas aún no están disponibles"), "no disponible");
    b.desmontar();
    await b.pintar(CfoOperacion, crearApiCfo({ "GET /operacion": { status: 500, cuerpo: { message: "Falló operación." } } }));
    await b.esperar(() => b.texto().includes("Falló operación."), "500");
    expect(b.boton("Reintentar")).toBeDefined();
  });
});
