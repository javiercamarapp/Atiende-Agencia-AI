// Cerebro v2, guardia «promesa de un producto sin buscar»: cambia «le anoto sus tacos de camarón» por «Por el momento no tenemos tacos de camarón en el menú» cuando lo
// prometido no está en el menú. Tomaba por producto lo que no lo es: la indicación de cocina («anoto la carne bien doradita» → «no tenemos carne bien doradita en el
// menú», y la nota se perdió) y la dirección («anoto la entrega en Calle 19 #104…» → «no tenemos entrega en Calle 19 #104 x 20 y 22 en el menú»). Medición C5.
import { describe, expect, it } from "vitest";
import { promesaDeProductoSinBuscar } from "../src/whatsapp/cerebro-v2/texto-final.ts";
import type { MensajeHilo } from "../src/whatsapp/cerebro-v2/texto-plano.ts";

const hilo = (cliente: string): MensajeHilo[] => [{ role: "user", content: cliente }];

describe("promesaDeProductoSinBuscar: lo que no es un producto", () => {
  it.each([
    ["Claro, anoto la carne bien doradita para cocina.", "quiero dos órdenes de tacos de costilla, la carne bien doradita por favor"],
    ["Con gusto, le anoto los tacos bien dorados y sin cebolla.", "tres de pastor, los tacos bien dorados y sin cebolla"],
    ["Le pongo la tortilla poco tostada.", "con la tortilla poco tostada porfa"],
    ["Anoto la carne término medio.", "la carne término medio"],
  ])("una indicación de cocina no es un producto: %s", (respuesta, cliente) => {
    expect(promesaDeProductoSinBuscar(respuesta, hilo(cliente))).toBeNull();
  });
  it.each([
    ["Gracias, Baltazar. Anoto la entrega en Calle 19 #104 x 20 y 22.", "Baltazar Ordaz. Calle 19 #104 x 20 y 22, Itzimná, casa verde olivo con balcón"],
    ["Anoto la casa verde olivo con balcón como referencia.", "Calle 19 #104 x 20 y 22, Itzimná, casa verde olivo con balcón"],
    ["Le mando el pedido a la calle 19 #104 de Itzimná.", "Calle 19 #104 x 20 y 22, Itzimná"],
    ["Anoto la colonia Itzimná para su entrega.", "es en la colonia Itzimná"],
  ])("la dirección y sus referencias no son un producto: %s", (respuesta, cliente) => {
    expect(promesaDeProductoSinBuscar(respuesta, hilo(cliente))).toBeNull();
  });
  it("un producto que el cliente nombró y nadie buscó se sigue detectando", () => {
    expect(promesaDeProductoSinBuscar("Con gusto le preparo sus tacos de camarón.", hilo("Hola, quiero unos tacos de camarón"))?.producto).toBe("tacos de camarón");
    expect(promesaDeProductoSinBuscar("Le anoto la carne asada.", hilo("quiero una carne asada"))?.producto).toBe("carne asada");
  });
});
