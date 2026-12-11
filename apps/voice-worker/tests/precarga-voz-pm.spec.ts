// Latencia de voz PM (E2E r3): lecturas que el worker precarga antes de la primera vuelta del modelo. Primer turno: cliente y sucursal (el modelo las pedia casi
// siempre: ~1.8 por llamada). Cada turno que nombra productos: buscar_producto por producto (hasta 3). Un «sí» o un nombre propio solo no precargan nada.
import { describe, expect, it } from "vitest";
import { precargaVozPm } from "../src/llamada.ts";

describe("precarga de lecturas de voz PM", () => {
  it("primer turno con pedido: cliente, sucursal y un buscar_producto por producto", () => {
    const p = precargaVozPm("Buenas tardes, quiero tres tacos de pastor y una coca cola para recoger", 1, "garcia-lavin");
    expect(p.map((x) => x.nombre)).toEqual(expect.arrayContaining(["buscar_cliente", "consultar_sucursal", "buscar_producto"]));
    expect(p.find((x) => x.nombre === "consultar_sucursal")?.args).toEqual({ branch_slug: "garcia-lavin" });
    const productos = p.filter((x) => x.nombre === "buscar_producto");
    expect(productos.length).toBeGreaterThanOrEqual(2);
    expect(productos.every((x) => x.args["branch_slug"] === "garcia-lavin")).toBe(true);
    expect(p.length).toBeLessThanOrEqual(4);
  });

  it("turnos siguientes: sin cliente ni sucursal; una afirmacion no precarga nada", () => {
    expect(precargaVozPm("Sí, es correcto.", 4, "garcia-lavin")).toEqual([]);
    const p = precargaVozPm("Mejor ponme seis, de maíz", 3, "garcia-lavin");
    expect(p.some((x) => x.nombre === "buscar_cliente" || x.nombre === "consultar_sucursal")).toBe(false);
  });

  // E2E r6: en el primer turno «Sí, autorizo. Quiero un cuarto de kilo de bistec...» la busqueda salia como «autorizo. un cuarto de kilo de bistec» (vacia) y el modelo
  // gastaba vueltas en repetirla o decia que no habia carne por peso.
  const consultas = (texto: string, turno = 1) => precargaVozPm(texto, turno, "garcia-lavin").filter((x) => x.nombre === "buscar_producto").map((x) => x.args["query"]);
  it("la respuesta al aviso de grabacion, la puntuacion y la tortilla elegida no ensucian las busquedas", () => {
    expect(consultas("Sí, autorizo. Quiero un cuarto de kilo de bistec y medio kilo de pastor para recoger, con tortilla de maíz.")).toEqual(["un cuarto de kilo de bistec", "medio kilo de pastor"]);
    expect(consultas("Sí, autorizo. Quiero unas gringas de pastor para recoger.")).toEqual(["unas gringas de pastor"]);
    expect(consultas("Quería cuatro tacos de bistec de maíz")).toEqual(["cuatro tacos de bistec"]);
    expect(consultas("Una orden de tortillas de maíz, por favor", 3)).toEqual(["una orden de tortillas de maiz"]);
  });

  it("en el primer turno entran las tres busquedas ademas del cliente y la sucursal (la «extra de piña» no se queda fuera)", () => {
    const t = "Sí, está bien. Quiero tres tacos de pastor de harina, con doble salsa roja y una extra de piña, para recoger.";
    expect(consultas(t)).toEqual(["tres tacos de pastor", "una extra de pina"]);
  });

  it("la hora, el pago y el nombre no se buscan como productos", () => {
    expect(consultas("Paso en cuarenta minutos y pago en efectivo, a nombre de Rodrigo Cámara.", 4)).toEqual([]);
  });

  it("un deletreo, o la respuesta a la pregunta del nombre, no se buscan en el menu (el nombre casaba con platillos parecidos)", () => {
    const productos = (t: string, preguntaPrevia: string | null) => precargaVozPm(t, 3, "garcia-lavin", preguntaPrevia).filter((x) => x.nombre === "buscar_producto");
    expect(productos("cu, u, i, erre, o, zeta", null)).toEqual([]);
    expect(productos("Quiroz, Marta Quiroz", "¿Me repite su apellido, por favor?")).toEqual([]);
    expect(productos("Y también dos gringas", "¿A nombre de quién lo registro?").length).toBe(1);
    expect(productos("Gringas de pastor", "¿Qué le preparo?").length).toBe(1);
  });
});
