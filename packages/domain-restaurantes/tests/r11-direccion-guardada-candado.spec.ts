// R11 (20-dic, L42 y C12 de la r9): la dirección guardada que devolvió buscar_cliente no se lee completa si el cliente no la dijo en la conversación.
import { describe, expect, it } from "vitest";
import { DIRECCION_GUARDADA_SUSTITUTO, ocultarDireccionGuardada } from "../src/whatsapp/cerebro-v2/texto-final.ts";

const tool = { role: "tool", content: JSON.stringify({ isNew: false, name: "Emilio Noh", addresses: [{ address: "Calle 21 número 123, Vista Alegre", isDefault: true }] }) };

describe("ocultarDireccionGuardada", () => {
  it("cambia la calle y el número guardados por «su dirección de siempre»", () => {
    const t = ocultarDireccionGuardada("Le envío a Calle 21 número 123, Vista Alegre. ¿Es correcto?", [{ role: "user", content: "lo de siempre" }, tool]);
    expect(t).toBe(`Le envío a ${DIRECCION_GUARDADA_SUSTITUTO}, Vista Alegre. ¿Es correcto?`);
  });
  it("también con «#» o «No.» en lugar de «número» y en otra mayúscula", () => {
    expect(ocultarDireccionGuardada("a calle 21 #123", [tool])).toBe(`a ${DIRECCION_GUARDADA_SUSTITUTO}`);
    expect(ocultarDireccionGuardada("a CALLE 21 No. 123", [tool])).toBe(`a ${DIRECCION_GUARDADA_SUSTITUTO}`);
  });
  it("no toca la dirección si el cliente la dijo en esta conversación", () => {
    const t = "Le envío a Calle 21 número 123, Vista Alegre.";
    expect(ocultarDireccionGuardada(t, [{ role: "user", content: "mándalo a calle 21 número 123" }, tool])).toBe(t);
  });
  it("sin buscar_cliente o sin direcciones no cambia nada", () => {
    expect(ocultarDireccionGuardada("Calle 21 número 123", [{ role: "tool", content: "{\"isNew\":true}" }])).toBe("Calle 21 número 123");
    expect(ocultarDireccionGuardada("hola", [])).toBe("hola");
  });
});
