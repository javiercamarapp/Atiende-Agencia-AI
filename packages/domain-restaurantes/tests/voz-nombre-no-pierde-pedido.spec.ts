// Un nombre dudoso no puede costar el pedido: tras un deletreo, el agente deja de preguntar y cierra la venta.
import { describe, expect, it } from "vitest";
import { REGLAS_VIVAS_VOZ } from "../src/voz/perfil-voz-pm.ts";

describe("regla del nombre corregido", () => {
  const regla = REGLAS_VIVAS_VOZ.split("\n").find((l) => l.includes("NOMBRE CORREGIDO")) ?? "";

  it("tras un deletreo no vuelve a preguntar y registra el pedido con el si del cliente", () => {
    expect(regla).toContain("Después de ese deletreo no vuelva a preguntar ni a discutir el nombre");
    expect(regla).toContain("pida la confirmación del total y registre el pedido");
  });
});
