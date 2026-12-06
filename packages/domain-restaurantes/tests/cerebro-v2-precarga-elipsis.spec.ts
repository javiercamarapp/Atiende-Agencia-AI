// Cerebro v2 precarga buscar_producto con lo que escribió el cliente. Dos formas de hablar dejaban la precarga sin el platillo pedido:
//  - la elipsis: «dos gringas de pastor y una de bistec», «un alambre de arrachera y uno de pechuga». La parte «uno de pechuga» se buscaba sola y devolvía TODO lo de
//    pechuga (platillo, kilo, tacos, gringa…) con el alambre perdido en la lista; el agente ofreció «el alambre suizo de pechuga» y el cliente lo aceptó (C4 ROB-02).
//  - la corrección a media frase (notas de voz): «dos alambres de pastor no no perdón uno de arrachera». La parte entera no encuentra nada.
// Ahora la parte sin platillo hereda el del renglón anterior y lo que el cliente corrigió no se busca. También se quita la preposición que queda colgando («… a domicilio»
// dejaba una «a» que cambiaba la búsqueda).
import { describe, expect, it } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { consultasDeProductoDelMensaje, precargarBusquedas } from "../src/whatsapp/contexto-precargado.ts";
import { nuevoViaje, TEL_CLIENTE } from "./qa-viaje/arnes-viaje.ts";

const partes = (m: string) => consultasDeProductoDelMensaje(m).partes;

describe("consultasDeProductoDelMensaje: elipsis del platillo", () => {
  it("«y una de bistec» hereda el platillo del renglón anterior", () => {
    expect(partes("dos gringas de pastor y una de bistec")).toEqual(["dos gringas de pastor", "gringas de bistec"]);
    expect(partes("quiero un alambre de arrachera y otro de pechuga")).toEqual(["un alambre de arrachera", "alambre de pechuga"]);
    expect(partes("3 tacos de bistec, 3 de chuleta y una coca")).toEqual(["3 tacos de bistec", "tacos de chuleta", "una coca"]);
  });
  it("el peso que hereda «kilo» conserva su fracción", () => {
    expect(partes("un kilo de pastor y medio de bistec")).toEqual(["un kilo de pastor", "medio kilo de bistec"]);
  });
  it("sin platillo anterior, o con una fracción que no es de kilo, no inventa nada", () => {
    expect(partes("uno de pastor y una coca")).toEqual(["uno de pastor", "una coca"]);
    expect(partes("dos tacos de pastor y medio de bistec")).toEqual(["dos tacos de pastor", "medio de bistec"]);
    expect(partes("una flauta de pastor y una horchata")).toEqual(["una flauta de pastor", "una horchata"]);
  });
});

describe("consultasDeProductoDelMensaje: corrección a media frase", () => {
  it("lo corregido no se busca y el platillo se conserva", () => {
    const c = consultasDeProductoDelMensaje("eh hola buenas este quiero dos alambres de pastor no no perdón mmm uno de arrachera y uno de pechuga para mandar a domicilio");
    expect(c.partes).toEqual(["alambres de arrachera", "alambres de pechuga"]);
  });
  it("con un solo renglón tras la corrección, esa es la consulta", () => {
    const c = consultasDeProductoDelMensaje("quiero dos gringas de pastor, digo, una de bistec");
    // Un solo renglón que ya es la consulta entera: no hay partes aparte.
    expect(c.entera).toBe("gringas de bistec");
    expect(c.partes).toEqual([]);
  });
  it("«perdón» de cortesía no borra el pedido", () => {
    expect(partes("perdón, quiero dos tacos de pastor y una coca")).toEqual(["dos tacos de pastor", "una coca"]);
    expect(partes("dos tacos de pastor, perdón por la molestia, y una coca")).toContain("dos tacos de pastor");
  });
});

describe("consultasDeProductoDelMensaje: preposición colgando", () => {
  it("«a domicilio» no deja una «a» en la consulta", () => {
    const c = consultasDeProductoDelMensaje("ok gracias. a domicilio porfa, quiero 1 platillo de chuleta de cerdo y 1 té");
    expect(c.partes).toEqual(["1 platillo de chuleta de cerdo"]);
    expect(c.entera).toBe("1 platillo de chuleta de cerdo y 1 te");
    expect(partes("una coca y un flan para mandar a domicilio")).toEqual(["una coca", "un flan"]);
  });
});

describe("con el menú de PM", () => {
  it("la nota de voz que se corrige precarga los dos alambres que el cliente pidió, cada uno primero en su lista", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const ctx = { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL_CLIENTE, entryPropertyId: v.t7, cerebroV2: true };
    const buscar = async (query: string) => {
      const r = await executeAgentToolSafely(v.world.repo, ctx, "buscar_producto", { query, branch_slug: "garcia-lavin" });
      return { result: r.result, latenciaMs: 0, error: false };
    };
    const precargadas = await precargarBusquedas("eh hola buenas este quiero dos alambres de pastor no no perdón mmm uno de arrachera y uno de pechuga para mandar a domicilio", buscar, Number.POSITIVE_INFINITY, true);
    const primeros = precargadas.map((p) => (p.result as Array<{ name: string }>)[0]!.name);
    expect(primeros).toEqual(["Alambre de Arrachera", "Alambre de Pechuga"]);
  });
});
