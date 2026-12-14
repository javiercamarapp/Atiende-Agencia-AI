// CFO-09: «Pregunta a tu CFO» en la config del Copiloto de restaurantes. Cada pregunta del CFO apunta a una herramienta que EXISTE en el catalogo real
// (con argumentos que su esquema acepta, periodo incluido), toda herramienta del catalogo tiene su etiqueta en vivo y su pantalla fuente, y los chips
// no pasan de 5. Ninguna respuesta vive aqui: solo preguntas.
import { describe, expect, it } from "vitest";
import { parseArgs } from "@atiende/agent-core/data-chat";
import { buildRestaurantesDataChatCatalog } from "@atiende/domain-restaurantes";
import { COPILOTO_RESTAURANTES, COPILOTO_RESTAURANTES_SIN_CFO } from "../src/lib/copiloto/config/restaurantes.ts";

const catalog = buildRestaurantesDataChatCatalog({} as never, { verticalRole: "owner" });
const CFO = COPILOTO_RESTAURANTES.categorias.find((c) => c.titulo === "CFO")!;

describe("config del Copiloto de restaurantes: categoría CFO", () => {
  it("existe, con 4 o 5 preguntas, y cada una trae consulta directa a una herramienta cfo_* del catálogo con argumentos válidos y periodo", () => {
    expect(CFO).toBeDefined();
    expect(CFO.preguntas.length).toBeGreaterThanOrEqual(4);
    expect(CFO.preguntas.length).toBeLessThanOrEqual(5);
    for (const q of CFO.preguntas) {
      const d = COPILOTO_RESTAURANTES.directas[q];
      expect(d, q).toBeDefined();
      expect(d!.tool, q).toMatch(/^cfo_/);
      const tool = catalog.tools.find((t) => t.name === d!.tool);
      expect(tool, `${q} -> ${d!.tool}`).toBeDefined();
      expect(parseArgs(tool!.params, d!.args ?? {}).ok, q).toBe(true);
      expect(d!.args?.["periodo"], q).toBeTruthy();
    }
  });

  it("cubre lo más importante, estado de resultados, comparar sucursales, clientes frecuentes y costo del agente", () => {
    const tools = CFO.preguntas.map((q) => COPILOTO_RESTAURANTES.directas[q]!.tool);
    expect(tools).toEqual(["cfo_lo_mas_importante", "cfo_estado_resultados", "cfo_comparar_sucursales", "cfo_clientes", "cfo_agente"]);
  });

  it("Menú, Operación y Clientes suman las preguntas que faltaban: platillos menos vendidos, día de la semana, colonias y clientes nuevos", () => {
    const tools = (titulo: string) => COPILOTO_RESTAURANTES.categorias.find((c) => c.titulo === titulo)!.preguntas.map((q) => [COPILOTO_RESTAURANTES.directas[q]!.tool, COPILOTO_RESTAURANTES.directas[q]!.args?.["vista"] ?? null]);
    expect(tools("Menú")).toEqual([["productos_mas_vendidos", null], ["cfo_platillos", "menos_vendidos"], ["promociones", null]]);
    expect(tools("Operación")).toEqual([["pedidos_por_canal", null], ["horas_pico", null], ["cfo_patrones", "dia_semana"]]);
    expect(tools("Clientes")).toEqual([["clientes_recurrentes", null], ["clientes_recurrentes", null], ["cfo_patrones", "colonias"]]);
    expect(COPILOTO_RESTAURANTES.categorias.length).toBeLessThanOrEqual(5); // una fila de tarjetas en escritorio
  });

  it("1 o 2 chips son del CFO y siguen siendo 5 como máximo", () => {
    const chips = COPILOTO_RESTAURANTES.sugerencias;
    expect(chips.length).toBeLessThanOrEqual(5);
    const delCfo = chips.filter((c) => COPILOTO_RESTAURANTES.directas[c]?.tool.startsWith("cfo_"));
    expect(delCfo.length).toBeGreaterThanOrEqual(1);
    expect(delCfo.length).toBeLessThanOrEqual(2);
  });

  it("toda herramienta del catálogo (incluidas las nueve del CFO) tiene etiqueta en vivo y una pantalla fuente interna", () => {
    for (const t of catalog.tools) {
      expect(COPILOTO_RESTAURANTES.etiquetasHerramienta[t.name], `etiqueta de ${t.name}`).toBeTruthy();
      const ruta = COPILOTO_RESTAURANTES.rutasFuente[t.name];
      expect(ruta, `ruta de ${t.name}`).toMatch(/^\/restaurantes\/:orgSlug\//);
      if (t.name.startsWith("cfo_")) expect(ruta, t.name).toMatch(/^\/restaurantes\/:orgSlug\/cfo(\/|$)/);
    }
    expect(catalog.tools.filter((t) => t.name.startsWith("cfo_"))).toHaveLength(9);
  });

  it("la nota del Copiloto avisa que el CFO no sustituye al contador", () => {
    expect(COPILOTO_RESTAURANTES.textos.nota).toMatch(/no sustituyen a tu contador/);
  });

  it("sin cfo.ver (staff) no se ofrece nada del CFO: ni chips, ni tarjeta, ni consultas directas, ni etiquetas; conserva los chips de siempre", () => {
    const c = COPILOTO_RESTAURANTES_SIN_CFO;
    expect(c.sugerencias).toHaveLength(5);
    expect(c.sugerencias).toContain("¿Qué canal me trae más pedidos este mes?");
    expect(c.sugerencias).toContain("¿Cuántos clientes recurrentes tuve este mes?");
    expect(c.categorias.map((x) => x.titulo)).toEqual(["Ventas", "Operación", "Menú", "Clientes"]);
    // Ninguna pregunta de ningun tema apunta a una herramienta del CFO, y todo tema que queda tiene al menos dos preguntas.
    for (const cat of c.categorias) {
      expect(cat.preguntas.filter((q) => c.directas[q]?.tool.startsWith("cfo_")), cat.titulo).toEqual([]);
      expect(cat.preguntas.length, cat.titulo).toBeGreaterThanOrEqual(2);
    }
    expect(Object.values(c.directas).some((d) => d.tool.startsWith("cfo_"))).toBe(false);
    expect(Object.keys(c.etiquetasHerramienta).some((k) => k.startsWith("cfo_"))).toBe(false);
    expect(Object.keys(c.rutasFuente).some((k) => k.startsWith("cfo_"))).toBe(false);
    expect(c.textos.nota).not.toMatch(/CFO/);
    // cada chip y pregunta tiene su consulta directa y ninguna es huérfana
    const preguntas = new Set([...c.sugerencias, ...c.categorias.flatMap((x) => x.preguntas)]);
    expect([...preguntas].filter((q) => !c.directas[q])).toEqual([]);
    expect(Object.keys(c.directas).filter((q) => !preguntas.has(q))).toEqual([]);
  });
});
