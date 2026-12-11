// El worker recuerda lo que el cliente deletreo (o el nombre de su historial) y corrige `customer_name` antes de que llegue al servidor.
import { describe, expect, it } from "vitest";
import { crearMemoriaNombreVoz } from "@atiende/domain-restaurantes";

describe("memoria del nombre en la llamada", () => {
  it("tras un deletreo pedido por el agente, la nota le dice al modelo el nombre exacto y el argumento se corrige", () => {
    const m = crearMemoriaNombreVoz();
    expect(m.anotar("Soy Marta Quiroz", null)).toBeNull();
    const nota = m.anotar("cu, u, i, erre, o, zeta", "¿Me deletrea su apellido, por favor?");
    expect(nota).toContain("Quiroz");
    expect(m.corregir("Marta Quirot")).toBe("Marta Quiroz");
  });

  it("un deletreo partido en dos turnos se une", () => {
    const m = crearMemoriaNombreVoz();
    m.anotar("cu, u, i", "¿Me deletrea su apellido?");
    m.anotar("erre, o, zeta", "Sigo, ¿me deletrea el resto de su apellido?");
    expect(m.corregir("Marta Quirot")).toBe("Marta Quiroz");
  });

  it("letras que no vienen a cuento del nombre (sin pregunta ni correccion) no tocan nada", () => {
    const m = crearMemoriaNombreVoz();
    expect(m.anotar("La calle es be, ce, de, efe", "¿Cuál es su dirección?")).toBeNull();
    expect(m.corregir("Marta Quirot")).toBe("Marta Quirot");
  });

  it("sin deletreo, un nombre casi igual al del historial del telefono toma la ortografia del historial", () => {
    const m = crearMemoriaNombreVoz();
    m.historial("Marta Quiroz");
    expect(m.corregir("Marta Quiros")).toBe("Marta Quiroz");
    expect(m.corregir("Marta")).toBe("Marta Quiroz");
  });

  it("otro nombre u otro apellido NO se cambia por el del historial (puede ser otra persona de la casa)", () => {
    const m = crearMemoriaNombreVoz();
    m.historial("Marta Quiroz");
    expect(m.corregir("Marta Lozano")).toBe("Marta Lozano");
    expect(m.corregir("Pedro Quiroz")).toBe("Pedro Quiroz");
  });

  it("lo deletreado en esta llamada manda sobre el historial", () => {
    const m = crearMemoriaNombreVoz();
    m.historial("Marta Quiros");
    m.anotar("Se escribe cu, u, i, erre, o, zeta", null);
    expect(m.corregir("Marta Quiros")).toBe("Marta Quiroz");
  });
});
