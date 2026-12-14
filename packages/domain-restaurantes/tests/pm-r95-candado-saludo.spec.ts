import { describe, expect, it } from "vitest";
import { asegurarSaludoInicial } from "../src/whatsapp/guards.ts";

// Ronda 95 (C10, C16, L35, L43 en r0/r1): el prompt manda saludar segun la hora en el primer mensaje y el modelo a veces contesta directo.
// Candado de codigo: el servidor antepone el saludo cuando la primera frase del primer mensaje no saluda.
describe("candado del saludo inicial (perfil PM)", () => {
  it("antepone el saludo cuando el modelo contesta directo", () => {
    expect(asegurarSaludoInicial("Las salsas roja y verde van incluidas sin costo.", "Buenas tardes")).toBe("Buenas tardes. Las salsas roja y verde van incluidas sin costo.");
    expect(asegurarSaludoInicial("El precio vigente del taco es de $42.", "Buenas noches.")).toBe("Buenas noches. El precio vigente del taco es de $42.");
  });

  it("no toca un mensaje que ya saluda en su primera frase, con cualquier saludo", () => {
    for (const t of ["Buenas tardes, Sofía. Le atiende Victory Altabrisa.", "Hola, con gusto le ayudo.", "Buen día. ¿Qué desea ordenar?", "¡Buenas noches! ¿Recoge o a domicilio?"]) {
      expect(asegurarSaludoInicial(t, "Buenas tardes")).toBe(t);
    }
  });

  it("un saludo que aparece hasta despues de la primera frase no cuenta; un mensaje vacio o sin saludo configurado no cambia", () => {
    expect(asegurarSaludoInicial("Claro. Buenas tardes.", "Buenas tardes")).toBe("Buenas tardes. Claro. Buenas tardes.");
    expect(asegurarSaludoInicial("", "Buenas tardes")).toBe("");
    expect(asegurarSaludoInicial("Claro.", "  ")).toBe("Claro.");
  });
});
