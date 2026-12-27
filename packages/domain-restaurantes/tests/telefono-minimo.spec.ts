// Lo que la vista minima enmascara no se deduce buscando ni se lee en las notas.
import { describe, expect, it } from "vitest";
import { coincideBusquedaMinima, digitosBusquedaMinima, enmascararTelefonosEnTexto, telefonoAlternoDeNotas } from "../src/telefono-minimo.ts";

describe("busqueda minima", () => {
  it.each([["4567", "4567"], ["998 123-4567", "9981234567"], ["+52 998 123 4567", "9981234567"], ["34567", null], ["456", null], ["Rosa 4567", null], ["12345678901234", null]])("%s -> %s", (texto, esperado) => {
    expect(digitosBusquedaMinima(texto)).toBe(esperado);
  });
  it("por nombre siempre; por telefono solo el final o completo", () => {
    const fila = { nombre: "Rosa 24", telefono: "9981234567" };
    for (const si of ["rosa", "24", "4567", "9981234567"]) expect(coincideBusquedaMinima(si, fila), si).toBe(true);
    for (const no of ["998", "1234", "81234567", "12"]) expect(coincideBusquedaMinima(no, fila), no).toBe(false);
  });
});

describe("telefonos dentro de un texto", () => {
  it.each([
    ["Teléfono alterno: 9987654321.", "Teléfono alterno: ******4321."],
    ["llamar al 998 765 4321 o al +52 1 998-765-4321", "llamar al ******4321 o al *********4321"],
    ["Pin https://maps.google.com/?q=21.0190123456,-89.6190123456&cid=1234567890", "Pin https://maps.google.com/?q=21.0190123456,-89.6190123456&cid=1234567890"],
    ["Ubicación 21.0190123456, -89.6190123456", "Ubicación 21.0190123456, -89.6190123456"],
    ["Paga con 500, depto 1204, venta 100200300400500", "Paga con 500, depto 1204, venta 100200300400500"],
  ])("%s", (entrada, salida) => {
    expect(enmascararTelefonosEnTexto(entrada)).toBe(salida);
  });
  it("sin notas no cambia nada; el alterno se lee de la linea del servidor", () => {
    expect(enmascararTelefonosEnTexto(null)).toBeNull();
    expect(telefonoAlternoDeNotas("Canal: domicilio.\nTeléfono alterno: 9987654321.")).toBe("9987654321");
    expect(telefonoAlternoDeNotas("mi numero es 9987654321")).toBeNull();
  });
});
