// Cerebro v2, POLÍTICAS «Pago»: «¿me cobran de más en la tarjeta y me dan la diferencia en efectivo?» es una pregunta de política (solo se cobra el total del pedido, en efectivo o
// con tarjeta): se contesta y se sigue con el pedido. El agente la pasaba a una persona (escalar_a_humano «otro») y dejaba al cliente esperando al gerente por algo que no se ofrece.
import { describe, expect, it } from "vitest";
import { PM_POLICY_RULES_V2 } from "../src/whatsapp/cerebro-v2/prompt-v2.ts";

describe("POLÍTICAS v2 «Pago»", () => {
  const pago = PM_POLICY_RULES_V2.split("\n").find((l) => l.startsWith("- Pago:")) ?? "";
  it("dice que no se cobra de más para dar efectivo y que eso no se escala", () => {
    expect(pago).toMatch(/no se cobra de más en la tarjeta para dar(?:le)? efectivo/i);
    expect(pago).toMatch(/no lo pase con una persona por eso/);
  });
  it("sigue diciendo lo de transferencias", () => {
    expect(pago).toMatch(/NO se aceptan transferencias ni depósitos/);
  });
});
