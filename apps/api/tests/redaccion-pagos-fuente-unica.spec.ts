// PL-10: `redactSensitiveInfo` del webhook de WhatsApp de restaurantes delega en la fuente unica de
// @atiende/core-pii; este test falla si vuelve a bifurcarse.
import { describe, expect, it } from "vitest";
import { redactarDatosDePago } from "@atiende/core-pii";
import { redactSensitiveInfo as restaurantes } from "@atiende/domain-restaurantes";

const mensajes = [
  "mi tarjeta es 4242 4242 4242 4242 cvv 123 vence 12/27",
  "4242 4242 4242 4242 CVV: 999",
  "quiero 1/2 orden de tacos y 1/4 de kilo",
  "cita el 5/9 a las 10",
];

describe("redactSensitiveInfo de WhatsApp (restaurantes)", () => {
  it.each(mensajes)("redacta igual que la fuente unica: %s", (mensaje) => {
    expect(restaurantes(mensaje)).toBe(redactarDatosDePago(mensaje));
  });

  it("una fraccion de platillo no se redacta como vencimiento", () => {
    expect(restaurantes("quiero 1/2 orden")).toBe("quiero 1/2 orden");
  });
});
