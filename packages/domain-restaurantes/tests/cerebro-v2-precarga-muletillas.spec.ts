// Cerebro v2 precarga buscar_producto con lo que escribió el cliente. «Va, gracias. Entonces quiero un platillo de arrachera y un té» no precargaba nada: el punto
// quedaba pegado a «gracias.» (no se quitaba como relleno) y «entonces» entraba a la consulta, y el buscador exige TODAS las palabras. Sin resultados precargados el modelo
// contestó de memoria con OTRO producto (los tacos de esa carne, «que se venden en órdenes de 3»). Las muletillas y la puntuación ya no entran a la consulta.
import { describe, expect, it } from "vitest";
import { consultasDeProductoDelMensaje } from "../src/whatsapp/contexto-precargado.ts";

describe("consultasDeProductoDelMensaje sin muletillas ni puntuación", () => {
  it("«Va, gracias. Entonces quiero un platillo de arrachera y un té»", () => {
    const c = consultasDeProductoDelMensaje("Va, gracias. Entonces quiero un platillo de arrachera y un té");
    expect(c.entera).toBe("un platillo de arrachera y un te");
    expect(c.partes).toEqual([]);
  });
  it("«Bueno, entonces una flauta de pastor y una horchata»", () => {
    const c = consultasDeProductoDelMensaje("Bueno, entonces una flauta de pastor y una horchata");
    expect(c.partes).toEqual(["una flauta de pastor", "una horchata"]);
  });
  it("«pues mejor dos cocas. y un flan» (el punto separa)", () => {
    expect(consultasDeProductoDelMensaje("pues mejor dos cocas. y un flan").partes).toEqual(["dos cocas", "un flan"]);
  });
  it("los pesos con punto decimal no se parten", () => {
    expect(consultasDeProductoDelMensaje("1.5 kg de pastor").entera).toBe("1.5 kg de pastor");
  });
});
