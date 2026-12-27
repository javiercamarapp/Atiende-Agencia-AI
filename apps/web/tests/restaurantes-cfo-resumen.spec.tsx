// @vitest-environment jsdom
//
// <CfoResumen />: «Lo más importante», resumen narrado y KPI con semáforo. Con datos SINTÉTICOS reales (CFO-04 + CFO-05) y los casos que deben decir la verdad:
// cifra null = «—» (nunca 0), sin hallazgos, 403, base sin migrar, error con reintento, orden por impacto / urgencia y vista por sucursal.
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { Hallazgo, ResumenVista } from "@atiende/domain-restaurantes/cfo";
import { CfoResumen } from "../src/verticals/restaurantes/cfo/CfoResumen.tsx";
import { crearApiCfo, propsPagina, respuestaBase } from "./test-utils/cfo-api-simulada.ts";
import { click, esperarHasta, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

async function pintar(api: ReturnType<typeof crearApiCfo>, sobre: Parameters<typeof propsPagina>[1] = {}) {
  const props = await propsPagina(api, sobre);
  rendered = renderComponent(
    <MemoryRouter>
      <CfoResumen {...props} />
    </MemoryRouter>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return props;
}
const q = (sel: string) => rendered!.container.querySelector(sel);
const qa = (sel: string) => [...rendered!.container.querySelectorAll(sel)];
const texto = () => rendered!.container.textContent ?? "";
const listo = () => esperarHasta(() => q("[data-testid=kpis]") !== null || q("table") !== null, "resumen pintado");

describe("<CfoResumen /> · con datos", () => {
  it("«Lo más importante»: renglones con título y dinero en juego; el primero abierto con cifra, comparación, por qué importa y acción; los demás se abren", async () => {
    await pintar(crearApiCfo());
    await listo();
    const tarjetas = qa("[data-testid=hallazgo]");
    expect(tarjetas.length).toBeGreaterThanOrEqual(2);
    const primera = tarjetas[0]!;
    expect(primera.getAttribute("data-destacada")).toBe("1");
    expect(tarjetas[1]!.getAttribute("data-destacada")).toBeNull();
    // Lo urgente va arriba aunque no tenga dinero en juego; las demás siguen por monto.
    expect(tarjetas.map((x) => x.getAttribute("data-urgencia") === "alta")).toEqual([...tarjetas.map((x) => x.getAttribute("data-urgencia") === "alta")].sort((a, b) => Number(b) - Number(a)));
    const conDinero = tarjetas.find((x) => x.querySelector("[data-testid=hallazgo-impacto]"))!;
    expect(conDinero.getAttribute("data-tipo")).toBe("compensaciones_inusuales");
    expect(primera.textContent).toContain("Por qué importa");
    expect(conDinero.querySelector("[data-testid=hallazgo-impacto]")!.textContent).toMatch(/En juego\$/);
    const boton = (t: Element) => t.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(boton(primera).getAttribute("aria-expanded")).toBe("true");
    expect(boton(tarjetas[1]!).getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(boton(tarjetas[1]!).getAttribute("aria-controls")!)!.hidden).toBe(true);
    click(boton(tarjetas[1]!));
    expect(document.getElementById(boton(tarjetas[1]!).getAttribute("aria-controls")!)!.hidden).toBe(false);
    expect(primera.querySelector("[data-testid=hallazgo-cifra]")!.textContent!.length).toBeGreaterThan(0);
    // Semáforo con texto (nunca solo color).
    expect(primera.querySelector("[data-testid=semaforo]")!.textContent).toMatch(/Urgencia (alta|media|baja)/);
    // Acción: enlace al drill-down de Ventas con el filtro de la tarjeta.
    const enlace = conDinero.querySelector<HTMLAnchorElement>("a[data-testid=hallazgo-accion]")!;
    expect(enlace.getAttribute("href")).toContain("/restaurantes/demo/cfo/ventas?");
    expect(enlace.getAttribute("href")).toContain("pedidos=1");
  });

  it("la prueba de un hallazgo son dos barras a la misma escala con sus números; sin prueba (respuesta de antes) queda la cifra y la frase", async () => {
    await pintar(crearApiCfo());
    await listo();
    const comp = q("[data-testid=hallazgo][data-tipo=compensaciones_inusuales]")!;
    expect([...comp.querySelectorAll("[data-testid=par-barras] dt")].map((x) => x.textContent)).toEqual(["Este periodo", "Lo normal"]);
    expect([...comp.querySelectorAll("[data-testid=par-barras] dd")].map((x) => x.textContent)).toEqual(["$468.60", "$70.58"]);
    // Una comanda vencida con la captura sobre el mínimo: dos barras dirían que va bien, así que no hay.
    expect(q("[data-testid=hallazgo][data-destacada='1']")!.querySelector("[data-testid=par-barras]")).toBeNull();
    rendered?.unmount();
    const base = await respuestaBase<ResumenVista>("/resumen");
    const viejos = base.hallazgos.map(({ prueba: _p, ...h }) => h);
    await pintar(crearApiCfo({ "GET /resumen": { status: 200, cuerpo: { ...base, hallazgos: viejos } } }));
    await listo();
    expect(q("[data-testid=par-barras]")).toBeNull();
    expect(q("[data-testid=hallazgo][data-tipo=compensaciones_inusuales] [data-testid=hallazgo-cifra]")!.textContent).toBe("$468.60");
  });

  it("las acciones hacia las pestañas de CFO-08 (SoftRestaurant, Operación, Platillos, Clientes) son enlaces reales, sin «llega pronto»", async () => {
    await pintar(crearApiCfo());
    await listo();
    expect(qa("[data-testid=hallazgo-accion-sin-enlace]")).toHaveLength(0);
    const destinos = qa("a[data-testid=hallazgo-accion]").map((a) => new URL(a.getAttribute("href")!, "https://x.test").pathname.split("/").pop());
    expect(destinos.some((d) => ["softrestaurant", "operacion", "platillos", "clientes"].includes(d!))).toBe(true);
    expect(texto()).not.toContain("llega pronto");
  });

  it("los 12 KPI traen semáforo con texto (si se puede medir), variación y chip de confianza donde la cifra no es medida", async () => {
    await pintar(crearApiCfo());
    await listo();
    const kpis = qa("[data-testid=kpi-cfo]");
    expect(kpis.map((k) => k.getAttribute("data-kpi"))).toEqual([
      // Cuatro a la vista (ventas en la única tarjeta oscura) y ocho en «Más indicadores».
      "ventas_netas", "pedidos", "ticket", "cancelacion_pct", "mix_domicilio", "descuento_pct", "costo_pedido_agente", "margen_contribucion", "clientes_activos", "frecuentes_pct", "tasa_cierre_agente", "entrega_p90",
    ]);
    expect(qa(".kpi.dark").map((k) => k.getAttribute("data-kpi"))).toEqual(["ventas_netas"]);
    const mas = q("[data-testid=plegado]")!;
    expect(mas.querySelectorAll("[data-testid=kpi-cfo]")).toHaveLength(8);
    expect(mas.querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    // Lo que está en orden no se colorea.
    expect(qa("[data-testid=semaforo][data-estado=verde]")).toHaveLength(0);
    for (const k of kpis) {
      const sem = k.querySelector("[data-testid=semaforo]");
      if (sem) expect(sem.textContent!.length, k.getAttribute("data-kpi")!).toBeGreaterThan(0);
      // El margen no trae comparación aquí (vive en Estado de resultados): no dice «sin comparación».
      if (k.getAttribute("data-kpi") === "margen_contribucion") expect(k.querySelector("[data-testid=kpi-variacion]")).toBeNull();
      else expect(k.querySelector("[data-testid=kpi-variacion]")!.textContent!.length).toBeGreaterThan(0);
    }
    const chips = qa("[data-testid=chip-confianza]");
    expect(chips.length).toBeGreaterThan(0);
    for (const c of chips) expect(c.textContent!.trim().length).toBeGreaterThan(0); // el chip siempre tiene TEXTO
  });

  it("el resumen narrado resalta las cifras y no enseña las marcas internas [ref]", async () => {
    await pintar(crearApiCfo());
    await listo();
    const n = q("[data-testid=cfo-narrativa]")!;
    expect(n.querySelectorAll("strong").length).toBeGreaterThan(3);
    expect(n.textContent).not.toMatch(/\[[a-z0-9_]+\]/);
    expect(n.querySelector("strong[data-ref=ventas_netas]")!.textContent).toMatch(/^\$[\d,]+\.\d{2}$/);
  });

  it("los avisos del servicio abren desde «N avisos de los datos» (SINTÉTICO, SoftRestaurant, Meta no medido, costos por capturar)", async () => {
    await pintar(crearApiCfo());
    await listo();
    expect(q("[data-testid=cfo-avisos]")!.textContent).toMatch(/^\d+ avisos de los datos$/);
    click(q("[data-testid=cfo-avisos]")!);
    await esperarHasta(() => document.body.querySelector("[data-testid=cfo-avisos-lista]") !== null, "avisos abiertos");
    const avisos = document.body.querySelector("[data-testid=cfo-avisos-lista]")!;
    expect(avisos.textContent).toContain("SINTÉTICO");
    expect(avisos.textContent).toContain("Sin datos de mostrador de SoftRestaurant");
    expect(avisos.textContent).toContain("Costo de Meta no medido");
  });

  it("titular de ventas y «No asignado» (solo con organización completa)", async () => {
    await pintar(crearApiCfo());
    await listo();
    expect(q("[data-testid=cfo-titular]")!.textContent).toContain("Ventas por el agente");
    expect(q("[data-testid=kpi-no-asignado]")!.textContent).toContain("toda la organización");
  });
});

describe("<CfoResumen /> · cifras sin dato", () => {
  it("un KPI con valor null dice «—» (con aria-label «sin dato») y NUNCA 0", async () => {
    const base = await respuestaBase<ResumenVista>("/resumen");
    const kpis = base.kpis.total.kpis.map((k) => (k.id === "ticket" ? { ...k, valor: { valor: null, confianza: "sin_dato", fuente: "cfo_ventas_diarias" }, base: null, variacion: { tipo: "pct", valor: null }, semaforo: "sin_dato" } : k));
    const api = crearApiCfo({ "GET /resumen": { status: 200, cuerpo: { ...base, kpis: { ...base.kpis, total: { ...base.kpis.total, kpis } } } } });
    await pintar(api);
    await listo();
    const t = q("[data-kpi=ticket]")!;
    const valor = t.querySelector("p")!;
    expect(valor.textContent).toBe("—");
    expect(valor.getAttribute("aria-label")).toBe("Ticket promedio: sin dato");
    expect(t.textContent).not.toMatch(/\$0(?!\d|,|\.\d)/);
    expect(t.querySelector("[data-testid=kpi-variacion]")!.textContent).toBe("sin comparación");
    expect(t.querySelector("[data-testid=semaforo]")).toBeNull(); // «Sin dato» ya se lee en la cifra
  });

  it("un titular sin dato dice «—» y avisa; los bloques sin migrar se declaran como datos incompletos", async () => {
    const base = await respuestaBase<ResumenVista>("/resumen");
    const vista = { ...base, bloques: { ventas: true, clientes: false, captura: false }, titular: { ...base.titular, cifra: { valor: null, confianza: "sin_dato", fuente: "cfo_ventas_diarias" } } };
    await pintar(crearApiCfo({ "GET /resumen": { status: 200, cuerpo: vista } }));
    await listo();
    expect(q("[data-testid=cfo-titular] strong")!.textContent).toBe("—");
    // Un aviso que deja cifras en «—» no se esconde detrás de un botón.
    expect(q("[data-testid=cfo-incompleto]")!.textContent).toContain("Datos incompletos");
    expect(q("[data-testid=cfo-incompleto]")!.textContent).toContain("clientes y operación");
  });

  it("sin hallazgos: estado vacío honesto (no inventa tarjetas)", async () => {
    const base = await respuestaBase<ResumenVista>("/resumen");
    await pintar(crearApiCfo({ "GET /resumen": { status: 200, cuerpo: { ...base, hallazgos: [] } } }));
    await listo();
    expect(qa("[data-testid=hallazgo]")).toHaveLength(0);
    expect(texto()).toContain("Nada urgente en este periodo");
  });
});

describe("<CfoResumen /> · estados", () => {
  it("403: «Tu rol no tiene acceso al CFO» y ninguna cifra", async () => {
    await pintar(crearApiCfo({ "GET /resumen": { status: 403 } }));
    await esperarHasta(() => texto().includes("Tu rol no tiene acceso a Estadísticas"), "403");
    expect(qa("[data-testid=kpi-cfo]")).toHaveLength(0);
  });
  it("base sin migrar (503 y disponible:false): estado honesto", async () => {
    for (const forzado of [{ status: 503 }, { status: 200, cuerpo: { disponible: false } }]) {
      await pintar(crearApiCfo({ "GET /resumen": forzado }));
      await esperarHasta(() => texto().includes("Las estadísticas aún no están disponibles"), "no disponible");
      expect(qa("[data-testid=kpi-cfo]")).toHaveLength(0);
      rendered?.unmount();
    }
  });
  it("error: muestra el mensaje y «Reintentar» vuelve a pedir", async () => {
    let falla = true;
    const api = crearApiCfo({ "GET /resumen": () => (falla ? { status: 500, cuerpo: { message: "Falló el resumen." } } : undefined) });
    await pintar(api);
    await esperarHasta(() => texto().includes("Falló el resumen."), "error");
    falla = false;
    click([...rendered!.container.querySelectorAll("button")].find((b) => b.textContent?.includes("Reintentar"))!);
    await listo();
    expect(api.peticiones("GET", "/resumen")).toHaveLength(2);
  });
  it("cargando: estado de carga accesible antes de la respuesta", async () => {
    // Una petición que nunca responde: la pantalla se queda en el estado de carga (no pinta cifras mientras tanto).
    await pintar(crearApiCfo({ "GET /resumen": () => new Promise<never>(() => undefined) as never }));
    expect(q("[role=status][aria-busy=true]")).not.toBeNull();
    expect(qa("[data-testid=kpi-cfo]")).toHaveLength(0);
  });
});

describe("<CfoResumen /> · conmutadores", () => {
  const impactoDe = (h: Hallazgo) => h.impactoCentavos;
  it("«Ordenar por impacto / urgencia»: vuelve a pedir con orden=urgencia y las tarjetas cambian de orden", async () => {
    const base = (await respuestaBase<ResumenVista>("/resumen")) as { -readonly [K in keyof ResumenVista]: ResumenVista[K] };
    // Dos de media contra una baja con más dinero: es donde el orden elegido cambia algo, porque lo urgente ya va arriba en los dos.
    const [una, otra] = base.hallazgos.filter((h) => h.urgencia === "media");
    base.hallazgos = [...base.hallazgos.filter((h) => h.urgencia === "alta"), { ...una!, urgencia: "baja" as const }, otra!];
    const porUrgencia = [...base.hallazgos].sort((a, b) => ["alta", "media", "baja"].indexOf(a.urgencia) - ["alta", "media", "baja"].indexOf(b.urgencia) || (impactoDe(b) ?? -1) - (impactoDe(a) ?? -1));
    const api = crearApiCfo({ "GET /resumen": (p) => ({ status: 200, cuerpo: { ...base, orden: p.consulta.get("orden"), hallazgos: p.consulta.get("orden") === "urgencia" ? porUrgencia : base.hallazgos } }) });
    await pintar(api);
    await listo();
    const antes = qa("[data-testid=hallazgo]").map((e) => e.getAttribute("data-tipo") + "|" + e.getAttribute("data-urgencia"));
    expect(q("[data-testid=hallazgos]")!.getAttribute("data-orden")).toBe("impacto");
    expect(antes[0]).toContain("alta");
    expect(antes.at(-1)).toContain("media");
    click(q("input[name=cfo-orden-hallazgos][value=urgencia]")!);
    await esperarHasta(() => api.peticiones("GET", "/resumen").length === 2, "segunda petición");
    expect(api.peticiones("GET", "/resumen")[1]!.consulta.get("orden")).toBe("urgencia");
    await esperarHasta(() => q("[data-testid=hallazgos]")?.getAttribute("data-orden") === "urgencia" && qa("[data-testid=hallazgo]").at(-1)?.getAttribute("data-urgencia") === "baja", "orden por urgencia");
    const despues = qa("[data-testid=hallazgo]").map((e) => e.getAttribute("data-tipo") + "|" + e.getAttribute("data-urgencia"));
    expect(despues).not.toEqual(antes);
  });

  it("vista «Por sucursal»: tabla indicador × sucursal con total, y celdas null como «—»", async () => {
    const base = await respuestaBase<ResumenVista>("/resumen");
    const porSucursal = base.kpis.porSucursal.map((s, i) => (i === 0 ? { ...s, kpis: s.kpis.map((k) => (k.id === "entrega_p90" ? { ...k, valor: { valor: null, confianza: "sin_dato", fuente: "x" } } : k)) } : s));
    const api = crearApiCfo({ "GET /resumen": { status: 200, cuerpo: { ...base, kpis: { ...base.kpis, porSucursal } } } });
    await pintar(api, { filtros: { vista: "sucursal" } });
    await esperarHasta(() => q("table") !== null, "tabla");
    expect(qa("thead th").length).toBe(1 + base.kpis.porSucursal.length + 1);
    const fila = q("tr[data-kpi=entrega_p90]")!;
    expect(fila.querySelectorAll("td")[1]!.textContent).toBe("—");
    expect(fila.querySelectorAll("td")[fila.querySelectorAll("td").length - 1]!.textContent).not.toBe("—");
    expect(q("[data-testid=kpis]")).toBeNull();
  });

  it("admin acotado: sin «No asignado» (el API no lo manda) y sin la fila del LLM de la organización", async () => {
    const base = await respuestaBase<ResumenVista>("/resumen");
    await pintar(crearApiCfo({ "GET /resumen": { status: 200, cuerpo: { ...base, kpis: { ...base.kpis, noAsignado: null } } } }), { alcance: { organizacionCompleta: false } });
    await listo();
    expect(q("[data-testid=kpi-no-asignado]")).toBeNull();
    expect(texto()).not.toContain("toda la organización");
  });
});
