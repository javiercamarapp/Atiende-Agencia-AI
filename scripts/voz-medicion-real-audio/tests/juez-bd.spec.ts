// Lo que el juez recibe de la base. E2E r5 (VZ04 c1 rep2 y c4 rep1): el juez reprobo por «a nombre de Diana» / «Ana Ureña» leyendo la TRANSCRIPCION del agente, que es un
// segundo reconocimiento de voz hecho por el arnes («tortilla de manís», «García Labín» salen de ahi). El nombre con el que quedo el pedido esta en la base: se juzga con ese.
import { describe, expect, it } from "vitest";
import { NOTA_JUEZ_NOMBRE, pedidosParaJuez } from "../juez-bd.ts";

const FILA = { total: 164, canal: "recoger", customer_address: null, customer_name: "Ana Prueba", items: [{ quantity: 3, name: "Taco Al Pastor (individual)", price: 42 }] };

describe("pedidos de la base para el juez", () => {
  it("cada pedido lleva el nombre guardado, ademas de total, canal, direccion y renglones", () => {
    expect(pedidosParaJuez([FILA])).toEqual([{ total: 164, canal: "recoger", direccion: null, nombre: "Ana Prueba", items: ["3x Taco Al Pastor (individual)@42"] }]);
  });
  it("sin nombre en la fila (base vieja o columna vacia): nombre null, nunca inventado", () => {
    expect(pedidosParaJuez([{ ...FILA, customer_name: undefined }])[0]!.nombre).toBeNull();
  });
  it("la nota del juez manda juzgar el nombre por la base, no por la transcripcion", () => {
    expect(NOTA_JUEZ_NOMBRE).toMatch(/nombre/i);
    expect(NOTA_JUEZ_NOMBRE).toMatch(/BD/);
    expect(NOTA_JUEZ_NOMBRE).toMatch(/transcripci[oó]n/i);
  });
});
