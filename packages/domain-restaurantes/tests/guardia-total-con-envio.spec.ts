// Torneo 20-dic (GA-13 del grupo): la guardia de totales cambiaba «$320 de productos + $40 de envío = $360» por $320.00. Cotización + un envío dicho en el
// mismo mensaje es un total legítimo; un total inventado sigue corrigiéndose.
import { describe, expect, it } from "vitest";
import { enforceQuotedTotal, enviosDichos } from "../src/whatsapp/guards.ts";

describe("enforceQuotedTotal con envío aparte", () => {
  it("lee los envíos dichos en el mensaje", () => {
    expect(enviosDichos("Son $320 de productos más $40 de envío.")).toEqual([40]);
    expect(enviosDichos("Envío a Montebello (unos 3 km): *$40*")).toEqual([40]);
  });
  it("no toca el total que suma la cotización y el envío dicho", () => {
    const t = "Son $320 de productos más $40 de envío: el total es $360.";
    expect(enforceQuotedTotal(t, 320)).toBe(t);
  });
  it("sigue corrigiendo un total que no es ni la cotización ni cotización + envío", () => {
    expect(enforceQuotedTotal("Son $320 de productos más $40 de envío: el total es $380.", 320)).toContain("$320.00");
    expect(enforceQuotedTotal("El total es $350.", 320)).toContain("$320.00");
  });
});
